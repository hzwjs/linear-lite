package com.linearlite.server.mapper;

import com.linearlite.server.entity.ProjectTaskSeq;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;
import org.apache.ibatis.annotations.Delete;

@Mapper
public interface ProjectTaskSeqMapper {

    @Select("SELECT next_number FROM project_task_seq WHERE project_id = #{projectId}")
    Long selectNextNumber(@Param("projectId") Long projectId);

    @Select("SELECT project_id AS projectId, next_number AS nextNumber " +
            "FROM project_task_seq WHERE project_id = #{projectId} FOR UPDATE")
    ProjectTaskSeq selectByProjectIdForUpdate(@Param("projectId") Long projectId);

    @Insert("INSERT INTO project_task_seq (project_id, next_number) VALUES (#{projectId}, #{nextNumber})")
    int insertRow(@Param("projectId") Long projectId, @Param("nextNumber") Long nextNumber);

    @Update("UPDATE project_task_seq SET next_number = #{nextNumber} WHERE project_id = #{projectId}")
    int updateNextNumber(@Param("projectId") Long projectId, @Param("nextNumber") Long nextNumber);

    @Delete("DELETE FROM project_task_seq WHERE project_id = #{projectId}")
    int deleteByProjectId(@Param("projectId") Long projectId);

    @Select("SELECT identifier FROM projects WHERE id = #{projectId}")
    String selectProjectIdentifier(@Param("projectId") Long projectId);

    @Select("SELECT COALESCE(MAX(CAST(SUBSTRING(task_key, #{startPos}) AS UNSIGNED)), 0) " +
            "FROM tasks WHERE project_id = #{projectId} AND task_key LIKE CONCAT(#{identifier}, '-%')")
    Long selectMaxTaskNumber(
            @Param("projectId") Long projectId,
            @Param("identifier") String identifier,
            @Param("startPos") int startPos);
}
