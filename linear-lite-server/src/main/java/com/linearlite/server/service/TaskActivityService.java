package com.linearlite.server.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.linearlite.server.dto.TaskAssignee;
import com.linearlite.server.dto.TaskChangeRecord;
import com.linearlite.server.dto.TaskActivityResponse;
import com.linearlite.server.entity.Task;
import com.linearlite.server.entity.TaskActivity;
import com.linearlite.server.entity.User;
import com.linearlite.server.mapper.TaskActivityMapper;
import com.linearlite.server.mapper.UserMapper;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.annotation.Isolation;

import java.time.LocalDateTime;
import java.util.Collections;
import java.util.List;
import java.util.Set;
import java.util.Objects;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;

@Service
public class TaskActivityService {

    private static final Set<String> PROJECT_STATE_CHANGE_FIELDS = Set.of("progressPercent", "status");

    private final TaskActivityMapper taskActivityMapper;
    private final UserMapper userMapper;
    private final TaskPermissionGuard taskPermissionGuard;

    public TaskActivityService(
            TaskActivityMapper taskActivityMapper,
            UserMapper userMapper,
            TaskPermissionGuard taskPermissionGuard) {
        this.taskActivityMapper = taskActivityMapper;
        this.userMapper = userMapper;
        this.taskPermissionGuard = taskPermissionGuard;
    }

    public void recordAction(Long taskId, Long userId, String actionType) {
        TaskActivity activity = new TaskActivity();
        activity.setTaskId(taskId);
        activity.setUserId(userId);
        activity.setActionType(actionType);
        activity.setCreatedAt(LocalDateTime.now());
        taskActivityMapper.insert(activity);
    }

    private static final int CHANGED_FIELD_COALESCE_MINUTES = 2;
    private static final int GENERAL_VALUE_MAX_CHARS = 256;
    private static final int COALESCE_LOOKBACK_LIMIT = 200;
    private static final Set<String> COALESCE_FIELDS = Set.of(
            "title", "dueDate", "plannedStartDate", "labels");

    public void recordFieldChange(Long taskId, Long userId, String fieldName, String oldValue, String newValue) {
        recordFieldChangeAt(taskId, userId, fieldName, oldValue, newValue, LocalDateTime.now());
    }

    public void recordFieldChangeAt(Long taskId, Long userId, String fieldName, String oldValue, String newValue,
                                    LocalDateTime occurredAt) {
        String compactOld = compactValue(fieldName, oldValue);
        String compactNew = compactValue(fieldName, newValue);
        if (Objects.equals(compactOld, compactNew)) {
            return;
        }
        if (shouldCoalesce(fieldName)) {
            LocalDateTime cutoff = occurredAt.minusMinutes(coalesceMinutesFor(fieldName));
            Page<TaskActivity> page = new Page<>(1, COALESCE_LOOKBACK_LIMIT);
            List<TaskActivity> last = taskActivityMapper.selectPage(page,
                    new LambdaQueryWrapper<TaskActivity>()
                            .eq(TaskActivity::getTaskId, taskId)
                            .eq(TaskActivity::getUserId, userId)
                            .eq(TaskActivity::getActionType, "changed")
                            .eq(TaskActivity::getFieldName, fieldName)
                            .ge(TaskActivity::getCreatedAt, cutoff)
                            .orderByDesc(TaskActivity::getCreatedAt, TaskActivity::getId))
                    .getRecords();
            if (!last.isEmpty()) {
                TaskActivity act = last.get(0);
                TaskActivity oldest = last.get(last.size() - 1);
                act.setOldValue(oldest.getOldValue());
                act.setNewValue(compactNew);
                act.setCreatedAt(occurredAt);
                taskActivityMapper.updateById(act);
                deleteDuplicateActivities(last, act.getId());
                return;
            }
        }
        TaskActivity activity = new TaskActivity();
        activity.setTaskId(taskId);
        activity.setUserId(userId);
        activity.setActionType("changed");
        activity.setFieldName(fieldName);
        activity.setOldValue(compactOld);
        activity.setNewValue(compactNew);
        activity.setCreatedAt(occurredAt);
        taskActivityMapper.insert(activity);
    }

    public void recordAssigneeChange(Long taskId, Long userId, List<TaskAssignee> oldAssignees, List<TaskAssignee> newAssignees) {
        // 同名负责人也可能是不同身份，调用方按负责人键判定变化。
        TaskActivity activity = new TaskActivity();
        activity.setTaskId(taskId);
        activity.setUserId(userId);
        activity.setActionType("changed");
        activity.setFieldName("assignees");
        activity.setOldValue(assigneeNames(oldAssignees));
        activity.setNewValue(assigneeNames(newAssignees));
        activity.setCreatedAt(LocalDateTime.now());
        taskActivityMapper.insert(activity);
    }

    private static String assigneeNames(List<TaskAssignee> assignees) {
        return assignees.isEmpty() ? null : assignees.stream().map(TaskAssignee::name).collect(Collectors.joining("、"));
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public List<TaskActivityResponse> listByTaskKey(String taskKey, Long userId, int limit) {
        Task task = taskPermissionGuard.requireTaskAccessByKey(taskKey, userId);
        Page<TaskActivity> page = new Page<>(1, limit);
        List<TaskActivity> activities = taskActivityMapper.selectPage(page,
                new LambdaQueryWrapper<TaskActivity>()
                        .eq(TaskActivity::getTaskId, task.getId())
                        .notIn(TaskActivity::getActionType, List.of("favorited", "unfavorited"))
                        .and(query -> query.isNull(TaskActivity::getFieldName)
                                .or()
                                .ne(TaskActivity::getFieldName, "description"))
                        .orderByDesc(TaskActivity::getCreatedAt, TaskActivity::getId))
                .getRecords();
        if (activities.isEmpty()) {
            return Collections.emptyList();
        }
        List<Long> userIds = activities.stream()
                .map(TaskActivity::getUserId)
                .filter(id -> id != null)
                .distinct()
                .toList();
        Map<Long, User> usersById = userIds.isEmpty()
                ? Collections.emptyMap()
                : userMapper.selectBatchIds(userIds).stream()
                .collect(Collectors.toMap(User::getId, Function.identity()));

        return activities.stream().map(activity -> {
            TaskActivityResponse response = new TaskActivityResponse();
            response.setId(activity.getId());
            response.setActionType(activity.getActionType());
            response.setFieldName(activity.getFieldName());
            response.setOldValue(activity.getOldValue());
            response.setNewValue(activity.getNewValue());
            response.setCreatedAt(activity.getCreatedAt());
            User actor = usersById.get(activity.getUserId());
            response.setActorName(actor != null ? actor.getUsername() : "Someone");
            return response;
        }).toList();
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public List<TaskChangeRecord> listProjectTaskChangesForMcp(
            Long projectId, LocalDateTime from, LocalDateTime to, List<String> fields,
            Long afterId, int limit, Long userId) {
        if (projectId == null || projectId <= 0) {
            throw new IllegalArgumentException("projectId 必须是正整数");
        }
        if (from == null || to == null || !from.isBefore(to)) {
            throw new IllegalArgumentException("from 必须早于 to");
        }
        if (fields == null || fields.isEmpty()
                || fields.stream().anyMatch(field -> field == null || !PROJECT_STATE_CHANGE_FIELDS.contains(field))) {
            throw new IllegalArgumentException("fields 允许 progressPercent 和 status");
        }
        if (afterId != null && afterId <= 0) {
            throw new IllegalArgumentException("cursor 必须是正整数");
        }
        if (limit < 1 || limit > 200) {
            throw new IllegalArgumentException("limit 必须在 1 到 200 之间");
        }
        taskPermissionGuard.requireProjectMember(projectId, userId);
        return taskActivityMapper.selectMcpProjectTaskChanges(
                projectId, from, to, List.copyOf(fields), afterId, limit + 1);
    }

    private Map<Long, String> resolveUserNames(List<Long> userIds) {
        List<Long> filtered = userIds.stream().filter(id -> id != null).distinct().toList();
        if (filtered.isEmpty()) {
            return Collections.emptyMap();
        }
        return userMapper.selectBatchIds(filtered).stream()
                .collect(Collectors.toMap(User::getId, User::getUsername));
    }

    private void deleteDuplicateActivities(List<TaskActivity> activities, Long keepId) {
        List<Long> duplicateIds = activities.stream()
                .map(TaskActivity::getId)
                .filter(id -> id != null && !id.equals(keepId))
                .toList();
        if (duplicateIds.isEmpty()) {
            return;
        }
        taskActivityMapper.delete(new LambdaQueryWrapper<TaskActivity>().in(TaskActivity::getId, duplicateIds));
    }

    private static boolean shouldCoalesce(String fieldName) {
        return fieldName != null && COALESCE_FIELDS.contains(fieldName);
    }

    private static int coalesceMinutesFor(String fieldName) {
        return CHANGED_FIELD_COALESCE_MINUTES;
    }

    private static String compactValue(String fieldName, String value) {
        if (value == null) {
            return null;
        }
        if (value.length() <= GENERAL_VALUE_MAX_CHARS) {
            return value;
        }
        return value.substring(0, GENERAL_VALUE_MAX_CHARS) + "… [len=" + value.length() + "]";
    }

}
