package com.linearlite.server.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.linearlite.server.entity.AgentTaskJob;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

import java.time.LocalDateTime;
import java.util.List;

@Mapper
public interface AgentTaskJobMapper extends BaseMapper<AgentTaskJob> {
    @Select("SELECT * FROM agent_task_jobs WHERE id = #{jobId} AND session_id = #{sessionId} FOR UPDATE")
    AgentTaskJob selectSessionJobForUpdate(@Param("jobId") Long jobId, @Param("sessionId") Long sessionId);

    @Select("""
            SELECT * FROM agent_task_jobs
            WHERE task_id = #{taskId} AND source_type = 'turn'
              AND status IN ('queued', 'leased', 'running')
            ORDER BY id
            FOR UPDATE
            """)
    List<AgentTaskJob> selectActiveTurnsForTaskForUpdate(@Param("taskId") Long taskId);

    @Update("""
            UPDATE agent_task_jobs j JOIN agent_task_sessions s ON s.id = j.session_id
            SET j.status = 'canceled', j.finished_at = #{finishedAt}, j.error_message = '任务负责人已变化'
            WHERE j.task_id = #{taskId} AND j.source_type = 'turn' AND j.status = 'queued'
              AND NOT EXISTS (SELECT 1 FROM task_assignees a
                WHERE a.task_id = j.task_id AND a.assignee_key = CONCAT('user:', s.agent_user_id))
            """)
    int cancelQueuedForUnassignedOwners(@Param("taskId") Long taskId, @Param("finishedAt") LocalDateTime finishedAt);

    /** Turn 是否已经提交必须以持久化 Job 为准，不能由当前活动 Job 或前端会话状态推断。 */
    @Select("""
            SELECT EXISTS(
                SELECT 1 FROM agent_task_jobs
                WHERE session_id = #{sessionId}
                  AND source_type = 'turn'
            )
            """)
    boolean existsTurn(@Param("sessionId") Long sessionId);

    @Select("""
            SELECT * FROM agent_task_jobs
            WHERE execution_id = #{executionId}
              AND idempotency_key = #{idempotencyKey}
            LIMIT 1
            """)
    AgentTaskJob selectByIdempotencyKey(
            @Param("executionId") String executionId,
            @Param("idempotencyKey") String idempotencyKey);

    @Select("""
            SELECT j.*
            FROM agent_task_jobs j
            INNER JOIN agent_task_sessions s ON s.id = j.session_id
            WHERE s.agent_user_id = #{ownerUserId}
              AND s.execution_id = #{executionId}
              AND j.source_type = 'turn'
              AND j.status IN ('queued', 'leased')
              AND j.next_run_at <= #{now}
              AND (j.lease_until IS NULL OR j.lease_until < #{now})
            ORDER BY j.created_at, j.id
            LIMIT 1
            FOR UPDATE
            """)
    AgentTaskJob selectClaimableForExecution(
            @Param("ownerUserId") Long ownerUserId,
            @Param("executionId") String executionId,
            @Param("now") LocalDateTime now);
}
