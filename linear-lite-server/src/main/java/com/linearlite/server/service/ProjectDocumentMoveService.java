package com.linearlite.server.service;

import com.linearlite.server.dto.DocumentCollaborationDtos.ArchiveTransitionPrepared;
import com.linearlite.server.dto.DocumentProjectMove;
import com.linearlite.server.dto.MoveDocumentToProjectRequest;
import com.linearlite.server.entity.ProjectDocument;
import com.linearlite.server.exception.ConflictOperationException;
import com.linearlite.server.exception.ResourceNotFoundException;
import com.linearlite.server.mapper.ProjectDocumentMapper;
import com.linearlite.server.mapper.ProjectDocumentMoveMapper;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.List;
import java.util.Objects;

@Service
public class ProjectDocumentMoveService {
    private final ProjectDocumentMapper documents;
    private final ProjectDocumentMoveMapper moves;
    private final ProjectAccessGuard access;
    private final DocumentCollaborationService collaboration;
    private final DocumentCollaborationTransitionCoordinator coordinator;
    private final ApplicationEventPublisher events;
    private final TransactionTemplate transactions;

    public ProjectDocumentMoveService(ProjectDocumentMapper documents, ProjectDocumentMoveMapper moves,
                                      ProjectAccessGuard access, DocumentCollaborationService collaboration,
                                      CollaborationNodeClient node, ApplicationEventPublisher events,
                                      PlatformTransactionManager manager) {
        this.documents = documents;
        this.moves = moves;
        this.access = access;
        this.collaboration = collaboration;
        this.coordinator = new DocumentCollaborationTransitionCoordinator(collaboration, node);
        this.events = events;
        transactions = new TransactionTemplate(manager);
        transactions.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public DocumentProjectMove preview(Long documentId, MoveDocumentToProjectRequest request, Long userId) {
        return inspect(documentId, request, userId, false);
    }

    private record Prepared(DocumentProjectMove move, ArchiveTransitionPrepared transition) {}

    public DocumentProjectMove move(Long documentId, MoveDocumentToProjectRequest request, Long userId) {
        // 先提交持久化围栏，释放项目锁后才能让 Node 回写最后一批协作更新。
        Prepared prepared = Objects.requireNonNull(transactions.execute(status -> {
            DocumentProjectMove move = inspect(documentId, request, userId, true);
            return new Prepared(move, collaboration.prepareArchiveTransition(
                    move.sourceProjectId(), documentId, move.documentIds(), "move_project"));
        }));
        DocumentProjectMove move = prepared.move();
        coordinator.execute(prepared.transition(), "move_project", drained ->
                transactions.execute(status -> {
                    access.requireWritableForMove(move.sourceProjectId(), move.targetProjectId(), userId);
                    return collaboration.finalizeMoveTransition(prepared.transition().transitionId(), drained,
                            () -> transfer(move));
                }));
        return move;
    }

    private DocumentProjectMove inspect(Long id, MoveDocumentToProjectRequest request, Long userId, boolean lockProjects) {
        if (request == null || request.targetProjectId() == null || request.targetProjectId() <= 0) {
            throw new IllegalArgumentException("请选择目标空间");
        }
        ProjectDocument root = documents.selectById(id);
        if (root == null) throw new ResourceNotFoundException("文档不存在: " + id);
        Long source = root.getProjectId();
        Long target = request.targetProjectId();
        if (lockProjects) {
            access.requireWritableForMove(source, target, userId);
        } else {
            access.requireMovePreviewAccess(source, target, userId);
        }
        List<Long> ids = documents.selectSubtreeIds(source, id).stream().sorted().toList();
        if (!ids.contains(id)) throw new ConflictOperationException("文档归属已变化，请刷新");
        if (documents.hasTransition(id)) throw new ConflictOperationException("源文档正在切换，请稍后重试");
        var impact = validateTargetAndContents(target, request.targetParentDocumentId(), ids);
        return new DocumentProjectMove(id, source, target, request.targetParentDocumentId(), ids,
                ids.size() - 1, impact.attachmentCount(), impact.revisionCount());
    }

    private ProjectDocumentMoveMapper.Impact validateTargetAndContents(Long target, Long parentId, List<Long> ids) {
        if (parentId != null) {
            ProjectDocument parent = documents.selectById(parentId);
            if (parent == null || !target.equals(parent.getProjectId()) || parent.getArchivedAt() != null
                    || documents.hasTransition(parentId)) {
                throw new ConflictOperationException("目标父文档不在该空间或不可写");
            }
        }
        var impact = moves.inspect(ids, target);
        if (impact.archivedDocumentId() != null) {
            throw new ConflictOperationException("请先恢复已归档文档: " + impact.archivedDocumentId());
        }
        if (impact.pendingDocumentId() != null) {
            throw new ConflictOperationException("文档仍有附件上传未完成: " + impact.pendingDocumentId());
        }
        if (impact.conflictDocumentId() != null) {
            throw new ConflictOperationException("目标空间已存在相同外部来源的文档，冲突文档: " + impact.conflictDocumentId());
        }
        return impact;
    }

    private void transfer(DocumentProjectMove move) {
        Long target = move.targetProjectId();
        List<Long> ids = move.documentIds();
        var impact = validateTargetAndContents(target, move.targetParentDocumentId(), ids);
        documents.shiftSiblingsRight(target, move.targetParentDocumentId());
        if (moves.transfer(ids, move.documentId(), move.sourceProjectId(), target, move.targetParentDocumentId()) != ids.size()
                || moves.transferAttachments(ids, move.sourceProjectId(), target) != impact.attachmentCount()) {
            throw new ConflictOperationException("文档或附件归属已变化，请重新确认");
        }
        moves.removeInaccessibleFavorites(ids, target);
        ids.forEach(id -> events.publishEvent(new ProjectContentSemanticIndexRequestedEvent(
                ProjectContentType.DOCUMENT, id)));
    }
}
