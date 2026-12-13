package com.linearlite.server.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.linearlite.server.dto.DocumentCollaborationDtos;
import com.linearlite.server.entity.ProjectDocument;
import com.linearlite.server.entity.Project;
import com.linearlite.server.mapper.CommentMentionMapper;
import com.linearlite.server.mapper.InAppNotificationMapper;
import com.linearlite.server.mapper.LabelMapper;
import com.linearlite.server.mapper.ProjectDocumentMapper;
import com.linearlite.server.mapper.ProjectDocumentFavoriteMapper;
import com.linearlite.server.mapper.ProjectDocumentRevisionMapper;
import com.linearlite.server.mapper.ProjectEmailPreferenceMapper;
import com.linearlite.server.mapper.ProjectGitLabRepositoryMapper;
import com.linearlite.server.mapper.ProjectInvitationMapper;
import com.linearlite.server.mapper.ProjectMapper;
import com.linearlite.server.mapper.ProjectMemberMapper;
import com.linearlite.server.mapper.ProjectTaskSeqMapper;
import com.linearlite.server.mapper.TaskActivityMapper;
import com.linearlite.server.mapper.TaskAssigneeMapper;
import com.linearlite.server.mapper.TaskAttachmentMapper;
import com.linearlite.server.mapper.TaskCommentMapper;
import com.linearlite.server.mapper.TaskFavoriteMapper;
import com.linearlite.server.mapper.TaskMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InOrder;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.transaction.PlatformTransactionManager;

import java.util.List;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class ProjectLifecycleServiceTest {
    @Mock private ProjectAccessGuard accessGuard;
    @Mock private ProjectMapper projectMapper;
    @Mock private ProjectDocumentMapper documentMapper;
    @Mock private ProjectDocumentFavoriteMapper documentFavoriteMapper;
    @Mock private ProjectDocumentRevisionMapper revisionMapper;
    @Mock private ProjectDocumentAttachmentService documentAttachmentService;
    @Mock private TaskMapper taskMapper;
    @Mock private TaskAssigneeMapper taskAssigneeMapper;
    @Mock private TaskCommentMapper taskCommentMapper;
    @Mock private CommentMentionMapper mentionMapper;
    @Mock private InAppNotificationMapper notificationMapper;
    @Mock private TaskActivityMapper activityMapper;
    @Mock private TaskFavoriteMapper favoriteMapper;
    @Mock private TaskAttachmentMapper attachmentMapper;
    @Mock private LabelService labelService;
    @Mock private LabelMapper labelMapper;
    @Mock private ProjectInvitationMapper invitationMapper;
    @Mock private ProjectMemberMapper memberMapper;
    @Mock private ProjectEmailPreferenceMapper emailPreferenceMapper;
    @Mock private ProjectGitLabRepositoryMapper gitLabRepositoryMapper;
    @Mock private ProjectTaskSeqMapper taskSeqMapper;
    @Mock private ApplicationEventPublisher eventPublisher;
    @Mock private DocumentCollaborationService collaborationService;
    @Mock private CollaborationNodeClient nodeClient;
    @Mock private PlatformTransactionManager transactionManager;

    private ProjectLifecycleService service;

    @BeforeEach
    void setUp() {
        service = new ProjectLifecycleService(
                accessGuard, projectMapper, documentMapper, revisionMapper, documentFavoriteMapper, documentAttachmentService,
                taskMapper, taskAssigneeMapper, taskCommentMapper,
                mentionMapper, notificationMapper, activityMapper, favoriteMapper, attachmentMapper,
                labelService, labelMapper, invitationMapper, memberMapper, emailPreferenceMapper,
                gitLabRepositoryMapper,
                null, null, taskSeqMapper, eventPublisher, collaborationService, nodeClient, transactionManager);
    }

    @Test
    void archiveIsAtomicAndRestoreDoesNotRepinOrDeleteContent() {
        Project project = new Project();
        when(accessGuard.lockStandardOwner(3L, 7L)).thenReturn(project);
        when(documentMapper.selectProjectDocumentIds(3L)).thenReturn(List.of());
        service.setArchived(3L, 7L, true);
        InOrder writes = inOrder(projectMapper, memberMapper);
        writes.verify(projectMapper).setArchivedAt(eq(3L), any(java.time.LocalDateTime.class));
        writes.verify(memberMapper).clearPins(3L);
        verify(eventPublisher).publishEvent(new ProjectArchiveChangedEvent(3L, true));
        project.setArchivedAt(java.time.LocalDateTime.now());
        service.setArchived(3L, 7L, false);
        writes.verify(projectMapper).setArchivedAt(3L, null);
        verify(eventPublisher).publishEvent(new ProjectArchiveChangedEvent(3L, false));
        org.mockito.Mockito.verifyNoMoreInteractions(memberMapper);
        org.mockito.Mockito.verifyNoInteractions(taskMapper, collaborationService, nodeClient);
    }

    @Test
    void unchangedArchiveStateDoesNotInvalidateSearchOrNotifications() {
        Project project = new Project();
        when(accessGuard.lockStandardOwner(3L, 7L)).thenReturn(project);
        service.setArchived(3L, 7L, false);
        project.setArchivedAt(java.time.LocalDateTime.now());
        service.setArchived(3L, 7L, true);
        org.mockito.Mockito.verifyNoInteractions(eventPublisher, projectMapper, memberMapper);
    }

    @Test
    void archiveWithDocumentsCommitsOnlyAfterDrainingAndCheckingMembershipAgain() {
        when(accessGuard.lockStandardOwner(3L, 7L)).thenReturn(new Project());
        when(documentMapper.selectProjectDocumentIds(3L)).thenReturn(List.of(21L));
        var prepared = new DocumentCollaborationDtos.ArchiveTransitionPrepared("archive-3", 1_900_000_000_000L,
                List.of(new DocumentCollaborationDtos.ArchiveTransitionDocument(21L, "old", "next", 4L, 2L)));
        when(collaborationService.prepareArchiveTransition(3L, 21L, List.of(21L), "archive_project"))
                .thenReturn(prepared);
        when(nodeClient.closeRoom(eq(21L), any())).thenReturn(
                new CollaborationNodeClient.CloseRoomResponse("old", 4L, 2L, "archive-3"));
        when(collaborationService.finalizeProjectArchiveTransition(eq("archive-3"), any(), any()))
                .thenAnswer(call -> {
                    Runnable archive = call.getArgument(2);
                    archive.run();
                    return new DocumentCollaborationDtos.TransitionState("archive-3", "FINALIZED", List.of());
                });
        service.setArchived(3L, 7L, true);
        InOrder flow = inOrder(accessGuard, nodeClient, projectMapper, memberMapper);
        flow.verify(accessGuard).lockStandardOwner(3L, 7L);
        flow.verify(nodeClient).closeRoom(eq(21L), any());
        flow.verify(accessGuard).lockStandardOwner(3L, 7L);
        flow.verify(projectMapper).setArchivedAt(eq(3L), any(java.time.LocalDateTime.class));
        flow.verify(memberMapper).clearPins(3L);
        verify(eventPublisher).publishEvent(new ProjectArchiveChangedEvent(3L, true));
        verify(nodeClient).releaseTransition(any());
    }

    @Test
    void deleteProjectRemovesTaskAssignmentsAndDocumentRevisionsBeforeDeletingParents() {
        ProjectDocument document = new ProjectDocument();
        document.setId(21L);
        document.setProjectId(3L);
        when(documentMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(document));
        when(documentMapper.selectProjectDocumentIds(3L)).thenReturn(List.of(21L));
        when(taskMapper.selectProjectTaskIdsForUpdate(3L)).thenReturn(List.of(11L, 12L));
        when(collaborationService.prepareArchiveTransition(3L, 21L, List.of(21L), "delete"))
                .thenReturn(new DocumentCollaborationDtos.ArchiveTransitionPrepared("transition-delete", 1_900_000_000_000L,
                        List.of(new DocumentCollaborationDtos.ArchiveTransitionDocument(
                                21L, "epoch-21", "next-21", 4L, 2L))));
        when(nodeClient.closeRoom(21L, new CollaborationNodeClient.CloseRoomRequest(
                "epoch-21", "next-21", "delete", "transition-delete", 1_900_000_000_000L)))
                .thenReturn(new CollaborationNodeClient.CloseRoomResponse("epoch-21", 4L, 2L,
                        "transition-delete"));
        when(collaborationService.finalizeProjectDeleteTransition(eq("transition-delete"), any(), any()))
                .thenAnswer(invocation -> {
                    Runnable delete = invocation.getArgument(2);
                    delete.run();
                    return new DocumentCollaborationDtos.TransitionState("transition-delete", "FINALIZED",
                            List.of(new DocumentCollaborationDtos.TransitionDocumentState(
                                    21L, "next-21", 4L, 2L, true)));
                });

        service.deleteProject(3L, 7L);

        verify(accessGuard, org.mockito.Mockito.times(2)).requireOwner(3L, 7L);
        verify(collaborationService).prepareArchiveTransition(3L, 21L, List.of(21L), "delete");
        verify(nodeClient).closeRoom(21L, new CollaborationNodeClient.CloseRoomRequest(
                "epoch-21", "next-21", "delete", "transition-delete", 1_900_000_000_000L));
        InOrder deletionOrder = inOrder(revisionMapper, documentMapper, taskMapper, taskAssigneeMapper, projectMapper);
        deletionOrder.verify(revisionMapper).delete(any(LambdaQueryWrapper.class));
        deletionOrder.verify(documentMapper).deleteBatchIds(List.of(21L));
        deletionOrder.verify(taskMapper).selectProjectTaskIdsForUpdate(3L);
        deletionOrder.verify(taskAssigneeMapper).deleteForTasks(List.of(11L, 12L));
        deletionOrder.verify(taskMapper).delete(any(LambdaQueryWrapper.class));
        verify(gitLabRepositoryMapper).delete(any(LambdaQueryWrapper.class));
        deletionOrder.verify(projectMapper).deleteById(3L);
        verify(nodeClient).releaseTransition(any(CollaborationNodeClient.TransitionReleaseRequest.class));
        verify(eventPublisher).publishEvent(new ProjectContentSemanticDeleteRequestedEvent(
                ProjectContentType.DOCUMENT, List.of(21L)));
    }

    @Test
    void failedRoomDrainAbortsDeleteAndLeavesProjectRows() {
        ProjectDocument document = new ProjectDocument();
        document.setId(21L);
        document.setProjectId(3L);
        when(documentMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(document));
        when(collaborationService.prepareArchiveTransition(3L, 21L, List.of(21L), "delete"))
                .thenReturn(new DocumentCollaborationDtos.ArchiveTransitionPrepared("transition-fail", 1_900_000_000_000L,
                        List.of(new DocumentCollaborationDtos.ArchiveTransitionDocument(
                                21L, "epoch-21", "next-21", 4L, 2L))));
        doThrow(new IllegalStateException("Node unavailable")).when(nodeClient).closeRoom(21L,
                new CollaborationNodeClient.CloseRoomRequest(
                        "epoch-21", "next-21", "delete", "transition-fail", 1_900_000_000_000L));
        when(collaborationService.abortArchiveTransition("transition-fail"))
                .thenReturn(new DocumentCollaborationDtos.TransitionState("transition-fail", "ABORTED",
                        List.of(new DocumentCollaborationDtos.TransitionDocumentState(
                                21L, "epoch-21", 4L, 2L, false))));

        assertThrows(IllegalStateException.class, () -> service.deleteProject(3L, 7L));

        verify(collaborationService).abortArchiveTransition("transition-fail");
        verify(nodeClient).releaseTransition(any(CollaborationNodeClient.TransitionReleaseRequest.class));
        verify(documentMapper, org.mockito.Mockito.never()).deleteBatchIds(any());
        verify(projectMapper, org.mockito.Mockito.never()).deleteById(3L);
        verify(taskAssigneeMapper, org.mockito.Mockito.never()).deleteForTasks(any());
    }
}
