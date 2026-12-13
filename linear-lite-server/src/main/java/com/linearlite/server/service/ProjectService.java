package com.linearlite.server.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.linearlite.server.entity.Project;
import com.linearlite.server.entity.ProjectInvitation;
import com.linearlite.server.entity.ProjectMember;
import com.linearlite.server.entity.Task;
import com.linearlite.server.exception.ForbiddenOperationException;
import com.linearlite.server.exception.ResourceNotFoundException;
import com.linearlite.server.mapper.ProjectInvitationMapper;
import com.linearlite.server.mapper.ProjectMemberMapper;
import com.linearlite.server.mapper.ProjectMapper;
import com.linearlite.server.mapper.TaskMapper;
import com.linearlite.server.mapper.UserMapper;
import com.linearlite.server.entity.User;
import com.linearlite.server.dto.UserSummaryDto;
import com.linearlite.server.dto.ProjectSummaryResponse;
import com.linearlite.server.util.EmailNormalization;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * 项目业务：列表、创建。
 */
@Service
public class ProjectService {

    private final ProjectMapper projectMapper;
    private final TaskMapper taskMapper;
    private final ProjectMemberMapper projectMemberMapper;
    private final ProjectInvitationMapper projectInvitationMapper;
    private final UserMapper userMapper;
    private final EmailService emailService;
    private final LabelService labelService;
    private final ProjectEmailPreferenceService projectEmailPreferenceService;
    private final ProjectAccessGuard projectAccessGuard;
    private final ProjectLifecycleService projectLifecycleService;

    public ProjectService(
            ProjectMapper projectMapper,
            TaskMapper taskMapper,
            ProjectMemberMapper projectMemberMapper,
            ProjectInvitationMapper projectInvitationMapper,
            UserMapper userMapper,
            EmailService emailService,
            LabelService labelService,
            ProjectEmailPreferenceService projectEmailPreferenceService,
            ProjectAccessGuard projectAccessGuard,
            ProjectLifecycleService projectLifecycleService) {
        this.projectMapper = projectMapper;
        this.taskMapper = taskMapper;
        this.projectMemberMapper = projectMemberMapper;
        this.projectInvitationMapper = projectInvitationMapper;
        this.userMapper = userMapper;
        this.emailService = emailService;
        this.labelService = labelService;
        this.projectEmailPreferenceService = projectEmailPreferenceService;
        this.projectAccessGuard = projectAccessGuard;
        this.projectLifecycleService = projectLifecycleService;
    }

    /**
     * 返回全部项目列表（侧边栏用）。
     */
    @Transactional(readOnly = true)
    public List<ProjectSummaryResponse> list(Long currentUserId) {
        requireMemberUserId(currentUserId);
        List<ProjectMember> memberships = projectMemberMapper.selectList(
                new LambdaQueryWrapper<ProjectMember>()
                        .eq(ProjectMember::getUserId, currentUserId)
                        .orderByAsc(ProjectMember::getSortOrder)
                        .orderByAsc(ProjectMember::getId));
        if (memberships.isEmpty()) {
            return List.of();
        }
        List<Long> projectIds = memberships.stream().map(ProjectMember::getProjectId).distinct().toList();
        Map<Long, Project> projectsById = projectMapper.selectBatchIds(projectIds).stream()
                .collect(Collectors.toMap(Project::getId, project -> project));
        return memberships.stream()
                .map(member -> {
                    Long projectId = member.getProjectId();
                    Project project = projectsById.get(projectId);
                    if (project == null) {
                        throw new ResourceNotFoundException("项目不存在: " + projectId);
                    }
                    return ProjectSummaryResponse.of(project, member.getPinned());
                })
                .toList();
    }

    @Transactional(rollbackFor = Exception.class)
    public void setPinned(Long projectId, Long userId, Boolean pinned) {
        if (pinned == null) throw new IllegalArgumentException("pinned 不能为空");
        ProjectAccessGuard.requireStandard(projectAccessGuard.requireWritable(projectId, userId));
        projectMemberMapper.setPinned(projectId, userId, pinned);
    }

    public void setArchived(Long projectId, Long userId, Boolean archived) {
        if (archived == null) throw new IllegalArgumentException("archived 不能为空");
        projectLifecycleService.setArchived(projectId, userId, archived);
    }

    /**
     * 排序必须恰好覆盖当前用户已置顶的活跃普通项目。
     */
    @Transactional(rollbackFor = Exception.class)
    public void reorder(List<Long> projectIds, Long currentUserId) {
        requireMemberUserId(currentUserId);
        List<ProjectMember> memberships = projectMemberMapper.selectList(
                new LambdaQueryWrapper<ProjectMember>().eq(ProjectMember::getUserId, currentUserId)
                        .eq(ProjectMember::getPinned, true)
                        .inSql(ProjectMember::getProjectId,
                                "SELECT id FROM projects WHERE kind = 'STANDARD' AND archived_at IS NULL")
                        .orderByAsc(ProjectMember::getProjectId).last("FOR UPDATE"));
        if (memberships.isEmpty()) {
            if (projectIds == null || projectIds.isEmpty()) {
                return;
            }
            throw new IllegalArgumentException("项目顺序与当前用户项目不一致");
        }
        if (projectIds == null || projectIds.stream().anyMatch(Objects::isNull)) {
            throw new IllegalArgumentException("项目顺序不能为空");
        }
        Set<Long> memberProjectIds = memberships.stream()
                .map(ProjectMember::getProjectId)
                .collect(Collectors.toSet());
        Set<Long> requestedProjectIds = new HashSet<>(projectIds);
        if (requestedProjectIds.size() != projectIds.size()
                || requestedProjectIds.size() != memberProjectIds.size()
                || !requestedProjectIds.equals(memberProjectIds)) {
            throw new IllegalArgumentException("项目顺序与当前用户项目不一致");
        }
        Map<Long, ProjectMember> membershipsByProjectId = new HashMap<>();
        for (ProjectMember membership : memberships) {
            membershipsByProjectId.put(membership.getProjectId(), membership);
        }
        for (int index = 0; index < projectIds.size(); index++) {
            ProjectMember membership = new ProjectMember();
            membership.setId(membershipsByProjectId.get(projectIds.get(index)).getId());
            membership.setSortOrder(index);
            projectMemberMapper.updateById(membership);
        }
    }

    /**
     * 返回项目成员列表（负责人选择用）。
     */
    public List<UserSummaryDto> listMembers(Long projectId, Long currentUserId) {
        requireProjectMember(projectId, currentUserId);
        List<ProjectMember> members = projectMemberMapper.selectList(
                new LambdaQueryWrapper<ProjectMember>()
                        .eq(ProjectMember::getProjectId, projectId));
        if (members.isEmpty()) {
            return List.of();
        }
        Set<Long> memberIds = members.stream()
                .map(ProjectMember::getUserId)
                .collect(Collectors.toCollection(LinkedHashSet::new));
        List<User> users = userMapper.selectBatchIds(memberIds).stream()
                .sorted(java.util.Comparator.comparing(User::getUsername))
                .toList();
        return users.stream()
                .map(u -> new UserSummaryDto(u.getId(), u.getUsername(), u.getAvatarUrl(),
                        u.getPrincipalType(), u.getAgentKey()))
                .collect(Collectors.toList());
    }

    /**
     * 创建项目。name、identifier 必填；identifier 需唯一。
     */
    @Transactional(rollbackFor = Exception.class)
    public ProjectSummaryResponse create(String name, String identifier, Long creatorId) {
        if (name == null || name.isBlank()) {
            throw new IllegalArgumentException("项目名称不能为空");
        }
        if (identifier == null || identifier.isBlank()) {
            throw new IllegalArgumentException("项目标识不能为空");
        }
        if (creatorId == null) {
            throw new IllegalArgumentException("项目创建者不能为空");
        }
        String trimmedId = standardIdentifier(identifier);
        Project project = new Project();
        project.setName(name.trim());
        project.setIdentifier(trimmedId);
        project.setCreatorId(creatorId);
        try {
            projectMapper.insert(project);
        } catch (DuplicateKeyException duplicate) {
            throw new IllegalArgumentException("项目标识已存在: " + trimmedId, duplicate);
        }
        ProjectMember owner = addOwner(project, creatorId);
        projectEmailPreferenceService.initializeForProject(project.getId());
        return ProjectSummaryResponse.of(projectMapper.selectById(project.getId()), owner.getPinned());
    }

    /**
     * 更新项目。仅更新非空字段；identifier 需唯一（排除自身）。
     */
    @Transactional(rollbackFor = Exception.class)
    public ProjectSummaryResponse update(Long id, String name, String identifier, Long currentUserId) {
        Project existing = projectMapper.selectByIdForUpdate(id);
        if (existing == null) {
            throw new ResourceNotFoundException("项目不存在: " + id);
        }
        requireProjectMember(id, currentUserId);
        ProjectAccessGuard.requireStandard(existing);
        ProjectAccessGuard.requireActive(existing);
        if (name != null && !name.isBlank()) {
            existing.setName(name.trim());
        }
        if (identifier != null && !identifier.isBlank()) {
            String trimmedId = standardIdentifier(identifier);
            if (!trimmedId.equals(existing.getIdentifier())) {
                Long taskCount = taskMapper.selectCount(
                        new LambdaQueryWrapper<Task>().eq(Task::getProjectId, id));
                if (taskCount != null && taskCount > 0) {
                    throw new IllegalArgumentException("项目已有任务，不能修改项目标识");
                }
                existing.setIdentifier(trimmedId);
            }
        }
        try {
            projectMapper.updateById(existing);
        } catch (DuplicateKeyException duplicate) {
            throw new IllegalArgumentException("项目标识已存在: " + existing.getIdentifier(), duplicate);
        }
        ProjectMember member = projectMemberMapper.selectOne(new LambdaQueryWrapper<ProjectMember>()
                .eq(ProjectMember::getProjectId, id).eq(ProjectMember::getUserId, currentUserId));
        return ProjectSummaryResponse.of(existing, member.getPinned());
    }

    @Transactional(rollbackFor = Exception.class)
    public void invite(Long projectId, Long currentUserId, String email) {
        Project project = projectMapper.selectByIdForUpdate(projectId);
        if (project == null) {
            throw new ResourceNotFoundException("项目不存在: " + projectId);
        }
        requireProjectMember(projectId, currentUserId);
        ProjectAccessGuard.requireStandard(project);
        ProjectAccessGuard.requireActive(project);
        if (!currentUserId.equals(project.getCreatorId())) {
            throw new ForbiddenOperationException("只有项目创建者可以邀请成员");
        }
        String normalizedEmail = requireEmail(email);

        User existingUser = userMapper.selectOne(
                new LambdaQueryWrapper<User>().eq(User::getEmail, normalizedEmail).last("LIMIT 1"));
        if (existingUser != null) {
            Long memberExists = projectMemberMapper.selectCount(
                    new LambdaQueryWrapper<ProjectMember>()
                            .eq(ProjectMember::getProjectId, projectId)
                            .eq(ProjectMember::getUserId, existingUser.getId())
            );
            if (memberExists != null && memberExists > 0) {
                throw new IllegalArgumentException("该邮箱已在项目中");
            }
        }

        Long invitationExists = projectInvitationMapper.selectCount(
                new LambdaQueryWrapper<ProjectInvitation>()
                        .eq(ProjectInvitation::getProjectId, projectId)
                        .eq(ProjectInvitation::getEmail, normalizedEmail)
                        .isNull(ProjectInvitation::getAcceptedAt)
        );
        if (invitationExists != null && invitationExists > 0) {
            throw new IllegalArgumentException("该邮箱已被邀请");
        }

        ProjectInvitation invitation = new ProjectInvitation();
        invitation.setProjectId(projectId);
        invitation.setEmail(normalizedEmail);
        invitation.setInvitedBy(currentUserId);
        invitation.setCreatedAt(LocalDateTime.now());
        projectInvitationMapper.insert(invitation);
        emailService.sendProjectInvitation(normalizedEmail, project.getName());
    }

    public void delete(Long id, Long currentUserId) {
        projectLifecycleService.deleteProject(id, currentUserId);
    }

    public void requireProjectMember(Long projectId, Long userId) {
        projectAccessGuard.requireMember(projectId, userId);
    }

    public void requireProjectOwner(Long projectId, Long userId) {
        projectAccessGuard.requireOwner(projectId, userId);
    }

    public Project loadProject(Long projectId) {
        Project project = projectMapper.selectById(projectId);
        if (project == null) {
            throw new ResourceNotFoundException("项目不存在: " + projectId);
        }
        return project;
    }

    private static String standardIdentifier(String value) {
        String trimmed = value.trim();
        if (!Project.IDENTIFIER_PATTERN.matcher(trimmed).matches()) {
            throw new IllegalArgumentException("项目标识须为 1 到 16 位英文字母、数字、下划线或连字符");
        }
        String id = trimmed.toUpperCase(java.util.Locale.ROOT);
        if (id.matches("PER[0-9A-Z]{13}")) {
            throw new IllegalArgumentException("项目标识为个人空间保留");
        }
        return id;
    }

    // 仅在注册事务内创建，不走普通项目的邮件、集成初始化。
    void createPersonalSpace(Long userId) {
        Project project = new Project();
        project.setKind(Project.Kind.PERSONAL);
        project.setCreatorId(userId);
        project.setName("个人空间");
        String suffix = Long.toString(userId, 36).toUpperCase(java.util.Locale.ROOT);
        project.setIdentifier("PER" + "0".repeat(13 - suffix.length()) + suffix);
        projectMapper.insert(project);
        addOwner(project, userId);
    }

    boolean deferInvitation(Long projectId) {
        Project project = projectMapper.selectByIdForUpdate(projectId);
        return project == null || project.getKind() != Project.Kind.STANDARD || project.getArchivedAt() != null;
    }

    private ProjectMember addOwner(Project project, Long userId) {
        ProjectMember member = new ProjectMember();
        member.setProjectId(project.getId());
        member.setUserId(userId);
        member.setRole("owner");
        member.setPinned(project.getKind() == Project.Kind.STANDARD);
        member.setSortOrder(nextSortOrder(userId));
        member.setCreatedAt(LocalDateTime.now());
        projectMemberMapper.insert(member);
        return member;
    }

    private int nextSortOrder(Long userId) {
        return projectMemberMapper.selectList(
                        new LambdaQueryWrapper<ProjectMember>().eq(ProjectMember::getUserId, userId))
                .stream()
                .map(ProjectMember::getSortOrder)
                .max(Integer::compareTo)
                .orElse(-1) + 1;
    }

    private void requireMemberUserId(Long currentUserId) {
        if (currentUserId == null) {
            throw new IllegalArgumentException("当前用户未登录");
        }
    }

    private String requireEmail(String email) {
        return EmailNormalization.normalizeAndValidate(
                email,
                "邮箱格式不正确",
                "邮箱格式不正确");
    }
}
