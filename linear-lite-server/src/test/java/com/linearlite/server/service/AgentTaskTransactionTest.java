package com.linearlite.server.service;

import com.linearlite.server.dto.AgentTaskStatusResponse;
import com.linearlite.server.entity.AgentTaskJob;
import com.linearlite.server.entity.AgentTaskSession;
import com.linearlite.server.entity.Task;
import com.linearlite.server.entity.Project;
import com.linearlite.server.exception.ConflictOperationException;
import com.linearlite.server.mapper.AgentTaskJobMapper;
import com.linearlite.server.mapper.AgentTaskSessionMapper;
import com.linearlite.server.mapper.ProjectMapper;
import com.linearlite.server.mapper.ProjectMemberMapper;
import com.linearlite.server.mapper.TaskMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.aop.framework.ProxyFactory;
import org.springframework.jdbc.datasource.ConnectionHolder;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.annotation.AnnotationTransactionAttributeSource;
import org.springframework.transaction.interceptor.TransactionInterceptor;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import javax.sql.DataSource;
import java.sql.Connection;
import java.time.LocalDateTime;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.concurrent.locks.ReentrantLock;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class AgentTaskTransactionTest {
    private final DataSource dataSource = mock(DataSource.class);
    private final TaskMapper tasks = mock(TaskMapper.class);
    private final AgentTaskSessionMapper sessions = mock(AgentTaskSessionMapper.class);
    private final AgentTaskJobMapper jobs = mock(AgentTaskJobMapper.class);
    private final TaskPermissionGuard permissions = mock(TaskPermissionGuard.class);
    private final AssigneeService assignees = mock(AssigneeService.class);
    private final ReentrantLock taskRow = new ReentrantLock();
    private final AtomicReference<AgentTaskJob> firstJob = new AtomicReference<>();
    private final AtomicReference<AgentTaskJob> secondJob = new AtomicReference<>();
    private final AtomicInteger lockRequests = new AtomicInteger();
    private final CountDownLatch secondLockRequested = new CountDownLatch(1);
    private AgentTaskOrchestrationService service;

    @BeforeEach
    void configureTransactionalService() throws Exception {
        when(dataSource.getConnection()).thenAnswer(invocation -> {
            Connection connection = mock(Connection.class);
            when(connection.getAutoCommit()).thenReturn(true);
            when(connection.getTransactionIsolation()).thenReturn(Connection.TRANSACTION_REPEATABLE_READ);
            return connection;
        });
        var manager = new DataSourceTransactionManager(dataSource);
        ProjectMapper projects = mock(ProjectMapper.class);
        when(projects.selectByIdForUpdate(6L)).thenReturn(new Project());
        var target = new AgentTaskOrchestrationService(tasks, projects, mock(ProjectMemberMapper.class),
                sessions, jobs, permissions, assignees);
        var proxy = new ProxyFactory(target);
        proxy.setProxyTargetClass(true);
        proxy.addAdvice(new TransactionInterceptor(manager, new AnnotationTransactionAttributeSource()));
        service = (AgentTaskOrchestrationService) proxy.getProxy();

        Task task = new Task();
        task.setId(10L);
        task.setProjectId(6L);
        task.setTaskKey("ENG-10");
        when(permissions.requireTaskAccessByKey("ENG-10", 7L)).thenReturn(task);
        when(permissions.requireTaskAccessByKey("ENG-10", 8L)).thenReturn(task);
        when(assignees.isAssignedToUser(10L, 7L)).thenReturn(true);
        when(assignees.isAssignedToUser(10L, 8L)).thenReturn(true);
        // 模拟数据库行锁的持有周期，使用 Spring JDBC 事务完成回调释放。
        when(tasks.selectByIdForUpdate(10L)).thenAnswer(invocation -> {
            assertJdbcTransaction();
            if (lockRequests.incrementAndGet() == 2) secondLockRequested.countDown();
            taskRow.lock();
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCompletion(int status) {
                    taskRow.unlock();
                }
            });
            return task;
        });
        AgentTaskSession alice = session(20L, 7L, "alice", "running");
        AgentTaskSession bob = session(21L, 8L, "bob", "waiting_input");
        when(sessions.selectAssignedSession("alice", 7L)).thenReturn(alice);
        when(sessions.selectByIdForUpdate(20L)).thenAnswer(invocation -> {
            assertLockedTransaction();
            return alice;
        });
        when(sessions.selectActiveForUpdate(10L, "bob", 8L)).thenReturn(bob);
        when(sessions.selectLatestForOwner(10L, 7L, true)).thenReturn(alice);
        when(jobs.selectSessionJobForUpdate(30L, 20L)).thenAnswer(invocation -> {
            assertLockedTransaction();
            return copy(firstJob.get());
        });
        when(jobs.selectOne(any())).thenAnswer(invocation -> {
            assertLockedTransaction();
            return copy(firstJob.get());
        });
        when(jobs.selectActiveTurnsForTaskForUpdate(10L)).thenAnswer(invocation -> {
            assertLockedTransaction();
            AgentTaskJob stored = firstJob.get();
            return List.of("running", "leased", "queued").contains(stored.getStatus()) ? List.of(copy(stored)) : List.of();
        });
        when(jobs.update(isNull(), any())).thenAnswer(invocation -> {
            assertLockedTransaction();
            AgentTaskJob canceled = copy(firstJob.get());
            canceled.setStatus("canceled");
            firstJob.set(canceled);
            return 1;
        });
        when(jobs.insert(any(AgentTaskJob.class))).thenAnswer(invocation -> {
            assertLockedTransaction();
            secondJob.set(invocation.getArgument(0));
            return 1;
        });
        firstJob.set(jobWithLease(LocalDateTime.now().plusMinutes(1)));
    }

    @Test
    void cancellationReleasesTheSlotAndLateHeartbeatCannotRestoreIt() throws Exception {
        service.cancel(7L, "alice");
        assertEquals("queued", service.submitTurn(8L, "ENG-10", "bob", "turn-2", "继续处理").jobStatus());

        assertThrows(ConflictOperationException.class, () -> service.heartbeat(7L, 30L, "alice"));

        assertEquals("canceled", firstJob.get().getStatus());
        assertEquals("queued", secondJob.get().getStatus());
        verify(jobs, org.mockito.Mockito.never()).updateById(any(AgentTaskJob.class));
    }

    @Test
    void statusWaitsForRenewalTransactionThenObservesTheRenewedLease() throws Exception {
        LocalDateTime originalLease = firstJob.get().getLeaseUntil();
        CountDownLatch renewalWriting = new CountDownLatch(1);
        CountDownLatch allowRenewal = new CountDownLatch(1);
        when(jobs.updateById(any(AgentTaskJob.class))).thenAnswer(invocation -> {
            assertLockedTransaction();
            renewalWriting.countDown();
            await(allowRenewal);
            firstJob.set(copy(invocation.getArgument(0)));
            return 1;
        });

        var pool = Executors.newFixedThreadPool(2);
        try {
            var renewal = pool.submit(() -> service.heartbeat(7L, 30L, "alice"));
            await(renewalWriting);
            var reaper = pool.submit(() -> service.getTaskStatus("ENG-10", 7L));
            await(secondLockRequested);
            allowRenewal.countDown();
            renewal.get(5, TimeUnit.SECONDS);
            AgentTaskStatusResponse status = reaper.get(5, TimeUnit.SECONDS);
            assertEquals("running", status.jobStatus());
            assertTrue(firstJob.get().getLeaseUntil().isAfter(originalLease));
            verify(jobs).updateById(any(AgentTaskJob.class));
        } finally {
            allowRenewal.countDown();
            pool.shutdownNow();
        }
    }

    @Test
    void expiredJobCannotRenewBeforeOrAfterTheStatusReadReclaimsIt() throws Exception {
        firstJob.set(jobWithLease(LocalDateTime.now().minusMinutes(1)));
        when(jobs.updateById(any(AgentTaskJob.class))).thenAnswer(invocation -> {
            assertLockedTransaction();
            firstJob.set(copy(invocation.getArgument(0)));
            return 1;
        });

        assertThrows(ConflictOperationException.class, () -> service.heartbeat(7L, 30L, "alice"));
        assertEquals("stalled", service.getTaskStatus("ENG-10", 7L).jobStatus());
        assertThrows(ConflictOperationException.class, () -> service.heartbeat(7L, 30L, "alice"));

        assertEquals("stalled", firstJob.get().getStatus());
        verify(jobs).updateById(any(AgentTaskJob.class));
    }

    private void assertJdbcTransaction() throws Exception {
        assertTrue(TransactionSynchronizationManager.isActualTransactionActive());
        var holder = (ConnectionHolder) TransactionSynchronizationManager.getResource(dataSource);
        assertNotNull(holder);
        verify(holder.getConnection()).setAutoCommit(false);
        verify(holder.getConnection()).setTransactionIsolation(Connection.TRANSACTION_READ_COMMITTED);
    }

    private void assertLockedTransaction() throws Exception {
        assertJdbcTransaction();
        assertTrue(taskRow.isHeldByCurrentThread());
    }

    private static void await(CountDownLatch latch) throws InterruptedException {
        assertTrue(latch.await(5, TimeUnit.SECONDS));
    }

    private static AgentTaskSession session(Long id, Long userId, String executionId, String status) {
        var session = new AgentTaskSession();
        session.setId(id);
        session.setTaskId(10L);
        session.setProjectId(6L);
        session.setTaskKey("ENG-10");
        session.setAgentUserId(userId);
        session.setExecutionId(executionId);
        session.setStatus(status);
        return session;
    }

    private static AgentTaskJob jobWithLease(LocalDateTime leaseUntil) {
        var job = new AgentTaskJob();
        job.setId(30L);
        job.setTaskId(10L);
        job.setSessionId(20L);
        job.setExecutionId("alice");
        job.setStatus("running");
        job.setLeaseUntil(leaseUntil);
        return job;
    }

    private static AgentTaskJob copy(AgentTaskJob source) {
        var clone = jobWithLease(source.getLeaseUntil());
        clone.setStatus(source.getStatus());
        clone.setErrorMessage(source.getErrorMessage());
        return clone;
    }
}
