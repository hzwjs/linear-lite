package com.linearlite.server.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.linearlite.server.entity.Project;
import com.linearlite.server.entity.ProjectMember;
import com.linearlite.server.exception.ForbiddenOperationException;
import com.linearlite.server.exception.ConflictOperationException;
import com.linearlite.server.exception.ResourceNotFoundException;
import com.linearlite.server.mapper.ProjectMemberMapper;
import com.linearlite.server.mapper.ProjectMapper;
import org.springframework.stereotype.Service;

@Service
public class ProjectAccessGuard {
    private final ProjectMapper projectMapper;
    private final ProjectMemberMapper projectMemberMapper;

    public ProjectAccessGuard(ProjectMapper projectMapper, ProjectMemberMapper projectMemberMapper) {
        this.projectMapper = projectMapper;
        this.projectMemberMapper = projectMemberMapper;
    }

    public void requireMember(Long projectId, Long userId) {
        if (userId == null) {
            throw new IllegalArgumentException("当前用户未登录");
        }
        Long count = projectMemberMapper.selectCount(new LambdaQueryWrapper<ProjectMember>()
                .eq(ProjectMember::getProjectId, projectId)
                .eq(ProjectMember::getUserId, userId));
        if (count == null || count == 0) {
            throw new ForbiddenOperationException("你不是该项目成员");
        }
    }

    public static void requireStandard(Project project) {
        if (project.getKind() != Project.Kind.STANDARD) {
            throw new ForbiddenOperationException("个人空间不支持此项目操作");
        }
    }

    public static void requireActive(Project project) {
        if (project.getArchivedAt() != null) {
            throw new ConflictOperationException("已归档项目只允许查看");
        }
    }

    public Project requireActiveMember(Long projectId, Long userId) {
        requireMember(projectId, userId);
        Project project = projectMapper.selectById(projectId);
        if (project == null) throw new ResourceNotFoundException("项目不存在: " + projectId);
        requireActive(project);
        return project;
    }

    /** 必须在业务写事务中调用，项目行锁把归档、移动和内容变更串行化。 */
    public Project requireWritable(Long projectId, Long userId) {
        Project project = lockMemberProject(projectId, userId);
        requireActive(project);
        return project;
    }

    private Project lockMemberProject(Long projectId, Long userId) {
        Project project = projectMapper.selectByIdForUpdate(projectId);
        if (project == null) {
            throw new ResourceNotFoundException("项目不存在: " + projectId);
        }
        requireMember(projectId, userId);
        return project;
    }

    /** 锁定普通项目并校验创建者，允许读取其归档状态。 */
    Project lockStandardOwner(Long projectId, Long userId) {
        Project project = lockMemberProject(projectId, userId);
        requireStandard(project);
        if (!userId.equals(project.getCreatorId())) {
            throw new ForbiddenOperationException("只有项目创建者可以执行此操作");
        }
        return project;
    }

    public void requireOwner(Long projectId, Long userId) {
        requireActive(lockStandardOwner(projectId, userId));
    }

    /** 在预览的只读快照中校验源与目标的移动权限。 */
    public Project requireMovePreviewAccess(Long sourceProjectId, Long targetProjectId, Long userId) {
        requireDifferentMoveProjects(sourceProjectId, targetProjectId);
        Project source = requireActiveMember(sourceProjectId, userId);
        Project target = requireActiveMember(targetProjectId, userId);
        return requireMoveOwnership(source, target, userId);
    }

    /** 源与目标锁顺序固定，避免双向移动死锁。调用者须继续锁定和复核实际资源归属。 */
    public Project requireWritableForMove(Long sourceProjectId, Long targetProjectId, Long userId) {
        requireDifferentMoveProjects(sourceProjectId, targetProjectId);
        boolean sourceFirst = sourceProjectId < targetProjectId;
        Project first = requireWritable(sourceFirst ? sourceProjectId : targetProjectId, userId);
        Project second = requireWritable(sourceFirst ? targetProjectId : sourceProjectId, userId);
        return requireMoveOwnership(sourceFirst ? first : second, sourceFirst ? second : first, userId);
    }

    private static void requireDifferentMoveProjects(Long sourceProjectId, Long targetProjectId) {
        if (sourceProjectId == null || targetProjectId == null || sourceProjectId.equals(targetProjectId)) {
            throw new IllegalArgumentException("请选择不同的源空间和目标空间");
        }
    }

    private static Project requireMoveOwnership(Project source, Project target, Long userId) {
        if (!userId.equals(source.getCreatorId())) {
            throw new ForbiddenOperationException("只有源空间的创建者可以移出内容");
        }
        if (target.getKind() == Project.Kind.PERSONAL && !userId.equals(target.getCreatorId())) {
            throw new ForbiddenOperationException("只能移入本人的个人空间");
        }
        return target;
    }
}
