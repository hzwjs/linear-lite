package com.linearlite.server.service;

import com.linearlite.server.dto.TaskListItemResponse;
import com.linearlite.server.dto.TaskSubIssueCount;
import com.linearlite.server.entity.Task;
import com.linearlite.server.exception.ForbiddenOperationException;
import com.linearlite.server.mapper.TaskFavoriteMapper;
import com.linearlite.server.mapper.TaskMapper;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.stream.Collectors;

@Service
public class TaskQueryService {

    private static final int LIST_BATCH_SIZE = 500;
    private static final Set<String> TERMINAL_STATUSES = Set.of("done", "canceled", "duplicate");
    private final TaskMapper taskMapper;
    private final TaskFavoriteMapper taskFavoriteMapper;
    private final LabelService labelService;
    private final TaskPermissionGuard taskPermissionGuard;
    private final AssigneeService assigneeService;

    public TaskQueryService(
            TaskMapper taskMapper,
            TaskFavoriteMapper taskFavoriteMapper,
            LabelService labelService,
            TaskPermissionGuard taskPermissionGuard,
            AssigneeService assigneeService) {
        this.taskMapper = taskMapper;
        this.taskFavoriteMapper = taskFavoriteMapper;
        this.labelService = labelService;
        this.taskPermissionGuard = taskPermissionGuard;
        this.assigneeService = assigneeService;
    }

    // 负责人筛选与集合加载共用同一快照，保证返回条目满足本次筛选。
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public List<TaskListItemResponse> listProjectTasksForMcp(
            Long projectId, Long afterId, int limit, String status, String assigneeKey, Long userId) {
        if (projectId == null || projectId <= 0) {
            throw new IllegalArgumentException("projectId 必须是正整数");
        }
        if (afterId != null && afterId <= 0) {
            throw new IllegalArgumentException("cursor 必须是正整数");
        }
        if (limit < 1 || limit > 200) {
            throw new IllegalArgumentException("limit 必须在 1 到 200 之间");
        }
        taskPermissionGuard.requireProjectMember(projectId, userId);
        if (assigneeKey != null) assigneeService.requireProjectAssignee(projectId, assigneeKey);
        List<TaskListItemResponse> tasks = taskMapper.selectMcpProjectTasks(projectId, afterId, status, assigneeKey, limit + 1);
        assigneeService.fillTaskAssignees(tasks);
        return tasks;
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public List<TaskListItemResponse> listItems(String scope, List<Long> projectIds, Boolean topLevelOnly,
                                                 Long parentId, Long userId) {
        if (userId == null) throw new IllegalArgumentException("当前用户未登录");
        if (!"mine".equals(scope) && !"all".equals(scope)) {
            throw new IllegalArgumentException("scope 仅支持 mine 或 all");
        }
        if (projectIds != null) {
            if (projectIds.isEmpty() || projectIds.stream().anyMatch(id -> id == null || id <= 0)) {
                throw new IllegalArgumentException("projectIds 必须是非空的正整数集合");
            }
            projectIds = projectIds.stream().distinct().toList();
            if (projectIds.size() == 1) {
                taskPermissionGuard.requireProjectMember(projectIds.get(0), userId);
            } else if (taskMapper.countAccessibleProjects(projectIds, userId) != projectIds.size()) {
                throw new ForbiddenOperationException("指定的项目中存在无权访问的空间");
            }
        }
        boolean mine = "mine".equals(scope);
        boolean completeTrees = !mine && parentId == null && !Boolean.TRUE.equals(topLevelOnly);
        Long fullProjectId = completeTrees && projectIds != null && projectIds.size() == 1 ? projectIds.get(0) : null;

        List<TaskListItemResponse> response = new ArrayList<>();
        Long afterId = null;
        while (true) {
            List<TaskListItemResponse> rows = taskMapper.selectListItemResponses(
                    mine, projectIds, topLevelOnly, parentId, userId, afterId, LIST_BATCH_SIZE);
            List<TaskListItemResponse> batch = rows.stream()
                    .filter(item -> item != null && item.getId() != null)
                    .toList();
            if (batch.isEmpty()) break;
            assigneeService.fillTaskAssignees(batch);
            if (!completeTrees) {
                fillListItemSubIssueCounts(batch, false);
            }
            if (fullProjectId == null) {
                labelService.fillLabelsForTaskListItems(batch, null);
            }
            response.addAll(batch);
            if (rows.size() < LIST_BATCH_SIZE) break;
            afterId = batch.get(batch.size() - 1).getId();
        }
        if (response.isEmpty()) return List.of();

        // 完整视图的父子任务可能跨批，组装全部结果后再统计。
        if (completeTrees) {
            fillListItemSubIssueCounts(response, true);
        }
        fillListItemFavoriteState(response, userId);
        if (fullProjectId != null) {
            labelService.fillLabelsForTaskListItems(response, fullProjectId);
        }
        return Collections.unmodifiableList(response);
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public List<Task> listFavorites(Long userId) {
        if (userId == null) throw new IllegalArgumentException("当前用户未登录");
        List<Task> ordered = taskFavoriteMapper.selectVisibleFavorites(userId);
        enrichForUser(ordered, userId);
        return ordered;
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Task getByKeyOrThrow(String taskKey, Long userId) {
        Task task = taskPermissionGuard.requireTaskAccessByKey(taskKey, userId);
        enrichForUser(Collections.singletonList(task), userId);
        return task;
    }

    public void enrichForUser(List<Task> tasks, Long userId) {
        if (tasks == null || tasks.isEmpty()) return;
        List<Long> ids = tasks.stream().map(Task::getId).filter(Objects::nonNull).distinct().toList();
        if (!ids.isEmpty()) {
            Map<Long, TaskMapper.TaskProjectContext> contexts = taskMapper.selectProjectContexts(ids)
                    .stream().collect(Collectors.toMap(TaskMapper.TaskProjectContext::id, row -> row));
            for (Task task : tasks) {
                TaskMapper.TaskProjectContext row = contexts.get(task.getId());
                if (row == null) throw new IllegalStateException("任务归属缺失");
                task.setProjectKind(row.projectKind());
                task.setProjectIdentifier(row.projectIdentifier());
                task.setProjectName(row.projectName());
                task.setParentTaskKey(row.parentTaskKey());
            }
        }
        assigneeService.fillTaskAssignees(tasks);
        fillSubIssueCounts(tasks);
        fillFavoriteState(tasks, userId);
        labelService.fillLabelsForTasks(tasks);
    }

    private void fillListItemSubIssueCounts(List<TaskListItemResponse> tasks, boolean computeFromLoadedTasks) {
        List<Long> parentIds = tasks.stream().map(TaskListItemResponse::getId).distinct().collect(Collectors.toList());
        if (parentIds.isEmpty()) {
            return;
        }
        if (!computeFromLoadedTasks) {
            List<TaskSubIssueCount> rows = taskMapper.selectSubIssueCounts(parentIds);
            Map<Long, TaskSubIssueCount> byParent = rows.stream()
                    .collect(Collectors.toMap(TaskSubIssueCount::getParentId, row -> row));
            for (TaskListItemResponse t : tasks) {
                TaskSubIssueCount row = byParent.get(t.getId());
                t.setSubIssueCount(row == null ? 0 : toInt(row.getTotalCount()));
                t.setCompletedSubIssueCount(row == null ? 0 : toInt(row.getCompletedCount()));
            }
            return;
        }
        Map<Long, Integer> totalByParent = new HashMap<>();
        Map<Long, Integer> completedByParent = new HashMap<>();
        Set<Long> parentIdSet = Set.copyOf(parentIds);
        for (TaskListItemResponse c : tasks) {
            if (c.getParentId() == null || !parentIdSet.contains(c.getParentId())) {
                continue;
            }
            totalByParent.merge(c.getParentId(), 1, Integer::sum);
            if (c.getStatus() != null && TERMINAL_STATUSES.contains(c.getStatus().toLowerCase())) {
                completedByParent.merge(c.getParentId(), 1, Integer::sum);
            }
        }
        for (TaskListItemResponse t : tasks) {
            t.setSubIssueCount(totalByParent.getOrDefault(t.getId(), 0));
            t.setCompletedSubIssueCount(completedByParent.getOrDefault(t.getId(), 0));
        }
    }

    private void fillListItemFavoriteState(List<TaskListItemResponse> tasks, Long userId) {
        if (userId == null) {
            for (TaskListItemResponse task : tasks) {
                task.setFavorited(false);
            }
            return;
        }
        List<Long> taskIds = tasks.stream().map(TaskListItemResponse::getId).filter(id -> id != null).distinct().toList();
        if (taskIds.isEmpty()) {
            return;
        }
        Set<Long> visibleTaskIds = Set.copyOf(taskIds);
        Set<Long> favoriteTaskIds = taskFavoriteMapper.selectFavoriteTaskIdsByUser(userId)
                .stream()
                .filter(visibleTaskIds::contains)
                .collect(Collectors.toSet());
        for (TaskListItemResponse task : tasks) {
            task.setFavorited(favoriteTaskIds.contains(task.getId()));
        }
    }

    private void fillSubIssueCounts(List<Task> tasks) {
        List<Long> parentIds = tasks.stream().map(Task::getId).filter(Objects::nonNull).distinct().toList();
        if (parentIds.isEmpty()) return;
        List<TaskSubIssueCount> rows = taskMapper.selectSubIssueCounts(parentIds);
        Map<Long, TaskSubIssueCount> byParent = rows.stream()
                .collect(Collectors.toMap(TaskSubIssueCount::getParentId, row -> row));
        for (Task t : tasks) {
            TaskSubIssueCount row = byParent.get(t.getId());
            t.setSubIssueCount(row == null ? 0 : toInt(row.getTotalCount()));
            t.setCompletedSubIssueCount(row == null ? 0 : toInt(row.getCompletedCount()));
        }
    }

    private void fillFavoriteState(List<Task> tasks, Long userId) {
        if (tasks == null || tasks.isEmpty()) {
            return;
        }
        if (userId == null) {
            for (Task task : tasks) {
                task.setFavorited(false);
            }
            return;
        }
        List<Long> taskIds = tasks.stream().map(Task::getId).filter(id -> id != null).distinct().toList();
        if (taskIds.isEmpty()) {
            return;
        }
        Set<Long> visibleTaskIds = Set.copyOf(taskIds);
        Set<Long> favoriteTaskIds = taskFavoriteMapper.selectFavoriteTaskIdsByUser(userId)
                .stream()
                .filter(visibleTaskIds::contains)
                .collect(Collectors.toSet());
        for (Task task : tasks) {
            task.setFavorited(favoriteTaskIds.contains(task.getId()));
        }
    }

    private static int toInt(Long value) {
        if (value == null) {
            return 0;
        }
        return Math.toIntExact(value);
    }
}
