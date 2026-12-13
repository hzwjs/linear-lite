package com.linearlite.server.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;

import java.time.LocalDateTime;
import java.util.regex.Pattern;

@TableName("projects")
public class Project {
    public static final Pattern IDENTIFIER_PATTERN = Pattern.compile("[A-Za-z0-9_-]{1,16}");

    @TableId(type = IdType.AUTO)
    private Long id;
    private String name;
    public enum Kind { STANDARD, PERSONAL }

    private Kind kind = Kind.STANDARD;
    private String identifier;
    private Long creatorId;
    private LocalDateTime createdAt;
    private LocalDateTime archivedAt;

    public LocalDateTime getArchivedAt() { return archivedAt; }

    public void setArchivedAt(LocalDateTime archivedAt) { this.archivedAt = archivedAt; }

    public Kind getKind() { return kind; }

    public void setKind(Kind kind) { this.kind = kind; }

    public Long getId() {
        return id;
    }

    public void setId(Long id) {
        this.id = id;
    }

    public String getName() {
        return name;
    }

    public void setName(String name) {
        this.name = name;
    }

    public String getIdentifier() {
        return identifier;
    }

    public void setIdentifier(String identifier) {
        this.identifier = identifier;
    }

    public Long getCreatorId() {
        return creatorId;
    }

    public void setCreatorId(Long creatorId) {
        this.creatorId = creatorId;
    }

    public LocalDateTime getCreatedAt() {
        return createdAt;
    }

    public void setCreatedAt(LocalDateTime createdAt) {
        this.createdAt = createdAt;
    }
}
