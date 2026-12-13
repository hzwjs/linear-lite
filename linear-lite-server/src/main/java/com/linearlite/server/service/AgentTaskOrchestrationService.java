package com.linearlite.server.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper;
import com.linearlite.server.dto.AgentJobClaimResponse;
import com.linearlite.server.dto.AgentProjectResponse;
import com.linearlite.server.dto.AgentSessionResponse;
import com.linearlite.server.dto.AgentSessionStateRequest;
import com.linearlite.server.dto.AgentTaskStatusResponse;
import com.linearlite.server.dto.CreateTaskCommentRequest;
import com.linearlite.server.entity.AgentTaskJob;
import com.linearlite.server.entity.AgentTaskSession;
import com.linearlite.server.entity.Project;
import com.linearlite.server.entity.ProjectMember;
import com.linearlite.server.entity.Task;
import com.linearlite.server.exception.ConflictOperationException;
import com.linearlite.server.exception.ResourceNotFoundException;
import com.linearlite.server.mapper.AgentTaskJobMapper;
import com.linearlite.server.mapper.AgentTaskSessionMapper;
import com.linearlite.server.mapper.ProjectMapper;
import com.linearlite.server.mapper.ProjectMemberMapper;
import com.linearlite.server.mapper.TaskMapper;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.List;
import java.util.UUID;

/** 任务自动化编排的唯一写入口，保证 assignment/comment 都落到同一 execution_id。 */
@Service
public class AgentTaskOrchestrationService {
    private static final String STALLED_JOB_ERROR = "本地 Pi 执行连接已中断，Bridge 租约已过期，请重新连接后重试";

    private final TaskMapper taskMapper;
    private final ProjectMapper projectMapper;
    private final ProjectMemberMapper projectMemberMapper;
    private final AgentTaskSessionMapper sessionMapper;
    private final AgentTaskJobMapper jobMapper;
    private final TaskPermissionGuard taskPermissionGuard;
    private final AssigneeService assigneeService;

    public AgentTaskOrchestrationService(
            TaskMapper taskMapper,
            ProjectMapper projectMapper,
            ProjectMemberMapper projectMemberMapper,
            AgentTaskSessionMapper sessionMapper,
            AgentTaskJobMapper jobMapper,
            TaskPermissionGuard taskPermissionGuard,
            AssigneeService assigneeService) {
        this.taskMapper = taskMapper;
        this.projectMapper = projectMapper;
        this.projectMemberMapper = projectMemberMapper;
        this.sessionMapper = sessionMapper;
        this.jobMapper = jobMapper;
        this.taskPermissionGuard = taskPermissionGuard;
        this.assigneeService = assigneeService;
    }

    /** 负责人显式准备上下文；此操作不创建 Job，也不启动 Pi。 */
    @Transactional(rollbackFor = Exception.class, isolation = Isolation.READ_COMMITTED)
    public AgentTaskStatusResponse prepare(Long ownerUserId, String taskKey) {
        Task task = lockTaskForOwner(taskKey, ownerUserId);
        // 任务流程状态与 Pi 会话生命周期相互独立；已完成任务仍需恢复原会话继续处理反馈。
        AgentTaskSession session = sessionMapper.selectLatestForOwner(task.getId(), ownerUserId, true);
        if (session == null) {
            session = new AgentTaskSession();
            session.setExecutionId(UUID.randomUUID().toString().replace("-", ""));
            session.setTaskId(task.getId());
            session.setTaskKey(task.getTaskKey());
            session.setProjectId(task.getProjectId());
            session.setAgentUserId(ownerUserId);
            session.setSessionId(session.getExecutionId());
            session.setStatus("waiting_input");
            sessionMapper.insert(session);
        }
        return taskStatus(session, reconcileExpiredJob(session, currentTurnJob(session.getId())));
    }

    /** 负责人提交一轮补充内容后才创建 queued Job；普通评论不会走此入口。 */
    @Transactional(rollbackFor = Exception.class, isolation = Isolation.READ_COMMITTED)
    public AgentTaskStatusResponse submitTurn(Long ownerUserId, String taskKey, String executionId,
                                              String idempotencyKey, String prompt) {
        Task task = lockTaskForOwner(taskKey, ownerUserId);
        if (prompt == null || prompt.isBlank()) {
            throw new IllegalArgumentException("本轮补充内容不能为空");
        }
        if (idempotencyKey == null || idempotencyKey.isBlank()) {
            throw new IllegalArgumentException("幂等请求键不能为空");
        }
        String normalizedPrompt = prompt.trim();
        AgentTaskSession session = lockActiveSession(task.getId(), executionId, ownerUserId);
        AgentTaskJob existing = jobMapper.selectByIdempotencyKey(executionId, idempotencyKey.trim());
        if (existing != null) {
            if (!normalizedPrompt.equals(existing.getPrompt())) {
                throw new ConflictOperationException("幂等请求键已用于另一条指令");
            }
            return taskStatus(session, existing);
        }
        // 同一任务只能存在一轮活跃执行；先收敛任一负责人会话中已经过期的 Job。
        for (AgentTaskJob active : jobMapper.selectActiveTurnsForTaskForUpdate(task.getId())) {
            AgentTaskSession activeOwnerSession = session.getId().equals(active.getSessionId())
                    ? session : sessionMapper.selectById(active.getSessionId());
            if (!"stalled".equals(reconcileExpiredJob(activeOwnerSession, active).getStatus())) {
                throw new ConflictOperationException("当前任务正在使用本地 Pi，请等待本轮完成");
            }
        }
        if (!"waiting_input".equals(session.getStatus())) {
            throw new ConflictOperationException("当前本地 Pi 正在执行，请等待本轮完成");
        }
        AgentTaskJob job = newJob(session, task, "turn");
        job.setIdempotencyKey(idempotencyKey.trim());
        job.setPrompt(normalizedPrompt);
        jobMapper.insert(job);
        return taskStatus(session, job);
    }

    @Transactional(rollbackFor = Exception.class, isolation = Isolation.READ_COMMITTED)
    public AgentJobClaimResponse claim(Long ownerUserId, String executionId) {
        LockedExecution execution = lockExecution(ownerUserId, executionId);
        AgentTaskSession session = execution.session();
        Task task = execution.task();
        // 领取查询在数据库层绑定负责人，避免某个 Bridge 先拿到其他负责人的 Job 再取消它。
        // Job 时间由 Java 统一写入，领取比较也使用同一时钟，避免数据库 UTC 与应用本地时区造成 8 小时漂移。
        AgentTaskJob job = jobMapper.selectClaimableForExecution(ownerUserId, executionId, LocalDateTime.now());
        if (job == null) {
            return null;
        }
        if (!matchesJob(job, session) || !isActiveSession(session)) {
            throw new ConflictOperationException("Agent Job 不属于当前执行会话");
        }
        Project project = projectMapper.selectById(task.getProjectId());
        if (project == null) {
            throw new ResourceNotFoundException("任务所属项目不存在");
        }
        LocalDateTime leaseUntil = LocalDateTime.now().plusMinutes(5);
        job.setStatus("leased");
        job.setAttemptCount(job.getAttemptCount() == null ? 1 : job.getAttemptCount() + 1);
        job.setLeaseUntil(leaseUntil);
        job.setStartedAt(LocalDateTime.now());
        jobMapper.updateById(job);
        // 负责人提交的 Turn prompt 是本轮唯一执行输入；准备上下文不会隐式执行任务描述。
        String prompt = job.getPrompt();
        if (prompt == null || prompt.isBlank()) {
            throw new ConflictOperationException("分配给 Pi 的任务必须填写任务描述");
        }
        prompt = prompt.trim();
        // 领取响应只携带项目身份，Bridge 根据 projectId 在本地完成仓库映射；sessionId 不承载路径语义。
        session.setStatus("running");
        sessionMapper.updateById(session);
        return new AgentJobClaimResponse(job.getId(), session.getExecutionId(), session.getId(), session.getSessionId(),
                project.getId(), project.getName(), task.getTaskKey(), task.getTitle(), task.getDescription(),
                job.getSourceType(), job.getSourceCommentId(), prompt, leaseUntil);
    }

    public List<AgentProjectResponse> listEnabledProjects(Long agentUserId, String executionId) {
        requireAssignedSession(agentUserId, executionId);
        List<Long> projectIds = projectMemberMapper.selectList(new LambdaQueryWrapper<ProjectMember>()
                .eq(ProjectMember::getUserId, agentUserId)
                .orderByAsc(ProjectMember::getProjectId))
                .stream().map(ProjectMember::getProjectId).distinct().toList();
        return projectMapper.selectBatchIds(projectIds).stream()
                .filter(project -> project.getKind() == Project.Kind.STANDARD && project.getArchivedAt() == null)
                .sorted(java.util.Comparator.comparing(Project::getName).thenComparing(Project::getId))
                .map(project -> new AgentProjectResponse(project.getId(), project.getName()))
                .toList();
    }

    @Transactional(rollbackFor = Exception.class, isolation = Isolation.READ_COMMITTED)
    public void heartbeat(Long ownerUserId, Long jobId, String executionId) {
        AgentTaskJob job = lockRunningJob(ownerUserId, jobId, executionId).job();
        job.setStatus("running");
        job.setLeaseUntil(LocalDateTime.now().plusMinutes(5));
        jobMapper.updateById(job);
    }

    @Transactional(rollbackFor = Exception.class, isolation = Isolation.READ_COMMITTED)
    public void succeed(Long ownerUserId, Long jobId, String executionId, String result,
                        TaskCommentWriter commentWriter) {
        LockedJob execution = lockRunningJob(ownerUserId, jobId, executionId);
        AgentTaskJob job = execution.job();
        job.setStatus("succeeded");
        job.setLeaseUntil(null);
        job.setFinishedAt(LocalDateTime.now());
        jobMapper.updateById(job);
        if (result != null && !result.isBlank()) {
            commentWriter.write(job.getTaskKey(), ownerUserId, result.trim());
        }
        execution.session().setStatus("waiting_input");
        sessionMapper.updateById(execution.session());
    }

    @Transactional(rollbackFor = Exception.class, isolation = Isolation.READ_COMMITTED)
    public void fail(Long ownerUserId, Long jobId, String executionId, String errorMessage,
                     TaskCommentWriter commentWriter) {
        LockedJob execution = lockRunningJob(ownerUserId, jobId, executionId);
        AgentTaskJob job = execution.job();
        job.setStatus("failed");
        job.setLeaseUntil(null);
        job.setErrorMessage(errorMessage == null ? "Pi 执行失败" : errorMessage.trim());
        job.setFinishedAt(LocalDateTime.now());
        jobMapper.updateById(job);
        commentWriter.write(job.getTaskKey(), ownerUserId, "本地 Pi 执行失败：" + job.getErrorMessage());
        execution.session().setStatus("waiting_input");
        sessionMapper.updateById(execution.session());
    }

    @Transactional(rollbackFor = Exception.class, isolation = Isolation.READ_COMMITTED)
    public void cancel(Long agentUserId, String executionId) {
        cancelSession(lockExecution(agentUserId, executionId).session());
    }

    /** 人类用户先通过任务权限校验，再复用同一会话取消逻辑。 */
    @Transactional(rollbackFor = Exception.class, isolation = Isolation.READ_COMMITTED)
    public void cancelTask(Long userId, String taskKey, String executionId) {
        Task task = lockTaskForOwner(taskKey, userId);
        if (executionId == null || executionId.isBlank()) {
            throw new IllegalArgumentException("executionId 不能为空");
        }
        AgentTaskSession session = sessionMapper.selectLatestForOwner(task.getId(), userId, true);
        if (session == null) {
            throw new ConflictOperationException("当前任务没有可取消的执行");
        }
        if (!executionId.equals(session.getExecutionId())) {
            throw new ConflictOperationException("执行会话已变化，请刷新后重试");
        }
        cancelSession(session);
    }

    public AgentSessionResponse getSession(Long agentUserId, String executionId) {
        AgentTaskSession session = requireAssignedSession(agentUserId, executionId);
        return new AgentSessionResponse(session.getExecutionId(), session.getTaskKey(), session.getStatus(),
                session.getSessionId(),
                session.getCreatedAt(), session.getUpdatedAt(), session.getCompletedAt());
    }

    @Transactional(rollbackFor = Exception.class, isolation = Isolation.READ_COMMITTED)
    public void updateSessionState(Long agentUserId, String executionId, AgentSessionStateRequest request) {
        AgentTaskSession session = lockExecution(agentUserId, executionId).session();
        // sessionId 只作为不透明的会话身份保存；本地 session 文件路径始终由 Bridge 自己管理。
        if (request.getSessionId() == null || request.getSessionId().isBlank()) {
            throw new IllegalArgumentException("Pi sessionId 不能为空");
        }
        session.setSessionId(request.getSessionId());
        sessionMapper.updateById(session);
    }

    @Transactional(rollbackFor = Exception.class, isolation = Isolation.READ_COMMITTED)
    public AgentTaskStatusResponse getTaskStatus(String taskKey, Long userId) {
        Task task = lockTaskForOwner(taskKey, userId);
        AgentTaskSession session = sessionMapper.selectLatestForOwner(task.getId(), userId, true);
        if (session == null) {
            session = sessionMapper.selectLatestForOwner(task.getId(), userId, false);
        }
        if (session == null) return new AgentTaskStatusResponse(null, null, null, null, null, null, null, false);
        AgentTaskJob job = reconcileExpiredJob(session, currentTurnJob(session.getId()));
        return new AgentTaskStatusResponse(session.getExecutionId(), job == null ? null : job.getId(), session.getStatus(),
                job == null ? null : job.getStatus(), job == null ? null : job.getSourceType(),
                job == null ? null : job.getErrorMessage(), session.getUpdatedAt(), jobMapper.existsTurn(session.getId()));
    }

    /** Bridge 专用状态查询允许读取 canceled 终态，但仍必须校验 Agent、Job、会话和任务归属。 */
    public AgentTaskStatusResponse getAgentJobStatus(Long agentUserId, Long jobId, String executionId) {
        AgentTaskSession session = requireAssignedSession(agentUserId, executionId);
        AgentTaskJob job = jobMapper.selectById(jobId);
        if (!matchesJob(job, session)) {
            throw new ConflictOperationException("Agent Job 不属于当前执行会话");
        }
        return new AgentTaskStatusResponse(session.getExecutionId(), job.getId(), session.getStatus(), job.getStatus(),
                job.getSourceType(), job.getErrorMessage(), session.getUpdatedAt(), jobMapper.existsTurn(session.getId()));
    }

    private AgentTaskJob newJob(AgentTaskSession session, Task task, String sourceType) {
        AgentTaskJob job = new AgentTaskJob();
        job.setSessionId(session.getId());
        job.setExecutionId(session.getExecutionId());
        job.setTaskId(task.getId());
        job.setTaskKey(task.getTaskKey());
        job.setSourceType(sourceType);
        job.setStatus("queued");
        job.setAttemptCount(0);
        job.setNextRunAt(LocalDateTime.now());
        return job;
    }

    AgentTaskSession requireTaskSession(String taskKey, Long userId, String executionId) {
        Task task = taskPermissionGuard.requireTaskAccessByKey(taskKey, userId);
        AgentTaskSession session = requireAssignedSession(userId, executionId);
        if (!task.getId().equals(session.getTaskId())) {
            throw new ConflictOperationException("执行会话已变化，请重新打开面板");
        }
        return session;
    }

    AgentTaskSession requireAssignedSession(Long ownerUserId, String executionId) {
        AgentTaskSession session = sessionMapper.selectAssignedSession(executionId, ownerUserId);
        if (session == null) {
            throw new ResourceNotFoundException("执行会话不存在");
        }
        return session;
    }

    private Task lockTaskForOwner(String taskKey, Long ownerUserId) {
        Task allowedTask = taskPermissionGuard.requireTaskAccessByKey(taskKey, ownerUserId);
        return lockTaskForOwner(allowedTask.getId(), allowedTask.getProjectId(), allowedTask.getTaskKey(), ownerUserId);
    }

    // 与跨项目移动一致，先锁项目再锁任务，禁止沿移动前的编号启动自动化。
    private Task lockTaskForOwner(Long taskId, Long projectId, String taskKey, Long ownerUserId) {
        Project project = projectMapper.selectByIdForUpdate(projectId);
        if (project == null) throw new ResourceNotFoundException("任务所属项目不存在");
        ProjectAccessGuard.requireActive(project);
        ProjectAccessGuard.requireStandard(project);
        Task task = taskMapper.selectByIdForUpdate(taskId);
        if (task == null) {
            throw new ResourceNotFoundException("任务不存在");
        }
        if (!projectId.equals(task.getProjectId()) || !taskKey.equals(task.getTaskKey())) {
            throw new ConflictOperationException("任务归属已变化，请刷新后重试");
        }
        requireOwner(task, ownerUserId);
        return task;
    }

    private LockedExecution lockExecution(Long ownerUserId, String executionId) {
        if (executionId == null || executionId.isBlank()) {
            throw new IllegalArgumentException("executionId 不能为空");
        }
        AgentTaskSession locator = requireAssignedSession(ownerUserId, executionId);
        Task task = lockTaskForOwner(locator.getTaskId(), locator.getProjectId(), locator.getTaskKey(), ownerUserId);
        AgentTaskSession current = sessionMapper.selectByIdForUpdate(locator.getId());
        if (current == null) {
            throw new ResourceNotFoundException("执行会话不存在");
        }
        return new LockedExecution(task, current);
    }

    void cancelUnassignedQueuedJobs(Long taskId) {
        // 已领取的 Job 仍占据租约，直到确认结束或租约过期；新负责人此间不能开始下一轮。
        jobMapper.cancelQueuedForUnassignedOwners(taskId, LocalDateTime.now());
    }

    private void requireOwner(Task task, Long ownerUserId) {
        if (ownerUserId == null || !assigneeService.isAssignedToUser(task.getId(), ownerUserId)) {
            throw new ConflictOperationException("只有任务负责人可以安排本地 Pi");
        }
    }

    private AgentTaskSession lockActiveSession(Long taskId, String executionId, Long ownerUserId) {
        if (executionId == null || executionId.isBlank()) {
            throw new IllegalArgumentException("executionId 不能为空");
        }
        AgentTaskSession session = sessionMapper.selectActiveForUpdate(taskId, executionId, ownerUserId);
        if (session == null) {
            throw new ConflictOperationException("执行上下文不存在或已结束，请重新准备本地 Pi");
        }
        return session;
    }

    private AgentTaskJob currentTurnJob(Long sessionId) {
        return jobMapper.selectOne(new LambdaQueryWrapper<AgentTaskJob>()
                .eq(AgentTaskJob::getSessionId, sessionId)
                .eq(AgentTaskJob::getSourceType, "turn")
                .in(AgentTaskJob::getStatus, "queued", "leased", "running", "stalled")
                .orderByDesc(AgentTaskJob::getCreatedAt, AgentTaskJob::getId)
                .last("LIMIT 1 FOR UPDATE"));
    }

    private AgentTaskJob reconcileExpiredJob(AgentTaskSession session, AgentTaskJob job) {
        LocalDateTime now = LocalDateTime.now();
        if (job == null || job.getLeaseUntil() == null || job.getLeaseUntil().isAfter(now)
                || !List.of("queued", "leased", "running").contains(job.getStatus())) {
            return job;
        }
        // 租约过期是 Bridge 已失去执行能力的确定信号；持久化 stalled 让前端和下一轮提交都能看到同一终态。
        job.setStatus("stalled");
        job.setLeaseUntil(null);
        job.setFinishedAt(now);
        job.setErrorMessage(STALLED_JOB_ERROR);
        jobMapper.updateById(job);
        session.setStatus("waiting_input");
        sessionMapper.updateById(session);
        return job;
    }

    private AgentTaskStatusResponse taskStatus(AgentTaskSession session, AgentTaskJob job) {
        return new AgentTaskStatusResponse(session.getExecutionId(), job == null ? null : job.getId(),
                session.getStatus(), job == null ? null : job.getStatus(),
                job == null ? null : job.getSourceType(), job == null ? null : job.getErrorMessage(),
                session.getUpdatedAt(), jobMapper.existsTurn(session.getId()));
    }

    private void cancelSession(AgentTaskSession session) {
        // 终止的是当前 Job，不是整个任务执行上下文；负责人可以在同一 Context 中重新提交下一轮。
        session.setStatus("waiting_input");
        session.setCompletedAt(null);
        sessionMapper.updateById(session);
        jobMapper.update(null, new UpdateWrapper<AgentTaskJob>()
                .eq("session_id", session.getId())
                .in("status", "queued", "leased", "running")
                .set("status", "canceled")
                .set("finished_at", LocalDateTime.now()));
    }

    private LockedJob lockRunningJob(Long ownerUserId, Long jobId, String executionId) {
        AgentTaskSession session = lockExecution(ownerUserId, executionId).session();
        AgentTaskJob job = jobMapper.selectSessionJobForUpdate(jobId, session.getId());
        // 取消和过期回收是终态，不允许迟到的 heartbeat、runtime 或结果恢复旧 Job。
        if (!matchesJob(job, session) || !isActiveSession(session) || !isLeasedJob(job)
                || job.getLeaseUntil() == null || !job.getLeaseUntil().isAfter(LocalDateTime.now())) {
            throw new ConflictOperationException("Agent Job 已过期或不属于当前执行会话");
        }
        return new LockedJob(job, session);
    }

    private static boolean isActiveSession(AgentTaskSession session) {
        return "waiting_input".equals(session.getStatus()) || "running".equals(session.getStatus());
    }

    private static boolean isLeasedJob(AgentTaskJob job) {
        return "leased".equals(job.getStatus()) || "running".equals(job.getStatus());
    }

    private static boolean matchesJob(AgentTaskJob job, AgentTaskSession session) {
        return job != null && session.getId().equals(job.getSessionId())
                && session.getTaskId().equals(job.getTaskId()) && session.getExecutionId().equals(job.getExecutionId());
    }

    private record LockedExecution(Task task, AgentTaskSession session) {}
    private record LockedJob(AgentTaskJob job, AgentTaskSession session) {}

    @FunctionalInterface
    public interface TaskCommentWriter {
        void write(String taskKey, Long authorId, String body);
    }
}
