package com.linearlite.server.service;

import com.linearlite.server.dto.InAppNotificationResponse;
import com.linearlite.server.dto.NotificationCreatedEventPayload;
import com.linearlite.server.entity.InAppNotification;
import com.linearlite.server.entity.Task;
import com.linearlite.server.exception.ForbiddenOperationException;
import com.linearlite.server.exception.ResourceNotFoundException;
import com.linearlite.server.mapper.InAppNotificationMapper;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.event.TransactionalEventListener;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Objects;

@Service
public class InAppNotificationService {

    private final InAppNotificationMapper inAppNotificationMapper;
    private final NotificationSseBroadcaster notificationSseBroadcaster;

    public InAppNotificationService(InAppNotificationMapper inAppNotificationMapper,
                                    NotificationSseBroadcaster notificationSseBroadcaster) {
        this.inAppNotificationMapper = inAppNotificationMapper;
        this.notificationSseBroadcaster = notificationSseBroadcaster;
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void notifyTaskAssignment(Task task, List<String> addedAssigneeKeys) {
        addedAssigneeKeys.stream().map(AssigneeService::userId).filter(Objects::nonNull).distinct()
                .forEach(recipientId -> notifyTaskAssignment(task, recipientId));
    }

    private void notifyTaskAssignment(Task task, Long recipientId) {
        if (task.getTitle() == null || task.getTitle().isBlank()) {
            throw new IllegalArgumentException("标题不能为空");
        }

        LocalDateTime now = LocalDateTime.now();
        InAppNotification notification = new InAppNotification();
        notification.setUserId(recipientId);
        notification.setType("assignment");
        notification.setTaskId(task.getId());
        notification.setSummary(task.getTitle().trim());
        notification.setCreatedAt(now);
        inAppNotificationMapper.insert(notification);

        NotificationCreatedEventPayload payload = new NotificationCreatedEventPayload();
        payload.setNotificationId(notification.getId());
        payload.setType(notification.getType());
        payload.setTaskKey(task.getTaskKey());
        payload.setCreatedAt(now);
        // 消息与任务分配在同一事务入库，提交后推送，避免回滚产生通知。
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                notificationSseBroadcaster.sendToUser(recipientId, "notification", payload);
            }
        });
    }

    @TransactionalEventListener
    public void onProjectArchiveChanged(ProjectArchiveChangedEvent event) {
        for (Long userId : inAppNotificationMapper.selectProjectRecipients(event.projectId())) {
            notificationSseBroadcaster.sendToUser(userId, "notification-visibility", event.projectId());
        }
    }

    public List<InAppNotificationResponse> list(Long userId, Long beforeId, int limit, Boolean unreadOnly) {
        int capped = Math.min(Math.max(1, limit), 100);
        return inAppNotificationMapper.selectVisible(userId, beforeId, capped, Boolean.TRUE.equals(unreadOnly));
    }

    public long countUnread(Long userId) {
        return inAppNotificationMapper.countVisibleUnread(userId);
    }

    @Transactional(rollbackFor = Exception.class)
    public void markRead(Long userId, Long notificationId) {
        InAppNotification n = inAppNotificationMapper.selectById(notificationId);
        if (n == null) {
            throw new ResourceNotFoundException("通知不存在");
        }
        if (!n.getUserId().equals(userId)) {
            throw new ForbiddenOperationException("无权操作该通知");
        }
        inAppNotificationMapper.markVisibleRead(userId, notificationId, LocalDateTime.now());
    }

    @Transactional(rollbackFor = Exception.class)
    public void markAllRead(Long userId) {
        inAppNotificationMapper.markVisibleRead(userId, null, LocalDateTime.now());
    }
}
