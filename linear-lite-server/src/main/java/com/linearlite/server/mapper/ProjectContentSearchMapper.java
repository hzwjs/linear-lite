package com.linearlite.server.mapper;

import com.linearlite.server.entity.SearchableProjectContent;
import com.linearlite.server.dto.ProjectContentSearchResponse;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.util.List;

@Mapper
public interface ProjectContentSearchMapper {
    @Select("""
            SELECT 'task' AS contentType, t.task_key AS resourceId,
                   t.project_id AS projectId, p.identifier AS projectIdentifier,
                   p.name AS projectName, t.title,
                   t.description AS excerpt, NULL AS contentFormat
            FROM project_members pm
            INNER JOIN tasks t ON t.project_id = pm.project_id
            INNER JOIN projects p ON p.id = t.project_id
            WHERE pm.user_id = #{userId}
              AND p.archived_at IS NULL AND t.task_key = #{taskKey}
            """)
    List<ProjectContentSearchResponse> selectTaskSearchByKey(
            @Param("taskKey") String taskKey, @Param("userId") Long userId);

    @Select("""
            SELECT 'task' AS contentType, t.task_key AS resourceId,
                   t.project_id AS projectId, p.identifier AS projectIdentifier,
                   p.name AS projectName, t.title,
                   t.description AS excerpt, NULL AS contentFormat
            FROM project_members pm
            INNER JOIN tasks t ON t.project_id = pm.project_id
            INNER JOIN projects p ON p.id = t.project_id
            WHERE pm.user_id = #{userId}
              AND p.archived_at IS NULL AND SUBSTRING_INDEX(t.task_key, '-', -1) = #{taskNumber}
            ORDER BY p.identifier ASC, t.task_key ASC
            """)
    List<ProjectContentSearchResponse> selectTaskSearchByNumber(
            @Param("taskNumber") String taskNumber, @Param("userId") Long userId);

    @Select("""
            SELECT 'TASK' AS contentType, t.id AS numericId, t.task_key AS resourceId,
                   t.project_id AS projectId, t.title, t.description AS sourceContent,
                   t.updated_at AS sourceUpdatedAt
            FROM tasks t
            JOIN projects p ON p.id = t.project_id AND p.archived_at IS NULL
            WHERE t.id = #{id}
            """)
    SearchableProjectContent selectTask(@Param("id") Long id);

    @Select("""
            SELECT 'DOCUMENT' AS contentType, d.id AS numericId, CAST(d.id AS CHAR) AS resourceId,
                   d.project_id AS projectId, d.title, d.content_format AS contentFormat,
                   d.updated_at AS sourceUpdatedAt
            FROM project_documents d
            JOIN projects p ON p.id = d.project_id AND p.archived_at IS NULL
            WHERE d.id = #{id} AND d.archived_at IS NULL
            """)
    SearchableProjectContent selectDocument(@Param("id") Long id);

    @Select("SELECT id FROM tasks ORDER BY id")
    List<Long> selectAllTaskIds();

    @Select("SELECT id FROM project_documents WHERE archived_at IS NULL ORDER BY id")
    List<Long> selectAllDocumentIds();

    record TaskLocation(Long id, Long projectId, String taskKey) { }
    record DocumentFormat(Long id, Long projectId, String contentFormat) { }

    /** 搜索索引异步更新。返回结果前以数据库中的当前归属和编号复核任务。 */
    @Select("""
            <script>
            SELECT t.id, t.project_id AS projectId, t.task_key AS taskKey
            FROM tasks t
            JOIN projects p ON p.id = t.project_id AND p.archived_at IS NULL
            JOIN project_members pm ON pm.project_id = t.project_id AND pm.user_id = #{userId}
            WHERE t.id IN
            <foreach collection="ids" item="id" open="(" close=")" separator=",">#{id}</foreach>
            </script>
            """)
    List<TaskLocation> selectTaskLocations(@Param("ids") List<Long> ids, @Param("userId") Long userId);

    /** 搜索结果的文档类型从成员可访问的源表批量读取，不加载正文或依赖旧索引元数据。 */
    @Select("""
            <script>
            SELECT d.id, d.project_id AS projectId, d.content_format AS contentFormat
            FROM project_documents d
            INNER JOIN projects p ON p.id = d.project_id AND p.archived_at IS NULL
            INNER JOIN project_members member ON member.project_id = d.project_id AND member.user_id = #{userId}
            WHERE d.archived_at IS NULL AND d.id IN
            <foreach collection="ids" item="id" open="(" close=")" separator=",">#{id}</foreach>
            </script>
            """)
    List<DocumentFormat> selectDocumentFormats(@Param("ids") List<Long> ids, @Param("userId") Long userId);

}
