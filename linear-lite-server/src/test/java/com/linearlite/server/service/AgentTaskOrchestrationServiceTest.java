package com.linearlite.server.service;

import com.linearlite.server.dto.AgentJobClaimResponse;
import com.linearlite.server.dto.AgentSessionStateRequest;
import com.linearlite.server.dto.AgentTaskStatusResponse;
import com.linearlite.server.entity.AgentTaskJob;
import com.linearlite.server.entity.AgentTaskSession;
import com.linearlite.server.entity.Project;
import com.linearlite.server.entity.Task;
import com.linearlite.server.exception.ConflictOperationException;
import com.linearlite.server.exception.ResourceNotFoundException;
import com.linearlite.server.mapper.AgentTaskJobMapper;
import com.linearlite.server.mapper.AgentTaskSessionMapper;
import com.linearlite.server.mapper.ProjectMapper;
import com.linearlite.server.mapper.ProjectMemberMapper;
import com.linearlite.server.mapper.TaskMapper;
import org.junit.jupiter.api.Test;

import java.time.LocalDateTime;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class AgentTaskOrchestrationServiceTest {
    private final TaskMapper taskMapper = mock(TaskMapper.class);
    private final ProjectMapper projectMapper = mock(ProjectMapper.class);
    private final ProjectMemberMapper projectMemberMapper = mock(ProjectMemberMapper.class);
    private final AgentTaskSessionMapper sessionMapper = mock(AgentTaskSessionMapper.class);
    private final AgentTaskJobMapper jobMapper = mock(AgentTaskJobMapper.class);
    private final TaskPermissionGuard taskPermissionGuard = mock(TaskPermissionGuard.class);
    private final AssigneeService assigneeService = mock(AssigneeService.class);
    private final AgentTaskOrchestrationService service = new AgentTaskOrchestrationService(
            taskMapper, projectMapper, projectMemberMapper, sessionMapper, jobMapper, taskPermissionGuard, assigneeService);

    @Test
    void blocksAutomationWhenTaskMovedOrProjectArchivedBeforeTaskLock() {
        Task old = new Task();
        old.setId(10L);
        old.setTaskKey("ENG-10");
        old.setProjectId(6L);
        Task moved = new Task();
        moved.setId(10L);
        moved.setTaskKey("OPS-22");
        moved.setProjectId(8L);
        Project source = new Project();
        when(taskPermissionGuard.requireTaskAccessByKey("ENG-10", 7L)).thenReturn(old);
        when(projectMapper.selectByIdForUpdate(6L)).thenReturn(source);
        when(taskMapper.selectByIdForUpdate(10L)).thenReturn(moved);
        assertThrows(ConflictOperationException.class, () -> service.prepare(7L, "ENG-10"));
        source.setArchivedAt(LocalDateTime.now());
        assertThrows(ConflictOperationException.class, () -> service.prepare(7L, "ENG-10"));
        verifyNoInteractions(sessionMapper, jobMapper, assigneeService);
    }

    @Test
    void preparesCompletedTaskByResumingItsExistingPiSession() {
        Task task = new Task();
        task.setId(10L);
        task.setTaskKey("LINEAR-LITE-101");
        task.setProjectId(6L);
        when(assigneeService.isAssignedToUser(10L, 7L)).thenReturn(true);
        task.setStatus("done");
        when(taskPermissionGuard.requireTaskAccessByKey("LINEAR-LITE-101", 7L)).thenReturn(task);
        when(projectMapper.selectByIdForUpdate(6L)).thenReturn(new Project());
        when(taskMapper.selectByIdForUpdate(10L)).thenReturn(task);

        AgentTaskSession session = new AgentTaskSession();
        session.setId(20L);
        session.setExecutionId("exec-existing");
        session.setStatus("waiting_input");
        session.setAgentUserId(7L);
        when(sessionMapper.selectLatestForOwner(10L, 7L, true)).thenReturn(session);
        when(jobMapper.selectOne(any())).thenReturn(null);
        when(jobMapper.existsTurn(20L)).thenReturn(true);

        AgentTaskStatusResponse status = service.prepare(7L, "LINEAR-LITE-101");

        assertEquals("exec-existing", status.executionId());
        assertEquals("waiting_input", status.sessionStatus());
        assertEquals(true, status.hasSubmittedTurn());
        assertEquals("done", task.getStatus());
        verify(sessionMapper, never()).insert(any());
    }

    @Test
    void marksANewExecutionAsHavingNoSubmittedTurn() {
        Task task = new Task();
        task.setId(10L);
        task.setTaskKey("LINEAR-LITE-101");
        task.setProjectId(6L);
        when(assigneeService.isAssignedToUser(10L, 7L)).thenReturn(true);
        when(taskPermissionGuard.requireTaskAccessByKey("LINEAR-LITE-101", 7L)).thenReturn(task);
        when(projectMapper.selectByIdForUpdate(6L)).thenReturn(new Project());
        when(taskMapper.selectByIdForUpdate(10L)).thenReturn(task);
        when(sessionMapper.selectLatestForOwner(10L, 7L, true)).thenReturn(null);

        AgentTaskStatusResponse status = service.prepare(7L, "LINEAR-LITE-101");

        assertEquals(false, status.hasSubmittedTurn());
        verify(sessionMapper).insert(any(AgentTaskSession.class));
    }

    @Test
    void submitsAnotherTurnForCompletedTaskWithoutChangingTaskStatus() {
        Task task = new Task();
        task.setId(10L);
        task.setTaskKey("LINEAR-LITE-101");
        task.setProjectId(6L);
        when(assigneeService.isAssignedToUser(10L, 7L)).thenReturn(true);
        task.setStatus("done");
        when(taskPermissionGuard.requireTaskAccessByKey("LINEAR-LITE-101", 7L)).thenReturn(task);
        when(projectMapper.selectByIdForUpdate(6L)).thenReturn(new Project());
        when(taskMapper.selectByIdForUpdate(10L)).thenReturn(task);

        AgentTaskSession session = new AgentTaskSession();
        session.setId(20L);
        session.setExecutionId("exec-existing");
        session.setStatus("waiting_input");
        session.setAgentUserId(7L);
        when(sessionMapper.selectActiveForUpdate(10L, "exec-existing", 7L)).thenReturn(session);
        when(jobMapper.selectActiveTurnsForTaskForUpdate(10L)).thenReturn(List.of());

        AgentTaskStatusResponse status = service.submitTurn(
                7L, "LINEAR-LITE-101", "exec-existing", "request-1", "继续修复验收反馈");

        assertEquals("exec-existing", status.executionId());
        assertEquals("queued", status.jobStatus());
        assertEquals("done", task.getStatus());
        verify(jobMapper).insert(any(AgentTaskJob.class));
        verify(taskMapper).selectByIdForUpdate(10L);
    }

    @Test
    void reusesExistingJobWhenTheSameTurnRequestIsRetried() {
        Task task = new Task();
        task.setId(10L);
        task.setTaskKey("LINEAR-LITE-101");
        task.setProjectId(6L);
        when(assigneeService.isAssignedToUser(10L, 7L)).thenReturn(true);
        when(taskPermissionGuard.requireTaskAccessByKey("LINEAR-LITE-101", 7L)).thenReturn(task);
        when(projectMapper.selectByIdForUpdate(6L)).thenReturn(new Project());
        when(taskMapper.selectByIdForUpdate(10L)).thenReturn(task);

        AgentTaskSession session = new AgentTaskSession();
        session.setId(20L);
        session.setExecutionId("exec-existing");
        session.setStatus("waiting_input");
        session.setAgentUserId(7L);
        when(sessionMapper.selectActiveForUpdate(10L, "exec-existing", 7L)).thenReturn(session);

        AgentTaskJob existing = new AgentTaskJob();
        existing.setId(31L);
        existing.setExecutionId("exec-existing");
        existing.setIdempotencyKey("request-1");
        existing.setPrompt("继续修复验收反馈");
        existing.setStatus("queued");
        when(jobMapper.selectByIdempotencyKey("exec-existing", "request-1")).thenReturn(existing);

        AgentTaskStatusResponse status = service.submitTurn(
                7L, "LINEAR-LITE-101", "exec-existing", "request-1", "继续修复验收反馈");

        assertEquals(31L, status.jobId());
        assertEquals("queued", status.jobStatus());
        verify(jobMapper, never()).insert(any(AgentTaskJob.class));
    }

    @Test
    void cancelsOnlyTaskTheHumanUserCanAccess() {
        Task task = new Task();
        task.setId(10L);
        task.setProjectId(6L);
        task.setTaskKey("LINEAR-LITE-84");
        when(assigneeService.isAssignedToUser(10L, 7L)).thenReturn(true);
        when(taskPermissionGuard.requireTaskAccessByKey("LINEAR-LITE-84", 7L)).thenReturn(task);
        when(projectMapper.selectByIdForUpdate(6L)).thenReturn(new Project());
        when(taskMapper.selectByIdForUpdate(10L)).thenReturn(task);
        AgentTaskSession session = new AgentTaskSession();
        session.setId(20L);
        session.setTaskId(10L);
        session.setStatus("running");
        session.setExecutionId("exec-1");
        when(sessionMapper.selectLatestForOwner(10L, 7L, true)).thenReturn(session);

        service.cancelTask(7L, "LINEAR-LITE-84", "exec-1");

        verify(taskPermissionGuard).requireTaskAccessByKey("LINEAR-LITE-84", 7L);
        verify(sessionMapper).updateById(session);
        verify(jobMapper).update(isNull(), any());
    }

    @Test
    void refusesCancellationBeforeLookingUpSessionWhenTaskIsNotAccessible() {
        when(taskPermissionGuard.requireTaskAccessByKey("LINEAR-LITE-84", 8L))
                .thenThrow(new ConflictOperationException("无权访问任务"));

        assertThrows(ConflictOperationException.class,
                () -> service.cancelTask(8L, "LINEAR-LITE-84", "exec-1"));

        verifyNoInteractions(sessionMapper, jobMapper);
    }

    @Test
    void refusesOldExecutionIdWithoutChangingTheCurrentSession() {
        Task task = new Task();
        task.setId(10L);
        task.setProjectId(6L);
        task.setTaskKey("LINEAR-LITE-84");
        when(assigneeService.isAssignedToUser(10L, 7L)).thenReturn(true);
        when(taskPermissionGuard.requireTaskAccessByKey("LINEAR-LITE-84", 7L)).thenReturn(task);
        when(projectMapper.selectByIdForUpdate(6L)).thenReturn(new Project());
        when(taskMapper.selectByIdForUpdate(10L)).thenReturn(task);
        AgentTaskSession session = new AgentTaskSession();
        session.setId(20L);
        session.setTaskId(10L);
        session.setStatus("running");
        session.setExecutionId("exec-new");
        when(sessionMapper.selectLatestForOwner(10L, 7L, true)).thenReturn(session);

        assertThrows(ConflictOperationException.class,
                () -> service.cancelTask(7L, "LINEAR-LITE-84", "exec-old"));

        verifyNoInteractions(jobMapper);
    }

    @Test
    void claimsTaskWithProjectIdentityAndOpaqueSessionId() {
        AgentTaskJob job = new AgentTaskJob();
        job.setId(9L);
        job.setSessionId(20L);
        job.setExecutionId("exec-1");
        job.setTaskId(10L);
        job.setSourceType("turn");
        job.setPrompt("查询广州明天的天气");
        job.setStatus("queued");
        job.setAttemptCount(0);
        job.setNextRunAt(LocalDateTime.now().minusMinutes(1));

        AgentTaskSession session = new AgentTaskSession();
        session.setId(20L);
        session.setExecutionId("exec-1");
        session.setAgentUserId(7L);
        session.setStatus("running");
        session.setTaskId(10L);
        session.setTaskKey("LINEAR-LITE-84");
        session.setProjectId(30L);
        session.setSessionId("pi-session-opaque");

        Task task = new Task();
        task.setId(10L);
        task.setTaskKey("LINEAR-LITE-84");
        task.setProjectId(30L);
        task.setTitle("按项目身份领取任务");
        task.setDescription("查询广州明天的天气");
        when(assigneeService.isAssignedToUser(10L, 7L)).thenReturn(true);

        Project project = new Project();
        project.setId(30L);
        project.setName("Linear Lite");

        when(sessionMapper.selectAssignedSession("exec-1", 7L)).thenReturn(session);
        when(jobMapper.selectClaimableForExecution(eq(7L), eq("exec-1"), any(LocalDateTime.class))).thenReturn(job);
        when(sessionMapper.selectByIdForUpdate(20L)).thenReturn(session);
        when(projectMapper.selectByIdForUpdate(30L)).thenReturn(new Project());
        when(taskMapper.selectByIdForUpdate(10L)).thenReturn(task);
        when(projectMapper.selectById(30L)).thenReturn(project);

        AgentJobClaimResponse response = service.claim(7L, "exec-1");

        assertEquals(20L, response.sessionId());
        assertEquals("pi-session-opaque", response.piSessionId());
        assertEquals(30L, response.projectId());
        assertEquals("Linear Lite", response.projectName());
        assertEquals("查询广州明天的天气", response.prompt());
        verify(jobMapper).updateById(job);
    }

    @Test
    void taskStatusIgnoresLegacyNonTurnJobsWhenTheSessionIsIdle() {
        Task task = new Task();
        task.setId(10L);
        task.setProjectId(6L);
        task.setTaskKey("LINEAR-LITE-96");
        when(assigneeService.isAssignedToUser(10L, 7L)).thenReturn(true);
        when(taskPermissionGuard.requireTaskAccessByKey("LINEAR-LITE-96", 7L)).thenReturn(task);
        when(projectMapper.selectByIdForUpdate(6L)).thenReturn(new Project());
        when(taskMapper.selectByIdForUpdate(10L)).thenReturn(task);
        AgentTaskSession session = new AgentTaskSession();
        session.setId(20L);
        session.setTaskId(10L);
        session.setExecutionId("exec-1");
        session.setStatus("running");
        when(sessionMapper.selectLatestForOwner(10L, 7L, true)).thenReturn(session);
        when(jobMapper.selectOne(any())).thenReturn(null);

        AgentTaskStatusResponse status = service.getTaskStatus("LINEAR-LITE-96", 7L);

        assertEquals("exec-1", status.executionId());
        assertEquals(null, status.jobId());
        assertEquals(null, status.sourceType());
        assertEquals(null, status.jobStatus());
    }

    @Test
    void convertsExpiredRunningJobIntoVisibleStalledState() {
        Task task = new Task();
        task.setId(10L);
        task.setProjectId(6L);
        task.setTaskKey("LINEAR-LITE-1026");
        when(assigneeService.isAssignedToUser(10L, 7L)).thenReturn(true);
        when(taskPermissionGuard.requireTaskAccessByKey("LINEAR-LITE-1026", 7L)).thenReturn(task);
        when(projectMapper.selectByIdForUpdate(6L)).thenReturn(new Project());
        when(taskMapper.selectByIdForUpdate(10L)).thenReturn(task);

        AgentTaskSession session = new AgentTaskSession();
        session.setId(20L);
        session.setTaskId(10L);
        session.setExecutionId("exec-stalled");
        session.setStatus("running");
        when(sessionMapper.selectLatestForOwner(10L, 7L, true)).thenReturn(session);

        AgentTaskJob job = new AgentTaskJob();
        job.setId(43L);
        job.setSessionId(20L);
        job.setStatus("running");
        job.setSourceType("turn");
        job.setLeaseUntil(LocalDateTime.now().minusMinutes(1));
        when(jobMapper.selectOne(any())).thenReturn(job);

        AgentTaskStatusResponse status = service.getTaskStatus("LINEAR-LITE-1026", 7L);

        assertEquals(43L, status.jobId());
        assertEquals("stalled", status.jobStatus());
        assertEquals("waiting_input", status.sessionStatus());
        assertEquals("本地 Pi 执行连接已中断，Bridge 租约已过期，请重新连接后重试", status.errorMessage());
        verify(jobMapper).updateById(job);
        verify(sessionMapper).updateById(session);
    }

    @Test
    void eachTaskAssigneeReadsTheirOwnSessionAndCannotCancelAnotherAssigneesSession() {
        Task task = new Task();
        task.setId(10L);
        task.setProjectId(6L);
        task.setTaskKey("ENG-10");
        when(taskPermissionGuard.requireTaskAccessByKey("ENG-10", 7L)).thenReturn(task);
        when(taskPermissionGuard.requireTaskAccessByKey("ENG-10", 8L)).thenReturn(task);
        when(projectMapper.selectByIdForUpdate(6L)).thenReturn(new Project());
        when(taskMapper.selectByIdForUpdate(10L)).thenReturn(task);
        when(assigneeService.isAssignedToUser(10L, 7L)).thenReturn(true);
        when(assigneeService.isAssignedToUser(10L, 8L)).thenReturn(true);
        AgentTaskSession alice = new AgentTaskSession();
        alice.setId(20L);
        alice.setAgentUserId(7L);
        alice.setExecutionId("alice-session");
        alice.setStatus("waiting_input");
        AgentTaskSession bob = new AgentTaskSession();
        bob.setId(21L);
        bob.setAgentUserId(8L);
        bob.setExecutionId("bob-session");
        bob.setStatus("canceled");
        when(sessionMapper.selectLatestForOwner(10L, 7L, true)).thenReturn(alice);
        when(sessionMapper.selectLatestForOwner(10L, 8L, false)).thenReturn(bob);

        assertEquals("alice-session", service.getTaskStatus("ENG-10", 7L).executionId());
        assertEquals("bob-session", service.getTaskStatus("ENG-10", 8L).executionId());
        assertThrows(ConflictOperationException.class, () -> service.cancelTask(8L, "ENG-10", "alice-session"));
        verify(sessionMapper, never()).updateById(any());
    }

    @Test
    void removedAssigneeCannotSubmitOrReadTaskPiStatus() {
        Task task = new Task();
        task.setId(10L);
        task.setProjectId(6L);
        task.setTaskKey("ENG-10");
        when(taskPermissionGuard.requireTaskAccessByKey("ENG-10", 7L)).thenReturn(task);
        when(projectMapper.selectByIdForUpdate(6L)).thenReturn(new Project());
        when(taskMapper.selectByIdForUpdate(10L)).thenReturn(task);

        assertThrows(ConflictOperationException.class, () -> service.getTaskStatus("ENG-10", 7L));
        assertThrows(ConflictOperationException.class,
                () -> service.submitTurn(7L, "ENG-10", "exec-removed", "turn-1", "继续处理"));
        verifyNoInteractions(sessionMapper, jobMapper);
    }

    @Test
    void secondAssigneeCannotSubmitUntilFirstAssigneeTurnHasEndedOrLeaseHasExpired() {
        Task task = new Task();
        task.setId(10L);
        task.setProjectId(6L);
        task.setTaskKey("ENG-10");
        when(taskPermissionGuard.requireTaskAccessByKey("ENG-10", 8L)).thenReturn(task);
        when(projectMapper.selectByIdForUpdate(6L)).thenReturn(new Project());
        when(taskMapper.selectByIdForUpdate(10L)).thenReturn(task);
        when(assigneeService.isAssignedToUser(10L, 8L)).thenReturn(true);
        var firstSession = new AgentTaskSession();
        firstSession.setId(20L);
        firstSession.setStatus("running");
        var secondSession = new AgentTaskSession();
        secondSession.setId(21L);
        secondSession.setExecutionId("exec-second");
        secondSession.setStatus("waiting_input");
        when(sessionMapper.selectById(20L)).thenReturn(firstSession);
        when(sessionMapper.selectActiveForUpdate(10L, "exec-second", 8L)).thenReturn(secondSession);

        var firstJob = new AgentTaskJob();
        firstJob.setSessionId(20L);
        firstJob.setStatus("running");
        firstJob.setLeaseUntil(LocalDateTime.now().plusMinutes(1));
        when(jobMapper.selectActiveTurnsForTaskForUpdate(10L)).thenReturn(List.of(firstJob));

        assertThrows(ConflictOperationException.class,
                () -> service.submitTurn(8L, "ENG-10", "exec-second", "second-turn", "继续处理"));
        verify(jobMapper, never()).insert(any(AgentTaskJob.class));

        firstJob.setLeaseUntil(LocalDateTime.now().minusMinutes(1));
        AgentTaskStatusResponse next = service.submitTurn(8L, "ENG-10", "exec-second", "second-turn", "继续处理");

        assertEquals("stalled", firstJob.getStatus());
        assertEquals("waiting_input", firstSession.getStatus());
        assertEquals("queued", next.jobStatus());
        verify(jobMapper).updateById(firstJob);
        verify(jobMapper).insert(any(AgentTaskJob.class));
    }

    @Test
    void removedAssigneeCannotUseOldExecutionIdThroughBridgeEndpoints() {
        var body = new AgentSessionStateRequest();
        body.setSessionId("local-session");
        assertThrows(ResourceNotFoundException.class, () -> service.getSession(7L, "old-exec"));
        assertThrows(ResourceNotFoundException.class, () -> service.updateSessionState(7L, "old-exec", body));
        assertThrows(ResourceNotFoundException.class, () -> service.cancel(7L, "old-exec"));
        assertThrows(ResourceNotFoundException.class, () -> service.claim(7L, "old-exec"));
        assertThrows(ResourceNotFoundException.class, () -> service.listEnabledProjects(7L, "old-exec"));
        verify(sessionMapper, never()).updateById(any());
        verifyNoInteractions(jobMapper, projectMemberMapper);
    }

    @Test
    void updatesOpaqueSessionIdWithoutAcceptingALocalPath() {
        AgentTaskSession session = new AgentTaskSession();
        session.setId(20L);
        session.setTaskId(10L);
        session.setTaskKey("LINEAR-LITE-84");
        session.setProjectId(6L);
        session.setExecutionId("exec-1");
        session.setAgentUserId(7L);
        Task task = new Task();
        task.setId(10L);
        task.setProjectId(6L);
        task.setTaskKey("LINEAR-LITE-84");
        when(assigneeService.isAssignedToUser(10L, 7L)).thenReturn(true);
        when(projectMapper.selectByIdForUpdate(6L)).thenReturn(new Project());
        when(taskMapper.selectByIdForUpdate(10L)).thenReturn(task);
        when(sessionMapper.selectAssignedSession("exec-1", 7L)).thenReturn(session);
        when(sessionMapper.selectByIdForUpdate(20L)).thenReturn(session);

        AgentSessionStateRequest request = new AgentSessionStateRequest();
        request.setSessionId("pi-session-1");

        service.updateSessionState(7L, "exec-1", request);

        assertEquals("pi-session-1", session.getSessionId());
        verify(sessionMapper).updateById(session);
    }
}
