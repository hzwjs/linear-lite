package com.linearlite.server.controller;

import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.security.oauth2.core.AuthorizationGrantType;
import org.springframework.security.oauth2.core.ClientAuthenticationMethod;
import org.springframework.security.oauth2.server.authorization.client.RegisteredClient;
import org.springframework.security.oauth2.server.authorization.client.RegisteredClientRepository;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class McpOAuthUiControllerTest {

    private final RegisteredClientRepository clients = mock(RegisteredClientRepository.class);
    private final McpOAuthUiController controller = new McpOAuthUiController(clients);

    @Test
    void loginPageUsesClientNeutralLanguage() {
        var response = controller.login(mock(HttpServletRequest.class), null);

        assertEquals(HttpStatus.OK, response.getStatusCode());
        assertTrue(response.getBody().contains("授权请求中的应用"));
        assertFalse(response.getBody().contains("Codex"));
    }

    @Test
    void consentUsesEscapedRegisteredClientNameAndEscapedHiddenFields() {
        String clientId = "registered-client";
        String clientName = "<img src=x onerror=alert(1)>&\"'";
        when(clients.findByClientId(clientId)).thenReturn(registeredClient(clientId, clientName));

        var response = controller.consent(clientId, "state<&", "linear-lite:read", () -> "user<&");
        String page = response.getBody();

        assertEquals(HttpStatus.OK, response.getStatusCode());
        assertTrue(page.contains("&lt;img src=x onerror=alert(1)&gt;&amp;&quot;&#39;"));
        assertTrue(page.contains("value=\"registered-client\""));
        assertTrue(page.contains("value=\"state&lt;&amp;\""));
        assertTrue(page.contains("user&lt;&amp;"));
        assertFalse(page.contains(clientName));
        assertFalse(page.contains("Codex"));
    }

    @Test
    void unknownClientGetsBadRequestWithoutAuthorizationFormOrClientId() {
        when(clients.findByClientId("unknown-client")).thenReturn(null);

        var response = controller.consent("unknown-client", "private-state", "linear-lite:read", () -> "user");

        assertEquals(HttpStatus.BAD_REQUEST, response.getStatusCode());
        assertFalse(response.getBody().contains("<form"));
        assertFalse(response.getBody().contains("unknown-client"));
        assertFalse(response.getBody().contains("private-state"));
    }

    @Test
    void invalidScopeRemainsRejectedForRegisteredClient() {
        when(clients.findByClientId("registered-client"))
                .thenReturn(registeredClient("registered-client", "Daily Report Assistant"));

        var response = controller.consent("registered-client", "state", "unknown:scope", () -> "user");

        assertEquals(HttpStatus.BAD_REQUEST, response.getStatusCode());
        assertFalse(response.getBody().contains("<form"));
    }

    @Test
    void consentAllowsRemoteTerminalScopeAlone() {
        when(clients.findByClientId("rt-client"))
                .thenReturn(registeredClient("rt-client", "remote-terminal-mcp"));

        var response = controller.consent("rt-client", "state", "remote-terminal", () -> "user");

        assertEquals(HttpStatus.OK, response.getStatusCode());
        assertTrue(response.getBody().contains("value=\"remote-terminal\""));
    }

    @Test
    void consentRejectsMixingRemoteTerminalWithMcpScopes() {
        when(clients.findByClientId("mixed-client"))
                .thenReturn(registeredClient("mixed-client", "Claude Code"));

        var response = controller.consent(
                "mixed-client", "state", "linear-lite:read linear-lite:write remote-terminal", () -> "user");

        assertEquals(HttpStatus.BAD_REQUEST, response.getStatusCode());
        assertFalse(response.getBody().contains("<form"));
    }

    private static RegisteredClient registeredClient(String clientId, String clientName) {
        return RegisteredClient.withId("internal-" + clientId)
                .clientId(clientId)
                .clientName(clientName)
                .clientAuthenticationMethod(ClientAuthenticationMethod.NONE)
                .authorizationGrantType(AuthorizationGrantType.AUTHORIZATION_CODE)
                .redirectUri("http://127.0.0.1/callback")
                .build();
    }
}
