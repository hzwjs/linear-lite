package com.linearlite.server.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.linearlite.server.mcp.McpToolRegistry;
import org.junit.jupiter.api.Test;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertSame;
import static org.mockito.Mockito.mock;

class ProjectServiceWiringTest {
    @Test
    void projectTaskAndDocumentFlowsResolveWithoutCircularReferences() {
        // 只注册业务 Bean。数据库、存储、网络等边界用替身，不启动应用和定时任务。
        List<Class<?>> flows = List.of(
                ProjectService.class, ProjectLifecycleService.class, ProjectAccessGuard.class,
                AuthService.class, ProjectEmailPreferenceService.class, DailySummaryDispatchService.class,
                DailySummaryQueryService.class, LabelService.class, AssigneeService.class,
                AgentTaskOrchestrationService.class, TaskPermissionGuard.class, TaskCommandService.class,
                TaskQueryService.class, TaskMoveService.class, ProjectDocumentMoveService.class,
                DocumentCollaborationService.class, ProjectDocumentCommandService.class,
                ProjectDocumentAttachmentService.class, ProjectDocumentQueryService.class,
                McpDocumentPatchService.class, McpToolRegistry.class,
                GitHubProjectRepositoryService.class, GitHubWebhookService.class,
                GitLabProjectRepositoryService.class, GitLabWebhookService.class);
        try (var context = new AnnotationConfigApplicationContext()) {
            context.setAllowCircularReferences(false);
            var factory = context.getBeanFactory();
            factory.registerSingleton(ObjectMapper.class.getName(), new ObjectMapper());
            for (var flow : flows) {
                context.register(flow);
                for (var constructor : flow.getConstructors()) {
                    for (var type : constructor.getParameterTypes()) {
                        if (type.isPrimitive() || type == ApplicationEventPublisher.class || flows.contains(type)
                                || factory.containsSingleton(type.getName())) continue;
                        factory.registerSingleton(type.getName(), mock(type));
                    }
                }
            }
            context.refresh();
            assertSame(context.getBean(ProjectAccessGuard.class), context.getBean("projectAccessGuard"));
        }
    }
}
