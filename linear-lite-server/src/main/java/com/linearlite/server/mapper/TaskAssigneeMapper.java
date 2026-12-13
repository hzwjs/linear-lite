package com.linearlite.server.mapper;

import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.util.List;

@Mapper
public interface TaskAssigneeMapper {
    String ASSIGNEE_NAME = "CASE WHEN a.assignee_key LIKE 'user:%' THEN u.username "
            + "WHEN a.assignee_key LIKE 'external:%' THEN e.display_name END";
    String JOIN_NAMES = " LEFT JOIN users u ON u.id = CASE WHEN a.assignee_key LIKE 'user:%' "
            + "THEN CAST(SUBSTRING_INDEX(a.assignee_key, ':', -1) AS UNSIGNED) END "
            + "LEFT JOIN external_assignees e ON e.project_id = t.project_id AND e.id = "
            + "CASE WHEN a.assignee_key LIKE 'external:%' THEN CAST(SUBSTRING_INDEX(a.assignee_key, ':', -1) AS UNSIGNED) END ";

    @Select("<script> SELECT a.task_id AS taskId, a.assignee_key AS assigneeKey, " + ASSIGNEE_NAME + " AS name "
            + "FROM task_assignees a JOIN tasks t ON t.id = a.task_id" + JOIN_NAMES
            + "WHERE a.task_id IN "
            + "<foreach collection='taskIds' item='taskId' open='(' separator=',' close=')'>#{taskId}</foreach> "
            + "ORDER BY a.task_id, a.assignee_key </script>")
    List<AssigneeRow> selectForTasks(@Param("taskIds") List<Long> taskIds);

    @Select("SELECT EXISTS(SELECT 1 FROM task_assignees WHERE task_id = #{taskId} AND assignee_key = #{key})")
    boolean exists(@Param("taskId") Long taskId, @Param("key") String key);

    @Insert("<script> INSERT INTO task_assignees (task_id, assignee_key) VALUES "
            + "<foreach collection='keys' item='key' separator=','>(#{taskId}, #{key})</foreach> </script>")
    int insertForTask(@Param("taskId") Long taskId, @Param("keys") List<String> keys);

    @Delete("DELETE FROM task_assignees WHERE task_id = #{taskId}")
    int deleteForTask(@Param("taskId") Long taskId);

    @Delete("<script> DELETE FROM task_assignees WHERE task_id IN "
            + "<foreach collection='taskIds' item='taskId' open='(' separator=',' close=')'>#{taskId}</foreach> </script>")
    int deleteForTasks(@Param("taskIds") List<Long> taskIds);

    record AssigneeRow(Long taskId, String assigneeKey, String name) {}
}
