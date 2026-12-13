package com.linearlite.server.mapper;

import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

import java.util.List;

@Mapper
public interface ProjectDocumentMoveMapper {
    String IDS = """
            <foreach collection="ids" item="id" open="(" separator="," close=")">#{id}</foreach>
            """;

    record Impact(long attachmentCount, long revisionCount, Long pendingDocumentId,
                  Long archivedDocumentId, Long conflictDocumentId) {}

    @Select("""
            <script>
            SELECT
                (SELECT COUNT(*) FROM project_document_attachments WHERE document_id IN """ + IDS + """
                ) AS attachmentCount,
                (SELECT COUNT(*) FROM project_document_revisions WHERE document_id IN """ + IDS + """
                ) AS revisionCount,
                (SELECT MIN(document_id) FROM project_document_pending_uploads
                 WHERE expires_at > UTC_TIMESTAMP(3) AND document_id IN """ + IDS + """
                ) AS pendingDocumentId,
                (SELECT MIN(id) FROM project_documents WHERE archived_at IS NOT NULL AND id IN """ + IDS + """
                ) AS archivedDocumentId,
                (SELECT MIN(d.id) FROM project_documents d
                 JOIN project_documents target ON target.project_id = #{targetProjectId}
                    AND target.external_source = d.external_source
                    AND target.external_source_id = d.external_source_id
                 WHERE d.id IN """ + IDS + """
                ) AS conflictDocumentId
            </script>
            """)
    Impact inspect(@Param("ids") List<Long> ids, @Param("targetProjectId") Long targetProjectId);

    @Update("""
            <script>
            UPDATE project_documents
            SET project_id = #{targetProjectId},
                parent_document_id = CASE WHEN id = #{rootId} THEN #{parentId} ELSE parent_document_id END,
                sort_order = CASE WHEN id = #{rootId} THEN 0 ELSE sort_order END,
                updated_at = CURRENT_TIMESTAMP
            WHERE project_id = #{sourceProjectId} AND archived_at IS NULL AND id IN """ + IDS + """
            </script>
            """)
    int transfer(@Param("ids") List<Long> ids, @Param("rootId") Long rootId,
                 @Param("sourceProjectId") Long sourceProjectId, @Param("targetProjectId") Long targetProjectId,
                 @Param("parentId") Long parentId);

    @Update("""
            <script>
            UPDATE project_document_attachments SET project_id = #{targetProjectId}
            WHERE project_id = #{sourceProjectId} AND document_id IN """ + IDS + """
            </script>
            """)
    int transferAttachments(@Param("ids") List<Long> ids, @Param("sourceProjectId") Long sourceProjectId,
                            @Param("targetProjectId") Long targetProjectId);

    @Delete("""
            <script>
            DELETE f FROM project_document_favorites f
            LEFT JOIN project_members m ON m.project_id = #{targetProjectId} AND m.user_id = f.user_id
            WHERE m.id IS NULL AND f.document_id IN """ + IDS + """
            </script>
            """)
    int removeInaccessibleFavorites(@Param("ids") List<Long> ids, @Param("targetProjectId") Long targetProjectId);
}
