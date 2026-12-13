package com.linearlite.server.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.linearlite.server.dto.AttachmentDownload;
import com.linearlite.server.dto.TaskAttachmentResponse;
import com.linearlite.server.entity.Task;
import com.linearlite.server.entity.TaskAttachment;
import com.linearlite.server.exception.ResourceNotFoundException;
import com.linearlite.server.mapper.TaskAttachmentMapper;
import com.linearlite.server.time.BeijingTime;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.util.UriComponentsBuilder;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.annotation.Isolation;

import java.util.List;

@Service
public class TaskAttachmentService {

    private final TaskPermissionGuard permissions;
    private final TaskAttachmentMapper taskAttachmentMapper;
    private final ObjectStorageService objectStorageService;
    private final long maxDownloadBytes;
    @Autowired
    private TaskCommentAttachmentService commentAttachmentService;

    public TaskAttachmentService(TaskPermissionGuard permissions,
                                TaskAttachmentMapper taskAttachmentMapper,
                                ObjectStorageService objectStorageService,
                                @Value("${app.storage.max-download-bytes:10485760}") long maxDownloadBytes) {
        this.permissions = permissions;
        this.taskAttachmentMapper = taskAttachmentMapper;
        this.objectStorageService = objectStorageService;
        this.maxDownloadBytes = maxDownloadBytes;
    }

    @Transactional(rollbackFor = Exception.class)
    public TaskAttachmentResponse upload(String taskKey, MultipartFile file, Long userId) {
        Task task = permissions.requireTaskAccessByKey(taskKey, userId);
        permissions.lockForWrite(task, userId);
        String objectKey = objectStorageService.uploadAttachment(file, task.getId());

        TaskAttachment attachment = new TaskAttachment();
        attachment.setTaskId(task.getId());
        attachment.setObjectKey(objectKey);
        attachment.setFileName(file.getOriginalFilename() != null ? file.getOriginalFilename() : "file");
        attachment.setFileSize(file.getSize());
        attachment.setContentType(file.getContentType());
        // 附件时间由应用明确写入北京时间，不依赖数据库服务器或连接会话的默认时区。
        attachment.setCreatedAt(BeijingTime.now());
        taskAttachmentMapper.insert(attachment);
        TaskAttachment inserted = taskAttachmentMapper.selectById(attachment.getId());

        return toResponse(inserted, task.getTaskKey());
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public List<TaskAttachmentResponse> listByTaskKey(String taskKey, Long userId) {
        Task task = permissions.requireTaskAccessByKey(taskKey, userId);
        List<TaskAttachment> list = taskAttachmentMapper.selectList(
                new LambdaQueryWrapper<TaskAttachment>()
                        .eq(TaskAttachment::getTaskId, task.getId())
                        .orderByAsc(TaskAttachment::getCreatedAt));
        return list.stream().map(att -> toResponse(att, task.getTaskKey())).toList();
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public AttachmentDownload getAttachmentForDownload(String taskKey, Long attachmentId, Long userId) {
        Task task = permissions.requireTaskAccessByKey(taskKey, userId);
        TaskAttachment attachment = taskAttachmentMapper.selectOne(
                new LambdaQueryWrapper<TaskAttachment>()
                        .eq(TaskAttachment::getId, attachmentId)
                        .eq(TaskAttachment::getTaskId, task.getId()));
        if (attachment == null) {
            throw new ResourceNotFoundException("附件不存在: " + attachmentId);
        }
        Long fileSize = attachment.getFileSize();
        if (fileSize == null) {
            throw new IllegalArgumentException("附件缺少文件大小信息，拒绝下载");
        }
        if (fileSize > maxDownloadBytes) {
            throw new IllegalArgumentException("附件超过下载大小限制");
        }
        java.io.InputStream stream = objectStorageService.openObjectStreamByKey(attachment.getObjectKey());
        String fileName = attachment.getFileName() != null ? attachment.getFileName() : "download";
        String contentType = attachment.getContentType();
        return new AttachmentDownload(stream, fileName, contentType, fileSize);
    }

    @Transactional(rollbackFor = Exception.class)
    public void delete(String taskKey, Long attachmentId, Long userId) {
        Task task = permissions.requireTaskAccessByKey(taskKey, userId);
        permissions.lockForWrite(task, userId);
        TaskAttachment attachment = taskAttachmentMapper.selectByIdForUpdate(attachmentId, task.getId());
        if (attachment == null) {
            throw new ResourceNotFoundException("附件不存在: " + attachmentId);
        }
        if (commentAttachmentService != null && commentAttachmentService.isTaskAttachmentReferenced(attachmentId)) {
            throw new com.linearlite.server.exception.ConflictOperationException("此附件已绑定评论图片，不能删除");
        }
        taskAttachmentMapper.deleteById(attachmentId);
        try {
            objectStorageService.deleteObjectByKey(attachment.getObjectKey());
        } catch (Exception e) {
            // 设计：R2 删除失败仅记日志，仍返回 204
            // 如需记录日志可注入 Logger
        }
    }

    private TaskAttachmentResponse toResponse(TaskAttachment att, String taskKey) {
        TaskAttachmentResponse response = new TaskAttachmentResponse();
        response.setId(att.getId());
        response.setTaskId(att.getTaskId());
        response.setFileName(att.getFileName());
        response.setFileSize(att.getFileSize());
        response.setContentType(att.getContentType());
        // 上传和列表只返回走任务鉴权的下载路径。移动后旧编号不再能下载。
        response.setUrl(UriComponentsBuilder.fromPath("/api/tasks")
                .pathSegment(taskKey, "attachments", String.valueOf(att.getId()), "download")
                .build().encode().toUriString());
        response.setCreatedAt(BeijingTime.atOffset(att.getCreatedAt()));
        return response;
    }
}
