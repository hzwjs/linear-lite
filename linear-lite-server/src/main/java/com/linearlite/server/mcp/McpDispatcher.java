package com.linearlite.server.mcp;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.linearlite.server.config.McpProperties;
import com.linearlite.server.config.McpOAuthProperties;
import com.linearlite.server.exception.ConflictOperationException;
import com.linearlite.server.exception.DocumentVersionConflictException;
import com.linearlite.server.exception.ForbiddenOperationException;
import com.linearlite.server.exception.ResourceNotFoundException;
import com.linearlite.server.exception.UnprocessableEntityException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import java.util.Arrays;
import java.util.Set;
import java.util.TreeSet;

/** 标准 MCP JSON-RPC dispatcher；每个 HTTP 请求独立完成协议解析和工具执行。 */
@Component
public class McpDispatcher {

    public static final String PROTOCOL_VERSION = "2025-06-18";
    private static final Set<String> SUPPORTED_METHODS = Set.of("initialize", "tools/list", "tools/call");
    private static final Logger log = LoggerFactory.getLogger(McpDispatcher.class);

    private final ObjectMapper objectMapper;
    private final McpProperties properties;
    private final McpOAuthProperties oauthProperties;
    private final McpToolRegistry toolRegistry;

    @org.springframework.beans.factory.annotation.Autowired
    public McpDispatcher(ObjectMapper objectMapper, McpProperties properties,
                         McpOAuthProperties oauthProperties, McpToolRegistry toolRegistry) {
        this.objectMapper = objectMapper;
        this.properties = properties;
        this.oauthProperties = oauthProperties;
        this.toolRegistry = toolRegistry;
    }

    public DispatchResponse dispatch(
            String rawBody,
            String protocolVersionHeader,
            String methodHeader,
            String nameHeader,
            String origin,
            Long userId,
            Set<String> scopes) {
        if (!isAllowedOrigin(origin)) {
            return new DispatchResponse(403, null);
        }
        if (userId == null) {
            return new DispatchResponse(401, null);
        }

        JsonNode request;
        try {
            request = objectMapper.readTree(rawBody == null ? "" : rawBody);
        } catch (JsonProcessingException e) {
            return protocolError(null, 400, -32600, "请求不是有效的 JSON", null);
        }
        if (request == null || !request.isObject()) {
            return protocolError(null, 400, -32600, "JSON-RPC 请求必须是对象", null);
        }

        if (!"2.0".equals(request.path("jsonrpc").asText())) {
            return protocolError(request.get("id"), 400, -32600, "jsonrpc 必须是 2.0", null);
        }

        JsonNode id = request.get("id");
        String method = request.path("method").isTextual() ? request.path("method").textValue() : null;
        if (method == null || method.isBlank()) {
            return protocolError(id, 400, -32600, "method 必须是非空字符串", null);
        }
        if ("notifications/initialized".equals(method) && (id == null || id.isNull())) {
            return new DispatchResponse(202, null);
        }
        if (id == null || id.isNull() || (!id.isTextual() && !id.isIntegralNumber())) {
            return protocolError(null, 400, -32600, "JSON-RPC request id 必须是字符串或整数", null);
        }
        if (!SUPPORTED_METHODS.contains(method)) {
            return protocolError(id, 404, -32601, "方法不存在: " + method, null);
        }

        JsonNode params = request.get("params");
        if (params == null && "tools/list".equals(method)) {
            params = objectMapper.createObjectNode();
        }
        if (params == null || !params.isObject()) {
            return protocolError(id, 400, -32602, "params 必须是对象", null);
        }

        return switch (method) {
            case "initialize" -> initialize(id, params);
            case "tools/list" -> listTools(id);
            case "tools/call" -> callTool(id, params, userId, scopes);
            default -> protocolError(id, 404, -32601, "方法不存在: " + method, null);
        };
    }

    private DispatchResponse initialize(JsonNode id, JsonNode params) {
        JsonNode requestedProtocolVersion = params.get("protocolVersion");
        if (requestedProtocolVersion == null
                || !requestedProtocolVersion.isTextual()
                || requestedProtocolVersion.textValue().isBlank()
                || !params.path("capabilities").isObject()
                || !params.path("clientInfo").isObject()) {
            return protocolError(id, 400, -32602, "initialize 参数不符合 MCP 2025-06-18", null);
        }
        // MCP 版本协商：请求版本不受支持时，返回服务端支持的版本。
        ObjectNode result = objectMapper.createObjectNode();
        result.put("protocolVersion", PROTOCOL_VERSION);
        ObjectNode capabilities = result.putObject("capabilities");
        capabilities.putObject("tools").put("listChanged", false);
        ObjectNode serverInfo = result.putObject("serverInfo");
        serverInfo.put("name", properties.getServerName());
        serverInfo.put("version", properties.getServerVersion());
        result.put("instructions", "使用 tools/list 获取工具目录；写操作以当前认证用户身份执行。");
        return success(id, result);
    }

    private DispatchResponse listTools(JsonNode id) {
        ObjectNode result = objectMapper.createObjectNode();
        result.set("tools", toolRegistry.definitions());
        return success(id, result);
    }

    private DispatchResponse callTool(JsonNode id, JsonNode params, Long userId, Set<String> scopes) {
        String toolName = params.path("name").asText();
        String requiredScope = toolRegistry.requiredScope(toolName);
        if (requiredScope == null) {
            return success(id, toolError(new McpToolRegistry.McpToolNotFoundException("工具不存在: " + toolName)));
        }
        if (!requiredScope.isEmpty() && !scopes.contains(requiredScope)) {
            return success(id, authorizationRequired(scopes, requiredScope));
        }
        JsonNode arguments = params.get("arguments");
        if (arguments == null) {
            arguments = objectMapper.createObjectNode();
        }
        try {
            JsonNode value = toolRegistry.invoke(toolName, arguments, userId);
            ObjectNode result = objectMapper.createObjectNode();
            // MCP 规范要求 structuredContent 为 JSON 对象；列表等非对象结果包装为 {"items": ...}。
            if (value != null && value.isObject()) {
                result.set("structuredContent", value);
            } else {
                result.putObject("structuredContent").set("items", value);
            }
            ArrayNode content = result.putArray("content");
            content.addObject().put("type", "text").put("text", objectMapper.writeValueAsString(value));
            return success(id, result);
        } catch (McpInvalidParamsException e) {
            return protocolError(id, 400, -32602, e.getMessage(), null);
        } catch (McpDocumentPatchOperationException e) {
            return success(id, toolError(e));
        } catch (Exception e) {
            log.warn("MCP tool execution failed, tool={}, userId={}, error={}",
                    params.path("name").asText(), userId, e.getMessage());
            return success(id, toolError(e));
        }
    }

    private ObjectNode authorizationRequired(Set<String> currentScopes, String requiredScope) {
        // Codex 按挑战中的 scope 换发凭据，补授权时需要保留当前权限。
        Set<String> requestedScopes = new TreeSet<>(currentScopes);
        requestedScopes.add(requiredScope);
        ObjectNode result = objectMapper.createObjectNode();
        result.put("isError", true);
        result.putArray("content").addObject().put("type", "text")
                .put("text", "需要重新连接 Linear Lite 并授予 " + requiredScope + " 权限。");
        String resourceMetadata = oauthProperties.getProtectedResourceMetadataUrl();
        result.putObject("_meta").putArray("mcp/www_authenticate")
                .add("Bearer resource_metadata=\"" + resourceMetadata
                        + "\", error=\"insufficient_scope\", error_description=\"Linear Lite operation requires "
                        + requiredScope + ".\", scope=\"" + String.join(" ", requestedScopes) + "\"");
        return result;
    }

    private ObjectNode toolError(Exception exception) {
        String errorType = errorType(exception);
        String message = exception.getMessage() == null ? "工具执行失败" : exception.getMessage();
        ObjectNode result = objectMapper.createObjectNode();
        result.put("isError", true);
        result.putArray("content").addObject().put("type", "text").put("text", message);
        ObjectNode structured = result.putObject("structuredContent");
        structured.put("errorType", errorType);
        structured.put("message", message);
        if (exception instanceof DocumentVersionConflictException conflict) {
            structured.put("currentVersion", conflict.getCurrentVersion());
        }
        if (exception instanceof McpDocumentPatchOperationException patchFailure) {
            structured.put("operationIndex", patchFailure.getOperationIndex());
        }
        return result;
    }

    private static String errorType(Exception exception) {
        if (exception instanceof McpToolRegistry.McpToolNotFoundException) {
            return "TOOL_NOT_FOUND";
        }
        if (exception instanceof McpDocumentPatchOperationException) {
            return "PATCH_OPERATION_INVALID";
        }
        if (exception instanceof ResourceNotFoundException) {
            return "RESOURCE_NOT_FOUND";
        }
        if (exception instanceof ForbiddenOperationException) {
            return "FORBIDDEN";
        }
        if (exception instanceof DocumentVersionConflictException) {
            return "VERSION_CONFLICT";
        }
        if (exception instanceof ConflictOperationException) {
            return "CONFLICT";
        }
        if (exception instanceof UnprocessableEntityException) {
            return "UNPROCESSABLE_ENTITY";
        }
        if (exception instanceof IllegalArgumentException) {
            return "BUSINESS_VALIDATION_FAILED";
        }
        return "INTERNAL_ERROR";
    }

    private DispatchResponse success(JsonNode id, ObjectNode result) {
        ObjectNode response = objectMapper.createObjectNode();
        response.put("jsonrpc", "2.0");
        response.set("id", id);
        response.set("result", result);
        return new DispatchResponse(200, response);
    }

    private DispatchResponse protocolError(JsonNode id, int status, int code, String message, JsonNode data) {
        ObjectNode response = objectMapper.createObjectNode();
        response.put("jsonrpc", "2.0");
        if (id != null && !id.isNull()) {
            response.set("id", id);
        } else {
            response.putNull("id");
        }
        ObjectNode error = response.putObject("error");
        error.put("code", code);
        error.put("message", message);
        if (data != null) {
            error.set("data", data);
        }
        return new DispatchResponse(status, response);
    }

    private boolean isAllowedOrigin(String origin) {
        if (origin == null || origin.isBlank()) {
            return true;
        }
        if (properties.getAllowedOrigins() == null || properties.getAllowedOrigins().isBlank()) {
            return false;
        }
        return Arrays.stream(properties.getAllowedOrigins().split(","))
                .map(String::trim)
                .anyMatch(origin::equals);
    }

    public record DispatchResponse(int status, JsonNode body) {
    }
}
