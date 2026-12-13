package com.linearlite.server.mapper;

import com.linearlite.server.entity.ProjectContentSemanticIndexJob;
import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

import java.time.LocalDateTime;
import java.util.List;

@Mapper
public interface ProjectContentSemanticIndexJobMapper {
    String INSERT_JOB = """
            INSERT INTO project_content_semantic_index_jobs
              (content_type, resource_id, operation, generation, run_after, attempts, lease_until)
            """;
    // 旧代次尚在执行时保留租约，避免新代次先于旧请求写回向量库。
    String NEXT_GENERATION = """
            ON DUPLICATE KEY UPDATE operation = VALUES(operation), generation = generation + 1,
              run_after = VALUES(run_after), attempts = 0
            """;

    @Insert(INSERT_JOB + """
            VALUES (#{contentType}, #{resourceId}, #{operation}, 1, #{runAfter}, 0, NULL)
            """ + NEXT_GENERATION)
    int upsert(@Param("contentType") String contentType, @Param("resourceId") Long resourceId,
               @Param("operation") String operation, @Param("runAfter") LocalDateTime runAfter);

    @Insert(INSERT_JOB + """
            SELECT 'TASK', id, #{operation}, 1, #{runAfter}, 0, NULL
            FROM tasks WHERE project_id = #{projectId} ORDER BY id
            """ + NEXT_GENERATION)
    int enqueueProjectTasks(@Param("projectId") Long projectId, @Param("operation") String operation,
                            @Param("runAfter") LocalDateTime runAfter);

    @Insert(INSERT_JOB + """
            SELECT 'DOCUMENT', id, #{operation}, 1, #{runAfter}, 0, NULL
            FROM project_documents WHERE project_id = #{projectId} AND archived_at IS NULL ORDER BY id
            """ + NEXT_GENERATION)
    int enqueueProjectDocuments(@Param("projectId") Long projectId, @Param("operation") String operation,
                                @Param("runAfter") LocalDateTime runAfter);

    @Select("SELECT content_type, resource_id, operation, generation, run_after, attempts, lease_until "
            + "FROM project_content_semantic_index_jobs WHERE run_after <= #{now} "
            + "AND (lease_until IS NULL OR lease_until <= #{now}) "
            + "ORDER BY run_after ASC LIMIT #{limit}")
    List<ProjectContentSemanticIndexJob> selectDue(@Param("now") LocalDateTime now, @Param("limit") int limit);

    @Update("UPDATE project_content_semantic_index_jobs SET lease_until = #{leaseUntil} "
            + "WHERE content_type = #{contentType} AND resource_id = #{resourceId} "
            + "AND generation = #{generation} AND run_after <= #{now} "
            + "AND (lease_until IS NULL OR lease_until <= #{now})")
    int claimLease(@Param("contentType") String contentType, @Param("resourceId") Long resourceId,
                   @Param("generation") Long generation, @Param("now") LocalDateTime now,
                   @Param("leaseUntil") LocalDateTime leaseUntil);

    @Update("UPDATE project_content_semantic_index_jobs SET lease_until = #{leaseUntil} "
            + "WHERE content_type = #{contentType} AND resource_id = #{resourceId} "
            + "AND generation = #{generation} AND lease_until > #{now}")
    int renewLease(@Param("contentType") String contentType, @Param("resourceId") Long resourceId,
                   @Param("generation") Long generation, @Param("now") LocalDateTime now,
                   @Param("leaseUntil") LocalDateTime leaseUntil);

    @Delete("DELETE FROM project_content_semantic_index_jobs WHERE content_type = #{contentType} "
            + "AND resource_id = #{resourceId} AND generation = #{generation}")
    int deleteIfGeneration(@Param("contentType") String contentType, @Param("resourceId") Long resourceId,
                           @Param("generation") Long generation);

    @Update("UPDATE project_content_semantic_index_jobs SET attempts = attempts + 1, "
            + "run_after = #{runAfter}, lease_until = NULL "
            + "WHERE content_type = #{contentType} AND resource_id = #{resourceId} "
            + "AND generation = #{generation}")
    int rescheduleIfGeneration(@Param("contentType") String contentType, @Param("resourceId") Long resourceId,
                               @Param("generation") Long generation, @Param("runAfter") LocalDateTime runAfter);
}
