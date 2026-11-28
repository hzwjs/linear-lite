package com.linearlite.server.controller;

import com.linearlite.server.dto.ProjectContentSearchResponse;
import com.linearlite.server.dto.CreateProjectDocumentRequest;
import com.linearlite.server.dto.CreateProjectDocumentResponse;
import com.linearlite.server.dto.DocumentCollaborationDtos;
import com.linearlite.server.dto.ProjectDocumentResponse;
import com.linearlite.server.dto.ProjectDocumentTreeNode;
import com.linearlite.server.filter.JwtAuthFilter;
import com.linearlite.server.service.ProjectContentSearchService;
import com.linearlite.server.service.ProjectDocumentCommandService;
import com.linearlite.server.service.ProjectDocumentQueryService;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.List;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class ProjectDocumentControllerTest {
    @Test
    void createReturnsFlatDocumentAndCollaborationSession() throws Exception {
        ProjectDocumentCommandService commandService = mock(ProjectDocumentCommandService.class);
        MockMvc mockMvc = MockMvcBuilders.standaloneSetup(new ProjectDocumentController(
                mock(ProjectDocumentQueryService.class), commandService, mock(ProjectContentSearchService.class))).build();
        var body = new CreateProjectDocumentRequest(null, "Guide", null, null, null, "BLOCKNOTE");
        var document = new ProjectDocumentResponse(12L, 7L, null, null, null, "Guide", "[]", List.of(),
                0, 1L, 9L, 9L, false, null, null, null, "BLOCKNOTE");
        var session = new DocumentCollaborationDtos.SessionResponse(12L, "epoch", "room", "wss://example.test",
                "token", new DocumentCollaborationDtos.User(9L, "user", "#000000"), "session", null,
                1L, "BLOCKNOTE", "AQID", 1L);
        when(commandService.createWithSession(7L, body, 9L)).thenReturn(new CreateProjectDocumentResponse(document, session));

        mockMvc.perform(post("/api/projects/7/documents")
                        .requestAttr(JwtAuthFilter.REQUEST_ATTR_USER_ID, 9L)
                        .contentType("application/json")
                        .content("{\"title\":\"Guide\",\"contentFormat\":\"BLOCKNOTE\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.id").value(12))
                .andExpect(jsonPath("$.data.title").value("Guide"))
                .andExpect(jsonPath("$.data.content").value("[]"))
                .andExpect(jsonPath("$.data.collaborationSession.documentId").value(12))
                .andExpect(jsonPath("$.data.collaborationSession.stateBase64").value("AQID"))
                .andExpect(jsonPath("$.data.collaborationSession.commitSeq").value(1))
                .andExpect(jsonPath("$.data.collaborationSession.roomToken").value("token"));
    }

    @Test
    void listsGlobalDocumentFavoritesForCurrentUser() throws Exception {
        ProjectDocumentQueryService queryService = mock(ProjectDocumentQueryService.class);
        ProjectDocumentController controller = new ProjectDocumentController(
                queryService, mock(ProjectDocumentCommandService.class), mock(ProjectContentSearchService.class));
        MockMvc mockMvc = MockMvcBuilders.standaloneSetup(controller).build();
        ProjectDocumentTreeNode favorite = new ProjectDocumentTreeNode(
                12L, 7L, null, "Guide", 0, 1L, true, java.time.LocalDateTime.parse("2026-07-29T08:00:00"), "BLOCKNOTE");
        when(queryService.listFavorites(9L)).thenReturn(List.of(favorite));

        mockMvc.perform(get("/api/project-documents/favorites")
                        .requestAttr(JwtAuthFilter.REQUEST_ATTR_USER_ID, 9L))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0].id").value(12))
                .andExpect(jsonPath("$.data[0].projectId").value(7))
                .andExpect(jsonPath("$.data[0].favorited").value(true));

        verify(queryService).listFavorites(9L);
    }

    @Test
    void searchesDocumentsWithinPathProjectAndCurrentUser() throws Exception {
        ProjectContentSearchService searchService = mock(ProjectContentSearchService.class);
        ProjectDocumentController controller = new ProjectDocumentController(
                mock(ProjectDocumentQueryService.class), mock(ProjectDocumentCommandService.class), searchService);
        MockMvc mockMvc = MockMvcBuilders.standaloneSetup(controller).build();
        ProjectContentSearchResponse hit = new ProjectContentSearchResponse(
                "document", "12", 7L, "PHX", "Phoenix", "派单说明", "命中摘要", "HTML");
        when(searchService.searchDocuments(7L, "派单", 9L)).thenReturn(List.of(hit));

        mockMvc.perform(get("/api/projects/7/documents/search")
                        .param("query", "派单")
                        .requestAttr(JwtAuthFilter.REQUEST_ATTR_USER_ID, 9L))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0].contentType").value("document"))
                .andExpect(jsonPath("$.data[0].resourceId").value("12"))
                .andExpect(jsonPath("$.data[0].contentFormat").value("HTML"));

        verify(searchService).searchDocuments(7L, "派单", 9L);
    }

    @Test
    void detailForwardsIncludeContentParameterToQueryService() throws Exception {
        ProjectDocumentQueryService queryService = mock(ProjectDocumentQueryService.class);
        MockMvc mockMvc = MockMvcBuilders.standaloneSetup(new ProjectDocumentController(
                queryService, mock(ProjectDocumentCommandService.class), mock(ProjectContentSearchService.class))).build();
        var document = new ProjectDocumentResponse(12L, 7L, null, null, null, "Guide", "", List.of(),
                0, 3L, 9L, 9L, false, null, null, null, "BLOCKNOTE");
        when(queryService.getDocument(12L, 9L, false)).thenReturn(document);

        mockMvc.perform(get("/api/project-documents/12")
                        .param("includeContent", "false")
                        .requestAttr(JwtAuthFilter.REQUEST_ATTR_USER_ID, 9L))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.id").value(12))
                .andExpect(jsonPath("$.data.content").value(""));

        verify(queryService).getDocument(12L, 9L, false);
    }
}
