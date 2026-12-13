package com.linearlite.server.mapper;

import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.scripting.xmltags.XMLLanguageDriver;
import org.apache.ibatis.session.Configuration;
import org.junit.jupiter.api.Test;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assertions.assertFalse;

class TaskMapperSqlTest {

    private static String listSql(boolean mine, List<Long> projects, Boolean topLevelOnly, Long parentId)
            throws NoSuchMethodException {
        return listSql(mine, projects, topLevelOnly, parentId, null);
    }

    private static String listSql(boolean mine, List<Long> projects, Boolean topLevelOnly, Long parentId, Long afterId)
            throws NoSuchMethodException {
        Select select = TaskMapper.class.getMethod("selectListItemResponses",
                boolean.class, List.class, Boolean.class, Long.class, Long.class, Long.class, int.class)
                .getAnnotation(Select.class);
        Map<String, Object> args = new HashMap<>();
        args.put("userId", 9L);
        args.put("mine", mine);
        args.put("projectIds", projects);
        args.put("topLevelOnly", topLevelOnly);
        args.put("parentId", parentId);
        args.put("afterId", afterId);
        args.put("fetchLimit", 500);
        return new XMLLanguageDriver().createSqlSource(new Configuration(), String.join(" ", select.value()), Map.class)
                .getBoundSql(args).getSql().replaceAll("\\s+", " ");
    }

    @Test
    void mineIncludesUnassignedPersonalTasksAndOnlyExplicitAssignmentsInTeams() throws Exception {
        String sql = listSql(true, null, null, null);
        assertTrue(sql.contains("WHERE pm.user_id = ?"));
        assertTrue(sql.contains("p.archived_at IS NULL"));
        assertTrue(sql.contains("p.kind = 'PERSONAL' OR EXISTS"));
        assertTrue(sql.contains("a.task_id = t.id AND a.assignee_key = CONCAT('user:', ?)"));
        assertFalse(sql.contains("JOIN task_assignees"));
        assertFalse(sql.contains("t.parent_id IS NULL"));
        assertTrue(sql.contains("parent.task_key AS parentTaskKey"));
        assertTrue(sql.contains("p.kind AS projectKind"));
        assertTrue(sql.contains("p.name AS projectName"));
        assertTrue(sql.contains("p.identifier AS projectIdentifier"));
    }

    @Test
    void projectsIntersectScopeAndOnlyExplicitSingleProjectAllAllowsArchivedReads() throws Exception {
        String collection = listSql(false, List.of(7L, 8L), true, null);
        assertTrue(collection.contains("pm.project_id IN"));
        assertTrue(collection.contains("t.parent_id IS NULL"));
        assertTrue(collection.contains("p.archived_at IS NULL"));
        assertFalse(collection.contains("task_assignees"));
        assertTrue(listSql(true, List.of(7L), false, null).contains("p.archived_at IS NULL"));
        assertTrue(listSql(false, null, false, null).contains("p.archived_at IS NULL"));
        String explicit = listSql(false, List.of(7L), true, 4L);
        assertFalse(explicit.contains("p.archived_at IS NULL"));
        assertTrue(explicit.contains("t.parent_id = ?"));
        assertFalse(explicit.contains("t.parent_id IS NULL"));
    }

    @Test
    void taskListAlwaysLimitsQueryAndUsesPrimaryKeyCursorAfterFirstPage() throws Exception {
        String firstPage = listSql(false, null, false, null);
        assertFalse(firstPage.contains("t.id >"));
        assertTrue(firstPage.contains("ORDER BY t.id ASC LIMIT ?"));

        String nextPage = listSql(true, List.of(7L, 8L), false, null, 500L);
        assertTrue(nextPage.contains("pm.project_id IN"));
        assertTrue(nextPage.contains("AND t.id > ? ORDER BY t.id ASC LIMIT ?"));
        assertFalse(nextPage.contains("OFFSET"));
    }

    @Test
    void notificationsAndFavoritesCheckTheCurrentOwnerBeforeReturningContent() throws Exception {
        for (var method : List.of(
                InAppNotificationMapper.class.getMethod("selectVisible", Long.class, Long.class, int.class, boolean.class),
                InAppNotificationMapper.class.getMethod("countVisibleUnread", Long.class),
                TaskFavoriteMapper.class.getMethod("selectVisibleFavorites", Long.class))) {
            String sql = String.join(" ", method.getAnnotation(Select.class).value());
            assertTrue(sql.contains("JOIN tasks t ON t.id = "));
            assertTrue(sql.contains("JOIN project_members pm ON pm.project_id = t.project_id"));
            assertTrue(sql.contains("pm.user_id = "));
        }
    }

    @Test
    void dailySummaryExcludesBacklogTasks() throws NoSuchMethodException {
        Select select = TaskMapper.class
                .getMethod("selectDueForDigest", java.util.List.class,
                        java.time.LocalDateTime.class, java.time.LocalDateTime.class,
                        java.time.LocalDateTime.class, java.time.LocalDateTime.class)
                .getAnnotation(Select.class);

        String sql = String.join(" ", select.value());

        assertTrue(sql.contains("LOWER(t.status) NOT IN ('backlog', 'done', 'canceled', 'duplicate')"));
        assertTrue(sql.contains("pm.project_id = t.project_id AND pm.user_id = u.id"));
        assertTrue(sql.contains("p.archived_at IS NULL AND p.kind = 'STANDARD'"));
        assertTrue(sql.contains("#{completedWindowStart}"));
        assertTrue(sql.contains("#{completedWindowEnd}"));
    }

    @Test
    void mcpProjectTaskQueryUsesProjectScopeAndStableKeysetOrder() throws NoSuchMethodException {
        Select select = TaskMapper.class.getMethod("selectMcpProjectTasks",
                Long.class, Long.class, String.class, String.class, int.class).getAnnotation(Select.class);
        String sql = String.join(" ", select.value());

        assertTrue(sql.contains("t.project_id = #{projectId}"));
        assertTrue(sql.contains("t.id &gt; #{afterId}"));
        assertTrue(sql.contains("ORDER BY t.id ASC"));
        assertTrue(sql.contains("t.progress_percent AS progressPercent"));
        assertTrue(sql.contains("EXISTS (SELECT 1 FROM task_assignees a WHERE a.task_id = t.id AND a.assignee_key = #{assigneeKey})"));
        assertTrue(sql.contains("LIMIT #{fetchLimit}"));
    }

    @Test
    void mcpTaskChangeQueryReadsPersistedChangesWithShanghaiRangeAndCursor() throws NoSuchMethodException {
        Select select = TaskActivityMapper.class.getMethod("selectMcpProjectTaskChanges",
                Long.class, java.time.LocalDateTime.class, java.time.LocalDateTime.class,
                java.util.List.class, Long.class, int.class).getAnnotation(Select.class);
        String sql = String.join(" ", select.value());

        assertTrue(sql.contains("FROM task_activities a"));
        assertTrue(sql.contains("t.project_id = #{projectId}"));
        assertTrue(sql.contains("a.action_type = 'changed'"));
        assertTrue(sql.contains("a.created_at &gt;= #{from}"));
        assertTrue(sql.contains("a.created_at &lt; #{to}"));
        assertTrue(sql.contains("a.field_name IN"));
        assertTrue(sql.contains("a.id &gt; #{afterId}"));
        assertTrue(sql.contains("ORDER BY a.id ASC"));
        assertTrue(sql.contains("u.username AS actorDisplayName"));
        assertTrue(sql.contains("LIMIT #{fetchLimit}"));
    }
}
