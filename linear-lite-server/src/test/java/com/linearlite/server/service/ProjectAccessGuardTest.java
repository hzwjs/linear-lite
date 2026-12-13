package com.linearlite.server.service;

import com.linearlite.server.entity.Project;
import com.linearlite.server.exception.ConflictOperationException;
import com.linearlite.server.exception.ForbiddenOperationException;
import com.linearlite.server.mapper.ProjectMapper;
import com.linearlite.server.mapper.ProjectMemberMapper;
import org.junit.jupiter.api.Test;

import java.time.LocalDateTime;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class ProjectAccessGuardTest {
    private final ProjectMapper projects = mock(ProjectMapper.class);
    private final ProjectMemberMapper members = mock(ProjectMemberMapper.class);
    private final ProjectAccessGuard access = new ProjectAccessGuard(projects, members);

    private Project space(long id, long owner, Project.Kind kind) {
        Project project = new Project();
        project.setId(id);
        project.setCreatorId(owner);
        project.setKind(kind);
        when(projects.selectById(id)).thenReturn(project);
        when(projects.selectByIdForUpdate(id)).thenReturn(project);
        return project;
    }

    @Test
    void membershipAllowsArchivedReadsButEvenTheCreatorCannotWrite() {
        when(members.selectCount(any())).thenReturn(1L);
        Project project = space(5, 1, Project.Kind.STANDARD);
        project.setArchivedAt(LocalDateTime.now());
        assertDoesNotThrow(() -> access.requireMember(5L, 1L));
        assertThrows(ConflictOperationException.class, () -> access.requireWritable(5L, 1L));
        assertThrows(ConflictOperationException.class, () -> access.requireActiveMember(5L, 1L));
        assertThrows(ConflictOperationException.class, () -> access.requireOwner(5L, 1L));
        assertSame(project, access.lockStandardOwner(5L, 1L));
        assertThrows(ForbiddenOperationException.class, () -> access.lockStandardOwner(5L, 2L));
    }

    @Test
    void movesLockLowerProjectFirstAndAllowMembersToMoveIntoTeams() {
        when(members.selectCount(any())).thenReturn(1L);
        Project target = space(2, 3, Project.Kind.STANDARD);
        space(5, 1, Project.Kind.PERSONAL);
        assertSame(target, access.requireWritableForMove(5L, 2L, 1L));
        var order = inOrder(projects);
        order.verify(projects).selectByIdForUpdate(2L);
        order.verify(projects).selectByIdForUpdate(5L);
        assertThrows(ForbiddenOperationException.class, () -> access.requireWritableForMove(2L, 5L, 1L));
        assertThrows(IllegalArgumentException.class, () -> access.requireWritableForMove(5L, 5L, 1L));
        assertThrows(ForbiddenOperationException.class, () -> access.lockStandardOwner(5L, 1L));
    }

    @Test
    void previewsWithoutLocksAndChecksBothProjectPermissions() {
        Project source = space(5, 1, Project.Kind.PERSONAL);
        Project target = space(2, 3, Project.Kind.STANDARD);
        when(members.selectCount(any())).thenReturn(1L);

        assertSame(target, access.requireMovePreviewAccess(5L, 2L, 1L));
        assertThrows(IllegalArgumentException.class, () -> access.requireMovePreviewAccess(5L, 5L, 1L));
        assertThrows(ForbiddenOperationException.class, () -> access.requireMovePreviewAccess(2L, 5L, 1L));

        target.setKind(Project.Kind.PERSONAL);
        assertThrows(ForbiddenOperationException.class, () -> access.requireMovePreviewAccess(5L, 2L, 1L));
        target.setKind(Project.Kind.STANDARD);
        target.setArchivedAt(LocalDateTime.now());
        assertThrows(ConflictOperationException.class, () -> access.requireMovePreviewAccess(5L, 2L, 1L));
        target.setArchivedAt(null);
        source.setArchivedAt(LocalDateTime.now());
        assertThrows(ConflictOperationException.class, () -> access.requireMovePreviewAccess(5L, 2L, 1L));
        source.setArchivedAt(null);

        when(members.selectCount(any())).thenReturn(1L, 0L);
        assertThrows(ForbiddenOperationException.class, () -> access.requireMovePreviewAccess(5L, 2L, 1L));
        verify(projects, never()).selectByIdForUpdate(anyLong());
    }

    @Test
    void rejectsMissingMembershipForeignPersonalTargetOrArchivedDestination() {
        Project source = space(1, 1, Project.Kind.STANDARD);
        Project target = space(2, 2, Project.Kind.PERSONAL);
        when(members.selectCount(any())).thenReturn(1L, 0L, 1L);
        assertThrows(ForbiddenOperationException.class, () -> access.requireWritableForMove(1L, 2L, 1L));
        assertThrows(ForbiddenOperationException.class, () -> access.requireWritableForMove(1L, 2L, 1L));
        target.setKind(Project.Kind.STANDARD);
        target.setArchivedAt(LocalDateTime.now());
        assertThrows(ConflictOperationException.class, () -> access.requireWritableForMove(1L, 2L, 1L));
        source.setArchivedAt(LocalDateTime.now());
        target.setArchivedAt(null);
        assertThrows(ConflictOperationException.class, () -> access.requireWritableForMove(1L, 2L, 1L));
    }
}
