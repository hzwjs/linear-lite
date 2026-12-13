package com.linearlite.server.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.linearlite.server.config.CollaborationProperties;
import com.linearlite.server.config.JwtProperties;
import com.linearlite.server.dto.DocumentCollaborationDtos.AuthorizeRequest;
import com.linearlite.server.dto.DocumentCollaborationDtos.DrainedTransitionDocument;
import com.linearlite.server.exception.ForbiddenOperationException;
import com.linearlite.server.entity.ProjectDocument;
import com.linearlite.server.entity.ProjectDocumentCollabState;
import com.linearlite.server.entity.ProjectDocumentCollabTransition;
import com.linearlite.server.entity.ProjectDocumentCollabTransitionItem;
import com.linearlite.server.entity.User;
import com.linearlite.server.exception.ConflictOperationException;
import com.linearlite.server.exception.DocumentVersionConflictException;
import com.linearlite.server.exception.ResourceNotFoundException;
import com.linearlite.server.mapper.ProjectDocumentCollabStateMapper;
import com.linearlite.server.mapper.ProjectDocumentCollabTransitionItemMapper;
import com.linearlite.server.mapper.ProjectDocumentCollabTransitionMapper;
import com.linearlite.server.mapper.ProjectDocumentMapper;
import com.linearlite.server.mapper.UserMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.transaction.PlatformTransactionManager;

import java.time.LocalDateTime;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.mockito.ArgumentMatchers.any;

@ExtendWith(MockitoExtension.class)
class DocumentCollaborationServiceTest {
    @Mock private ProjectDocumentMapper documentMapper;
    @Mock private ProjectDocumentCollabStateMapper stateMapper;
    @Mock private ProjectDocumentCollabTransitionMapper transitionMapper;
    @Mock private ProjectDocumentCollabTransitionItemMapper transitionItemMapper;
    @Mock private UserMapper userMapper;
    @Mock private ProjectAccessGuard accessGuard;
    @Mock private ProjectDocumentAttachmentService attachmentService;
    @Mock private CollaborationNodeClient nodeClient;
    @Mock private DocumentRevisionSnapshotService revisionSnapshots;
    @Mock private ApplicationEventPublisher eventPublisher;
    @Mock private PlatformTransactionManager transactionManager;

    private DocumentCollaborationService service;

    @BeforeEach
    void setUp() {
        JwtProperties jwt = new JwtProperties();
        jwt.setSecret("document-collaboration-test-signing-key-2026-long-enough");
        CollaborationProperties properties = new CollaborationProperties();
        properties.setWebsocketUrl("wss://docs.example.test/collaboration");
        service = new DocumentCollaborationService(documentMapper, stateMapper, userMapper, accessGuard,
                attachmentService, nodeClient, properties, jwt, new ObjectMapper(),
                revisionSnapshots, eventPublisher, transactionManager, transitionMapper, transitionItemMapper);
    }

    @Test
    void committingDocumentPublishesItsNewVersion() {
        ProjectDocument document = document(false);
        ProjectDocumentCollabState state = state("epoch-current", 8L);
        when(documentMapper.selectById(11L)).thenReturn(document);
        when(documentMapper.selectByIdForUpdate(11L)).thenReturn(document);
        when(stateMapper.selectByDocumentIdForUpdate(11L)).thenReturn(state);
        when(stateMapper.updateStateIfMatches(11L, "epoch-current", 8L, state, null)).thenReturn(1);
        when(documentMapper.updateVersionAndEditorIfMatches(11L, 3L, 4L, 7L)).thenReturn(1);

        service.commitState(11L, new com.linearlite.server.dto.DocumentCollaborationDtos.UpdateStateRequest(
                "epoch-current", 8L, "AQ==", "[]", "BLOCKNOTE", 7L, java.util.Map.of(), null, false));

        verify(revisionSnapshots).captureIfDue(document, 7L, "[]");
    }

    @Test
    void explicitReplacementForcesARevisionAtItsCommittedVersion() {
        ProjectDocument document = document(false);
        ProjectDocumentCollabState state = state("epoch-current", 8L);
        when(documentMapper.selectById(11L)).thenReturn(document);
        when(documentMapper.selectByIdForUpdate(11L)).thenReturn(document);
        when(stateMapper.selectByDocumentIdForUpdate(11L)).thenReturn(state);
        when(stateMapper.updateStateIfMatches(11L, "epoch-current", 8L, state, null)).thenReturn(1);
        when(documentMapper.updateVersionAndEditorIfMatches(11L, 3L, 4L, 7L)).thenReturn(1);

        service.commitState(11L, new com.linearlite.server.dto.DocumentCollaborationDtos.UpdateStateRequest(
                "epoch-current", 8L, "AQ==", "[]", "BLOCKNOTE", 7L, java.util.Map.of(), null, true));

        verify(revisionSnapshots).captureForced(document, 7L, "[]");
    }

    @Test
    void restoringCapturesBothProjectionsAroundTheEpochChange() {
        ProjectDocument document = document(false);
        ProjectDocument restored = document(false);
        restored.setVersion(4L);
        ProjectDocumentCollabState state = state("epoch-current", 8L);
        when(documentMapper.selectById(11L)).thenReturn(document, restored);
        when(documentMapper.selectByIdForUpdate(11L)).thenReturn(document);
        when(stateMapper.selectByDocumentIdForUpdate(11L)).thenReturn(state);
        when(documentMapper.updateCollaborationRestoreIfVersionMatches(11L, 3L, 4L, 7L, "恢复标题"))
                .thenReturn(1);

        var result = service.restoreEpoch(11L, new com.linearlite.server.dto.DocumentCollaborationDtos.RestoreEpochRequest(
                "epoch-current", 8L, 3L, "AQ==", "[]", "BLOCKNOTE", 7L, "operation", "恢复标题",
                "[{\"type\":\"paragraph\"}]"));

        assertNotEquals("epoch-current", result.epoch());
        assertEquals(1L, result.commitSeq());
        var calls = org.mockito.Mockito.inOrder(revisionSnapshots, stateMapper);
        calls.verify(revisionSnapshots).captureBeforeRestore(document, "[{\"type\":\"paragraph\"}]");
        calls.verify(stateMapper).updateById(state);
        calls.verify(revisionSnapshots).captureForced(restored, 7L, "[]");
    }

    @Test
    void idleWorkerCapturesOnlyTheStillCurrentCommittedSnapshot() {
        ProjectDocument candidate = document(false);
        ProjectDocument current = document(false);
        ProjectDocumentCollabState state = state("epoch-current", 8L);
        when(revisionSnapshots.findIdleCandidates()).thenReturn(java.util.List.of(candidate));
        when(stateMapper.selectMetaByDocumentId(11L)).thenReturn(state);
        when(nodeClient.snapshot(11L, "epoch-current", true)).thenReturn(
                new CollaborationNodeClient.SnapshotResponse("epoch-current", 3L, 8L, "BLOCKNOTE", "[]"));
        when(transactionManager.getTransaction(any()))
                .thenReturn(new org.springframework.transaction.support.SimpleTransactionStatus());
        when(documentMapper.selectByIdForUpdate(11L)).thenReturn(current);
        when(stateMapper.selectByDocumentIdForUpdate(11L)).thenReturn(state);
        when(documentMapper.selectUpdatedBeforeIdle(11L)).thenReturn(true);

        service.captureIdleRevisions();
        current.setVersion(4L);
        service.captureIdleRevisions();

        verify(revisionSnapshots).captureIfChanged(current, current.getLastEditorId(), "[]");
    }

    @Test
    void restoreRejectsAConcurrentTitleChangeEvenWithTheSameCommitSequence() {
        ProjectDocument document = document(false);
        ProjectDocumentCollabState state = state("epoch-current", 8L);
        when(documentMapper.selectById(11L)).thenReturn(document);
        when(documentMapper.selectByIdForUpdate(11L)).thenReturn(document);
        when(stateMapper.selectByDocumentIdForUpdate(11L)).thenReturn(state);

        assertThrows(DocumentVersionConflictException.class, () -> service.restoreEpoch(11L,
                new com.linearlite.server.dto.DocumentCollaborationDtos.RestoreEpochRequest(
                        "epoch-current", 8L, 2L, "AQ==", "[]", "BLOCKNOTE", 7L, "operation", "恢复标题", "[]")));

        verifyNoInteractions(revisionSnapshots);
    }

    @Test
    void documentMutationTransactionsReadCommittedWhileSessionsKeepRepeatableRead() throws Exception {
        for (String name : java.util.List.of("prepareArchiveTransition", "renewArchiveTransition",
                "finalizeArchiveTransition", "finalizeProjectDeleteTransition", "finalizeMoveTransition",
                "finalizeProjectArchiveTransition", "abortArchiveTransition",
                "transitionState", "commitState", "restoreEpoch")) {
            var method = java.util.Arrays.stream(DocumentCollaborationService.class.getDeclaredMethods())
                    .filter(candidate -> candidate.getName().equals(name)).findFirst().orElseThrow();
            assertEquals(org.springframework.transaction.annotation.Isolation.READ_COMMITTED,
                    method.getAnnotation(org.springframework.transaction.annotation.Transactional.class).isolation(), name);
        }
        for (String name : java.util.List.of("createSession", "refreshSession")) {
            var method = java.util.Arrays.stream(DocumentCollaborationService.class.getDeclaredMethods())
                    .filter(candidate -> candidate.getName().equals(name)).findFirst().orElseThrow();
            var annotation = method.getAnnotation(org.springframework.transaction.annotation.Transactional.class);
            assertEquals(org.springframework.transaction.annotation.Isolation.REPEATABLE_READ, annotation.isolation(), name);
            org.junit.jupiter.api.Assertions.assertTrue(annotation.readOnly());
        }
        var template = (org.springframework.transaction.support.TransactionTemplate)
                org.springframework.test.util.ReflectionTestUtils.getField(service, "transactionTemplate");
        assertEquals(org.springframework.transaction.TransactionDefinition.ISOLATION_READ_COMMITTED,
                template.getIsolationLevel());
    }

    @Test
    void rejectsRoomTokenAfterArchiveRestoreChangesEpoch() {
        ProjectDocument document = document(false);
        ProjectDocumentCollabState oldState = state("epoch-old", 1L);
        when(documentMapper.selectById(11L)).thenReturn(document, document);
        when(stateMapper.selectById(11L)).thenReturn(oldState);
        when(userMapper.selectById(7L)).thenReturn(user());

        var session = service.createSession(11L, 7L);
        oldState.setEpoch("epoch-new");

        when(stateMapper.selectMetaByDocumentId(11L)).thenReturn(oldState);
        assertThrows(ConflictOperationException.class, () -> service.authorize(
                new AuthorizeRequest(session.roomToken(), session.roomName())));
    }

    @Test
    void oldRoomCannotReadPrivateContentAfterMoveAndArchivedProjectCannotRenewSessions() {
        ProjectDocument document = document(false);
        ProjectDocumentCollabState checkpoint = state("old", 1L);
        when(documentMapper.selectById(11L)).thenReturn(document);
        when(stateMapper.selectById(11L)).thenReturn(checkpoint);
        when(userMapper.selectById(7L)).thenReturn(user());
        var old = service.createSession(11L, 7L);

        document.setProjectId(8L);
        checkpoint.setEpoch("rotated");
        when(accessGuard.requireActiveMember(8L, 7L)).thenThrow(new ForbiddenOperationException("非目标成员"));
        assertThrows(ForbiddenOperationException.class, () -> service.authorize(
                new AuthorizeRequest(old.roomToken(), old.roomName(), true)));
        assertThrows(ForbiddenOperationException.class, () -> service.refreshSession(11L, old.sessionId(), 7L));
        verify(stateMapper).selectById(11L); // only the original session read the checkpoint
        when(accessGuard.requireActiveMember(8L, 9L)).thenThrow(new ConflictOperationException("已归档项目"));
        assertThrows(ConflictOperationException.class, () -> service.createSession(11L, 9L));
        assertThrows(ConflictOperationException.class, () -> service.refreshSession(11L, old.sessionId(), 9L));
    }

    @Test
    void authorizeSkipsBlobQueryByDefaultAndPiggybacksStateWhenRequested() {
        ProjectDocument document = document(false);
        ProjectDocumentCollabState fullState = state("epoch-current", 8L);
        fullState.setStateBinary(new byte[]{4, 5, 6});
        ProjectDocumentCollabState metaState = state("epoch-current", 8L);
        metaState.setStateBinary(null);
        when(documentMapper.selectById(11L)).thenReturn(document);
        when(stateMapper.selectById(11L)).thenReturn(fullState);
        when(stateMapper.selectMetaByDocumentId(11L)).thenReturn(metaState);
        when(userMapper.selectById(7L)).thenReturn(user());

        var session = service.createSession(11L, 7L);

        var warmAuth = service.authorize(new AuthorizeRequest(session.roomToken(), session.roomName(), false));
        assertEquals(null, warmAuth.stateBase64());
        assertEquals(null, warmAuth.commitSeq());
        verify(stateMapper).selectMetaByDocumentId(11L);

        var coldAuth = service.authorize(new AuthorizeRequest(session.roomToken(), session.roomName(), true));
        assertEquals("BAUG", coldAuth.stateBase64());
        assertEquals(8L, coldAuth.commitSeq());
    }

    @Test
    void createInitialStateCachesEmptyBlockNoteTemplateAcrossDocuments() {
        when(nodeClient.encode("BLOCKNOTE", "[]")).thenReturn(
                new CollaborationNodeClient.EncodeResponse("AQID", "sha", "[]", 2L, java.util.List.of()));

        ProjectDocument first = document(false);
        first.setId(11L);
        first.setCreatorId(7L);
        ProjectDocument second = document(false);
        second.setId(12L);
        second.setCreatorId(7L);

        service.createInitialState(first, "[]");
        service.createInitialState(second, "[]");

        verify(nodeClient, org.mockito.Mockito.times(1)).encode("BLOCKNOTE", "[]");
    }

    @Test
    void internalStateReadAllowsArchivedDocumentForUnarchiveRoomClose() {
        ProjectDocument document = document(true);
        ProjectDocumentCollabState state = state("epoch-archived", 4L);
        state.setStateBinary(new byte[]{1, 2, 3});
        when(documentMapper.selectById(11L)).thenReturn(document);
        when(stateMapper.selectById(11L)).thenReturn(state);

        var result = service.readState(11L, "epoch-archived");

        assertEquals(4L, result.commitSeq());
        assertEquals("AQID", result.stateBase64());
    }

    @Test
    void archivedDocumentCannotCreateSession() {
        when(documentMapper.selectById(11L)).thenReturn(document(true));
        assertThrows(ResourceNotFoundException.class, () -> service.createSession(11L, 7L));
    }

    @Test
    void refreshSessionKeepsSessionIdAndIssuesFreshToken() {
        when(documentMapper.selectById(11L)).thenReturn(document(false));
        ProjectDocumentCollabState state = state("epoch-current", 8L);
        when(stateMapper.selectMetaByDocumentId(11L)).thenReturn(state);

        var refreshed = service.refreshSession(11L, "session-current", 7L);

        assertEquals("session-current", refreshed.sessionId());
        assertNotEquals("", refreshed.roomToken());
        assertEquals("epoch-current", refreshed.epoch());
        org.junit.jupiter.api.Assertions.assertNotNull(refreshed.expiresAt());
        verifyNoInteractions(userMapper);
    }

    @Test
    void createSessionReturnsTheYjsCheckpointAndDocumentVersion() {
        ProjectDocument document = document(false);
        ProjectDocumentCollabState state = state("epoch-current", 8L);
        state.setStateBinary(new byte[]{4, 5, 6});
        when(documentMapper.selectById(11L)).thenReturn(document);
        when(stateMapper.selectById(11L)).thenReturn(state);
        when(userMapper.selectById(7L)).thenReturn(user());

        var session = service.createSession(11L, 7L);

        assertEquals("epoch-current", session.epoch());
        assertEquals("BLOCKNOTE", session.contentFormat());
        assertEquals("BAUG", session.stateBase64());
        assertEquals(8L, session.commitSeq());
        assertEquals(document.getVersion(), session.version());
    }

    @Test
    void ordinaryStateReadIsRejectedDuringTransitionFence() {
        ProjectDocument document = document(false);
        ProjectDocumentCollabState state = state("epoch-current", 8L);
        state.setStateBinary(new byte[]{1});
        state.setTransitionId("transition-current");
        when(documentMapper.selectById(11L)).thenReturn(document);
        when(stateMapper.selectById(11L)).thenReturn(state);
        when(transitionMapper.selectActiveAndUnexpired("transition-current")).thenReturn(true);

        assertThrows(com.linearlite.server.exception.CollaborationTransitionFenceException.class,
                () -> service.readState(11L, "epoch-current"));
        assertEquals(8L, service.readState(11L, "epoch-current", "transition-current").commitSeq());
    }

    @Test
    void expiredDrainReadIsRejectedAndRestartRecoveryAbortsDurableFence() {
        ProjectDocument document = document(false);
        ProjectDocumentCollabState collabState = state("epoch-current", 8L);
        collabState.setStateBinary(new byte[]{1});
        collabState.setTransitionId("transition-expired");
        when(documentMapper.selectById(11L)).thenReturn(document);
        when(stateMapper.selectById(11L)).thenReturn(collabState);
        when(transitionMapper.selectActiveAndUnexpired("transition-expired")).thenReturn(false);
        var expired = assertThrows(com.linearlite.server.exception.CollaborationTransitionFenceException.class,
                () -> service.readState(11L, "epoch-current", "transition-expired"));
        assertEquals("TRANSITION_EXPIRED", expired.getErrorType());

        ProjectDocumentCollabTransition transition = new ProjectDocumentCollabTransition();
        transition.setTransitionId("transition-expired");
        transition.setProjectId(4L);
        transition.setStatus("ACTIVE");
        ProjectDocumentCollabTransitionItem item = new ProjectDocumentCollabTransitionItem();
        item.setTransitionId("transition-expired");
        item.setDocumentId(11L);
        item.setEpoch("epoch-current");
        when(transitionMapper.selectExpiredTransitionIds()).thenReturn(java.util.List.of("transition-expired"));
        when(transitionMapper.selectById("transition-expired")).thenReturn(transition);
        when(transitionMapper.selectByIdForUpdate("transition-expired")).thenReturn(transition);
        when(transitionItemMapper.selectList(any())).thenReturn(java.util.List.of(item));
        when(transitionItemMapper.selectByTransitionForUpdate("transition-expired"))
                .thenReturn(java.util.List.of(item));
        when(documentMapper.selectByIdForUpdate(11L)).thenReturn(document);
        when(stateMapper.selectByDocumentIdForUpdate(11L)).thenReturn(collabState);
        when(transitionMapper.selectActiveAndExpired("transition-expired")).thenReturn(true);
        when(transitionMapper.selectStatus("transition-expired")).thenReturn("ABORTED");
        when(stateMapper.selectMetaByDocumentId(11L)).thenReturn(collabState);

        service.recoverExpiredArchiveTransitions();

        verify(stateMapper).abortTransition(11L, "transition-expired");
        verify(transitionMapper).finishIfActive("transition-expired", "ABORTED");
        verify(nodeClient).releaseTransition(org.mockito.ArgumentMatchers.any());
    }

    @Test
    void moveRechecksTheLastDrainAndPersistsItsRevisionForReconnect() {
        var transition = new ProjectDocumentCollabTransition();
        transition.setTransitionId("move");
        transition.setProjectId(4L);
        transition.setRootDocumentId(11L);
        transition.setOperation("move_project");
        transition.setStatus("ACTIVE");
        var item = new ProjectDocumentCollabTransitionItem();
        item.setTransitionId("move");
        item.setDocumentId(11L);
        item.setEpoch("old");
        item.setNextEpoch("rotated");
        item.setCommitSeq(7L);
        item.setVersion(2L);
        var checkpoint = state("old", 8L);
        checkpoint.setTransitionId("move");
        var document = document(false);
        when(transitionMapper.selectById("move")).thenReturn(transition);
        when(transitionMapper.selectByIdForUpdate("move")).thenReturn(transition);
        when(transitionMapper.selectActiveAndUnexpired("move")).thenReturn(true);
        when(transitionItemMapper.selectList(any())).thenReturn(java.util.List.of(item));
        when(transitionItemMapper.selectByTransitionForUpdate("move")).thenReturn(java.util.List.of(item));
        when(documentMapper.selectByIdForUpdate(11L)).thenReturn(document);
        when(documentMapper.selectSubtreeIds(4L, 11L)).thenReturn(java.util.List.of(11L));
        when(stateMapper.selectByDocumentIdForUpdate(11L)).thenReturn(checkpoint);
        Runnable apply = () -> document.setProjectId(8L);
        assertThrows(ConflictOperationException.class, () -> service.finalizeMoveTransition("move",
                java.util.List.of(new DrainedTransitionDocument(11L, "move", "old", 7L, 2L)), apply));
        assertEquals(4L, document.getProjectId());

        when(stateMapper.finalizeTransition(11L, "old", 8L, "move", "rotated")).thenReturn(1);
        when(transitionItemMapper.updateDrained("move", 11L, "old", "rotated", 8L, 3L)).thenReturn(1);
        when(transitionMapper.finishIfActive("move", "FINALIZED")).thenReturn(1);
        var result = service.finalizeMoveTransition("move",
                java.util.List.of(new DrainedTransitionDocument(11L, "move", "old", 8L, 3L)), apply);
        assertEquals(8L, document.getProjectId());
        assertEquals("rotated", result.documents().get(0).epoch());
        assertEquals(8L, result.documents().get(0).commitSeq());
        assertEquals(3L, result.documents().get(0).version());
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(strings = {"delete", "move_project", "archive_project"})
    void terminalRecoveryDoesNotRereadTheOriginalProject(String operation) {
        ProjectDocumentCollabTransition transition = new ProjectDocumentCollabTransition();
        transition.setTransitionId("transition-deleted");
        transition.setOperation(operation);
        transition.setStatus("FINALIZED");
        ProjectDocumentCollabTransitionItem item = new ProjectDocumentCollabTransitionItem();
        item.setTransitionId("transition-deleted");
        item.setDocumentId(11L);
        item.setEpoch("epoch-old");
        item.setNextEpoch("epoch-next");
        item.setCommitSeq(9L);
        item.setVersion(5L);
        when(transitionMapper.selectById("transition-deleted")).thenReturn(transition);
        when(transitionItemMapper.selectByTransition("transition-deleted")).thenReturn(java.util.List.of(item));

        var state = service.transitionState("transition-deleted");

        assertEquals("FINALIZED", state.status());
        assertEquals("epoch-next", state.documents().get(0).epoch());
        assertEquals(9L, state.documents().get(0).commitSeq());
        assertEquals(!"move_project".equals(operation), state.documents().get(0).archived());
        org.mockito.Mockito.verifyNoInteractions(documentMapper, stateMapper);
    }

    @Test
    void titleUpdateAfterMoveDoesNotLockTheTargetInReverseOrder() {
        var moved = document(false);
        moved.setProjectId(2L);
        var checkpoint = state("old", 8L);
        when(documentMapper.selectById(11L)).thenReturn(document(false));
        when(stateMapper.selectMetaByDocumentId(11L)).thenReturn(checkpoint);
        when(documentMapper.selectByIdForUpdate(11L)).thenReturn(moved);
        when(stateMapper.selectByDocumentIdForUpdate(11L)).thenReturn(checkpoint);
        when(nodeClient.snapshot(11L, "old", true)).thenReturn(
                new CollaborationNodeClient.SnapshotResponse("old", 3L, 8L, "BLOCKNOTE", "[]"));

        assertThrows(ConflictOperationException.class, () -> service.updateTitle(11L, "文档", "新标题", 7L));
        verify(accessGuard, org.mockito.Mockito.never()).requireWritable(2L, 7L);
    }

    @Test
    void titleUpdateRejectsBodyVersionChangeAfterNodeSnapshot() {
        ProjectDocument document = document(false);
        ProjectDocumentCollabState state = state("epoch-current", 8L);
        when(documentMapper.selectById(11L)).thenReturn(document, document);
        when(stateMapper.selectMetaByDocumentId(11L)).thenReturn(state);
        when(documentMapper.selectByIdForUpdate(11L)).thenReturn(document);
        when(stateMapper.selectByDocumentIdForUpdate(11L)).thenReturn(state);
        when(nodeClient.snapshot(11L, "epoch-current", true)).thenReturn(
                new CollaborationNodeClient.SnapshotResponse(
                        "epoch-current", 2L, 1L, "BLOCKNOTE", "[]"));

        DocumentVersionConflictException conflict = assertThrows(DocumentVersionConflictException.class,
                () -> service.updateTitle(11L, "文档", "新标题", 7L));

        assertEquals(3L, conflict.getCurrentVersion());
        verify(nodeClient).snapshot(11L, "epoch-current", true);
    }

    private ProjectDocument document(boolean archived) {
        ProjectDocument document = new ProjectDocument();
        document.setId(11L);
        document.setProjectId(4L);
        document.setTitle("文档");
        document.setContentFormat("BLOCKNOTE");
        document.setVersion(3L);
        if (archived) document.setArchivedAt(LocalDateTime.now());
        return document;
    }

    private ProjectDocumentCollabState state(String epoch, Long commitSeq) {
        ProjectDocumentCollabState state = new ProjectDocumentCollabState();
        state.setDocumentId(11L);
        state.setEpoch(epoch);
        state.setCommitSeq(commitSeq);
        state.setStateBinary(new byte[0]);
        return state;
    }

    private User user() {
        User user = new User();
        user.setId(7L);
        user.setUsername("alice");
        return user;
    }
}
