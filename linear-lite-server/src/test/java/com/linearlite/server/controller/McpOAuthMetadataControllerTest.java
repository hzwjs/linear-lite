package com.linearlite.server.controller;

import com.linearlite.server.config.McpOAuthProperties;
import com.linearlite.server.mcp.McpEndpointPaths;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.hasItem;
import static org.hamcrest.Matchers.not;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class McpOAuthMetadataControllerTest {

    private MockMvc mockMvc() {
        McpOAuthProperties properties = new McpOAuthProperties();
        properties.setEnabled(true);
        properties.setIssuer("https://linearlite.example.com");
        properties.setResource("https://linearlite.example.com/mcp");
        return MockMvcBuilders.standaloneSetup(new McpOAuthMetadataController(properties)).build();
    }

    @Test
    void mcpProtectedResourceMetadataAdvertisesOnlyMcpScopes() throws Exception {
        mockMvc().perform(get(McpEndpointPaths.PROTECTED_RESOURCE_METADATA))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", containsString("max-age=300")))
                .andExpect(jsonPath("$.resource").value("https://linearlite.example.com/mcp"))
                .andExpect(jsonPath("$.authorization_servers", contains("https://linearlite.example.com")))
                .andExpect(jsonPath("$.scopes_supported", contains("linear-lite:read", "linear-lite:write")))
                .andExpect(jsonPath("$.scopes_supported", not(hasItem("remote-terminal"))))
                .andExpect(jsonPath("$.bearer_methods_supported", contains("header")));
    }

    @Test
    void rootProtectedResourceMetadataAlsoExcludesRemoteTerminalScope() throws Exception {
        mockMvc().perform(get("/.well-known/oauth-protected-resource"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.resource").value("https://linearlite.example.com/mcp"))
                .andExpect(jsonPath("$.scopes_supported", contains("linear-lite:read", "linear-lite:write")))
                .andExpect(jsonPath("$.scopes_supported", not(hasItem("remote-terminal"))));
    }
}
