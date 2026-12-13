package com.linearlite.server.service;

import com.linearlite.server.dto.ProjectDocumentTreeNode;
import com.linearlite.server.dto.ProjectDocumentRevisionSummary;
import com.linearlite.server.entity.ProjectDocument;
import com.linearlite.server.entity.ProjectDocumentRevision;
import com.linearlite.server.mapper.ProjectDocumentMapper;
import com.linearlite.server.mapper.ProjectDocumentFavoriteMapper;
import com.linearlite.server.mapper.ProjectDocumentRevisionMapper;
import com.linearlite.server.mapper.UserMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.apache.ibatis.annotations.Select;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class ProjectDocumentQueryServiceTest {
    @Mock private ProjectDocumentMapper documentMapper;
    @Mock private ProjectDocumentFavoriteMapper favoriteMapper;
    @Mock private ProjectDocumentRevisionMapper revisionMapper;
    @Mock private UserMapper userMapper;
    @Mock private ProjectAccessGuard accessGuard;
    @Mock private ProjectDocumentAttachmentService attachmentService;
    @Mock private DocumentCollaborationService collaborationService;

    private ProjectDocumentQueryService service;

    @BeforeEach
    void setUp() {
        service = new ProjectDocumentQueryService(
                documentMapper, favoriteMapper, revisionMapper, userMapper, accessGuard, attachmentService,
                collaborationService);
    }

    @Test
    void listTreeUsesTreeProjectionInsteadOfLoadingDocumentContent() {
        List<ProjectDocumentTreeNode> nodes = List.of(new ProjectDocumentTreeNode(
                68L, 7L, null, "安全扫描", 0, 3L, true, LocalDateTime.of(2026, 7, 30, 14, 0), "BLOCKNOTE"));
        when(documentMapper.selectIndex(new ProjectDocumentMapper.IndexQuery(9L, List.of(7L), null, false, false, true, null, 0))).thenReturn(nodes);

        List<ProjectDocumentTreeNode> result = service.listTree(7L, 9L, false);

        assertEquals(nodes, result);
        verify(accessGuard).requireMember(7L, 9L);
        verify(documentMapper).selectIndex(org.mockito.ArgumentMatchers.any());
        // 通用实体查询会连同 LONGTEXT content 一起读取，树加载禁止走该路径。
        verify(documentMapper, never()).selectList(org.mockito.ArgumentMatchers.any());
    }

    @Test
    void queryRejectsInaccessibleProjectInsteadOfReturningAnIncompleteIndex() {
        org.mockito.Mockito.doNothing().when(accessGuard).requireMember(3L, 7L);
        doThrow(new com.linearlite.server.exception.ForbiddenOperationException("denied"))
                .when(accessGuard).requireMember(9L, 7L);
        assertThrows(com.linearlite.server.exception.ForbiddenOperationException.class,
                () -> service.listIndex(7L, List.of(3L, 9L), "recent", null, 1, 30, false));
        org.mockito.Mockito.verifyNoInteractions(documentMapper);
    }

    @Test
    void recentIndexUsesOnePageAndReturnsUnpaginatedTotal() {
        var expected = new ProjectDocumentMapper.IndexQuery(7L, List.of(), null, true, false, false, 25, 50);
        when(documentMapper.selectIndex(expected)).thenReturn(List.of());
        when(documentMapper.countIndex(expected)).thenReturn(50L);
        assertEquals(50L, service.listIndex(7L, null, "recent", null, 3, 25, false).total());
        verify(documentMapper).selectIndex(expected);
        assertThrows(IllegalArgumentException.class,
                () -> service.listIndex(7L, null, "recent", null, 0, 25, false));
        assertThrows(IllegalArgumentException.class,
                () -> service.listIndex(7L, List.of(), "tree", null, 1, 25, false));
    }

    @Test
    void listRevisionsKeepsRevisionWithMissingEditorAndNullName() {
        ProjectDocumentRevision revision = new ProjectDocumentRevision();
        revision.setId(1L);
        revision.setDocumentId(11L);
        revision.setVersion(2L);
        revision.setTitle("快照");
        revision.setContent("[]");
        revision.setContentFormat("BLOCKNOTE");
        revision.setEditorId(999L);
        revision.setCreatedAt(LocalDateTime.of(2026, 7, 30, 14, 0));

        ProjectDocument document = new ProjectDocument();
        document.setId(11L);
        document.setProjectId(7L);
        document.setTitle("文档");
        document.setSortOrder(0);
        document.setVersion(3L);
        document.setCreatedAt(LocalDateTime.of(2026, 7, 30, 14, 0));

        when(documentMapper.selectById(11L)).thenReturn(document);
        when(revisionMapper.selectList(org.mockito.ArgumentMatchers.any())).thenReturn(List.of(revision));
        // 编辑人 999 已被删除，userMapper 不返回该用户，editorName 为 null
        when(userMapper.selectBatchIds(List.of(999L))).thenReturn(List.of());

        List<ProjectDocumentRevisionSummary> result = service.listRevisions(11L, 7L);

        assertEquals(1, result.size());
        // editorId 仍保留，editorName 按接口约定为 null，不抛异常、不丢弃该行
        assertEquals(999L, result.get(0).editorId());
        assertEquals(null, result.get(0).editorName());
    }

    @Test
    void htmlPreviewRejectsNonMemberBeforeParsingSource() {
        doThrow(new com.linearlite.server.exception.ForbiddenOperationException("denied"))
                .when(accessGuard).requireMember(7L, 9L);
        assertThrows(com.linearlite.server.exception.ForbiddenOperationException.class,
                () -> service.renderHtml(7L, "<p>Preview</p>", 9L));
        org.mockito.Mockito.verifyNoInteractions(documentMapper, attachmentService);
    }

    @Test
    void responsePairsCommittedContentWithSnapshotVersion() {
        ProjectDocument document = new ProjectDocument();
        document.setId(11L); document.setProjectId(7L); document.setVersion(3L); document.setContentFormat("HTML");
        when(collaborationService.getSnapshot(11L, false)).thenReturn(
                new CollaborationNodeClient.SnapshotResponse("epoch", 4L, 1L, "HTML", "<p>new content</p>"));
        var response = service.toResponse(document, false);
        assertEquals(4L, response.version());
        assertEquals("<p>new content</p>", response.content());
    }

    @Test
    void getDocumentWithoutContentSkipsCollaborationSnapshotRoundtrip() {
        ProjectDocument document = new ProjectDocument();
        document.setId(11L);
        document.setProjectId(7L);
        document.setTitle("协作文档");
        document.setVersion(5L);
        document.setContentFormat("BLOCKNOTE");
        when(documentMapper.selectById(11L)).thenReturn(document);
        when(favoriteMapper.selectCount(org.mockito.ArgumentMatchers.any())).thenReturn(1L);
        when(attachmentService.listImageAssets(11L)).thenReturn(List.of());

        var response = service.getDocument(11L, 9L, false);

        assertEquals(11L, response.id());
        assertEquals(5L, response.version());
        assertEquals("", response.content());
        assertEquals(true, response.favorited());
        verify(accessGuard).requireMember(7L, 9L);
        verify(collaborationService, never()).getSnapshot(org.mockito.ArgumentMatchers.anyLong(), org.mockito.ArgumentMatchers.anyBoolean());
    }

    @Test
    void treeProjectionNeverSelectsDocumentContent() throws NoSuchMethodException {
        Select select = ProjectDocumentMapper.class
                .getMethod("selectIndex", ProjectDocumentMapper.IndexQuery.class)
                .getAnnotation(Select.class);
        String sql = String.join(" ", select.value());

        assertFalse(sql.matches("(?s).*\\bd\\.content\\b.*"));
    }
}
