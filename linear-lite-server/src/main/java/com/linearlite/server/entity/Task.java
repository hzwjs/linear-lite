package com.linearlite.server.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import com.linearlite.server.dto.TaskAssignee;
import com.linearlite.server.dto.TaskLabelResponse;
import com.linearlite.server.service.AssigneeService;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;

@TableName("tasks")
public class Task implements AssigneeService.AssigneeTask {

    @TableId(type = IdType.AUTO)
    private Long id;
    /** 对外展示的任务 ID，格式：项目 identifier + '-' + 项目内序号，如 ENG-1 */
    private String taskKey;
    private String title;
    private String description;
    private String status;
    private String priority;
    private Long projectId;
    /** 父任务 ID，null 表示顶层任务 */
    private Long parentId;
    @TableField(exist = false)
    private String projectName;
    @TableField(exist = false)
    private String projectKind;
    @TableField(exist = false)
    private String projectIdentifier;
    @TableField(exist = false)
    private String parentTaskKey;
    private Long creatorId;
    @TableField(exist = false)
    private List<TaskAssignee> assignees = List.of();
    private LocalDate dueDate;
    /** 计划开始日期 */
    private LocalDate plannedStartDate;
    /** 完成进度 0–100 */
    private Integer progressPercent;
    private LocalDateTime completedAt;
    private LocalDateTime createdAt;
    private LocalDateTime updatedAt;

    /** 直接子任务数量，仅响应时由后端填充，不持久化 */
    @TableField(exist = false)
    private Integer subIssueCount;
    /** 已完成的直接子任务数量，仅响应时由后端填充，不持久化 */
    @TableField(exist = false)
    private Integer completedSubIssueCount;
    /** 当前用户是否已收藏，仅响应时由后端填充，不持久化 */
    @TableField(exist = false)
    private Boolean favorited;
    /** 任务标签，仅响应时填充，不持久化 */
    @TableField(exist = false)
    private List<TaskLabelResponse> labels;

    public Long getId() {
        return id;
    }

    public void setId(Long id) {
        this.id = id;
    }

    public String getTaskKey() {
        return taskKey;
    }

    public void setTaskKey(String taskKey) {
        this.taskKey = taskKey;
    }

    public String getTitle() {
        return title;
    }

    public void setTitle(String title) {
        this.title = title;
    }

    public String getDescription() {
        return description;
    }

    public void setDescription(String description) {
        this.description = description;
    }

    public String getStatus() {
        return status;
    }

    public void setStatus(String status) {
        this.status = status;
    }

    public String getPriority() {
        return priority;
    }

    public void setPriority(String priority) {
        this.priority = priority;
    }

    public Long getProjectId() {
        return projectId;
    }

    public void setProjectId(Long projectId) {
        this.projectId = projectId;
    }

    public Long getParentId() {
        return parentId;
    }

    public void setParentId(Long parentId) {
        this.parentId = parentId;
    }

    public String getProjectName() { return projectName; }
    public void setProjectName(String projectName) { this.projectName = projectName; }

    public String getProjectKind() { return projectKind; }
    public void setProjectKind(String projectKind) { this.projectKind = projectKind; }

    public String getProjectIdentifier() { return projectIdentifier; }
    public void setProjectIdentifier(String projectIdentifier) { this.projectIdentifier = projectIdentifier; }

    public String getParentTaskKey() { return parentTaskKey; }
    public void setParentTaskKey(String parentTaskKey) { this.parentTaskKey = parentTaskKey; }

    public Long getCreatorId() {
        return creatorId;
    }

    public void setCreatorId(Long creatorId) {
        this.creatorId = creatorId;
    }

    public List<TaskAssignee> getAssignees() {
        return assignees;
    }

    public void setAssignees(List<TaskAssignee> assignees) {
        this.assignees = assignees;
    }

    public LocalDate getDueDate() {
        return dueDate;
    }

    public void setDueDate(LocalDate dueDate) {
        this.dueDate = dueDate;
    }

    public LocalDate getPlannedStartDate() {
        return plannedStartDate;
    }

    public void setPlannedStartDate(LocalDate plannedStartDate) {
        this.plannedStartDate = plannedStartDate;
    }

    public Integer getProgressPercent() {
        return progressPercent;
    }

    public void setProgressPercent(Integer progressPercent) {
        this.progressPercent = progressPercent;
    }

    public LocalDateTime getCompletedAt() {
        return completedAt;
    }

    public void setCompletedAt(LocalDateTime completedAt) {
        this.completedAt = completedAt;
    }

    public LocalDateTime getCreatedAt() {
        return createdAt;
    }

    public void setCreatedAt(LocalDateTime createdAt) {
        this.createdAt = createdAt;
    }

    public LocalDateTime getUpdatedAt() {
        return updatedAt;
    }

    public void setUpdatedAt(LocalDateTime updatedAt) {
        this.updatedAt = updatedAt;
    }

    public Integer getSubIssueCount() {
        return subIssueCount;
    }

    public void setSubIssueCount(Integer subIssueCount) {
        this.subIssueCount = subIssueCount;
    }

    public Integer getCompletedSubIssueCount() {
        return completedSubIssueCount;
    }

    public void setCompletedSubIssueCount(Integer completedSubIssueCount) {
        this.completedSubIssueCount = completedSubIssueCount;
    }

    public Boolean getFavorited() {
        return favorited;
    }

    public void setFavorited(Boolean favorited) {
        this.favorited = favorited;
    }

    public List<TaskLabelResponse> getLabels() {
        return labels;
    }

    public void setLabels(List<TaskLabelResponse> labels) {
        this.labels = labels;
    }
}
