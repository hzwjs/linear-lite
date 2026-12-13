package com.linearlite.server.dto;

public record MoveDocumentToProjectRequest(Long targetProjectId, Long targetParentDocumentId) {}
