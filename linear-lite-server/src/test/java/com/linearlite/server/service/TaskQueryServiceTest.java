package com.linearlite.server.service;

import com.linearlite.server.dto.TaskAssignee;
import com.linearlite.server.dto.TaskSubIssueCount;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.linearlite.server.dto.TaskListItemResponse;
import com.linearlite.server.entity.Task;
import com.linearlite.server.exception.ForbiddenOperationException;
import com.linearlite.server.mapper.LabelMapper;
import com.linearlite.server.mapper.ProjectMemberMapper;
import com.linearlite.server.mapper.TaskFavoriteMapper;
import com.linearlite.server.mapper.TaskLabelMapper;
import com.linearlite.server.mapper.TaskMapper;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Proxy;
import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.stream.LongStream;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoMoreInteractions;

class TaskQueryServiceTest {

    @Test
    void rejectsInvalidViewsAndPartiallyAccessibleSelectionsWithoutRunningTheTaskQuery() {
        TaskMapper tasks = mock(TaskMapper.class);
        TaskQueryService query = service(tasks, projectMemberMapper(1L));
        assertThrows(IllegalArgumentException.class, () -> query.listItems("team", null, false, null, 9L));
        assertThrows(IllegalArgumentException.class, () -> query.listItems("all", List.of(), false, null, 9L));
        assertThrows(IllegalArgumentException.class, () -> query.listItems("mine", List.of(0L), false, null, 9L));
        when(tasks.countAccessibleProjects(List.of(5L, 7L), 9L)).thenReturn(1L);
        assertThrows(ForbiddenOperationException.class, () ->
                query.listItems("mine", List.of(5L, 7L, 7L), false, null, 9L));
        verify(tasks).countAccessibleProjects(List.of(5L, 7L), 9L);
        verifyNoMoreInteractions(tasks);
    }

    @Test
    void mineBatchesCountsForChildrenOutsideTheViewAndStopsAtAnEmptyPage() {
        TaskMapper tasks = mock(TaskMapper.class);
        List<TaskListItemResponse> firstPage = taskPage(1L, 500);
        List<TaskListItemResponse> secondPage = taskPage(501L, 500);
        List<Long> firstIds = firstPage.stream().map(TaskListItemResponse::getId).toList();
        List<Long> secondIds = secondPage.stream().map(TaskListItemResponse::getId).toList();
        when(tasks.selectListItemResponses(true, null, false, null, 9L, null, 500)).thenReturn(firstPage);
        when(tasks.selectListItemResponses(true, null, false, null, 9L, 500L, 500)).thenReturn(secondPage);
        when(tasks.selectListItemResponses(true, null, false, null, 9L, 1000L, 500)).thenReturn(List.of());
        when(tasks.selectSubIssueCounts(firstIds)).thenReturn(List.of(childCounts(1L, 4L, 2L)));
        when(tasks.selectSubIssueCounts(secondIds)).thenReturn(List.of(childCounts(501L, 5L, 3L)));
        TaskQueryService query = new TaskQueryService(tasks, mock(TaskFavoriteMapper.class), mock(LabelService.class),
                mock(TaskPermissionGuard.class), mock(AssigneeService.class));

        List<TaskListItemResponse> result = query.listItems("mine", null, false, null, 9L);

        assertEquals(1000, result.size());
        assertEquals(4, result.get(0).getSubIssueCount());
        assertEquals(2, result.get(0).getCompletedSubIssueCount());
        assertEquals(5, result.get(500).getSubIssueCount());
        assertEquals(3, result.get(500).getCompletedSubIssueCount());
        verify(tasks).selectListItemResponses(true, null, false, null, 9L, null, 500);
        verify(tasks).selectListItemResponses(true, null, false, null, 9L, 500L, 500);
        verify(tasks).selectListItemResponses(true, null, false, null, 9L, 1000L, 500);
        verify(tasks).selectSubIssueCounts(firstIds);
        verify(tasks).selectSubIssueCounts(secondIds);
        verifyNoMoreInteractions(tasks);
    }

    @Test
    void allKeepsChildrenAcrossPagesAndBatchesListEnrichment() {
        TaskMapper tasks = mock(TaskMapper.class);
        TaskFavoriteMapper favorites = mock(TaskFavoriteMapper.class);
        AssigneeService assignees = mock(AssigneeService.class);
        LabelService labels = mock(LabelService.class);
        List<TaskListItemResponse> firstPage = taskPage(101L, 500);
        TaskListItemResponse parent = firstPage.get(0);
        firstPage.get(1).setParentId(parent.getId());
        firstPage.get(2).setProjectId(8L);
        TaskListItemResponse laterChild = task(640L, "ENG-640", parent.getId(), "done");
        List<TaskListItemResponse> lastPage = List.of(laterChild);
        when(tasks.selectListItemResponses(false, null, false, null, 9L, null, 500)).thenReturn(firstPage);
        when(tasks.selectListItemResponses(false, null, false, null, 9L, 600L, 500)).thenReturn(lastPage);
        when(favorites.selectFavoriteTaskIdsByUser(9L)).thenReturn(List.of(laterChild.getId()));
        TaskQueryService query = new TaskQueryService(tasks, favorites, labels, mock(TaskPermissionGuard.class), assignees);

        List<TaskListItemResponse> result = query.listItems("all", null, false, null, 9L);

        var expected = new ArrayList<>(firstPage);
        expected.add(laterChild);
        assertEquals(expected, result);
        assertEquals(2, parent.getSubIssueCount());
        assertEquals(1, parent.getCompletedSubIssueCount());
        assertFalse(parent.getFavorited());
        assertTrue(laterChild.getFavorited());
        verify(assignees).fillTaskAssignees(firstPage);
        verify(assignees).fillTaskAssignees(lastPage);
        verify(labels).fillLabelsForTaskListItems(firstPage, null);
        verify(labels).fillLabelsForTaskListItems(lastPage, null);
        verify(favorites).selectFavoriteTaskIdsByUser(9L);
        verify(tasks).selectListItemResponses(false, null, false, null, 9L, null, 500);
        verify(tasks).selectListItemResponses(false, null, false, null, 9L, 600L, 500);
        verifyNoMoreInteractions(tasks, favorites, assignees, labels);
    }

    @Test
    void commonUserEnrichmentResolvesAssigneeNameForMutationResponses() {
        AssigneeService assigneeService = mock(AssigneeService.class);
        doAnswer(invocation -> {
            List<Task> tasks = invocation.getArgument(0);
            tasks.forEach(task -> task.setAssignees(List.of(new TaskAssignee("external:7", "External Sam"))));
            return null;
        }).when(assigneeService).fillTaskAssignees(anyList());
        TaskMapper tasks = mock(TaskMapper.class);
        when(tasks.selectProjectContexts(List.of(5L))).thenReturn(
                List.of(new TaskMapper.TaskProjectContext(5L, "STANDARD", "团队", "ENG", "ENG-1")));
        TaskQueryService service = new TaskQueryService(
                tasks, mock(TaskFavoriteMapper.class), mock(LabelService.class),
                mock(TaskPermissionGuard.class), assigneeService);
        Task task = new Task();
        task.setProjectId(3L);
        task.setId(5L);

        service.enrichForUser(List.of(task), 9L);

        assertEquals(List.of(new TaskAssignee("external:7", "External Sam")), task.getAssignees());
        assertEquals("STANDARD", task.getProjectKind());
        assertEquals("团队", task.getProjectName());
        assertEquals("ENG", task.getProjectIdentifier());
        assertEquals("ENG-1", task.getParentTaskKey());
    }

    @Test
    void listItemsOmitsDescriptionAndComputesCountsFromLoadedProjectTasks() throws Exception {
        TableInfoHelper.initTableInfo(new MapperBuilderAssistant(new MybatisConfiguration(), ""), Task.class);
        TaskListItemResponse parent = task(1L, "ENG-1", null, "todo");
        TaskListItemResponse childDone = task(2L, "ENG-2", 1L, "done");
        TaskListItemResponse childTodo = task(501L, "ENG-501", 1L, "todo");
        List<TaskListItemResponse> firstPage = new ArrayList<>(List.of(parent, childDone));
        firstPage.addAll(taskPage(3L, 498));
        AtomicInteger taskListItemCalls = new AtomicInteger();
        AtomicInteger favoriteTaskIdCalls = new AtomicInteger();
        AtomicInteger projectLabelCalls = new AtomicInteger();

        TaskMapper taskMapper = proxy(TaskMapper.class, invocation -> {
            String name = invocation.getMethod().getName();
            if ("selectListItems".equals(name)) {
                throw new AssertionError("task list should map SQL directly to TaskListItemResponse");
            }
            if ("selectListItemResponses".equals(name)) {
                int page = taskListItemCalls.incrementAndGet();
                assertEquals(500, invocation.args()[6]);
                if (page == 1) {
                    assertNull(invocation.args()[5]);
                    return firstPage;
                }
                assertEquals(500L, invocation.args()[5]);
                return List.of(childTodo);
            }
            if ("selectList".equals(name)) {
                throw new AssertionError("task list items should use the dedicated lightweight list query");
            }
            if ("selectSubIssueCounts".equals(name)) {
                throw new AssertionError("topLevelOnly=false should compute sub-issue counts from loaded project tasks");
            }
            return defaultValue(invocation.getMethod().getReturnType());
        });
        ProjectMemberMapper projectMemberMapper = proxy(ProjectMemberMapper.class, invocation -> {
            if ("selectCount".equals(invocation.getMethod().getName())) {
                return 1L;
            }
            return defaultValue(invocation.getMethod().getReturnType());
        });
        TaskFavoriteMapper taskFavoriteMapper = proxy(TaskFavoriteMapper.class, invocation -> {
            if ("selectFavoriteTaskIdsByUser".equals(invocation.getMethod().getName())) {
                favoriteTaskIdCalls.incrementAndGet();
                return Collections.emptyList();
            }
            if ("selectFavoriteTaskIds".equals(invocation.getMethod().getName())) {
                throw new AssertionError("task list favorites should avoid a large task_id IN query");
            }
            if ("selectList".equals(invocation.getMethod().getName())) {
                throw new AssertionError("task list favorites should only select task ids");
            }
            return defaultValue(invocation.getMethod().getReturnType());
        });
        TaskLabelMapper taskLabelMapper = proxy(TaskLabelMapper.class, invocation -> {
            if ("selectLabelsForProject".equals(invocation.getMethod().getName())) {
                projectLabelCalls.incrementAndGet();
                return Collections.emptyList();
            }
            if ("selectLabelsForTaskIds".equals(invocation.getMethod().getName())) {
                throw new AssertionError("full project task list should load labels by project id");
            }
            if ("selectList".equals(invocation.getMethod().getName())) {
                throw new AssertionError("task list labels should be loaded with one join query");
            }
            return defaultValue(invocation.getMethod().getReturnType());
        });
        LabelMapper labelMapper = proxy(LabelMapper.class, invocation -> defaultValue(invocation.getMethod().getReturnType()));
        LabelService labelService = new LabelService(labelMapper, taskLabelMapper, projectMemberMapper);
        TaskPermissionGuard permissionGuard = new TaskPermissionGuard(
                taskMapper, new ProjectAccessGuard(null, projectMemberMapper));
        TaskQueryService service = new TaskQueryService(
                taskMapper,
                taskFavoriteMapper,
                labelService,
                permissionGuard,
                mock(AssigneeService.class));

        List<TaskListItemResponse> list = service.listItems("all", List.of(7L), false, null, 9L);

        assertEquals(501, list.size());
        TaskListItemResponse parentItem = list.get(0);
        assertEquals(2, parentItem.getSubIssueCount());
        assertEquals(1, parentItem.getCompletedSubIssueCount());
        assertEquals(false, parentItem.getFavorited());
        String json = new ObjectMapper().writeValueAsString(list);
        assertFalse(json.contains("description"));
        assertFalse(json.contains("Large parent description"));
        assertFalse(json.contains("Large child description"));
        assertEquals(2, taskListItemCalls.get());
        assertEquals(1, favoriteTaskIdCalls.get());
        assertEquals(1, projectLabelCalls.get());
    }

    @Test
    void mcpProjectTaskListIncludesEveryStatusAndAssigneeWhenFiltersAreOmitted() {
        AtomicReference<Object[]> queryArgs = new AtomicReference<>();
        List<TaskListItemResponse> allStates = List.of(
                task(1L, "ENG-1", null, "backlog"),
                task(2L, "ENG-2", null, "todo"),
                task(3L, "ENG-3", null, "in_progress"),
                task(4L, "ENG-4", null, "in_review"),
                task(5L, "ENG-5", null, "done"),
                task(6L, "ENG-6", null, "canceled"),
                task(7L, "ENG-7", null, "duplicate"));
        allStates.get(0).setAssignees(List.of(new TaskAssignee("user:4", "member")));
        allStates.get(4).setAssignees(List.of(new TaskAssignee("external:5", "external")));
        allStates.get(4).setProgressPercent(0);
        TaskMapper taskMapper = proxy(TaskMapper.class, invocation -> {
            if ("selectMcpProjectTasks".equals(invocation.getMethod().getName())) {
                queryArgs.set(invocation.args().clone());
                return allStates;
            }
            throw new AssertionError("MCP snapshot must use the paged project task query");
        });
        AtomicInteger memberChecks = new AtomicInteger();
        ProjectMemberMapper projectMemberMapper = proxy(ProjectMemberMapper.class, invocation -> {
            if ("selectCount".equals(invocation.getMethod().getName())) {
                memberChecks.incrementAndGet();
                return 1L;
            }
            return defaultValue(invocation.getMethod().getReturnType());
        });

        List<TaskListItemResponse> result = service(taskMapper, projectMemberMapper)
                .listProjectTasksForMcp(7L, null, 10, null, null, 9L);

        assertEquals(7, result.size());
        assertEquals(List.of("backlog", "todo", "in_progress", "in_review", "done", "canceled", "duplicate"),
                result.stream().map(TaskListItemResponse::getStatus).toList());
        assertEquals(0, result.get(4).getProgressPercent());
        assertEquals("user:4", result.get(0).getAssignees().get(0).key());
        assertEquals("external:5", result.get(4).getAssignees().get(0).key());
        assertEquals(7L, queryArgs.get()[0]);
        assertNull(queryArgs.get()[1]);
        assertNull(queryArgs.get()[2]);
        assertNull(queryArgs.get()[3]);
        assertEquals(11, queryArgs.get()[4]);
        assertEquals(1, memberChecks.get());
    }

    @Test
    void mcpProjectTaskListAllowsEmptyProjectsAndChecksAccessBeforeQuery() {
        AtomicInteger queryCalls = new AtomicInteger();
        TaskMapper taskMapper = proxy(TaskMapper.class, invocation -> {
            if ("selectMcpProjectTasks".equals(invocation.getMethod().getName())) {
                queryCalls.incrementAndGet();
                return Collections.emptyList();
            }
            return defaultValue(invocation.getMethod().getReturnType());
        });
        ProjectMemberMapper member = projectMemberMapper(1L);
        assertEquals(Collections.emptyList(), service(taskMapper, member)
                .listProjectTasksForMcp(7L, null, 10, null, null, 9L));
        assertEquals(1, queryCalls.get());

        ProjectMemberMapper nonMember = projectMemberMapper(0L);
        assertThrows(ForbiddenOperationException.class, () -> service(taskMapper, nonMember)
                .listProjectTasksForMcp(7L, null, 10, null, null, 9L));
        assertEquals(1, queryCalls.get());
    }

    @Test
    void listItemsReturnsEmptyForProjectMemberWhenProjectHasNoTasks() {
        TableInfoHelper.initTableInfo(new MapperBuilderAssistant(new MybatisConfiguration(), ""), Task.class);
        AtomicInteger memberChecks = new AtomicInteger();

        TaskMapper taskMapper = proxy(TaskMapper.class, invocation -> {
            if ("selectListItemResponses".equals(invocation.getMethod().getName())) {
                return Collections.singletonList(null);
            }
            return defaultValue(invocation.getMethod().getReturnType());
        });
        ProjectMemberMapper projectMemberMapper = proxy(ProjectMemberMapper.class, invocation -> {
            if ("selectCount".equals(invocation.getMethod().getName())) {
                memberChecks.incrementAndGet();
                return 1L;
            }
            return defaultValue(invocation.getMethod().getReturnType());
        });
        TaskFavoriteMapper taskFavoriteMapper = proxy(TaskFavoriteMapper.class, invocation -> {
            throw new AssertionError("empty task lists should not load favorites");
        });
        TaskLabelMapper taskLabelMapper = proxy(TaskLabelMapper.class, invocation -> {
            throw new AssertionError("empty task lists should not load labels");
        });
        LabelMapper labelMapper = proxy(LabelMapper.class, invocation -> defaultValue(invocation.getMethod().getReturnType()));
        LabelService labelService = new LabelService(labelMapper, taskLabelMapper, projectMemberMapper);
        TaskPermissionGuard permissionGuard = new TaskPermissionGuard(
                taskMapper, new ProjectAccessGuard(null, projectMemberMapper));
        TaskQueryService service = new TaskQueryService(
                taskMapper,
                taskFavoriteMapper,
                labelService,
                permissionGuard,
                mock(AssigneeService.class));

        List<TaskListItemResponse> list = service.listItems("all", List.of(7L), false, null, 9L);

        assertEquals(Collections.emptyList(), list);
        assertEquals(1, memberChecks.get());
    }

    @Test
    void listItemsThrowsForbiddenForNonMemberWhenNoRowsAreVisible() {
        TableInfoHelper.initTableInfo(new MapperBuilderAssistant(new MybatisConfiguration(), ""), Task.class);

        TaskMapper taskMapper = proxy(TaskMapper.class, invocation -> {
            if ("selectListItemResponses".equals(invocation.getMethod().getName())) {
                return Collections.emptyList();
            }
            return defaultValue(invocation.getMethod().getReturnType());
        });
        ProjectMemberMapper projectMemberMapper = proxy(ProjectMemberMapper.class, invocation -> {
            if ("selectCount".equals(invocation.getMethod().getName())) {
                return 0L;
            }
            return defaultValue(invocation.getMethod().getReturnType());
        });
        TaskFavoriteMapper taskFavoriteMapper = proxy(TaskFavoriteMapper.class, invocation -> defaultValue(invocation.getMethod().getReturnType()));
        TaskLabelMapper taskLabelMapper = proxy(TaskLabelMapper.class, invocation -> defaultValue(invocation.getMethod().getReturnType()));
        LabelMapper labelMapper = proxy(LabelMapper.class, invocation -> defaultValue(invocation.getMethod().getReturnType()));
        LabelService labelService = new LabelService(labelMapper, taskLabelMapper, projectMemberMapper);
        TaskPermissionGuard permissionGuard = new TaskPermissionGuard(
                taskMapper, new ProjectAccessGuard(null, projectMemberMapper));
        TaskQueryService service = new TaskQueryService(
                taskMapper,
                taskFavoriteMapper,
                labelService,
                permissionGuard,
                mock(AssigneeService.class));

        assertThrows(ForbiddenOperationException.class, () -> service.listItems("all", List.of(7L), false, null, 9L));
    }

    private static List<TaskListItemResponse> taskPage(long firstId, int size) {
        return LongStream.range(firstId, firstId + size)
                .mapToObj(id -> task(id, "ENG-" + id, null, "todo"))
                .toList();
    }

    private static TaskSubIssueCount childCounts(Long parentId, long total, long completed) {
        TaskSubIssueCount counts = new TaskSubIssueCount();
        counts.setParentId(parentId);
        counts.setTotalCount(total);
        counts.setCompletedCount(completed);
        return counts;
    }

    private static TaskListItemResponse task(Long id, String key, Long parentId, String status) {
        TaskListItemResponse task = new TaskListItemResponse();
        task.setId(id);
        task.setTaskKey(key);
        task.setTitle(key);
        task.setStatus(status);
        task.setPriority("medium");
        task.setProjectId(7L);
        task.setParentId(parentId);
        task.setProgressPercent(0);
        return task;
    }

    private static TaskQueryService service(TaskMapper taskMapper, ProjectMemberMapper projectMemberMapper) {
        TaskPermissionGuard permissionGuard = new TaskPermissionGuard(
                taskMapper, new ProjectAccessGuard(null, projectMemberMapper));
        TaskFavoriteMapper favoriteMapper = proxy(TaskFavoriteMapper.class,
                invocation -> defaultValue(invocation.getMethod().getReturnType()));
        TaskLabelMapper taskLabelMapper = proxy(TaskLabelMapper.class,
                invocation -> defaultValue(invocation.getMethod().getReturnType()));
        LabelMapper labelMapper = proxy(LabelMapper.class,
                invocation -> defaultValue(invocation.getMethod().getReturnType()));
        LabelService labelService = new LabelService(labelMapper, taskLabelMapper, projectMemberMapper);
        return new TaskQueryService(taskMapper, favoriteMapper, labelService, permissionGuard, mock(AssigneeService.class));
    }

    private static ProjectMemberMapper projectMemberMapper(long memberCount) {
        return proxy(ProjectMemberMapper.class, invocation -> {
            if ("selectCount".equals(invocation.getMethod().getName())) {
                return memberCount;
            }
            return defaultValue(invocation.getMethod().getReturnType());
        });
    }

    @FunctionalInterface
    private interface InvocationDelegate {
        Object invoke(InvocationCall invocation) throws Throwable;
    }

    private record InvocationCall(Method method, Object[] args) {
        Method getMethod() {
            return method;
        }
    }

    @SuppressWarnings("unchecked")
    private static <T> T proxy(Class<T> type, InvocationDelegate delegate) {
        return (T) Proxy.newProxyInstance(
                type.getClassLoader(),
                new Class<?>[] {type},
                (proxy, method, args) -> {
                    if ("toString".equals(method.getName())) {
                        return type.getSimpleName() + "Proxy";
                    }
                    return delegate.invoke(new InvocationCall(method, args));
                });
    }

    private static Object defaultValue(Class<?> returnType) {
        if (!returnType.isPrimitive()) {
            return null;
        }
        if (returnType == boolean.class) {
            return false;
        }
        if (returnType == void.class) {
            return null;
        }
        return 0;
    }
}
