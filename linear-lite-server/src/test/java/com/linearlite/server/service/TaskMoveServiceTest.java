package com.linearlite.server.service;

import com.linearlite.server.dto.TaskAssignee;
import com.linearlite.server.dto.TaskLabelResponse;
import com.linearlite.server.dto.TaskMoveResponse;
import com.linearlite.server.entity.Project;
import com.linearlite.server.entity.Task;
import com.linearlite.server.exception.ConflictOperationException;
import com.linearlite.server.exception.ForbiddenOperationException;
import com.linearlite.server.mapper.TaskMapper;
import com.linearlite.server.mapper.TaskMoveMapper;
import org.junit.jupiter.api.Test;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.aop.framework.ProxyFactory;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.annotation.AnnotationTransactionAttributeSource;
import org.springframework.transaction.interceptor.TransactionInterceptor;

import javax.sql.DataSource;
import java.sql.Connection;

import java.util.List;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class TaskMoveServiceTest {
    private final TaskPermissionGuard permissions = mock(TaskPermissionGuard.class);
    private final ProjectAccessGuard projects = mock(ProjectAccessGuard.class);
    private final TaskMapper tasks = mock(TaskMapper.class);
    private final TaskMoveMapper moves = mock(TaskMoveMapper.class);
    private final TaskSequenceService sequences = mock(TaskSequenceService.class);
    private final LabelService labels = mock(LabelService.class);
    private final AssigneeService assignees = mock(AssigneeService.class);
    private final TaskActivityService activities = mock(TaskActivityService.class);
    private final TaskHierarchyCompletionService hierarchy = mock(TaskHierarchyCompletionService.class);
    private final ApplicationEventPublisher events = mock(ApplicationEventPublisher.class);
    private final TaskMoveService service = new TaskMoveService(
            permissions, projects, tasks, moves, sequences, labels, assignees, activities, hierarchy, events);

    private Task task(long id, Long parentId) {
        Task task = new Task();
        task.setId(id);
        task.setTaskKey("OLD-" + id);
        task.setProjectId(8L);
        task.setParentId(parentId);
        task.setLabels(List.of());
        return task;
    }

    private Task setupTree(Project.Kind kind) {
        Task root = task(4L, 3L);
        root.setLabels(List.of(new TaskLabelResponse(44L, "工程")));
        root.setAssignees(List.of(new TaskAssignee("user:2", "本人"), new TaskAssignee("user:7", "同事"),
                new TaskAssignee("external:9", "外部")));
        Project destination = new Project();
        destination.setId(6L);
        destination.setIdentifier("NEW");
        destination.setKind(kind);
        destination.setCreatorId(2L);
        when(permissions.requireTaskAccessByKey("OLD-4", 2L)).thenReturn(root);
        when(projects.requireMovePreviewAccess(8L, 6L, 2L)).thenReturn(destination);
        when(projects.requireWritableForMove(8L, 6L, 2L)).thenReturn(destination);
        when(tasks.selectByIdForUpdate(4L)).thenReturn(root);
        when(tasks.selectById(3L)).thenReturn(task(3L, null));
        when(moves.selectChildren(List.of(4L))).thenReturn(List.of(task(5L, 4L)));
        when(moves.selectChildren(List.of(5L))).thenReturn(List.of(task(9L, 5L)));
        when(moves.selectMemberIds(6L)).thenReturn(Set.of(2L));
        when(moves.lockChildren(List.of(4L))).thenReturn(List.of(task(5L, 4L)));
        when(moves.lockChildren(List.of(5L))).thenReturn(List.of(task(9L, 5L)));
        when(moves.lockMemberIds(6L)).thenReturn(Set.of(2L));
        when(moves.countAttachments(List.of(4L, 5L, 9L))).thenReturn(3L);
        when(sequences.previewNextTaskNumber(6L, "NEW")).thenReturn(10L);
        when(sequences.reserveTaskNumbers(6L, "NEW", 3)).thenReturn(13L);
        when(moves.move(anyLong(), eq(8L), eq(6L), anyString(), anyString(), nullable(Long.class))).thenReturn(1);
        return root;
    }

    @Test
    void previewReportsAllDescendantsWithoutLocksOrNumberReservation() {
        setupTree(Project.Kind.STANDARD);
        TaskMoveResponse preview = service.preview("OLD-4", 6L, 2L);
        assertEquals(2, preview.descendantCount());
        assertEquals(3, preview.attachmentCount());
        assertEquals(List.of("同事"), preview.removedAssignees());
        assertEquals(List.of("NEW-10", "NEW-11", "NEW-12"),
                preview.tasks().stream().map(TaskMoveResponse.MovedTask::newTaskKey).toList());
        verify(sequences, never()).reserveTaskNumbers(anyLong(), anyString(), anyInt());
        verify(sequences, never()).preserveSourceNumbers(anyLong());
        verify(projects).requireMovePreviewAccess(8L, 6L, 2L);
        verifyNoMoreInteractions(projects);
        verify(tasks, never()).selectByIdForUpdate(anyLong());
        verify(moves, never()).lockChildren(anyList());
        verify(moves, never()).lockMemberIds(anyLong());
        verify(assignees, never()).registerExternal(anyLong(), anyString());
        verify(moves, never()).move(anyLong(), anyLong(), anyLong(), anyString(), anyString(), nullable(Long.class));
        verifyNoInteractions(events, labels, activities, hierarchy);
    }

    @Test
    void movesStableIdsAndRebindsLabelsAndExternalAssigneesByName() {
        setupTree(Project.Kind.STANDARD);
        when(assignees.registerExternal(6L, "外部")).thenReturn("external:27");
        TaskMoveResponse result = service.move("OLD-4", 6L, 2L);
        assertEquals(new TaskMoveResponse.MovedTask(4L, "OLD-4", "NEW-13", 6L), result.tasks().get(0));
        var order = inOrder(projects, tasks, moves, sequences);
        order.verify(projects).requireWritableForMove(8L, 6L, 2L);
        order.verify(tasks).selectByIdForUpdate(4L);
        order.verify(moves).lockChildren(List.of(4L));
        order.verify(moves).lockMemberIds(6L);
        order.verify(sequences).preserveSourceNumbers(8L);
        order.verify(sequences).reserveTaskNumbers(6L, "NEW", 3);
        verify(moves).move(4L, 8L, 6L, "OLD-4", "NEW-13", null);
        verify(moves).move(5L, 8L, 6L, "OLD-5", "NEW-14", 4L);
        verify(moves).move(9L, 8L, 6L, "OLD-9", "NEW-15", 5L);
        verify(assignees).replaceTaskAssignees(4L, List.of("external:27", "user:2"));
        verify(labels).replaceTaskLabels(eq(4L), eq(6L), argThat(items ->
                items.size() == 1 && items.get(0).getId() == null && "工程".equals(items.get(0).getName())));
        verify(moves).clearInaccessibleFavorites(List.of(4L, 5L, 9L), 6L);
        verify(hierarchy).completeEligibleParentChain(eq(3L), eq(2L), any());
        verify(activities).recordFieldChange(4L, 2L, "taskKey", "OLD-4", "NEW-13");
        for (long id : List.of(4L, 5L, 9L)) {
            verify(events).publishEvent(new ProjectContentSemanticIndexRequestedEvent(ProjectContentType.TASK, id));
        }
    }

    @Test
    void personalDestinationOnlyRetainsTheOwner() {
        setupTree(Project.Kind.PERSONAL);
        TaskMoveResponse result = service.move("OLD-4", 6L, 2L);
        assertEquals(List.of("同事", "外部"), result.removedAssignees());
        verify(assignees).replaceTaskAssignees(4L, List.of("user:2"));
        verify(assignees, never()).registerExternal(anyLong(), anyString());
    }

    @Test
    void agentBindingOnAnyDescendantBlocksBothPreviewAndCommit() {
        setupTree(Project.Kind.STANDARD);
        when(moves.hasAgentBindings(List.of(4L, 5L, 9L))).thenReturn(true);
        assertThrows(ConflictOperationException.class, () -> service.preview("OLD-4", 6L, 2L));
        assertThrows(ConflictOperationException.class, () -> service.move("OLD-4", 6L, 2L));
        verifyNoInteractions(sequences, events, labels, activities, assignees);
    }

    @Test
    void commitRechecksAccessAfterSuccessfulPreview() {
        setupTree(Project.Kind.STANDARD);
        service.preview("OLD-4", 6L, 2L);
        when(projects.requireWritableForMove(8L, 6L, 2L)).thenThrow(new ForbiddenOperationException("已离开项目"));
        assertThrows(ForbiddenOperationException.class, () -> service.move("OLD-4", 6L, 2L));
        verify(sequences, never()).reserveTaskNumbers(anyLong(), anyString(), anyInt());
        verifyNoInteractions(events, activities);
    }

    @Test
    void concurrentMoveOrMalformedTreeStopsBeforeSequenceAllocation() {
        Task root = setupTree(Project.Kind.STANDARD);
        Task moved = task(4L, null);
        moved.setProjectId(17L);
        when(tasks.selectByIdForUpdate(4L)).thenReturn(moved);
        assertThrows(ConflictOperationException.class, () -> service.move("OLD-4", 6L, 2L));
        when(tasks.selectByIdForUpdate(4L)).thenReturn(root);
        when(moves.lockChildren(List.of(9L))).thenReturn(List.of(root));
        assertThrows(ConflictOperationException.class, () -> service.move("OLD-4", 6L, 2L));
        verifyNoInteractions(sequences, events, labels, activities, assignees);
    }

    @Test
    void malformedSourceAncestorsCannotCompleteTasksOutsideTheMove() {
        setupTree(Project.Kind.STANDARD);
        when(tasks.selectById(3L)).thenReturn(task(3L, 2L));
        Task foreign = task(2L, null);
        foreign.setProjectId(17L);
        when(tasks.selectById(2L)).thenReturn(foreign);
        assertThrows(ConflictOperationException.class, () -> service.preview("OLD-4", 6L, 2L));
        assertThrows(ConflictOperationException.class, () -> service.move("OLD-4", 6L, 2L));
        when(tasks.selectById(2L)).thenReturn(task(2L, 3L));
        assertThrows(ConflictOperationException.class, () -> service.move("OLD-4", 6L, 2L));
        verifyNoInteractions(sequences, events, labels, activities, hierarchy, assignees);
    }

    @Test
    void failureAfterRootRelocationRollsBackTheWholeSpringTransaction() throws Exception {
        setupTree(Project.Kind.PERSONAL);
        DataSource source = mock(DataSource.class);
        Connection connection = mock(Connection.class);
        when(source.getConnection()).thenReturn(connection);
        when(connection.getAutoCommit()).thenReturn(true);
        when(connection.getTransactionIsolation()).thenReturn(Connection.TRANSACTION_REPEATABLE_READ);
        ProxyFactory proxy = new ProxyFactory(service);
        proxy.setProxyTargetClass(true);
        proxy.addAdvice(new TransactionInterceptor(new DataSourceTransactionManager(source),
                new AnnotationTransactionAttributeSource()));
        TaskMoveService transactional = (TaskMoveService) proxy.getProxy();
        when(moves.move(5L, 8L, 6L, "OLD-5", "NEW-14", 4L)).thenReturn(0);
        assertThrows(ConflictOperationException.class, () -> transactional.move("OLD-4", 6L, 2L));
        verify(moves).move(4L, 8L, 6L, "OLD-4", "NEW-13", null);
        verify(connection).rollback();
        verify(connection, never()).commit();
    }

    @Test
    void staleCommentAndFavoriteWritesAreRejectedAfterMove() {
        Task observed = setupTree(Project.Kind.STANDARD);
        Task moved = task(4L, null);
        moved.setProjectId(6L);
        moved.setTaskKey("NEW-13");
        when(tasks.selectByIdForUpdate(4L)).thenReturn(moved);
        when(projects.requireWritable(8L, 2L)).thenReturn(new Project());
        TaskPermissionGuard guard = new TaskPermissionGuard(tasks, projects);
        assertThrows(ConflictOperationException.class, () -> guard.lockForWrite(observed, 2L));
    }
}
