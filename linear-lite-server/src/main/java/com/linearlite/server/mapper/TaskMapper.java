package com.linearlite.server.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.linearlite.server.dto.TaskListItemResponse;
import com.linearlite.server.dto.TaskSubIssueCount;
import com.linearlite.server.dto.DirectChildCompletion;
import com.linearlite.server.entity.Task;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.util.List;

@Mapper
public interface TaskMapper extends BaseMapper<Task> {
    @Select("""
            SELECT *
            FROM tasks
            WHERE id = #{id}
            FOR UPDATE
            """)
    Task selectByIdForUpdate(@Param("id") Long id);

    @Select("SELECT id FROM tasks WHERE project_id = #{projectId} ORDER BY id FOR UPDATE")
    List<Long> selectProjectTaskIdsForUpdate(@Param("projectId") Long projectId);

    @Select("""
            SELECT
              COUNT(*) AS totalCount,
              COALESCE(SUM(CASE WHEN LOWER(status) IN ('done', 'canceled', 'duplicate') THEN 1 ELSE 0 END), 0) AS terminalCount
            FROM tasks
            WHERE parent_id = #{parentId}
            """)
    DirectChildCompletion selectDirectChildCompletion(@Param("parentId") Long parentId);

    @Select("""
            <script>
            SELECT COUNT(DISTINCT project_id) FROM project_members
            WHERE user_id = #{userId} AND project_id IN
            <foreach collection="projectIds" item="id" open="(" separator="," close=")">#{id}</foreach>
            </script>
            """)
    long countAccessibleProjects(@Param("projectIds") List<Long> projectIds, @Param("userId") Long userId);

    String PROJECT_COLUMNS = "p.kind AS projectKind, p.name AS projectName, p.identifier AS projectIdentifier, "
            + "parent.task_key AS parentTaskKey ";
    String PROJECT_JOINS = "JOIN projects p ON p.id = t.project_id "
            + "LEFT JOIN tasks parent ON parent.id = t.parent_id AND parent.project_id = t.project_id ";

    @Select("<script> SELECT t.id, " + PROJECT_COLUMNS + "FROM tasks t " + PROJECT_JOINS
            + "WHERE t.id IN <foreach collection='taskIds' item='id' open='(' separator=',' close=')'>#{id}</foreach> "
            + "</script>")
    List<TaskProjectContext> selectProjectContexts(@Param("taskIds") List<Long> taskIds);

    record TaskProjectContext(Long id, String projectKind, String projectName, String projectIdentifier,
                              String parentTaskKey) {}

    // 从当前账号的成员关系出发，负责人判定使用 EXISTS，不复制多负责人任务。
    @Select("""
            <script>
            SELECT t.id, t.task_key, t.title, t.status, t.priority, t.project_id, t.parent_id, t.creator_id,
                   t.due_date, t.planned_start_date, t.progress_percent, t.completed_at, t.created_at, t.updated_at,
            """ + PROJECT_COLUMNS + "FROM project_members pm JOIN tasks t ON t.project_id = pm.project_id "
            + PROJECT_JOINS + """
            WHERE pm.user_id = #{userId}
            <if test="projectIds != null">
              AND pm.project_id IN
              <foreach collection="projectIds" item="id" open="(" separator="," close=")">#{id}</foreach>
            </if>
            <if test="mine or projectIds == null or projectIds.size() != 1">
              AND p.archived_at IS NULL
            </if>
            <if test="mine">
              AND (p.kind = 'PERSONAL' OR EXISTS (
                  SELECT 1 FROM task_assignees a WHERE a.task_id = t.id AND a.assignee_key = CONCAT('user:', #{userId})
              ))
            </if>
            <if test="parentId != null">
              AND t.parent_id = #{parentId}
            </if>
            <if test="parentId == null and topLevelOnly == true">
              AND t.parent_id IS NULL
            </if>
            <if test="afterId != null">
              AND t.id &gt; #{afterId}
            </if>
            ORDER BY t.id ASC
            LIMIT #{fetchLimit}
            </script>
            """)
    List<TaskListItemResponse> selectListItemResponses(
            @Param("mine") boolean mine,
            @Param("projectIds") List<Long> projectIds,
            @Param("topLevelOnly") Boolean topLevelOnly,
            @Param("parentId") Long parentId,
            @Param("userId") Long userId,
            @Param("afterId") Long afterId,
            @Param("fetchLimit") int fetchLimit);

    @Select("""
            <script>
            SELECT
              t.id AS id,
              t.task_key AS taskKey,
              t.title AS title,
              t.status AS status,
              t.progress_percent AS progressPercent,
              t.updated_at AS updatedAt
            FROM tasks t
            WHERE t.project_id = #{projectId}
              <if test="afterId != null">
                AND t.id &gt; #{afterId}
              </if>
              <if test="status != null">
                AND t.status = #{status}
              </if>
              <if test="assigneeKey != null">
                AND EXISTS (SELECT 1 FROM task_assignees a WHERE a.task_id = t.id AND a.assignee_key = #{assigneeKey})
              </if>
            ORDER BY t.id ASC
            LIMIT #{fetchLimit}
            </script>
            """)
    List<TaskListItemResponse> selectMcpProjectTasks(
            @Param("projectId") Long projectId,
            @Param("afterId") Long afterId,
            @Param("status") String status,
            @Param("assigneeKey") String assigneeKey,
            @Param("fetchLimit") int fetchLimit);

    @Select("""
            <script>
            SELECT
              parent_id AS parentId,
              COUNT(*) AS totalCount,
              SUM(CASE WHEN LOWER(status) IN ('done', 'canceled', 'duplicate') THEN 1 ELSE 0 END) AS completedCount
            FROM tasks
            WHERE parent_id IN
            <foreach collection="parentIds" item="id" open="(" separator="," close=")">
              #{id}
            </foreach>
            GROUP BY parent_id
            </script>
            """)
    List<TaskSubIssueCount> selectSubIssueCounts(@Param("parentIds") List<Long> parentIds);

    @Select("""
            <script>
            SELECT
              t.id AS taskId,
              t.task_key AS taskKey,
              t.title AS title,
              t.status AS status,
              t.priority AS priority,
              t.project_id AS projectId,
              p.name AS projectName,
              u.id AS recipientUserId,
              u.username AS assigneeUsername,
              u.email AS assigneeEmail,
              t.progress_percent AS progressPercent,
              t.due_date AS dueDate,
              t.completed_at AS completedAt
            FROM tasks t
            JOIN projects p ON p.id = t.project_id
            JOIN task_assignees a ON a.task_id = t.id
            JOIN users u ON u.id = CASE WHEN a.assignee_key LIKE 'user:%'
                THEN CAST(SUBSTRING_INDEX(a.assignee_key, ':', -1) AS UNSIGNED) END
            JOIN project_members pm ON pm.project_id = t.project_id AND pm.user_id = u.id
            WHERE p.archived_at IS NULL AND p.kind = 'STANDARD' AND t.project_id IN
            <foreach collection="projectIds" item="pid" open="(" separator="," close=")">
              #{pid}
            </foreach>
              AND (
                (t.due_date IS NOT NULL
                 AND t.due_date &lt; #{endOfToday}
                 -- 待规划任务不属于今日汇总，即使已设置截止日期也不纳入。
                 AND LOWER(t.status) NOT IN ('backlog', 'done', 'canceled', 'duplicate'))
                OR (LOWER(t.status) = 'done'
                    AND t.completed_at &gt;= #{completedWindowStart}
                    AND t.completed_at &lt; #{completedWindowEnd})
              )
            ORDER BY t.completed_at DESC, t.due_date ASC, t.id ASC
            </script>
            """)
    List<com.linearlite.server.dto.DailySummaryTaskDto> selectDueForDigest(
            @Param("projectIds") List<Long> projectIds,
            @Param("startOfToday") java.time.LocalDateTime startOfToday,
            @Param("endOfToday") java.time.LocalDateTime endOfToday,
            @Param("completedWindowStart") java.time.LocalDateTime completedWindowStart,
            @Param("completedWindowEnd") java.time.LocalDateTime completedWindowEnd);
}
