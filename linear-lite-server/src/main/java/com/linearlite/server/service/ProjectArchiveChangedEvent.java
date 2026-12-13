package com.linearlite.server.service;

/** 在项目归档状态发生变化的事务中发布。 */
public record ProjectArchiveChangedEvent(Long projectId, boolean archived) {
}
