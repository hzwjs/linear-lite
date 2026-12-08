package com.linearlite.server.config;

import com.linearlite.server.security.McpOAuthScopes;
import org.junit.jupiter.api.Test;
import org.springframework.security.authentication.TestingAuthenticationToken;
import org.springframework.security.oauth2.core.AuthorizationGrantType;
import org.springframework.security.oauth2.core.ClientAuthenticationMethod;
import org.springframework.security.oauth2.core.OAuth2ErrorCodes;
import org.springframework.security.oauth2.server.authorization.authentication.OAuth2AuthorizationCodeRequestAuthenticationContext;
import org.springframework.security.oauth2.server.authorization.authentication.OAuth2AuthorizationCodeRequestAuthenticationException;
import org.springframework.security.oauth2.server.authorization.authentication.OAuth2AuthorizationCodeRequestAuthenticationToken;
import org.springframework.security.oauth2.server.authorization.client.RegisteredClient;

import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;

class McpOAuthServerConfigurationValidatorTest {

    @Test
    void authorizationServerMetadataScopesStillIncludeRemoteTerminal() {
        assertEquals(List.of("linear-lite:read", "linear-lite:write", "remote-terminal"),
                McpOAuthScopes.ALL_SCOPES);
    }

    @Test
    void allowsMcpScopesWithoutRemoteTerminal() {
        RegisteredClient client = legacyClientWithAllScopes();
        OAuth2AuthorizationCodeRequestAuthenticationContext context = contextFor(
                client, Set.of("linear-lite:read", "linear-lite:write"));

        assertDoesNotThrow(() -> McpOAuthServerConfiguration.validateAuthorizationCodeRequest(context));
    }

    @Test
    void allowsRemoteTerminalScopeAlone() {
        RegisteredClient client = legacyClientWithAllScopes();
        OAuth2AuthorizationCodeRequestAuthenticationContext context = contextFor(
                client, Set.of("remote-terminal"));

        assertDoesNotThrow(() -> McpOAuthServerConfiguration.validateAuthorizationCodeRequest(context));
    }

    @Test
    void rejectsMixedRemoteTerminalAndLinearLiteScopesEvenForLegacyClients() {
        RegisteredClient client = legacyClientWithAllScopes();
        OAuth2AuthorizationCodeRequestAuthenticationContext context = contextFor(
                client, Set.of("linear-lite:read", "linear-lite:write", "remote-terminal"));

        OAuth2AuthorizationCodeRequestAuthenticationException ex = assertThrows(
                OAuth2AuthorizationCodeRequestAuthenticationException.class,
                () -> McpOAuthServerConfiguration.validateAuthorizationCodeRequest(context));

        assertEquals(OAuth2ErrorCodes.INVALID_SCOPE, ex.getError().getErrorCode());
        assertNotNull(ex.getAuthorizationCodeRequestAuthentication());
    }

    @Test
    void rejectsMixedRemoteTerminalAndReadScopeOnly() {
        RegisteredClient client = legacyClientWithAllScopes();
        OAuth2AuthorizationCodeRequestAuthenticationContext context = contextFor(
                client, Set.of("linear-lite:read", "remote-terminal"));

        OAuth2AuthorizationCodeRequestAuthenticationException ex = assertThrows(
                OAuth2AuthorizationCodeRequestAuthenticationException.class,
                () -> McpOAuthServerConfiguration.validateAuthorizationCodeRequest(context));

        assertEquals(OAuth2ErrorCodes.INVALID_SCOPE, ex.getError().getErrorCode());
    }

    private static RegisteredClient legacyClientWithAllScopes() {
        return RegisteredClient.withId("legacy-client")
                .clientId("legacy-client")
                .clientName("Legacy Client")
                .clientAuthenticationMethod(ClientAuthenticationMethod.NONE)
                .authorizationGrantType(AuthorizationGrantType.AUTHORIZATION_CODE)
                .redirectUri("http://127.0.0.1:4321/callback")
                .scope("linear-lite:read")
                .scope("linear-lite:write")
                .scope("remote-terminal")
                .build();
    }

    private static OAuth2AuthorizationCodeRequestAuthenticationContext contextFor(
            RegisteredClient client, Set<String> requestedScopes) {
        OAuth2AuthorizationCodeRequestAuthenticationToken authentication =
                new OAuth2AuthorizationCodeRequestAuthenticationToken(
                        "https://linearlite.example.com/oauth2/authorize",
                        client.getClientId(),
                        new TestingAuthenticationToken("user", "n/a", "ROLE_USER"),
                        "http://127.0.0.1:4321/callback",
                        "state-1",
                        requestedScopes,
                        Map.of());
        return OAuth2AuthorizationCodeRequestAuthenticationContext.with(authentication)
                .registeredClient(client)
                .build();
    }
}
