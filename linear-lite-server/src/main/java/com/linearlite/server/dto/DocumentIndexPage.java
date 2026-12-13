package com.linearlite.server.dto;

import java.util.List;

public record DocumentIndexPage(List<ProjectDocumentTreeNode> items, long total) {}
