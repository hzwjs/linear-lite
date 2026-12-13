package com.linearlite.server.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.linearlite.server.entity.Task;
import com.linearlite.server.entity.Project;
import com.linearlite.server.exception.ConflictOperationException;
import com.linearlite.server.exception.ResourceNotFoundException;
import com.linearlite.server.mapper.TaskMapper;
import org.springframework.stereotype.Service;

@Service
public class TaskPermissionGuard {

    private final TaskMapper taskMapper;
    private final ProjectAccessGuard projectAccessGuard;

    public TaskPermissionGuard(TaskMapper taskMapper, ProjectAccessGuard projectAccessGuard) {
        this.taskMapper = taskMapper;
        this.projectAccessGuard = projectAccessGuard;
    }

    public void requireProjectMember(Long projectId, Long userId) {
        projectAccessGuard.requireMember(projectId, userId);
    }

    /** 与项目归档及跨空间移动使用相同的项目→任务加锁顺序。 */
    public Task lockForWrite(Task observed, Long userId) {
        Project project = projectAccessGuard.requireWritable(observed.getProjectId(), userId);
        Task current = taskMapper.selectByIdForUpdate(observed.getId());
        if (current == null || !observed.getProjectId().equals(current.getProjectId())
                || !observed.getTaskKey().equals(current.getTaskKey())) {
            throw new ConflictOperationException("任务已移动或删除，请刷新后重试");
        }
        current.setProjectKind(project.getKind().name());
        return current;
    }

    public Task requireTaskAccessByKey(String taskKey, Long userId) {
        if (taskKey == null || taskKey.isBlank()) {
            throw new IllegalArgumentException("任务 ID 不能为空");
        }
        Task task = taskMapper.selectOne(new LambdaQueryWrapper<Task>().eq(Task::getTaskKey, taskKey));
        if (task == null) {
            throw new ResourceNotFoundException("任务不存在: " + taskKey);
        }
        requireProjectMember(task.getProjectId(), userId);
        return task;
    }
}
