package com.linearlite.server.dto;

import java.util.List;

/** 预览与提交使用同一结构。任务根节点排在第一位，实际编号以提交响应为准。 */
public record TaskMoveResponse(Long sourceProjectId, Long targetProjectId, int descendantCount,
                               long attachmentCount, List<String> removedAssignees, List<MovedTask> tasks) {
    public record MovedTask(Long id, String oldTaskKey, String newTaskKey, Long projectId) {}
}
