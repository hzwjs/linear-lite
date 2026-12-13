package com.linearlite.server.controller;

import com.linearlite.server.common.ApiResponse;
import com.linearlite.server.dto.CreateProjectInvitationRequest;
import com.linearlite.server.dto.CreateProjectRequest;
import com.linearlite.server.dto.ProjectSummaryResponse;
import com.linearlite.server.dto.ReorderProjectsRequest;
import com.linearlite.server.dto.TaskLabelResponse;
import com.linearlite.server.dto.UpdateProjectRequest;
import com.linearlite.server.dto.UserSummaryDto;
import com.linearlite.server.filter.JwtAuthFilter;
import com.linearlite.server.service.LabelService;
import com.linearlite.server.service.AssigneeService;
import com.linearlite.server.dto.AssigneeOption;
import com.linearlite.server.service.ProjectService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

/**
 * 项目 API。需 JWT 保护（请求头 Authorization: Bearer &lt;token&gt;）。
 */
@RestController
@RequestMapping("/api/projects")
public class ProjectController {

    private final ProjectService projectService;
    private final LabelService labelService;
    private final AssigneeService assigneeService;

    public ProjectController(ProjectService projectService, LabelService labelService, AssigneeService assigneeService) {
        this.projectService = projectService;
        this.labelService = labelService;
        this.assigneeService = assigneeService;
    }

    /**
     * 获取项目列表（侧边栏用）。
     */
    @GetMapping
    public ResponseEntity<ApiResponse<List<ProjectSummaryResponse>>> list(HttpServletRequest httpRequest) {
        Long userId = (Long) httpRequest.getAttribute(JwtAuthFilter.REQUEST_ATTR_USER_ID);
        List<ProjectSummaryResponse> list = projectService.list(userId);
        return ResponseEntity.ok(ApiResponse.success(list));
    }

    /**
     * 获取项目成员列表（负责人选择用）。
     */
    @GetMapping("/{id}/members")
    public ResponseEntity<ApiResponse<List<UserSummaryDto>>> listMembers(
            HttpServletRequest httpRequest,
            @PathVariable("id") Long projectId) {
        Long userId = (Long) httpRequest.getAttribute(JwtAuthFilter.REQUEST_ATTR_USER_ID);
        List<UserSummaryDto> members = projectService.listMembers(projectId, userId);
        return ResponseEntity.ok(ApiResponse.success(members));
    }

    @GetMapping("/{id}/assignees")
    public ResponseEntity<ApiResponse<List<AssigneeOption>>> listAssignees(
            HttpServletRequest httpRequest,
            @PathVariable("id") Long projectId) {
        Long userId = (Long) httpRequest.getAttribute(JwtAuthFilter.REQUEST_ATTR_USER_ID);
        projectService.listMembers(projectId, userId);
        return ResponseEntity.ok(ApiResponse.success(assigneeService.listProjectAssignees(projectId)));
    }

    /**
     * 项目内标签列表（任务侧栏联想）；query 可选，按名称前缀过滤。
     */
    @GetMapping("/{id}/labels")
    public ResponseEntity<ApiResponse<List<TaskLabelResponse>>> listLabels(
            HttpServletRequest httpRequest,
            @PathVariable("id") Long projectId,
            @RequestParam(required = false) String query) {
        Long userId = (Long) httpRequest.getAttribute(JwtAuthFilter.REQUEST_ATTR_USER_ID);
        List<TaskLabelResponse> list = labelService.listForProject(projectId, query, userId);
        return ResponseEntity.ok(ApiResponse.success(list));
    }

    /**
     * 删除项目内一条标签定义，并解除所有任务对该标签的关联。
     */
    @DeleteMapping("/{id}/labels/{labelId}")
    public ResponseEntity<ApiResponse<Void>> deleteLabel(
            HttpServletRequest httpRequest,
            @PathVariable("id") Long projectId,
            @PathVariable("labelId") Long labelId) {
        Long userId = (Long) httpRequest.getAttribute(JwtAuthFilter.REQUEST_ATTR_USER_ID);
        labelService.deleteLabelDefinition(projectId, labelId, userId);
        return ResponseEntity.ok(ApiResponse.success());
    }

    /**
     * 新建项目。请求体需包含 name、identifier。
     */
    @PostMapping
    public ResponseEntity<ApiResponse<ProjectSummaryResponse>> create(
            HttpServletRequest httpRequest,
            @RequestBody CreateProjectRequest request) {
        Long userId = (Long) httpRequest.getAttribute(JwtAuthFilter.REQUEST_ATTR_USER_ID);
        ProjectSummaryResponse created = projectService.create(
                request.getName(),
                request.getIdentifier(),
                userId);
        return ResponseEntity.ok(ApiResponse.success(created));
    }

    public record PinRequest(Boolean pinned) {}
    public record ArchiveRequest(Boolean archived) {}

    @PutMapping("/{id}/pin")
    public ResponseEntity<ApiResponse<Void>> pin(HttpServletRequest request, @PathVariable("id") Long id,
                                                 @RequestBody PinRequest body) {
        projectService.setPinned(id, (Long) request.getAttribute(JwtAuthFilter.REQUEST_ATTR_USER_ID), body.pinned());
        return ResponseEntity.ok(ApiResponse.success());
    }

    @PutMapping("/{id}/archive")
    public ResponseEntity<ApiResponse<Void>> archive(HttpServletRequest request, @PathVariable("id") Long id,
                                                     @RequestBody ArchiveRequest body) {
        projectService.setArchived(id, (Long) request.getAttribute(JwtAuthFilter.REQUEST_ATTR_USER_ID), body.archived());
        return ResponseEntity.ok(ApiResponse.success());
    }

    @PutMapping("/order")
    public ResponseEntity<ApiResponse<Void>> reorder(
            HttpServletRequest httpRequest,
            @RequestBody ReorderProjectsRequest request) {
        Long userId = (Long) httpRequest.getAttribute(JwtAuthFilter.REQUEST_ATTR_USER_ID);
        projectService.reorder(request.getProjectIds(), userId);
        return ResponseEntity.ok(ApiResponse.success());
    }

    /**
     * 更新项目。请求体可选 name、identifier。
     */
    @PutMapping("/{id}")
    public ResponseEntity<ApiResponse<ProjectSummaryResponse>> update(
            HttpServletRequest httpRequest,
            @PathVariable("id") Long id,
            @RequestBody UpdateProjectRequest request) {
        Long userId = (Long) httpRequest.getAttribute(JwtAuthFilter.REQUEST_ATTR_USER_ID);
        ProjectSummaryResponse updated = projectService.update(id, request.getName(), request.getIdentifier(), userId);
        return ResponseEntity.ok(ApiResponse.success(updated));
    }

    @PostMapping("/{id}/invitations")
    public ResponseEntity<ApiResponse<Void>> invite(
            HttpServletRequest httpRequest,
            @PathVariable("id") Long id,
            @RequestBody CreateProjectInvitationRequest request) {
        Long userId = (Long) httpRequest.getAttribute(JwtAuthFilter.REQUEST_ATTR_USER_ID);
        projectService.invite(id, userId, request.getEmail());
        return ResponseEntity.ok(ApiResponse.success());
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<ApiResponse<Void>> delete(
            HttpServletRequest httpRequest,
            @PathVariable("id") Long id) {
        Long userId = (Long) httpRequest.getAttribute(JwtAuthFilter.REQUEST_ATTR_USER_ID);
        projectService.delete(id, userId);
        return ResponseEntity.ok(ApiResponse.success());
    }
}
