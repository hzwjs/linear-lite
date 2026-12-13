package com.linearlite.server.controller;

import com.linearlite.server.common.ApiResponse;
import com.linearlite.server.dto.DocumentProjectMove;
import com.linearlite.server.dto.MoveDocumentToProjectRequest;
import com.linearlite.server.filter.JwtAuthFilter;
import com.linearlite.server.service.ProjectDocumentMoveService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/project-documents/{documentId}/move-project")
public class ProjectDocumentMoveController {
    private final ProjectDocumentMoveService moves;

    public ProjectDocumentMoveController(ProjectDocumentMoveService moves) {
        this.moves = moves;
    }

    @PostMapping("/preview")
    public ApiResponse<DocumentProjectMove> preview(HttpServletRequest request, @PathVariable Long documentId,
                                                    @RequestBody MoveDocumentToProjectRequest body) {
        return ApiResponse.success(moves.preview(documentId, body,
                (Long) request.getAttribute(JwtAuthFilter.REQUEST_ATTR_USER_ID)));
    }

    @PostMapping
    public ApiResponse<DocumentProjectMove> move(HttpServletRequest request, @PathVariable Long documentId,
                                                 @RequestBody MoveDocumentToProjectRequest body) {
        return ApiResponse.success(moves.move(documentId, body,
                (Long) request.getAttribute(JwtAuthFilter.REQUEST_ATTR_USER_ID)));
    }
}
