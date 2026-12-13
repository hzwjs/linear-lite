package com.linearlite.server.service;

import com.linearlite.server.entity.InAppNotification;
import com.linearlite.server.entity.Task;
import com.linearlite.server.dto.NotificationCreatedEventPayload;
import com.linearlite.server.dto.InAppNotificationResponse;
import com.linearlite.server.exception.ForbiddenOperationException;
import com.linearlite.server.mapper.InAppNotificationMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.ArgumentCaptor;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.when;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.doAnswer;

@ExtendWith(MockitoExtension.class)
class InAppNotificationServiceTest {

    @Mock
    private InAppNotificationMapper inAppNotificationMapper;
    @Mock
    private NotificationSseBroadcaster notificationSseBroadcaster;

    private InAppNotificationService service;

    @BeforeEach
    void setUp() {
        service = new InAppNotificationService(inAppNotificationMapper, notificationSseBroadcaster);
    }

    @Test
    void markReadRejectsOtherUserNotification() {
        InAppNotification n = new InAppNotification();
        n.setId(1L);
        n.setUserId(10L);
        when(inAppNotificationMapper.selectById(1L)).thenReturn(n);

        assertThrows(ForbiddenOperationException.class, () -> service.markRead(99L, 1L));
    }

    @Test
    void markReadUpdatesWhenUnread() {
        InAppNotification n = new InAppNotification();
        n.setId(1L);
        n.setUserId(10L);
        n.setReadAt(null);
        when(inAppNotificationMapper.selectById(1L)).thenReturn(n);

        service.markRead(10L, 1L);

        verify(inAppNotificationMapper).markVisibleRead(eq(10L), eq(1L), any());
    }

    @Test
    void countUnreadDelegatesToMapper() {
        when(inAppNotificationMapper.countVisibleUnread(10L)).thenReturn(3L);
        assertEquals(3L, service.countUnread(10L));
    }

    @Test
    void archiveVisibilityRefreshTargetsProjectRecipients() {
        when(inAppNotificationMapper.selectProjectRecipients(8L)).thenReturn(List.of(10L, 20L));
        service.onProjectArchiveChanged(new ProjectArchiveChangedEvent(8L, true));
        verify(notificationSseBroadcaster).sendToUser(10L, "notification-visibility", 8L);
        verify(notificationSseBroadcaster).sendToUser(20L, "notification-visibility", 8L);
    }

    @Test
    void assignmentPersistsForOwnerAndPushesAfterCommit() {
        Task task = taskWithTitle("  任务标题  ");
        doAnswer(invocation -> {
            InAppNotification notification = invocation.getArgument(0);
            notification.setId(55L);
            return 1;
        }).when(inAppNotificationMapper).insert(any(InAppNotification.class));
        TransactionSynchronizationManager.initSynchronization();
        try {
            service.notifyTaskAssignment(task, List.of("user:10"));

            ArgumentCaptor<InAppNotification> notification = ArgumentCaptor.forClass(InAppNotification.class);
            verify(inAppNotificationMapper).insert(notification.capture());
            assertEquals(10L, notification.getValue().getUserId());
            assertEquals(7L, notification.getValue().getTaskId());
            assertEquals("assignment", notification.getValue().getType());
            assertEquals("任务标题", notification.getValue().getSummary());
            assertNull(notification.getValue().getCommentId());
            assertNull(notification.getValue().getReadAt());
            verifyNoInteractions(notificationSseBroadcaster);

            for (TransactionSynchronization synchronization : TransactionSynchronizationManager.getSynchronizations()) {
                synchronization.afterCommit();
            }

            ArgumentCaptor<NotificationCreatedEventPayload> payload = ArgumentCaptor.forClass(NotificationCreatedEventPayload.class);
            verify(notificationSseBroadcaster).sendToUser(org.mockito.ArgumentMatchers.eq(10L),
                    org.mockito.ArgumentMatchers.eq("notification"), payload.capture());
            assertEquals(55L, payload.getValue().getNotificationId());
            assertEquals("assignment", payload.getValue().getType());
            assertEquals("ENG-7", payload.getValue().getTaskKey());
            assertNull(payload.getValue().getCommentId());
        } finally {
            TransactionSynchronizationManager.clearSynchronization();
        }
    }

    @Test
    void notifiesEachDistinctInternalAssigneeWithoutNotifyingExternalPeople() {
        TransactionSynchronizationManager.initSynchronization();
        try {
            service.notifyTaskAssignment(taskWithTitle("任务标题"), List.of("user:10", "external:10", "user:11", "user:10"));
            ArgumentCaptor<InAppNotification> notifications = ArgumentCaptor.forClass(InAppNotification.class);
            verify(inAppNotificationMapper, times(2)).insert(notifications.capture());
            assertEquals(List.of(10L, 11L), notifications.getAllValues().stream().map(InAppNotification::getUserId).toList());
            verifyNoInteractions(notificationSseBroadcaster);
        } finally {
            TransactionSynchronizationManager.clearSynchronization();
        }
    }

    @Test
    void rolledBackAssignmentDoesNotPush() {
        TransactionSynchronizationManager.initSynchronization();
        try {
            service.notifyTaskAssignment(taskWithTitle("任务标题"), List.of("user:10"));
            for (TransactionSynchronization synchronization : TransactionSynchronizationManager.getSynchronizations()) {
                synchronization.afterCompletion(TransactionSynchronization.STATUS_ROLLED_BACK);
            }
            verifyNoInteractions(notificationSseBroadcaster);
        } finally {
            TransactionSynchronizationManager.clearSynchronization();
        }
    }

    @Test
    void unassignedOrExternalOwnerDoesNotReceiveInAppNotification() {
        service.notifyTaskAssignment(taskWithTitle("任务标题"), List.of());
        service.notifyTaskAssignment(taskWithTitle("任务标题"), List.of("external:10"));

        verifyNoInteractions(inAppNotificationMapper, notificationSseBroadcaster);
    }

    @Test
    void assignmentWithMissingOrBlankTitleDoesNotWriteOrPush() {
        for (String title : new String[]{null, "", " \t\n"}) {
            assertThrows(IllegalArgumentException.class,
                    () -> service.notifyTaskAssignment(taskWithTitle(title), List.of("user:10")));
        }
        verifyNoInteractions(inAppNotificationMapper, notificationSseBroadcaster);
    }

    @Test
    void listReturnsAssignmentTitleAndTaskLinkWithoutComment() {
        InAppNotificationResponse notification = new InAppNotificationResponse();
        notification.setId(55L);
        notification.setType("assignment");
        notification.setTaskKey("ENG-7");
        notification.setProjectId(8L);
        notification.setSummary("任务标题");
        when(inAppNotificationMapper.selectVisible(10L, null, 20, true)).thenReturn(List.of(notification));

        List<InAppNotificationResponse> notifications = service.list(10L, null, 20, true);

        assertEquals(1, notifications.size());
        assertEquals(55L, notifications.get(0).getId());
        assertEquals("assignment", notifications.get(0).getType());
        assertEquals("任务标题", notifications.get(0).getSummary());
        assertEquals("ENG-7", notifications.get(0).getTaskKey());
        assertEquals(8L, notifications.get(0).getProjectId());
        assertNull(notifications.get(0).getCommentId());
    }

    private static Task taskWithTitle(String title) {
        Task task = new Task();
        task.setId(7L);
        task.setTaskKey("ENG-7");
        task.setTitle(title);
        return task;
    }
}
