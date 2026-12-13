package com.linearlite.server.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.linearlite.server.entity.AgentTaskSession;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

@Mapper
public interface AgentTaskSessionMapper extends BaseMapper<AgentTaskSession> {
    @Select("SELECT * FROM agent_task_sessions WHERE id = #{sessionId} FOR UPDATE")
    AgentTaskSession selectByIdForUpdate(@Param("sessionId") Long sessionId);

    @Select("""
            SELECT s.* FROM agent_task_sessions s
            JOIN projects p ON p.id = s.project_id AND p.kind = 'STANDARD' AND p.archived_at IS NULL
            JOIN project_members pm ON pm.project_id = p.id AND pm.user_id = s.agent_user_id
            JOIN tasks t ON t.id = s.task_id AND t.project_id = p.id AND t.task_key = s.task_key
            WHERE s.execution_id = #{executionId} AND s.agent_user_id = #{ownerUserId}
              AND EXISTS (SELECT 1 FROM task_assignees a
                WHERE a.task_id = s.task_id AND a.assignee_key = CONCAT('user:', s.agent_user_id))
            """)
    AgentTaskSession selectAssignedSession(
            @Param("executionId") String executionId, @Param("ownerUserId") Long ownerUserId);

    @Select("""
            <script>
            SELECT * FROM agent_task_sessions
            WHERE task_id = #{taskId} AND agent_user_id = #{ownerUserId}
            <if test="activeOnly">AND status IN ('waiting_input', 'running')</if>
            ORDER BY created_at DESC, id DESC
            LIMIT 1
            </script>
            """)
    AgentTaskSession selectLatestForOwner(
            @Param("taskId") Long taskId,
            @Param("ownerUserId") Long ownerUserId,
            @Param("activeOnly") boolean activeOnly);

    @Select("""
            SELECT * FROM agent_task_sessions
            WHERE task_id = #{taskId}
              AND execution_id = #{executionId}
              AND agent_user_id = #{ownerUserId}
              AND status IN ('waiting_input', 'running')
            LIMIT 1
            FOR UPDATE
            """)
    AgentTaskSession selectActiveForUpdate(
            @Param("taskId") Long taskId,
            @Param("executionId") String executionId,
            @Param("ownerUserId") Long ownerUserId);
}
