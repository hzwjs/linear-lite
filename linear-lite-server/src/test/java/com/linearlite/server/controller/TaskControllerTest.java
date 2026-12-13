package com.linearlite.server.controller;

import com.linearlite.server.config.R2StorageProperties;
import com.linearlite.server.dto.TaskListItemResponse;
import com.linearlite.server.dto.TaskMoveResponse;
import com.linearlite.server.exception.GlobalExceptionHandler;
import com.linearlite.server.filter.JwtAuthFilter;
import com.linearlite.server.service.TaskActivityService;
import com.linearlite.server.service.TaskAttachmentService;
import com.linearlite.server.service.TaskCommandService;
import com.linearlite.server.service.TaskCommentService;
import com.linearlite.server.service.TaskImportService;
import com.linearlite.server.service.TaskMoveService;
import com.linearlite.server.service.TaskQueryService;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.util.List;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class TaskControllerTest {
    private final TaskQueryService query = mock(TaskQueryService.class);
    private final TaskMoveService move = mock(TaskMoveService.class);
    private final MockMvc mvc = MockMvcBuilders.standaloneSetup(new TaskController(
                    query, mock(TaskCommandService.class), move, mock(TaskImportService.class),
                    mock(TaskActivityService.class), mock(TaskAttachmentService.class),
                    mock(TaskCommentService.class), new R2StorageProperties()))
            .setControllerAdvice(new GlobalExceptionHandler())
            .build();

    @Test
    void listsMineAcrossSelectedProjectsWithOriginAndParent() throws Exception {
        TaskListItemResponse item = new TaskListItemResponse();
        item.setProjectId(7L);
        item.setProjectName("工程");
        item.setProjectIdentifier("ENG");
        item.setProjectKind("STANDARD");
        item.setParentTaskKey("ENG-1");
        when(query.listItems("mine", List.of(7L, 9L), null, null, 42L)).thenReturn(List.of(item));
        mvc.perform(get("/api/tasks").param("scope", "mine").param("projectIds", "7,9")
                        .requestAttr(JwtAuthFilter.REQUEST_ATTR_USER_ID, 42L))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0].projectId").value(7))
                .andExpect(jsonPath("$.data[0].projectName").value("工程"))
                .andExpect(jsonPath("$.data[0].projectIdentifier").value("ENG"))
                .andExpect(jsonPath("$.data[0].projectKind").value("STANDARD"))
                .andExpect(jsonPath("$.data[0].parentTaskKey").value("ENG-1"));
    }

    @Test
    void malformedOrObsoleteFiltersCannotExpandTheQuery() throws Exception {
        mvc.perform(get("/api/tasks").param("projectId", "7"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("缺少请求参数 scope"));
        mvc.perform(get("/api/tasks").param("scope", "all").param("projectId", "7"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value(400));
        mvc.perform(get("/api/tasks").param("scope", "all").param("projectIds", "7,abc"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("请求参数格式错误 projectIds"));
        verifyNoInteractions(query);
    }

    @Test
    void previewAndCommitUseTheSameRequestAndMappingContract() throws Exception {
        var result = new TaskMoveResponse(7L, 9L, 0, 1, List.of("小林"),
                List.of(new TaskMoveResponse.MovedTask(5L, "ENG-1", "UX-7", 9L)));
        when(move.preview("ENG-1", 9L, 42L)).thenReturn(result);
        when(move.move("ENG-1", 9L, 42L)).thenReturn(result);
        for (String suffix : List.of("/preview", "")) {
            mvc.perform(post("/api/tasks/ENG-1/move-project" + suffix)
                            .requestAttr(JwtAuthFilter.REQUEST_ATTR_USER_ID, 42L)
                            .contentType(MediaType.APPLICATION_JSON).content("{\"targetProjectId\":9}"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.sourceProjectId").value(7))
                    .andExpect(jsonPath("$.data.targetProjectId").value(9))
                    .andExpect(jsonPath("$.data.removedAssignees[0]").value("小林"))
                    .andExpect(jsonPath("$.data.tasks[0].id").value(5))
                    .andExpect(jsonPath("$.data.tasks[0].oldTaskKey").value("ENG-1"))
                    .andExpect(jsonPath("$.data.tasks[0].newTaskKey").value("UX-7"));
        }
        verify(move).preview("ENG-1", 9L, 42L);
        verify(move).move("ENG-1", 9L, 42L);
    }

    @Test
    void malformedMoveTargetReturnsBadRequestWithoutMoving() throws Exception {
        mvc.perform(post("/api/tasks/ENG-1/move-project")
                        .contentType(MediaType.APPLICATION_JSON).content("{\"targetProjectId\":\"bad\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value(400));
        verifyNoInteractions(move);
    }
}
