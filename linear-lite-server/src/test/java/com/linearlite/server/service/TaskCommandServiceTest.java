package com.linearlite.server.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.linearlite.server.dto.TaskAssignee;
import com.linearlite.server.dto.TaskLabelItemRequest;
import com.linearlite.server.dto.UpdateTaskRequest;
import com.linearlite.server.entity.Project;
import com.linearlite.server.entity.Task;
import com.linearlite.server.entity.TaskFavorite;
import com.linearlite.server.mapper.ProjectMapper;
import com.linearlite.server.mapper.TaskFavoriteMapper;
import com.linearlite.server.mapper.TaskMapper;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.context.ApplicationEventPublisher;

import java.util.Collections;
import java.util.List;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.junit.jupiter.api.Assertions.assertThrows;

@ExtendWith(MockitoExtension.class)
class TaskCommandServiceTest {

    @Mock
    private TaskMapper taskMapper;
    @Mock
    private ProjectMapper projectMapper;
    @Mock
    private TaskFavoriteMapper taskFavoriteMapper;
    @Mock
    private TaskActivityService taskActivityService;
    @Mock
    private TaskPermissionGuard taskPermissionGuard;
    @Mock
    private TaskSequenceService taskSequenceService;
    @Mock
    private LabelService labelService;
    @Mock
    private TaskQueryService taskQueryService;
    @Mock
    private TaskStatusService taskStatusService;
    @Mock
    private TaskHierarchyCompletionService taskHierarchyCompletionService;
    @Mock
    private AssigneeService assigneeService;
    @Mock
    private AgentTaskOrchestrationService agentTaskOrchestrationService;
    @Mock
    private InAppNotificationService inAppNotificationService;
    @Mock
    private ApplicationEventPublisher eventPublisher;
    private TaskCommandService taskCommandService;

    @BeforeEach
    void setUp() {
        taskCommandService = new TaskCommandService(
                taskMapper,
                projectMapper,
                taskFavoriteMapper,
                taskActivityService,
                taskPermissionGuard,
                taskSequenceService,
                labelService,
                taskQueryService,
                taskStatusService,
                taskHierarchyCompletionService,
                assigneeService,
                agentTaskOrchestrationService,
                inAppNotificationService
        );
        taskCommandService.setEventPublisher(eventPublisher);
        org.mockito.Mockito.lenient().when(taskHierarchyCompletionService.completeEligibleAncestors(
                anyLong(), anyLong(), any())).thenReturn(List.of());
        org.mockito.Mockito.lenient().when(taskHierarchyCompletionService.completeEligibleParentChain(
                anyLong(), anyLong(), any())).thenReturn(List.of());
        org.mockito.Mockito.lenient().when(assigneeService.requireProjectAssignees(
                anyLong(), anyList(), org.mockito.ArgumentMatchers.anySet()))
                .thenAnswer(invocation -> ((List<String>) invocation.getArgument(1)).stream().distinct().sorted().toList());
    }

    @Test
    void personalTaskCannotBeCreatedOrReassignedToOtherPeople() {
        Project space = new Project();
        space.setKind(Project.Kind.PERSONAL);
        when(projectMapper.selectByIdForUpdate(1L)).thenReturn(space);
        Task existing = task(41L, "PER-41", null);
        existing.setProjectKind("PERSONAL");
        when(taskPermissionGuard.requireTaskAccessByKey("PER-41", 7L)).thenReturn(existing);
        when(taskPermissionGuard.lockForWrite(existing, 7L)).thenReturn(existing);
        for (String other : List.of("external:1", "user:3")) {
            assertThrows(IllegalArgumentException.class, () -> taskCommandService.create(
                    1L, 7L, null, "个人", null, "todo", "medium", List.of(other), null, null, null, null));
            UpdateTaskRequest request = new UpdateTaskRequest();
            request.setAssigneeKeys(List.of(other));
            assertThrows(IllegalArgumentException.class, () -> taskCommandService.update("PER-41", request, 7L));
        }
        org.mockito.Mockito.verifyNoInteractions(taskMapper, taskSequenceService, inAppNotificationService);
    }

    @Test
    void createPersistsTaskAndRecordsActivity() {
        Project project = new Project();
        project.setId(1L);
        project.setIdentifier("ENG");
        when(projectMapper.selectByIdForUpdate(1L)).thenReturn(project);
        when(taskSequenceService.reserveTaskNumbers(1L, "ENG", 1)).thenReturn(9L);
        doAnswer(invocation -> {
            Task task = invocation.getArgument(0);
            task.setId(99L);
            return 1;
        }).when(taskMapper).insert(any(Task.class));
        Task inserted = new Task();
        inserted.setId(99L);
        inserted.setTaskKey("ENG-9");
        inserted.setProjectId(1L);
        inserted.setTitle("Title");
        inserted.setAssignees(List.of(new TaskAssignee("user:2", "bob"), new TaskAssignee("user:3", "charlie")));
        when(taskMapper.selectById(99L)).thenReturn(inserted);

        Task result = taskCommandService.create(
                1L, 7L, null, "Title", "Desc", "todo", "high", List.of("user:2", "user:3"),
                null, null, 50, Collections.emptyList()).task();

        assertEquals("ENG-9", result.getTaskKey());
        verify(taskPermissionGuard).requireProjectMember(1L, 7L);
        verify(taskActivityService).recordAction(99L, 7L, "created");
        verify(taskQueryService).enrichForUser(Collections.singletonList(inserted), 7L);
        verify(assigneeService).insertTaskAssignees(99L, List.of("user:2", "user:3"));
        verify(inAppNotificationService).notifyTaskAssignment(inserted, List.of("user:2", "user:3"));
        verify(eventPublisher).publishEvent(new ProjectContentSemanticIndexRequestedEvent(
                ProjectContentType.TASK, 99L));
    }

    @Test
    void addFavoriteCreatesRelationOnlyOnce() {
        Task task = new Task();
        task.setId(12L);
        task.setTaskKey("ENG-12");
        task.setProjectId(1L);

        when(taskPermissionGuard.requireTaskAccessByKey("ENG-12", 9L)).thenReturn(task);
        when(taskFavoriteMapper.selectCount(any(LambdaQueryWrapper.class))).thenReturn(0L);
        when(taskMapper.selectById(12L)).thenReturn(task);

        Task result = taskCommandService.addFavorite("ENG-12", 9L);

        ArgumentCaptor<TaskFavorite> captor = ArgumentCaptor.forClass(TaskFavorite.class);
        verify(taskFavoriteMapper).insert(captor.capture());
        verify(taskActivityService, never()).recordAction(12L, 9L, "favorited");
        assertEquals(12L, captor.getValue().getTaskId());
        assertEquals(9L, captor.getValue().getUserId());
        verify(taskQueryService).enrichForUser(Collections.singletonList(result), 9L);
    }

    @Test
    void removeFavoriteDeletesExistingRelation() {
        Task task = new Task();
        task.setId(13L);
        task.setTaskKey("ENG-13");
        task.setProjectId(1L);

        when(taskPermissionGuard.requireTaskAccessByKey("ENG-13", 9L)).thenReturn(task);
        when(taskMapper.selectById(13L)).thenReturn(task);

        Task result = taskCommandService.removeFavorite("ENG-13", 9L);

        verify(taskFavoriteMapper).delete(any(LambdaQueryWrapper.class));
        verify(taskActivityService, never()).recordAction(13L, 9L, "unfavorited");
        verify(taskFavoriteMapper, never()).insert(any());
        verify(taskQueryService).enrichForUser(Collections.singletonList(result), 9L);
    }

    @Test
    void updateRecordsActivityForChangedFieldsOnly() {
        Task existing = new Task();
        existing.setId(21L);
        existing.setTaskKey("ENG-21");
        existing.setTitle("Old title");
        existing.setDescription("Old desc");
        existing.setStatus("todo");
        existing.setPriority("medium");
        existing.setAssignees(List.of(new TaskAssignee("user:1", "alice"), new TaskAssignee("user:3", "charlie")));
        existing.setDueDate(null);
        existing.setProjectId(1L);

        Task updated = new Task();
        updated.setId(21L);
        updated.setTaskKey("ENG-21");
        updated.setTitle("New title");
        updated.setDescription("Old desc");
        updated.setStatus("in_progress");
        updated.setPriority("high");
        updated.setAssignees(List.of(new TaskAssignee("user:2", "bob"), new TaskAssignee("user:3", "charlie")));
        updated.setDueDate(null);
        updated.setProjectId(1L);

        UpdateTaskRequest request = new UpdateTaskRequest();
        request.setTitle("New title");
        request.setStatus("in_progress");
        request.setPriority("high");
        request.setAssigneeKeys(List.of("user:3", "user:2", "user:2"));

        when(taskPermissionGuard.requireTaskAccessByKey(existing.getTaskKey(), 7L)).thenReturn(existing);
        when(taskPermissionGuard.lockForWrite(existing, 7L)).thenReturn(existing);
        when(taskMapper.selectById(21L)).thenReturn(updated);

        taskCommandService.update("ENG-21", request, 7L);

        verify(taskPermissionGuard).lockForWrite(existing, 7L);
        verify(taskActivityService).recordFieldChange(21L, 7L, "title", "Old title", "New title");
        verify(taskStatusService).updateState(
                org.mockito.ArgumentMatchers.eq(21L), org.mockito.ArgumentMatchers.eq("in_progress"),
                org.mockito.ArgumentMatchers.eq(0), org.mockito.ArgumentMatchers.eq(7L), any());
        verify(taskActivityService).recordFieldChange(21L, 7L, "priority", "medium", "high");
        verify(assigneeService).requireProjectAssignees(1L, List.of("user:3", "user:2", "user:2"), Set.of("user:1", "user:3"));
        var assignmentOrder = org.mockito.Mockito.inOrder(assigneeService, agentTaskOrchestrationService);
        assignmentOrder.verify(assigneeService).replaceTaskAssignees(21L, List.of("user:2", "user:3"));
        assignmentOrder.verify(agentTaskOrchestrationService).cancelUnassignedQueuedJobs(21L);
        verify(taskActivityService).recordAssigneeChange(21L, 7L, existing.getAssignees(), updated.getAssignees());
        verify(inAppNotificationService).notifyTaskAssignment(updated, List.of("user:2"));
        verify(eventPublisher).publishEvent(new ProjectContentSemanticIndexRequestedEvent(
                ProjectContentType.TASK, 21L));
    }

    @Test
    void updateDoesNotRecordDescriptionChanges() {
        Task existing = task(31L, "ENG-31", null);
        existing.setDescription("Old description");
        Task updated = task(31L, "ENG-31", null);
        updated.setDescription("New description");
        UpdateTaskRequest request = new UpdateTaskRequest();
        request.setDescription("New description");

        when(taskPermissionGuard.requireTaskAccessByKey(existing.getTaskKey(), 7L)).thenReturn(existing);
        when(taskPermissionGuard.lockForWrite(existing, 7L)).thenReturn(existing);
        when(taskMapper.selectById(31L)).thenReturn(updated);

        taskCommandService.update("ENG-31", request, 7L);

        verify(taskActivityService, never()).recordFieldChange(31L, 7L, "description", "Old description", "New description");
    }

    @Test
    void updateDoesNotRecordActivityWhenPayloadDoesNotChangeTask() {
        Task existing = new Task();
        existing.setId(22L);
        existing.setTaskKey("ENG-22");
        existing.setTitle("Same");
        existing.setStatus("todo");
        existing.setPriority("medium");
        existing.setProjectId(1L);

        UpdateTaskRequest request = new UpdateTaskRequest();
        request.setTitle("Same");

        when(taskPermissionGuard.requireTaskAccessByKey(existing.getTaskKey(), 7L)).thenReturn(existing);
        when(taskPermissionGuard.lockForWrite(existing, 7L)).thenReturn(existing);
        when(taskMapper.selectById(22L)).thenReturn(existing);

        taskCommandService.update("ENG-22", request, 7L);

        verify(taskActivityService, never()).recordFieldChange(any(), any(), any(), any(), any());
    }

    @Test
    void updateWithLabelsCallsReplaceAndRecordsActivity() {
        Task existing = new Task();
        existing.setId(30L);
        existing.setTaskKey("ENG-30");
        existing.setTitle("T");
        existing.setDescription("d");
        existing.setStatus("todo");
        existing.setPriority("medium");
        existing.setProjectId(1L);

        Task updated = new Task();
        updated.setId(30L);
        updated.setTaskKey("ENG-30");
        updated.setTitle("T");
        updated.setDescription("d");
        updated.setStatus("todo");
        updated.setPriority("medium");
        updated.setProjectId(1L);

        TaskLabelItemRequest item = new TaskLabelItemRequest();
        item.setName("newlabel");

        UpdateTaskRequest request = new UpdateTaskRequest();
        request.setLabels(List.of(item));

        when(taskPermissionGuard.requireTaskAccessByKey(existing.getTaskKey(), 7L)).thenReturn(existing);
        when(taskPermissionGuard.lockForWrite(existing, 7L)).thenReturn(existing);
        when(taskMapper.selectById(30L)).thenReturn(updated);
        when(labelService.sortedNamesJoined(30L)).thenReturn("", "newlabel");

        taskCommandService.update("ENG-30", request, 7L);

        verify(labelService).replaceTaskLabels(30L, 1L, request.getLabels());
        verify(taskActivityService).recordFieldChange(30L, 7L, "labels", null, "newlabel");
        verify(taskQueryService).enrichForUser(anyList(), anyLong());
    }

    @Test
    void updatePropagatesLabelServiceError() {
        Task existing = new Task();
        existing.setId(31L);
        existing.setTaskKey("ENG-31");
        existing.setTitle("T");
        existing.setStatus("todo");
        existing.setPriority("medium");
        existing.setProjectId(1L);

        TaskLabelItemRequest item = new TaskLabelItemRequest();
        item.setId(5L);

        UpdateTaskRequest request = new UpdateTaskRequest();
        request.setLabels(List.of(item));

        when(taskPermissionGuard.requireTaskAccessByKey(existing.getTaskKey(), 7L)).thenReturn(existing);
        when(taskPermissionGuard.lockForWrite(existing, 7L)).thenReturn(existing);
        when(labelService.sortedNamesJoined(31L)).thenReturn("");
        org.mockito.Mockito.doThrow(new IllegalArgumentException("标签不属于当前任务所在项目"))
                .when(labelService)
                .replaceTaskLabels(anyLong(), anyLong(), any());

        Assertions.assertThrows(
                IllegalArgumentException.class,
                () -> taskCommandService.update("ENG-31", request, 7L));
    }

    @Test
    void createRejectsMissingOrBlankTitleBeforeWritingTaskOrNotification() {
        for (String title : new String[]{null, "", " \t\n"}) {
            IllegalArgumentException error = assertThrows(IllegalArgumentException.class, () ->
                    taskCommandService.create(1L, 7L, null, title, null, "todo", "medium", List.of("user:2"),
                            null, null, null, null));
            assertEquals("标题不能为空", error.getMessage());
        }
        org.mockito.Mockito.verifyNoInteractions(taskMapper, inAppNotificationService);
    }

    @Test
    void updateRejectsBlankTitleBeforeWritingTaskOrNotification() {
        Task existing = task(41L, "ENG-41", "user:1");
        when(taskPermissionGuard.requireTaskAccessByKey(existing.getTaskKey(), 7L)).thenReturn(existing);
        when(taskPermissionGuard.lockForWrite(existing, 7L)).thenReturn(existing);
        for (String title : List.of("", " \t\n")) {
            UpdateTaskRequest request = new UpdateTaskRequest();
            request.setTitle(title);
            request.setAssigneeKeys(List.of("user:2"));
            IllegalArgumentException error = assertThrows(IllegalArgumentException.class, () ->
                    taskCommandService.update("ENG-41", request, 7L));
            assertEquals("标题不能为空", error.getMessage());
        }
        verify(taskMapper, never()).update(any(), any(com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper.class));
        org.mockito.Mockito.verifyNoInteractions(inAppNotificationService);
    }

    @Test
    void assignmentRejectsMissingOrBlankPersistedTitle() {
        Task existing = task(41L, "ENG-41", null);
        when(taskPermissionGuard.requireTaskAccessByKey(existing.getTaskKey(), 7L)).thenReturn(existing);
        when(taskPermissionGuard.lockForWrite(existing, 7L)).thenReturn(existing);
        UpdateTaskRequest request = new UpdateTaskRequest();
        request.setAssigneeKeys(List.of("user:2"));
        for (String title : new String[]{null, "", " \t\n"}) {
            existing.setTitle(title);
            assertThrows(IllegalArgumentException.class, () -> taskCommandService.update("ENG-41", request, 7L));
        }
        verify(taskMapper, never()).update(any(), any(com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper.class));
        org.mockito.Mockito.verifyNoInteractions(inAppNotificationService);
    }

    @Test
    void assignmentUsesTitleUpdatedInSameRequest() {
        Task existing = task(41L, "ENG-41", null);
        existing.setTitle("");
        Task updated = task(41L, "ENG-41", "user:2");
        updated.setTitle("任务标题");
        when(taskPermissionGuard.requireTaskAccessByKey(existing.getTaskKey(), 7L)).thenReturn(existing);
        when(taskPermissionGuard.lockForWrite(existing, 7L)).thenReturn(existing);
        when(taskMapper.selectById(41L)).thenReturn(updated);
        UpdateTaskRequest request = new UpdateTaskRequest();
        request.setTitle("  任务标题  ");
        request.setAssigneeKeys(List.of("user:2"));

        taskCommandService.update("ENG-41", request, 7L);

        verify(inAppNotificationService).notifyTaskAssignment(updated, List.of("user:2"));
    }

    @Test
    void reorderingSameAssigneesDoesNotWriteOrNotify() {
        Task existing = task(41L, "ENG-41", "user:2");
        existing.setAssignees(List.of(new TaskAssignee("user:2", "bob"), new TaskAssignee("user:3", "charlie")));
        when(taskPermissionGuard.requireTaskAccessByKey(existing.getTaskKey(), 7L)).thenReturn(existing);
        when(taskPermissionGuard.lockForWrite(existing, 7L)).thenReturn(existing);
        when(taskMapper.selectById(41L)).thenReturn(existing);
        UpdateTaskRequest request = new UpdateTaskRequest();
        request.setAssigneeKeys(List.of("user:3", "user:2"));

        taskCommandService.update("ENG-41", request, 7L);

        verify(assigneeService, never()).replaceTaskAssignees(anyLong(), anyList());
        org.mockito.Mockito.verifyNoInteractions(inAppNotificationService);
    }

    @Test
    void changingOtherFieldsDoesNotSendAssignmentNotification() {
        Task existing = task(41L, "ENG-41", "user:2");
        Task updated = task(41L, "ENG-41", "user:2");
        updated.setTitle("新标题");
        when(taskPermissionGuard.requireTaskAccessByKey(existing.getTaskKey(), 7L)).thenReturn(existing);
        when(taskPermissionGuard.lockForWrite(existing, 7L)).thenReturn(existing);
        when(taskMapper.selectById(41L)).thenReturn(updated);
        UpdateTaskRequest request = new UpdateTaskRequest();
        request.setTitle("新标题");

        taskCommandService.update("ENG-41", request, 7L);

        org.mockito.Mockito.verifyNoInteractions(inAppNotificationService);
    }

    @Test
    void clearingOwnerDoesNotSendAssignmentNotification() {
        Task existing = task(41L, "ENG-41", "user:2");
        Task updated = task(41L, "ENG-41", null);
        when(taskPermissionGuard.requireTaskAccessByKey(existing.getTaskKey(), 7L)).thenReturn(existing);
        when(taskPermissionGuard.lockForWrite(existing, 7L)).thenReturn(existing);
        when(taskMapper.selectById(41L)).thenReturn(updated);
        UpdateTaskRequest request = new UpdateTaskRequest();
        request.setAssigneeKeys(List.of());

        taskCommandService.update("ENG-41", request, 7L);

        verify(assigneeService).replaceTaskAssignees(41L, List.of());
        verify(agentTaskOrchestrationService).cancelUnassignedQueuedJobs(41L);
        org.mockito.Mockito.verifyNoInteractions(inAppNotificationService);
    }

    private static Task task(Long id, String taskKey, String assigneeKey) {
        Task task = new Task();
        task.setId(id);
        task.setTaskKey(taskKey);
        task.setTitle("Title");
        task.setStatus("todo");
        task.setPriority("medium");
        task.setProjectId(1L);
        if (assigneeKey != null) task.setAssignees(List.of(new TaskAssignee(assigneeKey, "负责人")));
        return task;
    }
}
