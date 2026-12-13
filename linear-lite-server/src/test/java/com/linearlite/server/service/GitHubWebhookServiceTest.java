package com.linearlite.server.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.linearlite.server.entity.Project;
import com.linearlite.server.entity.ProjectGitHubRepository;
import com.linearlite.server.exception.UnauthorizedException;
import com.linearlite.server.mapper.ProjectGitHubRepositoryMapper;
import com.linearlite.server.mapper.TaskCommentMapper;
import com.linearlite.server.mapper.TaskMapper;
import com.linearlite.server.util.WebhookSecretCipher;
import org.junit.jupiter.api.Test;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.time.LocalDateTime;
import java.util.HexFormat;
import java.util.List;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.*;

class GitHubWebhookServiceTest {
    @Test
    void archivedPushRequiresValidSignatureButSkipsTaskWrites() throws Exception {
        String payload = """
                {"repository":{"full_name":"team/app","html_url":"https://github.com/team/app"},
                 "commits":[{"id":"12345678","message":"ENG-1"}]}
                """;
        var project = new Project();
        project.setArchivedAt(LocalDateTime.now());
        var guard = mock(ProjectAccessGuard.class);
        when(guard.lockStandardOwner(3L, 7L)).thenReturn(project);
        var repository = new ProjectGitHubRepository();
        repository.setProjectId(3L);
        repository.setCreatedBy(7L);
        repository.setRepositoryPath("team/app");
        repository.setRepositoryUrl("https://github.com/team/app");
        var mapper = mock(ProjectGitHubRepositoryMapper.class);
        when(mapper.selectList(null)).thenReturn(List.of(repository));
        var cipher = mock(WebhookSecretCipher.class);
        String key = UUID.randomUUID().toString();
        when(cipher.decrypt(repository.getWebhookSecret())).thenReturn(key);
        var tasks = mock(TaskMapper.class);
        var comments = mock(TaskCommentMapper.class);
        var service = new GitHubWebhookService(new GitHubProjectRepositoryService(guard, mapper, cipher),
                tasks, comments, new ObjectMapper(), cipher);
        assertThrows(UnauthorizedException.class, () -> service.handlePush("push", "invalid", payload));
        verifyNoInteractions(guard);
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(key.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
        String signature = "sha256=" + HexFormat.of().formatHex(mac.doFinal(payload.getBytes(StandardCharsets.UTF_8)));
        service.handlePush("push", signature, payload);
        verify(guard).lockStandardOwner(3L, 7L);
        verifyNoInteractions(tasks, comments);
    }


    @Test
    void parsesGitHubSnakeCaseRepositoryIdentity() throws Exception {
        String payload = "{\"ref\":\"refs/heads/main\",\"repository\":{"
                + "\"full_name\":\"hzwjs/linear-lite\","
                + "\"html_url\":\"https://github.com/hzwjs/linear-lite\"},"
                + "\"commits\":[]}";

        GitHubWebhookService.GitHubPushEvent event = new ObjectMapper()
                .readValue(payload, GitHubWebhookService.GitHubPushEvent.class);

        assertEquals("hzwjs/linear-lite", event.repository().fullName());
        assertEquals("https://github.com/hzwjs/linear-lite", event.repository().htmlUrl());
    }

    @Test
    void extractsCompoundLinearLiteTaskKey() {
        assertTrue(GitHubWebhookService.extractTaskKeys(
                "feat(settings): LINEAR-LITE-57 项目设置改为独立配置页").contains("LINEAR-LITE-57"));
    }
}
