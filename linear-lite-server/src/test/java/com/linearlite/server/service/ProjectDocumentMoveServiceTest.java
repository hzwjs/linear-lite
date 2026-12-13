package com.linearlite.server.service;

import com.linearlite.server.dto.DocumentCollaborationDtos.*;
import com.linearlite.server.dto.MoveDocumentToProjectRequest;
import com.linearlite.server.entity.ProjectDocument;
import com.linearlite.server.exception.ConflictOperationException;
import com.linearlite.server.mapper.ProjectDocumentMapper;
import com.linearlite.server.mapper.ProjectDocumentMoveMapper;
import com.linearlite.server.mapper.ProjectDocumentMoveMapper.Impact;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.transaction.PlatformTransactionManager;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class ProjectDocumentMoveServiceTest {
    private final ProjectDocumentMapper docs = mock(ProjectDocumentMapper.class);
    private final ProjectDocumentMoveMapper moves = mock(ProjectDocumentMoveMapper.class);
    private final ProjectAccessGuard access = mock(ProjectAccessGuard.class);
    private final DocumentCollaborationService collaboration = mock(DocumentCollaborationService.class);
    private final CollaborationNodeClient node = mock(CollaborationNodeClient.class);
    private final ApplicationEventPublisher events = mock(ApplicationEventPublisher.class);
    private final ProjectDocumentMoveService service = new ProjectDocumentMoveService(
            docs, moves, access, collaboration, node, events, mock(PlatformTransactionManager.class));
    private final List<Long> ids = List.of(11L, 12L);
    private final MoveDocumentToProjectRequest request = new MoveDocumentToProjectRequest(9L, null);

    @BeforeEach
    void setup() {
        var root = new ProjectDocument();
        root.setId(11L);
        root.setProjectId(4L);
        when(docs.selectById(11L)).thenReturn(root);
        when(docs.selectSubtreeIds(4L, 11L)).thenReturn(List.of(12L, 11L));
        when(moves.inspect(ids, 9L)).thenReturn(new Impact(2L, 5L, null, null, null));
        var prepared = new ArchiveTransitionPrepared("t", 1_900_000_000_000L, ids.stream()
                .map(id -> new ArchiveTransitionDocument(id, "old" + id, "new" + id, 5L, 2L)).toList());
        when(collaboration.prepareArchiveTransition(4L, 11L, ids, "move_project")).thenReturn(prepared);
        when(node.closeRoom(anyLong(), any())).thenAnswer(call -> {
            assertEquals("move_project", call.<CollaborationNodeClient.CloseRoomRequest>getArgument(1).operation());
            return new CollaborationNodeClient.CloseRoomResponse("old" + call.getArgument(0), 6L, 3L, "t");
        });
        when(collaboration.finalizeMoveTransition(eq("t"), any(), any())).thenAnswer(call -> {
            call.<Runnable>getArgument(2).run();
            return new TransitionState("t", "FINALIZED", List.of());
        });
        when(collaboration.abortArchiveTransition("t")).thenReturn(new TransitionState("t", "ABORTED", List.of()));
    }

    @Test
    void previewReturnsScopeWithoutLockingOrFreezing() {
        var preview = service.preview(11L, request, 7L);
        assertEquals(ids, preview.documentIds());
        assertEquals(1, preview.descendantCount());
        assertEquals(2, preview.attachmentCount());
        assertEquals(5, preview.revisionCount());
        verify(access).requireMovePreviewAccess(4L, 9L, 7L);
        verifyNoMoreInteractions(access);
        verifyNoInteractions(node, collaboration, events);
    }

    @Test
    void previewAndMoveRejectBlockedSubtreesAndInvalidParentBeforeDraining() {
        for (var value : List.of(new Impact(0, 0, 12L, null, null), new Impact(0, 0, null, 12L, null),
                new Impact(0, 0, null, null, 12L))) {
            when(moves.inspect(ids, 9L)).thenReturn(value);
            assertThrows(ConflictOperationException.class, () -> service.preview(11L, request, 7L));
            assertThrows(ConflictOperationException.class, () -> service.move(11L, request, 7L));
        }
        var invalidParent = new MoveDocumentToProjectRequest(9L, 5L);
        assertThrows(ConflictOperationException.class, () -> service.preview(11L, invalidParent, 7L));
        assertThrows(ConflictOperationException.class, () -> service.move(11L, invalidParent, 7L));
        verifyNoInteractions(node, collaboration, events);
    }

    @Test
    void drainsBeforeRelocatingAndNeverRevertsACommitOnReleaseFailure() {
        when(moves.transfer(ids, 11L, 4L, 9L, null)).thenReturn(2);
        when(moves.transferAttachments(ids, 4L, 9L)).thenReturn(2);
        doThrow(new IllegalStateException("disconnected")).when(node).releaseTransition(any());
        assertEquals(ids, service.move(11L, request, 7L).documentIds());
        var order = inOrder(access, node, moves);
        order.verify(access).requireWritableForMove(4L, 9L, 7L);
        order.verify(node, times(2)).closeRoom(anyLong(), any());
        order.verify(access).requireWritableForMove(4L, 9L, 7L);
        order.verify(moves).transfer(ids, 11L, 4L, 9L, null);
        order.verify(moves).transferAttachments(ids, 4L, 9L);
        order.verify(moves).removeInaccessibleFavorites(ids, 9L);
        order.verify(node).releaseTransition(any());
        verify(collaboration, never()).abortArchiveTransition(any());
        verify(events, times(2)).publishEvent(any(ProjectContentSemanticIndexRequestedEvent.class));
    }

    @Test
    void failureDuringDrainLeavesTheEntireTreeAtSource() {
        doThrow(new IllegalStateException("timeout")).when(node).closeRoom(eq(12L), any());
        assertThrows(IllegalStateException.class, () -> service.move(11L, request, 7L));
        verify(collaboration).abortArchiveTransition("t");
        verify(moves, never()).transfer(any(), any(), any(), any(), any());
        verifyNoInteractions(events);
    }

    @Test
    void checksAgainForPendingUploadsAfterDrain() {
        when(moves.inspect(ids, 9L)).thenReturn(new Impact(0, 0, null, null, null),
                new Impact(0, 0, 12L, null, null));
        assertThrows(ConflictOperationException.class, () -> service.move(11L, request, 7L));
        verify(collaboration).abortArchiveTransition("t");
        verify(moves, never()).transfer(any(), any(), any(), any(), any());
        verifyNoInteractions(events);
    }
}
