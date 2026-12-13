package com.linearlite.server.mapper;

import com.linearlite.server.entity.Task;
import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

import java.util.List;
import java.util.Set;

@Mapper
public interface TaskMoveMapper {
    String IDS = "<foreach collection='ids' item='id' open='(' separator=',' close=')'>#{id}</foreach>";

    String CHILDREN = "<script> SELECT id, task_key, project_id, parent_id FROM tasks WHERE parent_id IN "
            + IDS + " ORDER BY id";

    @Select(CHILDREN + " </script>")
    List<Task> selectChildren(@Param("ids") List<Long> ids);

    @Select(CHILDREN + " FOR UPDATE </script>")
    List<Task> lockChildren(@Param("ids") List<Long> ids);

    @Select("<script> SELECT EXISTS (SELECT 1 FROM agent_task_sessions WHERE task_id IN " + IDS + ") "
            + "OR EXISTS (SELECT 1 FROM agent_task_jobs WHERE task_id IN " + IDS + ") </script>")
    boolean hasAgentBindings(@Param("ids") List<Long> ids);

    String MEMBER_IDS = "SELECT user_id FROM project_members WHERE project_id = #{projectId}";

    @Select(MEMBER_IDS)
    Set<Long> selectMemberIds(@Param("projectId") Long projectId);

    @Select(MEMBER_IDS + " FOR UPDATE")
    Set<Long> lockMemberIds(@Param("projectId") Long projectId);

    // 引用同一任务附件的评论图片不重复计数。
    @Select("<script> SELECT (SELECT COUNT(*) FROM task_attachments WHERE task_id IN " + IDS + ") "
            + "+ (SELECT COUNT(*) FROM task_comment_attachments WHERE source_attachment_id IS NULL AND task_id IN "
            + IDS + ") </script>")
    long countAttachments(@Param("ids") List<Long> ids);

    @Update("""
            UPDATE tasks SET project_id = #{target}, task_key = #{key}, parent_id = #{parentId}
            WHERE id = #{id} AND project_id = #{source} AND task_key = #{oldKey}
            """)
    int move(@Param("id") Long id, @Param("source") Long source, @Param("target") Long target,
             @Param("oldKey") String oldKey, @Param("key") String key, @Param("parentId") Long parentId);

    @Delete("<script> DELETE f FROM task_favorites f "
            + "LEFT JOIN project_members pm ON pm.user_id = f.user_id AND pm.project_id = #{target} "
            + "WHERE pm.user_id IS NULL AND f.task_id IN " + IDS + "</script>")
    int clearInaccessibleFavorites(@Param("ids") List<Long> ids, @Param("target") Long target);
}
