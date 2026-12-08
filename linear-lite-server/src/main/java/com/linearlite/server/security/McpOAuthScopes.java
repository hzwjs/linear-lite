package com.linearlite.server.security;

import java.util.Collection;
import java.util.List;
import java.util.Set;

/** OAuth scopes issued by the Linear Lite authorization server. */
public final class McpOAuthScopes {

    public static final String LINEAR_LITE_READ = "linear-lite:read";
    public static final String LINEAR_LITE_WRITE = "linear-lite:write";
    public static final String REMOTE_TERMINAL = "remote-terminal";

    public static final List<String> MCP_SCOPES = List.of(LINEAR_LITE_READ, LINEAR_LITE_WRITE);
    public static final List<String> ALL_SCOPES = List.of(LINEAR_LITE_READ, LINEAR_LITE_WRITE, REMOTE_TERMINAL);
    private static final Set<String> SUPPORTED_SET = Set.of(LINEAR_LITE_READ, LINEAR_LITE_WRITE, REMOTE_TERMINAL);

    private McpOAuthScopes() {
    }

    public static boolean isSupported(String scope) {
        return scope != null && SUPPORTED_SET.contains(scope);
    }

    public static boolean areAllSupported(Collection<String> scopes) {
        return scopes != null && !scopes.isEmpty() && SUPPORTED_SET.containsAll(scopes);
    }

    public static boolean mixesRemoteTerminalWithMcp(Collection<String> scopes) {
        if (scopes == null || scopes.isEmpty()) {
            return false;
        }
        boolean hasRemoteTerminal = scopes.contains(REMOTE_TERMINAL);
        boolean hasMcpScope = scopes.contains(LINEAR_LITE_READ) || scopes.contains(LINEAR_LITE_WRITE);
        return hasRemoteTerminal && hasMcpScope;
    }
}
