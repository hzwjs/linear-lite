package com.linearlite.server.controller;

import com.linearlite.server.common.ApiResponse;
import com.linearlite.server.dto.CreateTaskRequest;
import com.linearlite.server.dto.TaskImportRequest;
import com.linearlite.server.dto.TaskImportResponse;
import com.linearlite.server.config.R2StorageProperties;
import com.linearlite.server.dto.CreateTaskCommentRequest;
import com.linearlite.server.dto.TaskActivityResponse;
import com.linearlite.server.dto.TaskAttachmentResponse;
import com.linearlite.server.dto.TaskCommentResponse;
import com.linearlite.server.dto.TaskListItemResponse;
import com.linearlite.server.dto.TaskMutationResponse;
import com.linearlite.server.dto.TaskMoveResponse;
import com.linearlite.server.service.TaskMoveService;
import com.linearlite.server.dto.UpdateTaskRequest;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import com.linearlite.server.entity.Task;
import com.linearlite.server.filter.JwtAuthFilter;
import com.linearlite.server.service.TaskActivityService;
import com.linearlite.server.service.TaskAttachmentService;
import com.linearlite.server.service.TaskCommandService;
import com.linearlite.server.service.TaskCommentService;
import com.linearlite.server.service.TaskImportService;
import com.linearlite.server.service.TaskQueryService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpStatus;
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
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.servlet.mvc.method.annotation.StreamingResponseBody;

import java.nio.charset.StandardCharsets;
import java.util.List;

/**
 * 任务 API。需 JWT 保护；当前用户从请求属性 {@link JwtAuthFilter#REQUEST_ATTR_USER_ID} 解析。
 */
@RestController
@RequestMapping("/api/tasks")
public class TaskController {

    private final TaskQueryService taskQueryService;
    private final TaskCommandService taskCommandService;
    private final TaskMoveService taskMoveService;
    private final TaskImportService taskImportService;
    private final TaskActivityService taskActivityService;
    private final TaskAttachmentService taskAttachmentService;
    private final TaskCommentService taskCommentService;
    private final R2StorageProperties r2StorageProperties;

    public TaskController(
            TaskQueryService taskQueryService,
            TaskCommandService taskCommandService,
            TaskMoveService taskMoveService,
            TaskImportService taskImportService,
            TaskActivityService taskActivityService,
            TaskAttachmentService taskAttachmentService,
            TaskCommentService taskCommentService,
            R2StorageProperties r2StorageProperties) {
        this.taskQueryService = taskQueryService;
        this.taskCommandService = taskCommandService;
        this.taskMoveService = taskMoveService;
        this.taskImportService = taskImportService;
        this.taskActivityService = taskActivityService;
        this.taskAttachmentService = taskAttachmentService;
        this.taskCommentService = taskCommentService;
        this.r2StorageProperties = r2StorageProperties;
    }

    @GetMapping
    public ResponseEntity<ApiResponse<List<TaskListItemResponse>>> list(
            HttpServletRequest request,
            @RequestParam String scope,
            @RequestParam(required = false) List<Long> projectIds,
            @RequestParam(required = false) Boolean topLevelOnly,
            @RequestParam(required = false) Long parentId) {
        if (request.getParameter("projectId") != null) {
            throw new IllegalArgumentException("任务列表请使用 projectIds 指定空间");
        }
        Long userId = (Long) request.getAttribute(JwtAuthFilter.REQUEST_ATTR_USER_ID);
        return ResponseEntity.ok(ApiResponse.success(
                taskQueryService.listItems(scope, projectIds, topLevelOnly, parentId, userId)));
    }

    @GetMapping("/favorites")
    public ResponseEntity<ApiResponse<List<Task>>> listFavorites(HttpServletRequest request) {
        Long userId = (Long) request.getAttribute(JwtAuthFilter.REQUEST_ATTR_USER_ID);
        return ResponseEntity.ok(ApiResponse.success(taskQueryService.listFavorites(userId)));
    }

    @GetMapping("/{id}")
    public ResponseEntity<ApiResponse<Task>> getByKey(
            HttpServletRequest request,
            @PathVariable("id") String taskKey) {
        Long userId = (Long) request.getAttribute(JwtAuthFilter.REQUEST_ATTR_USER_ID);
        return ResponseEntity.ok(ApiResponse.success(taskQueryService.getByKeyOrThrow(taskKey, userId)));
    }

    @GetMapping("/{id}/activities")
    public ResponseEntity<ApiResponse<List<TaskActivityResponse>>> listActivities(
            HttpServletRequest request,
            @PathVariable("id") String taskKey,
            @RequestParam(required = false, defaultValue = "50") int limit) {
        int capped = Math.min(Math.max(1, limit), 100);
        Long userId = (Long) request.getAttribute(JwtAuthFilter.REQUEST_ATTR_USER_ID);
        return ResponseEntity.ok(ApiResponse.success(taskActivityService.listByTaskKey(taskKey, userId, capped)));
    }

    @GetMapping("/{id}/comments")
    public ResponseEntity<ApiResponse<List<TaskCommentResponse>>> listComments(
            HttpServletRequest request,
            @PathVariable("id") String taskKey) {
        Long userId = (Long) request.getAttribute(JwtAuthFilter.REQUEST_ATTR_USER_ID);
        return ResponseEntity.ok(ApiResponse.success(taskCommentService.listByTaskKey(taskKey, userId)));
    }

    @PostMapping("/{id}/comments")
    public ResponseEntity<ApiResponse<TaskCommentResponse>> createComment(
            HttpServletRequest request,
            @PathVariable("id") String taskKey,
            @RequestBody CreateTaskCommentRequest body) {
        Long userId = (Long) request.getAttribute(JwtAuthFilter.REQUEST_ATTR_USER_ID);
        return ResponseEntity.ok(ApiResponse.success(taskCommentService.create(taskKey, userId, body)));
    }

    @DeleteMapping("/{id}/comments/{commentId}")
    public ResponseEntity<ApiResponse<Void>> deleteComment(
            HttpServletRequest request,
            @PathVariable("id") String taskKey,
            @PathVariable("commentId") Long commentId) {
        Long userId = (Long) request.getAttribute(JwtAuthFilter.REQUEST_ATTR_USER_ID);
        taskCommentService.delete(taskKey, commentId, userId);
        return ResponseEntity.ok(ApiResponse.success());
    }

    /**
     * 创建任务。后端绑定当前登录用户为 creator_id，并生成带项目前缀的 task_key（如 PROD-1、ENG-2）。
     */
    @PostMapping
    public ResponseEntity<ApiResponse<TaskMutationResponse>> create(
            HttpServletRequest request,
            @RequestBody CreateTaskRequest body) {
        Long userId = (Long) request.getAttribute(JwtAuthFilter.REQUEST_ATTR_USER_ID);
        TaskMutationResponse created = taskCommandService.create(
                body.getProjectId(),
                userId,
                body.getParentId(),
                body.getTitle(),
                body.getDescription(),
                body.getStatus(),
                body.getPriority(),
                body.getAssigneeKeys(),
                body.getDueDate(),
                body.getPlannedStartDate(),
                body.getProgressPercent(),
                body.getLabels());
        return ResponseEntity.ok(ApiResponse.success(created));
    }

    @PostMapping("/import")
    public ResponseEntity<ApiResponse<TaskImportResponse>> importTasks(
            HttpServletRequest request,
            @RequestBody TaskImportRequest body) {
        Long userId = (Long) request.getAttribute(JwtAuthFilter.REQUEST_ATTR_USER_ID);
        return ResponseEntity.ok(ApiResponse.success(taskImportService.importTasks(body, userId)));
    }

    /**
     * 更新任务。{id} 为任务对外 ID（task_key，如 ENG-1）。仅更新请求体中提供的字段。
     */
    @PutMapping("/{id}")
    public ResponseEntity<ApiResponse<TaskMutationResponse>> update(
            HttpServletRequest request,
            @PathVariable("id") String taskKey,
            @RequestBody UpdateTaskRequest body) {
        Long userId = (Long) request.getAttribute(JwtAuthFilter.REQUEST_ATTR_USER_ID);
        TaskMutationResponse updated = taskCommandService.update(taskKey, body, userId);
        return ResponseEntity.ok(ApiResponse.success(updated));
    }

    public record MoveRequest(Long targetProjectId) {}

    @PostMapping("/{id}/move-project/preview")
    public ResponseEntity<ApiResponse<TaskMoveResponse>> previewMove(
            HttpServletRequest request, @PathVariable("id") String taskKey, @RequestBody MoveRequest body) {
        Long userId = (Long) request.getAttribute(JwtAuthFilter.REQUEST_ATTR_USER_ID);
        return ResponseEntity.ok(ApiResponse.success(taskMoveService.preview(taskKey, body.targetProjectId(), userId)));
    }

    @PostMapping("/{id}/move-project")
    public ResponseEntity<ApiResponse<TaskMoveResponse>> move(
            HttpServletRequest request, @PathVariable("id") String taskKey, @RequestBody MoveRequest body) {
        Long userId = (Long) request.getAttribute(JwtAuthFilter.REQUEST_ATTR_USER_ID);
        return ResponseEntity.ok(ApiResponse.success(taskMoveService.move(taskKey, body.targetProjectId(), userId)));
    }

    @PostMapping("/{id}/favorite")
    public ResponseEntity<ApiResponse<Task>> addFavorite(
            HttpServletRequest request,
            @PathVariable("id") String taskKey) {
        Long userId = (Long) request.getAttribute(JwtAuthFilter.REQUEST_ATTR_USER_ID);
        return ResponseEntity.ok(ApiResponse.success(taskCommandService.addFavorite(taskKey, userId)));
    }

    @DeleteMapping("/{id}/favorite")
    public ResponseEntity<ApiResponse<Task>> removeFavorite(
            HttpServletRequest request,
            @PathVariable("id") String taskKey) {
        Long userId = (Long) request.getAttribute(JwtAuthFilter.REQUEST_ATTR_USER_ID);
        return ResponseEntity.ok(ApiResponse.success(taskCommandService.removeFavorite(taskKey, userId)));
    }

    @PostMapping("/{id}/attachments")
    public ResponseEntity<ApiResponse<TaskAttachmentResponse>> uploadAttachment(
            HttpServletRequest request,
            @PathVariable("id") String taskKey,
            @RequestParam("file") MultipartFile file) {
        if (!r2StorageProperties.isEnabled()) {
            return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                    .body(ApiResponse.fail(503, "存储服务不可用"));
        }
        Long userId = (Long) request.getAttribute(JwtAuthFilter.REQUEST_ATTR_USER_ID);
        TaskAttachmentResponse response = taskAttachmentService.upload(taskKey, file, userId);
        return ResponseEntity.ok(ApiResponse.success(response));
    }

    @GetMapping("/{id}/attachments")
    public ResponseEntity<ApiResponse<List<TaskAttachmentResponse>>> listAttachments(
            HttpServletRequest request,
            @PathVariable("id") String taskKey) {
        Long userId = (Long) request.getAttribute(JwtAuthFilter.REQUEST_ATTR_USER_ID);
        List<TaskAttachmentResponse> list = taskAttachmentService.listByTaskKey(taskKey, userId);
        return ResponseEntity.ok(ApiResponse.success(list));
    }

    @GetMapping("/{id}/attachments/{attachmentId}/download")
    public ResponseEntity<StreamingResponseBody> downloadAttachment(
            HttpServletRequest request,
            @PathVariable("id") String taskKey,
            @PathVariable("attachmentId") Long attachmentId) {
        if (!r2StorageProperties.isEnabled()) {
            return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE).build();
        }
        Long userId = (Long) request.getAttribute(JwtAuthFilter.REQUEST_ATTR_USER_ID);
        var download = taskAttachmentService.getAttachmentForDownload(taskKey, attachmentId, userId);
        String disposition = ContentDisposition.attachment()
                .filename(download.fileName(), StandardCharsets.UTF_8)
                .build()
                .toString();
        StreamingResponseBody body = outputStream -> {
            try (var input = download.stream()) {
                input.transferTo(outputStream);
            }
        };
        ResponseEntity.BodyBuilder builder = ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, "private, no-store")
                .header(HttpHeaders.VARY, HttpHeaders.AUTHORIZATION)
                .header(HttpHeaders.CONTENT_DISPOSITION, disposition)
                .contentType(MediaType.parseMediaType(download.contentTypeOrDefault()));
        long contentLength = download.contentLengthOrDefault();
        if (contentLength >= 0) {
            builder.contentLength(contentLength);
        }
        return builder.body(body);
    }

    @DeleteMapping("/{id}/attachments/{attachmentId}")
    public ResponseEntity<Void> deleteAttachment(
            HttpServletRequest request,
            @PathVariable("id") String taskKey,
            @PathVariable("attachmentId") Long attachmentId) {
        Long userId = (Long) request.getAttribute(JwtAuthFilter.REQUEST_ATTR_USER_ID);
        taskAttachmentService.delete(taskKey, attachmentId, userId);
        return ResponseEntity.noContent().build();
    }
}
