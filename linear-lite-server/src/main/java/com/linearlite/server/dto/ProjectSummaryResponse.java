package com.linearlite.server.dto;

import com.linearlite.server.entity.Project;

import java.time.LocalDateTime;

/** 置顶是当前成员的偏好，不属于项目实体。 */
public record ProjectSummaryResponse(Long id, String name, String identifier, Long creatorId,
                                     Project.Kind kind, LocalDateTime createdAt, LocalDateTime archivedAt,
                                     boolean pinned) {
    public static ProjectSummaryResponse of(Project project, boolean pinned) {
        return new ProjectSummaryResponse(project.getId(), project.getName(), project.getIdentifier(),
                project.getCreatorId(), project.getKind(), project.getCreatedAt(), project.getArchivedAt(), pinned);
    }
}
