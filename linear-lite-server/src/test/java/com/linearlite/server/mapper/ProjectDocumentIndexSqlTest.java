package com.linearlite.server.mapper;

import org.apache.ibatis.session.Configuration;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

class ProjectDocumentIndexSqlTest {
    private final Configuration config = new Configuration();

    private String sql(Class<?> mapper, String method, Object query) {
        if (!config.hasMapper(mapper)) config.addMapper(mapper);
        return config.getMappedStatement(mapper.getName() + "." + method)
                .getBoundSql(query).getSql().replaceAll("\\s+", " ");
    }

    @Test
    void recentIndexAndCountHaveTheSameAccessAndArchiveScope() {
        var query = new ProjectDocumentMapper.IndexQuery(5L, List.of(1L, 2L), null, true, false, false, 50, 100);
        String items = sql(ProjectDocumentMapper.class, "selectIndex", query);
        String total = sql(ProjectDocumentMapper.class, "countIndex", query);
        for (String statement : List.of(items, total)) {
            assertTrue(statement.contains("m.user_id = ?"));
            assertTrue(statement.contains("p.archived_at IS NULL"));
            assertTrue(statement.contains("d.archived_at IS NULL"));
            assertTrue(statement.contains("d.project_id IN"));
            assertFalse(statement.contains("state_binary"));
        }
        assertTrue(items.contains("ORDER BY d.updated_at DESC, d.id DESC"));
        assertTrue(items.contains("LIMIT ? OFFSET ?"));
        assertFalse(total.contains("LIMIT"));
    }

    @Test
    void projectDirectoryCanReadArchivedProjectAndDistinguishesRootFromWholeTree() {
        var root = new ProjectDocumentMapper.IndexQuery(5L, List.of(1L), 0L, false, false, true, null, 0);
        String items = sql(ProjectDocumentMapper.class, "selectIndex", root);
        assertFalse(items.contains("p.archived_at IS NULL"));
        assertTrue(items.contains("d.parent_document_id IS NULL"));
        assertFalse(items.contains("LIMIT"));
        var tree = new ProjectDocumentMapper.IndexQuery(5L, List.of(1L), null, false, false, true, null, 0);
        assertFalse(sql(ProjectDocumentMapper.class, "selectIndex", tree).contains("d.parent_document_id IS NULL"));
    }

    @Test
    void repeatedSubtreeListsBindInOrderForEachImpactSubquery() throws Exception {
        var params = Map.of("ids", List.of(3L, 8L), "targetProjectId", 5L);
        config.addMapper(ProjectDocumentMoveMapper.class);
        var statement = config.getMappedStatement(ProjectDocumentMoveMapper.class.getName() + ".inspect");
        var bound = statement.getBoundSql(params);
        var prepared = org.mockito.Mockito.mock(java.sql.PreparedStatement.class);
        config.newParameterHandler(statement, params, bound).setParameters(prepared);
        long[] values = {3, 8, 3, 8, 3, 8, 3, 8, 5, 3, 8};
        assertEquals(values.length, bound.getParameterMappings().size());
        for (int i = 0; i < values.length; i++) {
            org.mockito.Mockito.verify(prepared).setLong(i + 1, values[i]);
        }
    }

    @Test
    void moveBindsAllSubtreeIdsWithoutChangingAttachmentObjectKeys() {
        var params = Map.of("ids", List.of(3L, 8L), "sourceProjectId", 4L, "targetProjectId", 5L,
                "rootId", 3L, "parentId", 9L);
        String impact = sql(ProjectDocumentMoveMapper.class, "inspect", params);
        assertTrue(impact.contains("project_document_pending_uploads"));
        assertTrue(impact.contains("target.external_source_id = d.external_source_id"));
        assertTrue(sql(ProjectDocumentMoveMapper.class, "transfer", params).contains("ELSE parent_document_id END"));
        assertFalse(sql(ProjectDocumentMoveMapper.class, "transferAttachments", params).contains("object_key"));
        assertTrue(sql(ProjectDocumentMoveMapper.class, "removeInaccessibleFavorites", params).contains("m.id IS NULL"));
    }
}
