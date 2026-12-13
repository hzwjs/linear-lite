package com.linearlite.server.dto;

import java.util.List;

public record DocumentProjectMove(Long documentId, Long sourceProjectId, Long targetProjectId,
                                  Long targetParentDocumentId, List<Long> documentIds,
                                  int descendantCount, long attachmentCount, long revisionCount) {}
