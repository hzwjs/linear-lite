package com.linearlite.server.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.linearlite.server.entity.ProjectDocumentAttachment;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Param;

@Mapper
public interface ProjectDocumentAttachmentMapper extends BaseMapper<ProjectDocumentAttachment> {
    @Insert("""
            INSERT INTO project_document_pending_uploads (session_id, document_id, expires_at)
            VALUES (#{sessionId}, #{documentId}, TIMESTAMPADD(SECOND, #{ttlSeconds}, UTC_TIMESTAMP(3)))
            """)
    void beginUpload(@Param("sessionId") String sessionId, @Param("documentId") Long documentId,
                     @Param("ttlSeconds") long ttlSeconds);

    @Delete("DELETE FROM project_document_pending_uploads WHERE document_id = #{documentId} AND session_id = #{sessionId}")
    int endUpload(@Param("documentId") Long documentId, @Param("sessionId") String sessionId);

    @Delete("DELETE FROM project_document_pending_uploads WHERE expires_at <= UTC_TIMESTAMP(3)")
    int clearExpiredUploads();

}
