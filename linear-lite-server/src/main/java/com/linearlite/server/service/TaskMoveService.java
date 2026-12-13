package com.linearlite.server.service;

import com.linearlite.server.dto.TaskAssignee;
import com.linearlite.server.dto.TaskLabelItemRequest;
import com.linearlite.server.dto.TaskMoveResponse;
import com.linearlite.server.dto.TaskMoveResponse.MovedTask;
import com.linearlite.server.entity.Project;
import com.linearlite.server.entity.Task;
import com.linearlite.server.exception.ConflictOperationException;
import com.linearlite.server.mapper.TaskMapper;
import com.linearlite.server.mapper.TaskMoveMapper;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;

@Service
public class TaskMoveService {
    private final TaskPermissionGuard permissions;
    private final ProjectAccessGuard projects;
    private final TaskMapper tasks;
    private final TaskMoveMapper moves;
    private final TaskSequenceService sequences;
    private final LabelService labels;
    private final AssigneeService assignees;
    private final TaskActivityService activities;
    private final TaskHierarchyCompletionService hierarchy;
    private final ApplicationEventPublisher events;

    public TaskMoveService(TaskPermissionGuard permissions, ProjectAccessGuard projects, TaskMapper tasks,
                           TaskMoveMapper moves, TaskSequenceService sequences, LabelService labels,
                           AssigneeService assignees, TaskActivityService activities,
                           TaskHierarchyCompletionService hierarchy, ApplicationEventPublisher events) {
        this.permissions = permissions;
        this.projects = projects;
        this.tasks = tasks;
        this.moves = moves;
        this.sequences = sequences;
        this.labels = labels;
        this.assignees = assignees;
        this.activities = activities;
        this.hierarchy = hierarchy;
        this.events = events;
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public TaskMoveResponse preview(String key, Long targetId, Long userId) {
        return transfer(key, targetId, userId, false);
    }

    @Transactional(rollbackFor = Exception.class, isolation = Isolation.READ_COMMITTED)
    public TaskMoveResponse move(String key, Long targetId, Long userId) {
        return transfer(key, targetId, userId, true);
    }

    private TaskMoveResponse transfer(String key, Long targetId, Long userId, boolean commit) {
        if (targetId == null || targetId <= 0) throw new IllegalArgumentException("请选择目标空间");
        Task observed = permissions.requireTaskAccessByKey(key, userId);
        Long sourceId = observed.getProjectId();
        // 预览读取一致快照，提交加锁后按当前数据重新校验。
        Project target = commit ? projects.requireWritableForMove(sourceId, targetId, userId)
                : projects.requireMovePreviewAccess(sourceId, targetId, userId);
        Task root = commit ? tasks.selectByIdForUpdate(observed.getId()) : observed;
        if (root == null || !sourceId.equals(root.getProjectId()) || !key.equals(root.getTaskKey())) {
            throw new ConflictOperationException("任务归属或编号已变更，请刷新后重试");
        }

        List<Task> tree = loadTree(root, commit);
        List<Long> ids = tree.stream().map(Task::getId).toList();
        if (moves.hasAgentBindings(ids)) {
            throw new ConflictOperationException("任务或子任务存在关联的 Agent 会话或作业，无法跨项目移动");
        }
        Set<Long> members = commit ? moves.lockMemberIds(targetId) : moves.selectMemberIds(targetId);
        assignees.fillTaskAssignees(tree);
        long attachments = moves.countAttachments(ids);
        List<MovedTask> changes = new ArrayList<>(tree.size());
        Map<String, String> removed = new LinkedHashMap<>();
        Map<String, String> externalKeys = new HashMap<>();
        if (commit) {
            labels.fillLabelsForTasks(tree);
            sequences.preserveSourceNumbers(sourceId);
        }
        long number = commit ? sequences.reserveTaskNumbers(targetId, target.getIdentifier(), tree.size())
                : sequences.previewNextTaskNumber(targetId, target.getIdentifier());

        for (Task task : tree) {
            String newKey = target.getIdentifier() + "-" + number++;
            changes.add(new MovedTask(task.getId(), task.getTaskKey(), newKey, targetId));
            List<TaskAssignee> retained = new ArrayList<>();
            for (TaskAssignee previous : task.getAssignees()) {
                Long internal = AssigneeService.userId(previous.key());
                if (internal != null && members.contains(internal)
                        && (target.getKind() == Project.Kind.STANDARD || internal.equals(userId))) {
                    retained.add(previous);
                } else if (internal == null && target.getKind() == Project.Kind.STANDARD) {
                    if (commit) {
                        String external = externalKeys.computeIfAbsent(previous.name(),
                                name -> assignees.registerExternal(targetId, name));
                        retained.add(new TaskAssignee(external, previous.name()));
                    }
                } else {
                    removed.put(previous.key(), previous.name());
                }
            }
            if (commit) moveTask(task, task == root ? null : task.getParentId(), targetId, newKey, retained, userId);
        }
        if (commit) {
            moves.clearInaccessibleFavorites(ids, targetId);
            if (root.getParentId() != null) {
                hierarchy.completeEligibleParentChain(root.getParentId(), userId, LocalDateTime.now());
            }
        }
        return new TaskMoveResponse(sourceId, targetId, tree.size() - 1, attachments,
                List.copyOf(removed.values()), List.copyOf(changes));
    }

    private List<Task> loadTree(Task root, boolean lock) {
        List<Task> tree = new ArrayList<>();
        tree.add(root);
        Set<Long> visited = new HashSet<>();
        visited.add(root.getId());
        // 移出会触发原父链的自动完成，先确认整条父链都在源空间内。
        Long parentId = root.getParentId();
        while (parentId != null) {
            Task parent = tasks.selectById(parentId);
            if (parent == null || !root.getProjectId().equals(parent.getProjectId()) || !visited.add(parentId)) {
                throw new ConflictOperationException("任务父级缺失、成环或跨空间，无法移动");
            }
            parentId = parent.getParentId();
        }
        List<Long> level = List.of(root.getId());
        while (!level.isEmpty()) {
            List<Task> children = lock ? moves.lockChildren(level) : moves.selectChildren(level);
            for (Task child : children) {
                if (!visited.add(child.getId()) || !root.getProjectId().equals(child.getProjectId())) {
                    throw new ConflictOperationException("任务层级存在循环或跨空间关联，无法移动");
                }
            }
            tree.addAll(children);
            level = children.stream().map(Task::getId).toList();
        }
        return tree;
    }

    private void moveTask(Task task, Long parentId, Long targetId, String newKey, List<TaskAssignee> retained, Long actor) {
        Long id = task.getId();
        if (moves.move(id, task.getProjectId(), targetId, task.getTaskKey(), newKey, parentId) != 1) {
            throw new ConflictOperationException("任务已变更，请刷新后重试");
        }
        if (!task.getLabels().isEmpty()) {
            labels.replaceTaskLabels(id, targetId, task.getLabels().stream().map(label -> {
                TaskLabelItemRequest item = new TaskLabelItemRequest();
                item.setName(label.getName());
                return item;
            }).toList());
        }
        if (!task.getAssignees().equals(retained)) {
            Set<String> keys = new TreeSet<>();
            retained.forEach(a -> keys.add(a.key()));
            assignees.replaceTaskAssignees(id, List.copyOf(keys));
            activities.recordAssigneeChange(id, actor, task.getAssignees(), retained);
        }
        // 关联的评论和附件由稳定任务主键持有，索引任务与移动在同一事务入队。
        activities.recordFieldChange(id, actor, "taskKey", task.getTaskKey(), newKey);
        events.publishEvent(new ProjectContentSemanticIndexRequestedEvent(ProjectContentType.TASK, id));
    }
}
