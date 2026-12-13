package com.linearlite.server.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.linearlite.server.entity.Project;
import com.linearlite.server.dto.ProjectSummaryResponse;
import com.linearlite.server.entity.ProjectInvitation;
import com.linearlite.server.entity.ProjectMember;
import com.linearlite.server.entity.Task;
import com.linearlite.server.entity.User;
import com.linearlite.server.exception.ForbiddenOperationException;
import com.linearlite.server.mapper.CommentMentionMapper;
import com.linearlite.server.mapper.InAppNotificationMapper;
import com.linearlite.server.mapper.ProjectInvitationMapper;
import com.linearlite.server.mapper.ProjectMemberMapper;
import com.linearlite.server.mapper.ProjectMapper;
import com.linearlite.server.mapper.TaskActivityMapper;
import com.linearlite.server.mapper.TaskCommentMapper;
import com.linearlite.server.mapper.TaskFavoriteMapper;
import com.linearlite.server.mapper.TaskMapper;
import com.linearlite.server.mapper.UserMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.dao.DuplicateKeyException;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.util.Collections;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class ProjectServiceTest {

    @Mock
    private ProjectMapper projectMapper;
    @Mock
    private TaskMapper taskMapper;
    @Mock
    private TaskFavoriteMapper taskFavoriteMapper;
    @Mock
    private TaskActivityMapper taskActivityMapper;
    @Mock
    private ProjectMemberMapper projectMemberMapper;
    @Mock
    private ProjectInvitationMapper projectInvitationMapper;
    @Mock
    private UserMapper userMapper;
    @Mock
    private EmailService emailService;
    @Mock
    private LabelService labelService;
    @Mock
    private TaskCommentMapper taskCommentMapper;
    @Mock
    private CommentMentionMapper commentMentionMapper;
    @Mock
    private InAppNotificationMapper inAppNotificationMapper;
    @Mock
    private ProjectEmailPreferenceService projectEmailPreferenceService;
    @Mock
    private ApplicationEventPublisher eventPublisher;
    @Mock
    private ProjectAccessGuard projectAccessGuard;
    @Mock
    private ProjectLifecycleService projectLifecycleService;

    private ProjectService projectService;

    @BeforeEach
    void setUp() {
        projectService = new ProjectService(
                projectMapper,
                taskMapper,
                projectMemberMapper,
                projectInvitationMapper,
                userMapper,
                emailService,
                labelService,
                projectEmailPreferenceService,
                projectAccessGuard,
                projectLifecycleService
        );
    }

    @Test
    void validatesStandardIdentifierForCreationAndRenameBeforeWriting() {
        Project project = new Project();
        project.setIdentifier("ENG");
        when(projectMapper.selectByIdForUpdate(3L)).thenReturn(project);
        for (String invalid : List.of("ABCDEFGHIJKLMNOPQ", "A/B", "A B", "PER0000000000001", "工程")) {
            assertThrows(IllegalArgumentException.class, () -> projectService.create("Team", invalid, 7L));
            assertThrows(IllegalArgumentException.class, () -> projectService.update(3L, null, invalid, 7L));
        }
        verify(projectMapper, never()).insert(any(Project.class));
        verify(projectMapper, never()).updateById(any(Project.class));
    }

    @Test
    void uniqueIndexCollisionsReturnTheSameValidationErrorForCreationAndRename() {
        String id = "linear-lite_1234";
        var collision = new DuplicateKeyException("duplicate");
        when(projectMapper.insert(any(Project.class))).thenThrow(collision);
        var create = assertThrows(IllegalArgumentException.class, () -> projectService.create("Team", id, 7L));
        assertEquals("项目标识已存在: LINEAR-LITE_1234", create.getMessage());
        verify(projectMemberMapper, never()).insert(any(ProjectMember.class));

        Project project = new Project();
        project.setIdentifier("ENG");
        when(projectMapper.selectByIdForUpdate(3L)).thenReturn(project);
        when(projectMapper.updateById(project)).thenThrow(collision);
        var rename = assertThrows(IllegalArgumentException.class, () -> projectService.update(3L, null, id, 7L));
        assertEquals(create.getMessage(), rename.getMessage());
    }

    @Test
    void createAddsCreatorAsOwnerMember() {
        Project saved = new Project();
        saved.setId(10L);
        saved.setName("Engineering");
        saved.setIdentifier("ENG");
        saved.setCreatorId(7L);

        doAnswer(invocation -> {
            Project project = invocation.getArgument(0);
            project.setId(10L);
            return 1;
        }).when(projectMapper).insert(any(Project.class));
        when(projectMapper.selectById(10L)).thenReturn(saved);

        ProjectSummaryResponse project = projectService.create("Engineering", "eng", 7L);

        assertEquals(10L, project.id());
        assertEquals(true, project.pinned());
        ArgumentCaptor<ProjectMember> memberCaptor = ArgumentCaptor.forClass(ProjectMember.class);
        verify(projectMemberMapper).insert(memberCaptor.capture());
        assertEquals(10L, memberCaptor.getValue().getProjectId());
        assertEquals(7L, memberCaptor.getValue().getUserId());
        assertEquals("owner", memberCaptor.getValue().getRole());
        assertEquals(true, memberCaptor.getValue().getPinned());
    }

    @Test
    void createInitializesEmailPreferenceForProject() {
        Project saved = new Project();
        saved.setId(10L);
        saved.setName("Engineering");
        saved.setIdentifier("ENG");
        saved.setCreatorId(7L);

        doAnswer(invocation -> {
            Project project = invocation.getArgument(0);
            project.setId(10L);
            return 1;
        }).when(projectMapper).insert(any(Project.class));
        when(projectMapper.selectById(10L)).thenReturn(saved);

        projectService.create("Engineering", "eng", 7L);

        verify(projectEmailPreferenceService).initializeForProject(10L);
    }

    @Test
    void listReturnsOnlyProjectsForCurrentMember() {
        Project project = new Project();
        project.setId(3L);
        project.setName("Engineering");
        project.setIdentifier("ENG");
        ProjectMember member = new ProjectMember();
        member.setProjectId(3L);
        member.setPinned(true);
        member.setUserId(7L);

        when(projectMemberMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(member));
        when(projectMapper.selectBatchIds(List.of(3L))).thenReturn(List.of(project));

        List<ProjectSummaryResponse> result = projectService.list(7L);

        assertEquals(1, result.size());
        assertEquals(3L, result.get(0).id());
    }

    @Test
    void listPreservesCurrentUserProjectSortOrder() {
        Project firstProject = new Project();
        firstProject.setId(1L);
        Project secondProject = new Project();
        secondProject.setId(2L);
        ProjectMember firstMembership = new ProjectMember();
        firstMembership.setId(11L);
        firstMembership.setProjectId(1L);
        firstMembership.setUserId(7L);
        firstMembership.setSortOrder(1);
        firstMembership.setPinned(false);
        ProjectMember secondMembership = new ProjectMember();
        secondMembership.setId(12L);
        secondMembership.setProjectId(2L);
        secondMembership.setUserId(7L);
        secondMembership.setSortOrder(0);
        secondMembership.setPinned(true);

        when(projectMemberMapper.selectList(any(LambdaQueryWrapper.class)))
                .thenReturn(List.of(secondMembership, firstMembership));
        when(projectMapper.selectBatchIds(List.of(2L, 1L)))
                .thenReturn(List.of(firstProject, secondProject));

        List<ProjectSummaryResponse> result = projectService.list(7L);

        assertEquals(List.of(2L, 1L), result.stream().map(ProjectSummaryResponse::id).toList());
        assertEquals(List.of(true, false), result.stream().map(ProjectSummaryResponse::pinned).toList());
    }

    @Test
    void personalSpaceIsPrivateAndHasReservedIdentifier() {
        doAnswer(call -> {
            Project space = call.getArgument(0);
            assertEquals(Project.Kind.PERSONAL, space.getKind());
            assertEquals("PER0000000000016", space.getIdentifier());
            assertEquals(42L, space.getCreatorId());
            space.setId(90L);
            return 1;
        }).when(projectMapper).insert(any(Project.class));
        projectService.createPersonalSpace(42L);
        ArgumentCaptor<ProjectMember> owner = ArgumentCaptor.forClass(ProjectMember.class);
        verify(projectMemberMapper).insert(owner.capture());
        assertEquals("owner", owner.getValue().getRole());
        assertEquals(false, owner.getValue().getPinned());
        assertEquals(42L, owner.getValue().getUserId());
        assertEquals(90L, owner.getValue().getProjectId());
        assertThrows(IllegalArgumentException.class,
                () -> projectService.create("team", "per0000000000016", 7L));
    }

    @Test
    void evenOwnerCannotManagePersonalSpace() {
        Project space = new Project();
        space.setKind(Project.Kind.PERSONAL);
        space.setCreatorId(7L);
        when(projectMapper.selectByIdForUpdate(3L)).thenReturn(space);
        assertThrows(com.linearlite.server.exception.ForbiddenOperationException.class,
                () -> projectService.invite(3L, 7L, "member@example.com"));
        assertThrows(com.linearlite.server.exception.ForbiddenOperationException.class,
                () -> projectService.update(3L, "team", null, 7L));
        when(projectMemberMapper.selectCount(any(LambdaQueryWrapper.class))).thenReturn(1L);
        assertThrows(com.linearlite.server.exception.ForbiddenOperationException.class,
                () -> new ProjectAccessGuard(projectMapper, projectMemberMapper).requireOwner(3L, 7L));
    }

    @Test
    void pinsArePerMemberAndCannotIncludePersonalSpaces() {
        Project project = new Project();
        when(projectAccessGuard.requireWritable(3L, 7L)).thenReturn(project);
        projectService.setPinned(3L, 7L, false);
        verify(projectMemberMapper).setPinned(3L, 7L, false);

        project.setKind(Project.Kind.PERSONAL);
        assertThrows(ForbiddenOperationException.class, () -> projectService.setPinned(3L, 7L, true));
        verify(projectMemberMapper, never()).setPinned(3L, 7L, true);
        assertThrows(IllegalArgumentException.class, () -> projectService.setPinned(3L, 7L, null));
        assertThrows(IllegalArgumentException.class, () -> projectService.setArchived(3L, 7L, null));
    }

    @Test
    void rejectsDuplicateOrStalePinOrderWithoutWriting() {
        ProjectMember member = new ProjectMember();
        member.setProjectId(3L);
        when(projectMemberMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(member));
        assertThrows(IllegalArgumentException.class, () -> projectService.reorder(List.of(3L, 3L), 7L));
        assertThrows(IllegalArgumentException.class, () -> projectService.reorder(List.of(4L), 7L));
        assertThrows(IllegalArgumentException.class, () -> projectService.reorder(List.of(), 7L));
        verify(projectMemberMapper, never()).updateById(any(ProjectMember.class));
    }

    @Test
    void archivedProjectsDeferInvitationsAndRejectSettingsChanges() {
        Project project = new Project();
        project.setCreatorId(7L);
        project.setArchivedAt(java.time.LocalDateTime.now());
        when(projectMapper.selectByIdForUpdate(3L)).thenReturn(project);
        assertEquals(true, projectService.deferInvitation(3L));
        assertThrows(com.linearlite.server.exception.ConflictOperationException.class,
                () -> projectService.invite(3L, 7L, "target@example.com"));
        assertThrows(com.linearlite.server.exception.ConflictOperationException.class,
                () -> projectService.update(3L, "rename", null, 7L));
        verify(projectMapper, never()).updateById(any(Project.class));
        project.setArchivedAt(null);
        assertEquals(false, projectService.deferInvitation(3L));
    }

    @Test
    void reorderUpdatesEachMemberSortOrderInRequestedOrder() {
        ProjectMember first = new ProjectMember();
        first.setId(11L);
        first.setProjectId(1L);
        first.setUserId(7L);
        ProjectMember second = new ProjectMember();
        second.setId(12L);
        second.setProjectId(2L);
        second.setUserId(7L);
        when(projectMemberMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(first, second));

        projectService.reorder(List.of(2L, 1L), 7L);

        ArgumentCaptor<ProjectMember> writes = ArgumentCaptor.forClass(ProjectMember.class);
        verify(projectMemberMapper, org.mockito.Mockito.times(2)).updateById(writes.capture());
        assertEquals(List.of(12L, 11L), writes.getAllValues().stream().map(ProjectMember::getId).toList());
        assertEquals(List.of(0, 1), writes.getAllValues().stream().map(ProjectMember::getSortOrder).toList());
    }

    @Test
    void inviteUnknownEmailCreatesPendingInvitation() {
        Project project = new Project();
        project.setId(3L);
        project.setName("Engineering");
        project.setCreatorId(7L);

        when(projectMapper.selectByIdForUpdate(3L)).thenReturn(project);
        when(projectInvitationMapper.selectCount(any(LambdaQueryWrapper.class))).thenReturn(0L);
        when(userMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(null);

        projectService.invite(3L, 7L, "new@example.com");

        ArgumentCaptor<ProjectInvitation> invitationCaptor = ArgumentCaptor.forClass(ProjectInvitation.class);
        verify(projectInvitationMapper).insert(invitationCaptor.capture());
        verify(emailService).sendProjectInvitation("new@example.com", "Engineering");
        assertEquals("new@example.com", invitationCaptor.getValue().getEmail());
        assertEquals(7L, invitationCaptor.getValue().getInvitedBy());
    }

    @Test
    void inviteRejectsNonOwner() {
        Project project = new Project();
        project.setId(3L);
        project.setCreatorId(7L);

        when(projectMapper.selectByIdForUpdate(3L)).thenReturn(project);

        assertThrows(ForbiddenOperationException.class, () -> projectService.invite(3L, 8L, "new@example.com"));
    }

    @Test
    void updateRejectsIdentifierChangeWhenProjectAlreadyHasTasks() {
        Project project = new Project();
        project.setId(3L);
        project.setIdentifier("ENG");
        project.setCreatorId(7L);
        when(projectMapper.selectByIdForUpdate(3L)).thenReturn(project);
        when(taskMapper.selectCount(any(LambdaQueryWrapper.class))).thenReturn(1L);

        IllegalArgumentException error = assertThrows(
                IllegalArgumentException.class,
                () -> projectService.update(3L, null, "PROD", 7L));

        assertEquals("项目已有任务，不能修改项目标识", error.getMessage());
        verify(projectMapper, never()).updateById(any(Project.class));
    }

    @Test
    void updateAllowsIdentifierChangeWhenProjectHasNoTasks() {
        Project project = new Project();
        project.setId(3L);
        project.setIdentifier("ENG");
        project.setCreatorId(7L);
        when(projectMapper.selectByIdForUpdate(3L)).thenReturn(project);
        when(taskMapper.selectCount(any(LambdaQueryWrapper.class))).thenReturn(0L);
        ProjectMember membership = new ProjectMember();
        membership.setPinned(false);
        when(projectMemberMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(membership);
        ProjectSummaryResponse updated = projectService.update(3L, null, "prod", 7L);

        assertEquals("PROD", updated.identifier());
        assertEquals(false, updated.pinned());
        verify(projectMapper).updateById(project);
    }

    @Test
    void deleteRemovesOwnedProjectAndRelatedTasks() {
        projectService.delete(3L, 7L);
        verify(projectLifecycleService).deleteProject(3L, 7L);
    }

    @Test
    void deleteRejectsNonOwner() {
        org.mockito.Mockito.doThrow(new ForbiddenOperationException("只有项目创建者可以执行此操作"))
                .when(projectLifecycleService).deleteProject(3L, 8L);

        assertThrows(ForbiddenOperationException.class, () -> projectService.delete(3L, 8L));
    }
}
