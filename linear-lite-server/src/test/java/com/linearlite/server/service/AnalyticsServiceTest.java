package com.linearlite.server.service;

import com.linearlite.server.dto.AnalyticsQuery;
import com.linearlite.server.dto.TaskAssignee;
import com.linearlite.server.dto.AnalyticsSummaryResponse;
import com.linearlite.server.dto.TaskSnapshotPageResponse;
import com.linearlite.server.dto.TaskSnapshotItem;
import com.linearlite.server.entity.Project;
import com.linearlite.server.exception.ConflictOperationException;
import com.linearlite.server.exception.ForbiddenOperationException;
import com.linearlite.server.mapper.AnalyticsMapper;
import com.linearlite.server.mapper.ProjectMapper;
import com.linearlite.server.mapper.ProjectMemberMapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.time.LocalDateTime;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class AnalyticsServiceTest {
    @Mock private AnalyticsMapper analyticsMapper;
    @Mock private ProjectMapper projectMapper;
    @Mock private ProjectMemberMapper projectMemberMapper;
    @Mock private AssigneeService assigneeService;

    @Test
    void overdueScopeUsesTheGlobalOverdueQuery() {
        AnalyticsQuery query = new AnalyticsQuery();
        query.setProjectId(7L);
        query.setGranularity("week");
        query.setFrom("2026-07-27T00:00:00");
        query.setTo("2026-08-02T23:59:59");
        query.setTaskListScope("overdue");
        givenProject(Project.Kind.STANDARD, null);
        when(analyticsMapper.selectOverdueTaskSnapshot(7L, 50, 0)).thenReturn(List.of());
        when(analyticsMapper.countOverdue(7L)).thenReturn(3);

        TaskSnapshotPageResponse response = service().getTaskSnapshot(7L, 11L, query, 1, 50);

        assertEquals(3, response.getTotal());
        verify(analyticsMapper).selectOverdueTaskSnapshot(7L, 50, 0);
        verify(analyticsMapper).countOverdue(7L);
    }

    @Test
    void weeklyReviewUsesDailyTrendBuckets() {
        AnalyticsQuery query = new AnalyticsQuery();
        query.setProjectId(7L);
        query.setGranularity("week");
        query.setFrom("2026-07-27T00:00:00");
        query.setTo("2026-08-02T23:59:59");
        givenProject(Project.Kind.STANDARD, null);
        when(analyticsMapper.selectDailyCreatedCounts(7L, query.getFrom(), query.getTo())).thenReturn(List.of());
        when(analyticsMapper.selectDailyCompletedCounts(7L, query.getFrom(), query.getTo())).thenReturn(List.of());
        when(analyticsMapper.selectDailyDueCounts(7L, query.getFrom(), query.getTo())).thenReturn(List.of());

        AnalyticsSummaryResponse response = service().getSummary(7L, 11L, query);

        assertEquals("day", response.getMeta().getBucketUnit());
        assertEquals(7, response.getTrend().size());
    }

    @Test
    void fillsMultipleAssigneesAfterSelectingPageOfTasks() {
        AnalyticsQuery query = new AnalyticsQuery();
        query.setProjectId(7L);
        query.setGranularity("week");
        query.setFrom("2026-07-27T00:00:00");
        query.setTo("2026-08-02T23:59:59");
        query.setTaskListScope("overdue");
        givenProject(Project.Kind.STANDARD, null);
        TaskSnapshotItem item = new TaskSnapshotItem();
        item.setId(22L);
        when(analyticsMapper.selectOverdueTaskSnapshot(7L, 50, 0)).thenReturn(List.of(item));

        when(analyticsMapper.countOverdue(7L)).thenReturn(2);
        var assignees = List.of(new TaskAssignee("external:7", "Sam"), new TaskAssignee("user:8", "Alice"));
        doAnswer(invocation -> {
            item.setAssignees(assignees);
            return null;
        }).when(assigneeService).fillTaskAssignees(List.of(item));

        TaskSnapshotPageResponse response = service().getTaskSnapshot(7L, 11L, query, 1, 50);

        assertEquals(2, response.getTotal());
        assertEquals(1, response.getItems().size());
        assertEquals(assignees, response.getItems().get(0).getAssignees());
    }

    @Test
    void deniesSummaryAndSnapshotForPersonalSpaceEvenForMembers() {
        givenProject(Project.Kind.PERSONAL, null);

        assertAnalyticsDenied(ForbiddenOperationException.class);
    }

    @Test
    void deniesSummaryAndSnapshotForArchivedProjectsEvenForMembers() {
        givenProject(Project.Kind.STANDARD, LocalDateTime.of(2026, 12, 13, 12, 0));

        assertAnalyticsDenied(ConflictOperationException.class);
    }

    @Test
    void deniesSummaryAndSnapshotForNonMembers() {
        when(projectMemberMapper.selectCount(any())).thenReturn(0L);

        assertAnalyticsDenied(ForbiddenOperationException.class);
        verifyNoInteractions(projectMapper);
    }

    private AnalyticsService service() {
        return new AnalyticsService(analyticsMapper, new ProjectAccessGuard(projectMapper, projectMemberMapper), assigneeService);
    }

    private void givenProject(Project.Kind kind, LocalDateTime archivedAt) {
        Project project = new Project();
        project.setId(7L);
        project.setKind(kind);
        project.setArchivedAt(archivedAt);
        when(projectMemberMapper.selectCount(any())).thenReturn(1L);
        when(projectMapper.selectById(7L)).thenReturn(project);
    }

    private void assertAnalyticsDenied(Class<? extends RuntimeException> errorType) {
        AnalyticsQuery query = new AnalyticsQuery();
        query.setProjectId(7L);
        query.setGranularity("week");
        query.setFrom("2026-07-27T00:00:00");
        query.setTo("2026-08-02T23:59:59");
        query.setTaskListScope("overdue");
        AnalyticsService service = service();

        assertThrows(errorType, () -> service.getSummary(7L, 11L, query));
        assertThrows(errorType, () -> service.getTaskSnapshot(7L, 11L, query, 1, 50));
        verifyNoInteractions(analyticsMapper, assigneeService);
    }
}
