package com.linearlite.server.filter;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.linearlite.server.config.JwtProperties;
import com.linearlite.server.config.McpOAuthProperties;
import com.linearlite.server.util.JwtUtil;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.oauth2.core.AuthorizationGrantType;
import org.springframework.security.oauth2.core.ClientAuthenticationMethod;
import org.springframework.security.oauth2.core.OAuth2AccessToken;
import org.springframework.security.oauth2.server.authorization.OAuth2Authorization;
import org.springframework.security.oauth2.server.authorization.OAuth2AuthorizationService;
import org.springframework.security.oauth2.server.authorization.OAuth2TokenType;
import org.springframework.security.oauth2.server.authorization.client.RegisteredClient;

import javax.crypto.SecretKey;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Date;
import java.util.List;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class JwtAuthFilterTest {

    private static final String SECRET = "test-secret-key-for-jwt-auth-filter-unit-tests-123456";
    private static final String ISSUER = "https://linearlite.example.com";
    private static final String RESOURCE = "https://linearlite.example.com/mcp";

    private OAuth2AuthorizationService authorizationService;
    private JwtAuthFilter filter;

    @BeforeEach
    void setUp() {
        JwtProperties jwtProperties = new JwtProperties();
        jwtProperties.setSecret(SECRET);
        JwtUtil jwtUtil = new JwtUtil(jwtProperties);

        McpOAuthProperties oauthProperties = new McpOAuthProperties();
        oauthProperties.setEnabled(true);
        oauthProperties.setIssuer(ISSUER);
        oauthProperties.setResource(RESOURCE);

        authorizationService = mock(OAuth2AuthorizationService.class);
        @SuppressWarnings("unchecked")
        ObjectProvider<OAuth2AuthorizationService> provider = mock(ObjectProvider.class);
        when(provider.getIfAvailable()).thenReturn(authorizationService);

        filter = new JwtAuthFilter(jwtUtil, new ObjectMapper(), oauthProperties, provider);
    }

    @Test
    void mcpEndpointAcceptsTokenWithLinearLiteReadAndWriteScopes() throws Exception {
        String token = issueActiveOAuthToken("client-mcp", List.of("linear-lite:read", "linear-lite:write"));
        MockHttpServletRequest request = postRequest("/mcp", token);
        MockHttpServletResponse response = new MockHttpServletResponse();
        MockFilterChain chain = new MockFilterChain();

        filter.doFilter(request, response, chain);

        assertEquals(200, response.getStatus());
        assertNotNull(chain.getRequest());
        assertEquals(42L, request.getAttribute(JwtAuthFilter.REQUEST_ATTR_USER_ID));
        assertEquals("client-mcp", request.getAttribute(JwtAuthFilter.REQUEST_ATTR_OAUTH_CLIENT_ID));
        assertEquals(Set.of("linear-lite:read", "linear-lite:write"), request.getAttribute("mcpScopes"));
    }

    @Test
    void mcpEndpointRejectsTokenWithRemoteTerminalScope() throws Exception {
        String token = issueActiveOAuthToken("client-rt", List.of("remote-terminal"));
        MockHttpServletRequest request = postRequest("/mcp", token);
        MockHttpServletResponse response = new MockHttpServletResponse();
        MockFilterChain chain = new MockFilterChain();

        filter.doFilter(request, response, chain);

        assertEquals(401, response.getStatus());
        assertNull(chain.getRequest());
        String authenticate = response.getHeader("WWW-Authenticate");
        assertNotNull(authenticate);
        assertTrue(authenticate.contains("resource_metadata=\"https://linearlite.example.com/.well-known/oauth-protected-resource/mcp\""));
        assertTrue(authenticate.contains("error=\"invalid_token\""));
    }

    @Test
    void mcpEndpointRejectsTokenWithMixedMcpAndRemoteTerminalScopes() throws Exception {
        String token = issueActiveOAuthToken(
                "client-mixed", List.of("linear-lite:read", "linear-lite:write", "remote-terminal"));
        MockHttpServletRequest request = postRequest("/mcp", token);
        MockHttpServletResponse response = new MockHttpServletResponse();
        MockFilterChain chain = new MockFilterChain();

        filter.doFilter(request, response, chain);

        assertEquals(401, response.getStatus());
        assertNull(chain.getRequest());
        assertTrue(response.getHeader("WWW-Authenticate").contains("error=\"invalid_token\""));
    }

    @Test
    void mcpEndpointRejectsTokenWithEmptyScopeClaim() throws Exception {
        String token = issueActiveOAuthToken("client-empty", List.of());
        MockHttpServletRequest request = postRequest("/mcp", token);
        MockHttpServletResponse response = new MockHttpServletResponse();
        MockFilterChain chain = new MockFilterChain();

        filter.doFilter(request, response, chain);

        assertEquals(401, response.getStatus());
        assertNull(chain.getRequest());
    }

    @Test
    void remoteTerminalEndpointAcceptsTokenWithRemoteTerminalScopeOnly() throws Exception {
        String token = issueActiveOAuthToken("client-rt", List.of("remote-terminal"));
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/remote-terminal/catalog");
        request.addHeader("Authorization", "Bearer " + token);
        MockHttpServletResponse response = new MockHttpServletResponse();
        MockFilterChain chain = new MockFilterChain();

        filter.doFilter(request, response, chain);

        assertEquals(200, response.getStatus());
        assertNotNull(chain.getRequest());
        assertEquals(42L, request.getAttribute(JwtAuthFilter.REQUEST_ATTR_USER_ID));
        assertEquals("client-rt", request.getAttribute(JwtAuthFilter.REQUEST_ATTR_OAUTH_CLIENT_ID));
    }

    @Test
    void remoteTerminalEndpointRejectsMcpAndMixedTokens() throws Exception {
        for (List<String> scopes : List.of(
                List.of("linear-lite:read", "linear-lite:write"),
                List.of("linear-lite:read", "remote-terminal"))) {
            String token = issueActiveOAuthToken("client-other", scopes);
            MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/remote-terminal/catalog");
            request.addHeader("Authorization", "Bearer " + token);
            MockHttpServletResponse response = new MockHttpServletResponse();
            MockFilterChain chain = new MockFilterChain();

            filter.doFilter(request, response, chain);

            assertEquals(401, response.getStatus());
            assertNull(chain.getRequest());
        }
    }

    private MockHttpServletRequest postRequest(String path, String token) {
        MockHttpServletRequest request = new MockHttpServletRequest("POST", path);
        request.addHeader("Authorization", "Bearer " + token);
        return request;
    }

    private String issueActiveOAuthToken(String clientId, List<String> scopes) {
        Instant now = Instant.now();
        SecretKey key = Keys.hmacShaKeyFor(SECRET.getBytes(StandardCharsets.UTF_8));
        String token = Jwts.builder()
                .subject("42")
                .issuer(ISSUER)
                .audience().add(RESOURCE).and()
                .claim("scope", scopes)
                .issuedAt(Date.from(now.minusSeconds(5)))
                .expiration(Date.from(now.plusSeconds(3600)))
                .signWith(key)
                .compact();

        RegisteredClient client = RegisteredClient.withId(clientId)
                .clientId(clientId)
                .clientName(clientId)
                .clientAuthenticationMethod(ClientAuthenticationMethod.NONE)
                .authorizationGrantType(AuthorizationGrantType.AUTHORIZATION_CODE)
                .redirectUri("http://127.0.0.1:4321/callback")
                .scopes(s -> s.addAll(scopes))
                .build();

        OAuth2Authorization authorization = OAuth2Authorization.withRegisteredClient(client)
                .id("auth-" + clientId)
                .principalName("42")
                .authorizationGrantType(AuthorizationGrantType.AUTHORIZATION_CODE)
                .authorizedScopes(Set.copyOf(scopes))
                .accessToken(new OAuth2AccessToken(
                        OAuth2AccessToken.TokenType.BEARER,
                        token,
                        now.minusSeconds(5),
                        now.plusSeconds(3600),
                        Set.copyOf(scopes)))
                .build();

        when(authorizationService.findByToken(token, OAuth2TokenType.ACCESS_TOKEN)).thenReturn(authorization);
        return token;
    }
}
