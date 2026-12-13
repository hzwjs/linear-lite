package com.linearlite.server.service;

import com.linearlite.server.dto.ProjectContentSearchResponse;
import com.linearlite.server.exception.ForbiddenOperationException;
import com.linearlite.server.mapper.ProjectContentSearchMapper;
import com.linearlite.server.mapper.ProjectMemberMapper;
import com.linearlite.server.mapper.ProjectMemberMapper.ProjectPermissionScope;
import com.linearlite.server.service.ProjectContentSearchIndex.SearchScope;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class ProjectContentSearchServiceTest {
    @Test
    void searchesTaskByExactKeyWithoutQueryingContentIndex() {
        ProjectMemberMapper memberMapper = memberMapper(List.of());
        ProjectContentSearchMapper taskSearchMapper = mock(ProjectContentSearchMapper.class);
        ProjectContentSearchIndex index = mock(ProjectContentSearchIndex.class);
        ProjectContentSearchResponse result = new ProjectContentSearchResponse(
                "task", "ENG-123", 7L, "ENG", "Engineering", "Fix login",
                "[{\"type\":\"paragraph\",\"content\":[{\"type\":\"text\",\"text\":\"Handle login error\"}]}]", null);
        when(taskSearchMapper.selectTaskSearchByKey("ENG-123", 9L)).thenReturn(List.of(result));

        List<ProjectContentSearchResponse> results = service(memberMapper, taskSearchMapper, index)
                .search(" eng-123 ", 9L);
        assertEquals(List.of("ENG-123"), results.stream()
                .map(ProjectContentSearchResponse::resourceId).toList());
        assertEquals("Handle login error", results.get(0).excerpt());
        verifyNoInteractions(index);
    }

    @Test
    void searchesAllAuthorizedProjectsByTaskNumber() {
        ProjectMemberMapper memberMapper = memberMapper(List.of());
        ProjectContentSearchMapper taskSearchMapper = mock(ProjectContentSearchMapper.class);
        ProjectContentSearchIndex index = mock(ProjectContentSearchIndex.class);
        when(taskSearchMapper.selectTaskSearchByNumber("123", 9L)).thenReturn(List.of(
                new ProjectContentSearchResponse("task", "ENG-123", 7L, "ENG", "Engineering", "A", "", null),
                new ProjectContentSearchResponse("task", "OPS-123", 8L, "OPS", "Operations", "B", "", null)));

        assertEquals(List.of("ENG-123", "OPS-123"), service(memberMapper, taskSearchMapper, index)
                .search("00123", 9L).stream()
                .map(ProjectContentSearchResponse::resourceId).toList());
        verifyNoInteractions(index);
    }

    @Test
    void mergesOnlyLimitedIndexCandidatesInTitleBodySemanticOrder() {
        ProjectMemberMapper memberMapper = memberMapper(List.of(new ProjectPermissionScope(7L, "PHX", "Phoenix")));
        ProjectContentSearchIndex index = mock(ProjectContentSearchIndex.class);
        ProjectContentSearchIndex.SearchHit shared = hit("TASK", 1L, "PHX-1", 7L, 100, 0.99);
        ProjectContentSearchIndex.SearchHit body = hit("DOCUMENT", 2L, "2", 7L, 300, 0);
        ProjectContentSearchIndex.SearchHit semantic = hit("TASK", 3L, "PHX-3", 7L, 200, 0.8);
        SearchScope scope = allContentScope(7L);
        when(index.searchTitle(scope, "派单")).thenReturn(List.of(shared));
        when(index.searchBody(scope, "派单")).thenReturn(List.of(body, shared));
        when(index.searchSemantic(scope, "派单")).thenReturn(List.of(semantic, shared));

        List<ProjectContentSearchResponse> result = service(memberMapper, index).search("派单", 9L);

        assertEquals(List.of("PHX-1", "2", "PHX-3"), result.stream()
                .map(ProjectContentSearchResponse::resourceId).toList());
        assertEquals(List.of("PHX", "PHX", "PHX"), result.stream()
                .map(ProjectContentSearchResponse::projectIdentifier).toList());
    }

    @Test
    void sortsSemanticHitsByScoreAndRejectsUnexpectedProjectPayload() {
        ProjectMemberMapper memberMapper = memberMapper(List.of(new ProjectPermissionScope(7L, "PHX", "Phoenix")));
        ProjectContentSearchIndex index = mock(ProjectContentSearchIndex.class);
        SearchScope scope = allContentScope(7L);
        when(index.searchTitle(scope, "派单")).thenReturn(List.of());
        when(index.searchBody(scope, "派单")).thenReturn(List.of());
        when(index.searchSemantic(scope, "派单")).thenReturn(List.of(
                hit("TASK", 1L, "PHX-1", 7L, 300, 0.4),
                hit("TASK", 2L, "PHX-2", 99L, 500, 1.0),
                hit("TASK", 3L, "PHX-3", 7L, 100, 0.9)));

        List<ProjectContentSearchResponse> result = service(memberMapper, index).search("派单", 9L);

        assertEquals(List.of("PHX-3", "PHX-1"), result.stream()
                .map(ProjectContentSearchResponse::resourceId).toList());
    }

    @Test
    void rejectsIndexedContentThatMovedChangedKeyOrLostMembership() {
        ProjectMemberMapper members = memberMapper(List.of(new ProjectPermissionScope(7L, "PHX", "Phoenix")));
        ProjectContentSearchMapper content = mock(ProjectContentSearchMapper.class);
        ProjectContentSearchIndex index = mock(ProjectContentSearchIndex.class);
        when(index.searchTitle(allContentScope(7L), "历史")).thenReturn(List.of(
                hit("TASK", 1L, "PHX-1", 7L, 4, 0),
                hit("TASK", 2L, "PHX-2", 7L, 3, 0),
                hit("TASK", 3L, "PHX-3", 7L, 2, 0),
                hit("DOCUMENT", 4L, "4", 7L, 1, 0)));
        when(content.selectTaskLocations(List.of(1L, 2L, 3L), 9L)).thenReturn(List.of(
                new ProjectContentSearchMapper.TaskLocation(1L, 8L, "OPS-1"),
                new ProjectContentSearchMapper.TaskLocation(2L, 7L, "PHX-9")));
        when(content.selectDocumentFormats(List.of(4L), 9L)).thenReturn(List.of(
                new ProjectContentSearchMapper.DocumentFormat(4L, 8L, "BLOCKNOTE")));
        assertEquals(List.of(), service(members, content, index).search("历史", 9L));
    }

    @Test
    void returnsAtMostFiftyResults() {
        ProjectMemberMapper memberMapper = memberMapper(List.of(new ProjectPermissionScope(7L, "PHX", "Phoenix")));
        ProjectContentSearchIndex index = mock(ProjectContentSearchIndex.class);
        List<ProjectContentSearchIndex.SearchHit> hits = new ArrayList<>();
        for (long id = 1; id <= 60; id++) hits.add(hit("TASK", id, "PHX-" + id, 7L, id, 0));
        SearchScope scope = allContentScope(7L);
        when(index.searchTitle(scope, "派单")).thenReturn(hits);
        when(index.searchBody(scope, "派单")).thenReturn(List.of());
        when(index.searchSemantic(scope, "派单")).thenReturn(List.of());

        assertEquals(50, service(memberMapper, index).search("派单", 9L).size());
    }

    @Test
    void doesNotQueryIndexWithoutPermissionAndDoesNotFallbackOnFailure() {
        ProjectMemberMapper emptyMapper = memberMapper(List.of());
        ProjectContentSearchIndex index = mock(ProjectContentSearchIndex.class);
        assertEquals(List.of(), service(emptyMapper, index).search("派单", 9L));
        verifyNoInteractions(index);

        ProjectMemberMapper memberMapper = memberMapper(List.of(new ProjectPermissionScope(7L, "PHX", "Phoenix")));
        when(index.searchTitle(allContentScope(7L), "派单"))
                .thenThrow(new IllegalStateException("Qdrant unavailable"));
        assertThrows(IllegalStateException.class, () -> service(memberMapper, index).search("派单", 9L));
    }

    @Test
    void projectDocumentSearchPushesSingleProjectAndDocumentTypeToEveryChannel() {
        ProjectMemberMapper memberMapper = memberMapper(List.of(
                new ProjectPermissionScope(7L, "PHX", "Phoenix"),
                new ProjectPermissionScope(8L, "OPS", "Operations")));
        ProjectContentSearchIndex index = mock(ProjectContentSearchIndex.class);
        SearchScope scope = new SearchScope(List.of(7L), List.of(ProjectContentType.DOCUMENT));
        ProjectContentSearchIndex.SearchHit document = hit("DOCUMENT", 2L, "2", 7L, 300, 0.8);
        when(index.searchTitle(scope, "派单")).thenReturn(List.of(document));
        when(index.searchBody(scope, "派单")).thenReturn(List.of());
        when(index.searchSemantic(scope, "派单")).thenReturn(List.of());

        List<ProjectContentSearchResponse> result = service(memberMapper, index)
                .searchDocuments(7L, "派单", 9L);

        assertEquals(List.of("2"), result.stream().map(ProjectContentSearchResponse::resourceId).toList());
        verify(index).searchSemantic(scope, "派单");
    }

    @Test
    void projectDocumentSearchRejectsProjectOutsidePermissionSnapshotBeforeQueryingIndex() {
        ProjectMemberMapper memberMapper = memberMapper(
                List.of(new ProjectPermissionScope(8L, "OPS", "Operations")));
        ProjectContentSearchIndex index = mock(ProjectContentSearchIndex.class);

        assertThrows(ForbiddenOperationException.class,
                () -> service(memberMapper, index).searchDocuments(7L, "派单", 9L));
        assertThrows(ForbiddenOperationException.class,
                () -> service(memberMapper, index).searchDocuments(7L, "", 9L));

        verifyNoInteractions(index);
    }

    @Test
    void documentSearchUsesSourceFormatAndDropsNoLongerAccessibleCandidates() {
        ProjectMemberMapper memberMapper = memberMapper(List.of(new ProjectPermissionScope(7L, "PHX", "Phoenix")));
        ProjectContentSearchMapper contentMapper = mock(ProjectContentSearchMapper.class);
        ProjectContentSearchIndex index = mock(ProjectContentSearchIndex.class);
        SearchScope scope = allContentScope(7L);
        when(index.searchTitle(scope, "HTML")).thenReturn(List.of(
                hit("DOCUMENT", 1L, "1", 7L, 200, 0), hit("DOCUMENT", 2L, "2", 7L, 100, 0),
                hit("TASK", 1L, "PHX-1", 7L, 50, 0)));
        when(index.searchBody(scope, "HTML")).thenReturn(List.of());
        when(index.searchSemantic(scope, "HTML")).thenReturn(List.of());
        when(contentMapper.selectDocumentFormats(List.of(1L, 2L), 9L)).thenReturn(List.of(
                new ProjectContentSearchMapper.DocumentFormat(1L, 7L, "HTML")));

        when(contentMapper.selectTaskLocations(List.of(1L), 9L)).thenReturn(List.of(
                new ProjectContentSearchMapper.TaskLocation(1L, 7L, "PHX-1")));
        List<ProjectContentSearchResponse> result = service(memberMapper, contentMapper, index).search("HTML", 9L);
        assertEquals(2, result.size());
        assertEquals("1", result.get(0).resourceId());
        assertEquals("HTML", result.get(0).contentFormat());
        assertEquals("PHX-1", result.get(1).resourceId());
        assertEquals(null, result.get(1).contentFormat());
    }

    private static ProjectContentSearchService service(ProjectMemberMapper mapper, ProjectContentSearchIndex index) {
        ProjectContentSearchMapper contentMapper = mock(ProjectContentSearchMapper.class);
        when(contentMapper.selectDocumentFormats(org.mockito.ArgumentMatchers.anyList(), org.mockito.ArgumentMatchers.eq(9L)))
                .thenAnswer(call -> ((List<Long>) call.getArgument(0)).stream()
                        .map(id -> new ProjectContentSearchMapper.DocumentFormat(id, 7L, "BLOCKNOTE")).toList());
        when(contentMapper.selectTaskLocations(org.mockito.ArgumentMatchers.anyList(), org.mockito.ArgumentMatchers.eq(9L)))
                .thenAnswer(call -> ((List<Long>) call.getArgument(0)).stream()
                        .map(id -> new ProjectContentSearchMapper.TaskLocation(id, 7L, "PHX-" + id)).toList());
        return service(mapper, contentMapper, index);
    }

    private static ProjectContentSearchService service(ProjectMemberMapper mapper,
                                                        ProjectContentSearchMapper taskSearchMapper,
                                                        ProjectContentSearchIndex index) {
        return new ProjectContentSearchService(mapper, taskSearchMapper, index);
    }

    private static SearchScope allContentScope(Long projectId) {
        return new SearchScope(List.of(projectId),
                List.of(ProjectContentType.TASK, ProjectContentType.DOCUMENT));
    }

    private static ProjectMemberMapper memberMapper(List<ProjectPermissionScope> scopes) {
        ProjectMemberMapper mapper = mock(ProjectMemberMapper.class);
        when(mapper.selectSearchPermissionScopes(9L)).thenReturn(scopes);
        return mapper;
    }

    private static ProjectContentSearchIndex.SearchHit hit(String type, Long numericId, String resourceId,
                                                            Long projectId, long updatedAt, double score) {
        return new ProjectContentSearchIndex.SearchHit(type, numericId, resourceId, projectId,
                "标题 " + numericId, "摘要 " + numericId, updatedAt, score);
    }
}
