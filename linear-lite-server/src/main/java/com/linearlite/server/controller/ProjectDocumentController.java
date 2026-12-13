package com.linearlite.server.controller;

import com.linearlite.server.common.ApiResponse;
import com.linearlite.server.dto.CreateProjectDocumentRequest;
import com.linearlite.server.dto.DocumentIndexPage;
import com.linearlite.server.dto.CreateProjectDocumentResponse;
import com.linearlite.server.dto.MoveProjectDocumentRequest;
import com.linearlite.server.dto.ProjectDocumentResponse;
import com.linearlite.server.dto.ProjectContentSearchResponse;
import com.linearlite.server.dto.ProjectDocumentRevisionResponse;
import com.linearlite.server.dto.ProjectDocumentRevisionSummary;
import com.linearlite.server.dto.ProjectDocumentTreeNode;
import com.linearlite.server.dto.RestoreProjectDocumentRevisionRequest;
import com.linearlite.server.dto.UpdateProjectDocumentRequest;
import com.linearlite.server.filter.JwtAuthFilter;
import com.linearlite.server.service.ProjectDocumentCommandService;
import com.linearlite.server.service.ProjectDocumentQueryService;
import com.linearlite.server.service.HtmlDocumentContent;
import org.springframework.http.MediaType;
import com.linearlite.server.service.ProjectContentSearchService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

@RestController
@RequestMapping("/api")
public class ProjectDocumentController {
    private final ProjectDocumentQueryService queryService;
    private final ProjectDocumentCommandService commandService;
    private final ProjectContentSearchService searchService;

    public ProjectDocumentController(
            ProjectDocumentQueryService queryService,
            ProjectDocumentCommandService commandService,
            ProjectContentSearchService searchService) {
        this.queryService = queryService;
        this.commandService = commandService;
        this.searchService = searchService;
    }

    @GetMapping("/documents")
    public ResponseEntity<ApiResponse<DocumentIndexPage>> index(
            HttpServletRequest request, @RequestParam(required = false) List<Long> projectIds,
            @RequestParam(defaultValue = "recent") String view,
            @RequestParam(required = false) Long parentDocumentId,
            @RequestParam(required = false) Integer page, @RequestParam(required = false) Integer pageSize) {
        return ResponseEntity.ok(ApiResponse.success(queryService.listIndex(
                userId(request), projectIds, view, parentDocumentId, page, pageSize, false)));
    }

    @GetMapping("/project-documents/favorites")
    public ResponseEntity<ApiResponse<List<ProjectDocumentTreeNode>>> favorites(HttpServletRequest request) {
        return ResponseEntity.ok(ApiResponse.success(queryService.listFavorites(userId(request))));
    }

    @GetMapping("/projects/{projectId}/documents/archive")
    public ResponseEntity<ApiResponse<List<ProjectDocumentTreeNode>>> archiveTree(
            HttpServletRequest request, @PathVariable Long projectId) {
        return ResponseEntity.ok(ApiResponse.success(queryService.listTree(projectId, userId(request), true)));
    }

    @GetMapping("/projects/{projectId}/documents/search")
    public ResponseEntity<ApiResponse<List<ProjectContentSearchResponse>>> search(
            HttpServletRequest request, @PathVariable Long projectId, @RequestParam String query) {
        return ResponseEntity.ok(ApiResponse.success(
                searchService.searchDocuments(projectId, query, userId(request))));
    }

    @PostMapping("/projects/{projectId}/documents")
    public ResponseEntity<ApiResponse<CreateProjectDocumentResponse>> create(
            HttpServletRequest request,
            @PathVariable Long projectId,
            @RequestBody CreateProjectDocumentRequest body) {
        return ResponseEntity.ok(ApiResponse.success(commandService.createWithSession(projectId, body, userId(request))));
    }

    @GetMapping("/project-documents/{documentId}")
    public ResponseEntity<ApiResponse<ProjectDocumentResponse>> detail(
            HttpServletRequest request,
            @PathVariable Long documentId,
            @RequestParam(defaultValue = "true") boolean includeContent) {
        return ResponseEntity.ok(ApiResponse.success(queryService.getDocument(documentId, userId(request), includeContent)));
    }

    public record HtmlPreviewRequest(String content) { }

    /** 预览请求沿用文档权限；源码不落库，返回内容用于沙箱 srcdoc。 */
    @PostMapping("/projects/{projectId}/documents/html-preview")
    public ResponseEntity<String> htmlPreview(
            HttpServletRequest request, @PathVariable Long projectId, @RequestBody HtmlPreviewRequest body) {
        String html = queryService.renderHtml(projectId, body.content(), userId(request));
        return ResponseEntity.ok().contentType(MediaType.TEXT_HTML)
                .header("Cache-Control", "no-store")
                .header("X-Content-Type-Options", "nosniff")
                .header("Content-Security-Policy", "sandbox allow-scripts; " + HtmlDocumentContent.PREVIEW_CSP)
                .body(html);
    }

    @PutMapping("/project-documents/{documentId}")
    public ResponseEntity<ApiResponse<ProjectDocumentResponse>> update(
            HttpServletRequest request,
            @PathVariable Long documentId,
            @RequestBody UpdateProjectDocumentRequest body) {
        return ResponseEntity.ok(ApiResponse.success(commandService.update(documentId, body, userId(request))));
    }

    @PutMapping("/project-documents/{documentId}/position")
    public ResponseEntity<ApiResponse<Void>> move(
            HttpServletRequest request,
            @PathVariable Long documentId,
            @RequestBody MoveProjectDocumentRequest body) {
        commandService.move(documentId, body, userId(request));
        return ResponseEntity.ok(ApiResponse.success());
    }

    @PostMapping("/project-documents/{documentId}/archive")
    public ResponseEntity<ApiResponse<Void>> archive(
            HttpServletRequest request, @PathVariable Long documentId) {
        commandService.archive(documentId, userId(request));
        return ResponseEntity.ok(ApiResponse.success());
    }

    @PostMapping("/project-documents/{documentId}/restore")
    public ResponseEntity<ApiResponse<Void>> restore(
            HttpServletRequest request, @PathVariable Long documentId) {
        commandService.restore(documentId, userId(request));
        return ResponseEntity.ok(ApiResponse.success());
    }

    @PostMapping("/project-documents/{documentId}/favorite")
    public ResponseEntity<ApiResponse<ProjectDocumentResponse>> addFavorite(
            HttpServletRequest request, @PathVariable Long documentId) {
        return ResponseEntity.ok(ApiResponse.success(commandService.addFavorite(documentId, userId(request))));
    }

    @DeleteMapping("/project-documents/{documentId}/favorite")
    public ResponseEntity<ApiResponse<ProjectDocumentResponse>> removeFavorite(
            HttpServletRequest request, @PathVariable Long documentId) {
        return ResponseEntity.ok(ApiResponse.success(commandService.removeFavorite(documentId, userId(request))));
    }

    @GetMapping("/project-documents/{documentId}/revisions")
    public ResponseEntity<ApiResponse<List<ProjectDocumentRevisionSummary>>> revisions(
            HttpServletRequest request, @PathVariable Long documentId) {
        return ResponseEntity.ok(ApiResponse.success(queryService.listRevisions(documentId, userId(request))));
    }

    @GetMapping("/project-documents/{documentId}/revisions/{revisionId}")
    public ResponseEntity<ApiResponse<ProjectDocumentRevisionResponse>> revision(
            HttpServletRequest request, @PathVariable Long documentId, @PathVariable Long revisionId) {
        return ResponseEntity.ok(ApiResponse.success(queryService.getRevision(documentId, revisionId, userId(request))));
    }

    @PostMapping("/project-documents/{documentId}/revisions/{revisionId}/restore")
    public ResponseEntity<ApiResponse<ProjectDocumentResponse>> restoreRevision(
            HttpServletRequest request,
            @PathVariable Long documentId,
            @PathVariable Long revisionId,
            @RequestBody RestoreProjectDocumentRevisionRequest body) {
        return ResponseEntity.ok(ApiResponse.success(commandService.restoreRevision(
                documentId, revisionId, body == null ? null : body.expectedVersion(), userId(request))));
    }

    private Long userId(HttpServletRequest request) {
        return (Long) request.getAttribute(JwtAuthFilter.REQUEST_ATTR_USER_ID);
    }
}
