package com.linearlite.server.mapper;

import com.baomidou.mybatisplus.core.MybatisParameterHandler;
import org.apache.ibatis.reflection.ParamNameResolver;
import org.apache.ibatis.session.Configuration;
import org.junit.jupiter.api.Test;

import java.sql.PreparedStatement;
import java.time.LocalDateTime;
import java.util.Arrays;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;

class ProjectArchiveSqlTest {
    private final Configuration config = new Configuration();

    /** 使用实际 Mapper 参数名和 MyBatis 参数处理器，不连接数据库。 */
    private String bind(Class<?> type, String name, Object... values) throws Exception {
        if (!config.hasMapper(type)) config.addMapper(type);
        var method = Arrays.stream(type.getDeclaredMethods())
                .filter(m -> m.getName().equals(name)).findFirst().orElseThrow();
        var args = new ParamNameResolver(config, method).getNamedParams(values);
        var statement = config.getMappedStatement(type.getName() + "." + name);
        var sql = statement.getBoundSql(args);
        new MybatisParameterHandler(statement, args, sql).setParameters(mock(PreparedStatement.class));
        return sql.getSql().replaceAll("\\s+", " ");
    }

    @Test
    void archivedProjectsAreHiddenFromGlobalSearchAndFavoriteReads() throws Exception {
        var search = ProjectContentSearchMapper.class;
        for (String sql : List.of(
                bind(ProjectMemberMapper.class, "selectSearchPermissionScopes", 7L),
                bind(search, "selectTaskSearchByKey", "ENG-1", 7L),
                bind(search, "selectTaskSearchByNumber", "1", 7L),
                bind(search, "selectTaskLocations", List.of(1L, 2L), 7L),
                bind(search, "selectDocumentFormats", List.of(3L, 4L), 7L),
                bind(TaskFavoriteMapper.class, "selectVisibleFavorites", 7L),
                bind(TaskFavoriteMapper.class, "selectFavoriteTaskIdsByUser", 7L),
                bind(ProjectDocumentMapper.class, "selectFavoriteTreeNodes", 7L))) {
            assertTrue(sql.contains("project_members"), sql);
            assertTrue(sql.contains("user_id = ?"), sql);
            assertTrue(sql.contains("p.archived_at IS NULL"), sql);
        }
    }

    @Test
    void notificationsUseCurrentMembershipAndActiveProjectsForAllReadsAndReadMarkers() throws Exception {
        var mapper = InAppNotificationMapper.class;
        for (String sql : List.of(bind(mapper, "selectVisible", 7L, null, 40, false),
                bind(mapper, "countVisibleUnread", 7L),
                bind(mapper, "markVisibleRead", 7L, 4L, LocalDateTime.now()),
                bind(mapper, "markVisibleRead", 7L, null, LocalDateTime.now()))) {
            assertTrue(sql.contains("p.id = t.project_id AND p.archived_at IS NULL"), sql);
            assertTrue(sql.contains("pm.project_id = t.project_id AND pm.user_id = n.user_id"), sql);
            assertTrue(sql.contains("n.user_id = ?"), sql);
        }
    }

    @Test
    void indexJobsRetainLeasesAndReadOnlyActiveSources() throws Exception {
        var jobs = ProjectContentSemanticIndexJobMapper.class;
        for (String sql : List.of(bind(jobs, "enqueueProjectTasks", 7L, "DELETE", LocalDateTime.now()),
                bind(jobs, "enqueueProjectDocuments", 7L, "UPSERT", LocalDateTime.now()))) {
            assertTrue(sql.contains("WHERE project_id = ?"), sql);
            assertTrue(sql.contains("generation = generation + 1"), sql);
            assertTrue(!sql.contains("lease_until = NULL"), sql);
        }
        for (String method : List.of("selectTask", "selectDocument")) {
            String source = bind(ProjectContentSearchMapper.class, method, 5L);
            assertTrue(source.contains("p.archived_at IS NULL"), source);
            if (method.equals("selectDocument")) assertTrue(source.contains("d.archived_at IS NULL"), source);
        }
    }

    @Test
    void archiveAndPinMutationsAreNarrowlyScopedIncludingNullOnRestore() throws Exception {
        assertTrue(bind(ProjectMapper.class, "selectByIdForUpdate", 3L).endsWith("FOR UPDATE"));
        assertTrue(bind(ProjectMapper.class, "setArchivedAt", 3L, null)
                .contains("archived_at = ? WHERE id = ? AND kind = 'STANDARD'"));
        assertTrue(bind(ProjectMemberMapper.class, "setPinned", 3L, 7L, true)
                .contains("WHERE project_id = ? AND user_id = ?"));
        assertTrue(bind(ProjectMemberMapper.class, "clearPins", 3L).contains("pinned = 0 WHERE project_id = ?"));
    }

    @Test
    void agentSessionsRequireActiveStandardProjectAndCurrentMembership() throws Exception {
        String sql = bind(AgentTaskSessionMapper.class, "selectAssignedSession", "execution", 7L);
        assertTrue(sql.contains("p.kind = 'STANDARD' AND p.archived_at IS NULL"));
        assertTrue(sql.contains("pm.user_id = s.agent_user_id"));
        assertTrue(sql.contains("t.project_id = p.id AND t.task_key = s.task_key"));
        assertTrue(sql.contains("a.task_id = s.task_id"));
    }
}
