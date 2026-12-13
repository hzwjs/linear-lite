package com.linearlite.server.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.linearlite.server.dto.AssigneeOption;
import com.linearlite.server.dto.TaskAssignee;
import com.linearlite.server.entity.ExternalAssignee;
import com.linearlite.server.entity.ProjectMember;
import com.linearlite.server.entity.User;
import com.linearlite.server.mapper.ExternalAssigneeMapper;
import com.linearlite.server.mapper.ProjectMemberMapper.MemberAssigneeRow;
import com.linearlite.server.mapper.ProjectMemberMapper;
import com.linearlite.server.mapper.TaskAssigneeMapper;
import com.linearlite.server.mapper.UserMapper;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.dao.DuplicateKeyException;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

@Service
public class AssigneeService {
    private static final Pattern KEY = Pattern.compile("^(user|external):([1-9][0-9]*)$");
    private final UserMapper userMapper;
    private final ProjectMemberMapper projectMemberMapper;
    private final ExternalAssigneeMapper externalAssigneeMapper;
    private final TaskAssigneeMapper taskAssigneeMapper;

    public AssigneeService(UserMapper userMapper, ProjectMemberMapper projectMemberMapper,
                           ExternalAssigneeMapper externalAssigneeMapper, TaskAssigneeMapper taskAssigneeMapper) {
        this.userMapper = userMapper;
        this.projectMemberMapper = projectMemberMapper;
        this.externalAssigneeMapper = externalAssigneeMapper;
        this.taskAssigneeMapper = taskAssigneeMapper;
    }

    public List<AssigneeOption> listProjectAssignees(Long projectId) {
        List<AssigneeOption> options = new ArrayList<>();
        for (MemberAssigneeRow row : projectMemberMapper.selectAssignees(projectId)) {
            options.add(new AssigneeOption(userKey(row.userId()), row.username(), row.avatarUrl(), row.principalType()));
        }
        for (ExternalAssignee row : externalAssigneeMapper.selectByProject(projectId)) {
            options.add(new AssigneeOption(externalKey(row.getId()), row.getDisplayName(), null, "external"));
        }
        return options;
    }

    public void fillTaskAssignees(List<? extends AssigneeTask> tasks) {
        if (tasks.isEmpty()) return;
        List<Long> ids = tasks.stream().map(AssigneeTask::getId).distinct().toList();
        Map<Long, List<TaskAssignee>> assignments = new HashMap<>();
        for (TaskAssigneeMapper.AssigneeRow row : taskAssigneeMapper.selectForTasks(ids)) {
            parseTaskKey(row.assigneeKey());
            if (row.name() == null) {
                throw new IllegalStateException("负责人不存在或不属于当前项目: " + row.assigneeKey());
            }
            assignments.computeIfAbsent(row.taskId(), ignored -> new ArrayList<>())
                    .add(new TaskAssignee(row.assigneeKey(), row.name()));
        }
        for (AssigneeTask task : tasks) {
            task.setAssignees(List.copyOf(assignments.getOrDefault(task.getId(), List.of())));
        }
    }

    public List<String> requireProjectAssignees(Long projectId, List<String> keys, Set<String> existingKeys) {
        TreeSet<String> uniqueKeys = new TreeSet<>();
        for (String key : keys) {
            if (key == null || !existingKeys.contains(key) && !uniqueKeys.contains(key)) {
                requireProjectAssignee(projectId, key);
            }
            uniqueKeys.add(key);
        }
        return List.copyOf(uniqueKeys);
    }

    public boolean isAssignedToUser(Long taskId, Long userId) {
        return userId != null && taskAssigneeMapper.exists(taskId, userKey(userId));
    }

    public void insertTaskAssignees(Long taskId, List<String> validatedKeys) {
        if (!validatedKeys.isEmpty()) taskAssigneeMapper.insertForTask(taskId, validatedKeys);
    }

    /** 调用方持有任务行锁，负责人变更与任务写入共用事务。 */
    public void replaceTaskAssignees(Long taskId, List<String> validatedKeys) {
        taskAssigneeMapper.deleteForTask(taskId);
        insertTaskAssignees(taskId, validatedKeys);
    }

    public String requireProjectAssignee(Long projectId, String key) {
        KeyParts parts = parse(key);
        if (parts == null) throw new IllegalArgumentException("assigneeKey 格式无效");
        if (parts.kind.equals("user")) {
            User user = userMapper.selectById(parts.id);
            if (user == null || projectMemberMapper.selectCount(new LambdaQueryWrapper<ProjectMember>()
                    .eq(ProjectMember::getProjectId, projectId).eq(ProjectMember::getUserId, parts.id)) == 0) {
                throw new IllegalArgumentException("负责人不是当前项目成员");
            }
            return key;
        }
        ExternalAssignee external = externalAssigneeMapper.selectById(parts.id);
        if (external == null || !projectId.equals(external.getProjectId())) {
            throw new IllegalArgumentException("外部负责人不属于当前项目");
        }
        return key;
    }

    @Transactional
    public String registerExternal(Long projectId, String displayName) {
        String name = displayName == null ? "" : displayName.trim();
        if (name.isEmpty() || name.length() > 128) throw new IllegalArgumentException("外部负责人名称无效");
        ExternalAssignee existing = externalAssigneeMapper.selectByProjectAndName(projectId, name);
        if (existing != null) return externalKey(existing.getId());
        ExternalAssignee external = new ExternalAssignee();
        external.setProjectId(projectId);
        external.setDisplayName(name);
        try {
            externalAssigneeMapper.insert(external);
        } catch (DuplicateKeyException ignored) {
            ExternalAssignee winner = externalAssigneeMapper.selectByProjectAndName(projectId, name);
            if (winner == null) throw ignored;
            return externalKey(winner.getId());
        }
        return externalKey(external.getId());
    }

    public static String userKey(Long userId) { return userId == null ? null : "user:" + userId; }
    public static String externalKey(Long id) { return "external:" + id; }

    /** 从负责人键解析站内消息接收人；外部负责人没有站内账号。 */
    public static Long userId(String key) {
        KeyParts parts = parseTaskKey(key);
        return parts != null && parts.kind.equals("user") ? parts.id : null;
    }

    private static KeyParts parse(String key) {
        if (key == null) return null;
        Matcher matcher = KEY.matcher(key);
        if (!matcher.matches()) return null;
        try { return new KeyParts(matcher.group(1), Long.parseLong(matcher.group(2))); }
        catch (NumberFormatException ignored) { return null; }
    }

    private static KeyParts parseTaskKey(String key) {
        KeyParts parts = parse(key);
        if (key != null && parts == null) throw new IllegalStateException("负责人键格式无效: " + key);
        return parts;
    }

    private record KeyParts(String kind, Long id) {}

    public interface AssigneeTask {
        Long getId();
        void setAssignees(List<TaskAssignee> assignees);
    }
}
