package com.linearlite.server.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.linearlite.server.dto.ProjectDocumentResponse;
import com.linearlite.server.dto.DocumentIndexPage;
import com.linearlite.server.mapper.ProjectDocumentMapper.IndexQuery;
import com.linearlite.server.dto.ProjectDocumentRevisionResponse;
import com.linearlite.server.dto.ProjectDocumentRevisionSummary;
import com.linearlite.server.dto.ProjectDocumentTreeNode;
import com.linearlite.server.entity.ProjectDocument;
import com.linearlite.server.entity.ProjectDocumentFavorite;
import com.linearlite.server.entity.ProjectDocumentRevision;
import com.linearlite.server.exception.ConflictOperationException;
import com.linearlite.server.exception.ResourceNotFoundException;
import com.linearlite.server.mapper.ProjectDocumentMapper;
import com.linearlite.server.mapper.ProjectDocumentFavoriteMapper;
import com.linearlite.server.mapper.ProjectDocumentRevisionMapper;
import com.linearlite.server.mapper.UserMapper;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

@Service
@Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
public class ProjectDocumentQueryService {
    private final ProjectDocumentMapper documentMapper;
    private final ProjectDocumentFavoriteMapper favoriteMapper;
    private final ProjectDocumentRevisionMapper revisionMapper;
    private final UserMapper userMapper;
    private final ProjectAccessGuard projectAccessGuard;
    private final ProjectDocumentAttachmentService attachmentService;
    private final DocumentCollaborationService collaborationService;

    public ProjectDocumentQueryService(
            ProjectDocumentMapper documentMapper,
            ProjectDocumentFavoriteMapper favoriteMapper,
            ProjectDocumentRevisionMapper revisionMapper,
            UserMapper userMapper,
            ProjectAccessGuard projectAccessGuard,
            ProjectDocumentAttachmentService attachmentService,
            DocumentCollaborationService collaborationService) {
        this.documentMapper = documentMapper;
        this.favoriteMapper = favoriteMapper;
        this.revisionMapper = revisionMapper;
        this.userMapper = userMapper;
        this.projectAccessGuard = projectAccessGuard;
        this.attachmentService = attachmentService;
        this.collaborationService = collaborationService;
    }

    public String renderHtml(Long projectId, String content, Long userId) {
        projectAccessGuard.requireMember(projectId, userId);
        return HtmlDocumentContent.preview(content);
    }

    public List<ProjectDocumentTreeNode> listTree(Long projectId, Long userId, boolean archived) {
        return listIndex(userId, List.of(projectId), "tree", null, null, null, archived).items();
    }

    public DocumentIndexPage listIndex(Long userId, List<Long> projectIds, String view,
                                       Long parentDocumentId, Integer page, Integer pageSize, boolean archived) {
        boolean recent = "recent".equals(view);
        if (!recent && !"tree".equals(view)) throw new IllegalArgumentException("view 必须为 tree 或 recent");
        if (parentDocumentId != null && parentDocumentId < 0) throw new IllegalArgumentException("父文档 ID 无效");
        if (page != null && page < 1 || pageSize != null && (pageSize < 1 || pageSize > 500)) {
            throw new IllegalArgumentException("页码必须为正数，每页 1 至 500 条");
        }
        if (projectIds != null && (projectIds.isEmpty() || projectIds.stream().anyMatch(id -> id == null || id <= 0))) {
            throw new IllegalArgumentException("项目 ID 列表无效");
        }
        List<Long> ids = projectIds == null ? List.of() : projectIds.stream().distinct().toList();
        for (Long id : ids) projectAccessGuard.requireMember(id, userId);
        boolean singleTree = !recent && ids.size() == 1;
        Integer limit = pageSize;
        if (limit == null && (!singleTree || page != null)) limit = 50;
        long offset = page == null ? 0L : (page - 1L) * limit;
        IndexQuery query = new IndexQuery(userId, ids, parentDocumentId, recent, archived, singleTree, limit, offset);
        List<ProjectDocumentTreeNode> items = documentMapper.selectIndex(query);
        return new DocumentIndexPage(items, limit == null ? items.size() : documentMapper.countIndex(query));
    }

    public List<ProjectDocumentTreeNode> listFavorites(Long userId) {
        return documentMapper.selectFavoriteTreeNodes(userId);
    }

    public ProjectDocumentResponse getDocument(Long documentId, Long userId) {
        return getDocument(documentId, userId, true);
    }

    public ProjectDocumentResponse getDocument(Long documentId, Long userId, boolean includeContent) {
        ProjectDocument document = requireDocument(documentId, userId);
        boolean favorited = isFavorite(documentId, userId);
        return includeContent ? toResponse(document, favorited) : toMetadataResponse(document, favorited);
    }

    public ProjectDocumentResponse getDocumentByTitle(String title, Long userId) {
        List<ProjectDocument> documents = documentMapper.selectAccessibleByTitle(title, userId);
        if (documents.isEmpty()) {
            throw new ResourceNotFoundException("项目文档不存在: " + title);
        }
        if (documents.size() > 1) {
            throw new ConflictOperationException("文档标题不唯一，请改用 documentId: " + title);
        }
        ProjectDocument document = documents.get(0);
        return toResponse(document, isFavorite(document.getId(), userId));
    }

    public List<ProjectDocumentRevisionSummary> listRevisions(Long documentId, Long userId) {
        requireDocument(documentId, userId);
        List<ProjectDocumentRevision> revisions = revisionMapper.selectList(new LambdaQueryWrapper<ProjectDocumentRevision>()
                        .eq(ProjectDocumentRevision::getDocumentId, documentId)
                        .orderByDesc(ProjectDocumentRevision::getCreatedAt)
                        .orderByDesc(ProjectDocumentRevision::getId));
        if (revisions.isEmpty()) return List.of();
        // editor_id 无外键约束，被删除用户不在 map 中，editorName 允许为 null
        Map<Long, String> editorNames = userMapper.selectBatchIds(revisions.stream()
                        .map(ProjectDocumentRevision::getEditorId)
                        .distinct()
                        .toList())
                .stream()
                .collect(Collectors.toMap(user -> user.getId(), user -> user.getUsername()));
        return revisions
                .stream()
                .map(revision -> new ProjectDocumentRevisionSummary(
                        revision.getId(), revision.getVersion(), revision.getTitle(), revision.getEditorId(),
                        editorNames.get(revision.getEditorId()), revision.getCreatedAt(), revision.getContentFormat()))
                .toList();
    }

    public ProjectDocumentRevisionResponse getRevision(Long documentId, Long revisionId, Long userId) {
        requireDocument(documentId, userId);
        ProjectDocumentRevision revision = revisionMapper.selectOne(new LambdaQueryWrapper<ProjectDocumentRevision>()
                .eq(ProjectDocumentRevision::getDocumentId, documentId)
                .eq(ProjectDocumentRevision::getId, revisionId));
        if (revision == null) {
            throw new ResourceNotFoundException("文档修订版不存在: " + revisionId);
        }
        // editor_id 无外键约束，被删除用户不在 map 中，editorName 允许为 null
        Map<Long, String> editorNameMap = userMapper.selectBatchIds(List.of(revision.getEditorId()))
                .stream().collect(Collectors.toMap(user -> user.getId(), user -> user.getUsername()));
        String editorName = editorNameMap.get(revision.getEditorId());
        return new ProjectDocumentRevisionResponse(
                revision.getDocumentId(), revision.getId(), revision.getVersion(), revision.getTitle(),
                revision.getContent(), "HTML".equals(revision.getContentFormat()) ? List.of() : attachmentService.listImageAssets(documentId),
                revision.getEditorId(), editorName, revision.getCreatedAt(), revision.getContentFormat());
    }

    ProjectDocument requireDocument(Long documentId, Long userId) {
        ProjectDocument document = documentMapper.selectById(documentId);
        if (document == null) {
            throw new ResourceNotFoundException("项目文档不存在: " + documentId);
        }
        projectAccessGuard.requireMember(document.getProjectId(), userId);
        return document;
    }

    private boolean isFavorite(Long documentId, Long userId) {
        return favoriteMapper.selectCount(new LambdaQueryWrapper<ProjectDocumentFavorite>()
                .eq(ProjectDocumentFavorite::getUserId, userId)
                .eq(ProjectDocumentFavorite::getDocumentId, documentId)) > 0;
    }

    ProjectDocumentResponse toResponse(ProjectDocument document, boolean favorited) {
        CollaborationNodeClient.SnapshotResponse snapshot = collaborationService.getSnapshot(document.getId(), false);
        if (snapshot.version() == null || !document.getContentFormat().equals(snapshot.contentFormat())) {
            throw new IllegalStateException("协作正文类型与文档元数据不一致");
        }
        return toDirectResponse(
                document,
                snapshot.content(),
                snapshot.version(),
                "HTML".equals(document.getContentFormat()) ? List.of() : attachmentService.listImageAssets(document.getId()),
                favorited);
    }

    /** 协作编辑器由 Yjs 房间承载正文时，直接返回文档元信息与图片资源清单，跳过跨进程快照投影。 */
    ProjectDocumentResponse toMetadataResponse(ProjectDocument document, boolean favorited) {
        return toDirectResponse(
                document,
                "",
                document.getVersion(),
                "HTML".equals(document.getContentFormat()) ? List.of() : attachmentService.listImageAssets(document.getId()),
                favorited);
    }

    ProjectDocumentResponse toDirectResponse(
            ProjectDocument document,
            String content,
            Long version,
            List<com.linearlite.server.dto.DocumentImageAsset> imageAssets,
            boolean favorited) {
        return new ProjectDocumentResponse(
                document.getId(), document.getProjectId(), document.getParentDocumentId(),
                document.getExternalSource(), document.getExternalSourceId(), document.getTitle(),
                content, imageAssets,
                document.getSortOrder(), version, document.getCreatorId(),
                document.getLastEditorId(), favorited, document.getArchivedAt(), document.getCreatedAt(), document.getUpdatedAt(), document.getContentFormat());
    }

}
