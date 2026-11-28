package com.linearlite.server.dto;

import com.fasterxml.jackson.annotation.JsonUnwrapped;

public record CreateProjectDocumentResponse(
        @JsonUnwrapped ProjectDocumentResponse document,
        DocumentCollaborationDtos.SessionResponse collaborationSession) { }
