package com.linearlite.server.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.linearlite.server.dto.ProjectDocumentTreeNode;
import com.linearlite.server.entity.ProjectDocument;
import org.apache.ibatis.annotations.Arg;
import org.apache.ibatis.annotations.ConstructorArgs;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

import java.util.List;

@Mapper
public interface ProjectDocumentMapper extends BaseMapper<ProjectDocument> {

    /** 全局收藏栏只返回当前用户可访问的未归档文档结构字段，避免加载正文。 */
    @Select("""
            SELECT d.id,
                   d.project_id AS projectId,
                   d.parent_document_id AS parentDocumentId,
                   d.title,
                   d.sort_order AS sortOrder,
                   d.version,
                   TRUE AS favorited,
                   d.updated_at AS updatedAt,
                   d.content_format AS contentFormat
            FROM project_document_favorites favorite
            INNER JOIN project_documents d ON d.id = favorite.document_id
            INNER JOIN projects p ON p.id = d.project_id AND p.archived_at IS NULL
            INNER JOIN project_members member
              ON member.project_id = d.project_id AND member.user_id = favorite.user_id
            WHERE favorite.user_id = #{userId}
              AND d.archived_at IS NULL
            ORDER BY favorite.created_at DESC, d.id DESC
            """)
    @ConstructorArgs({
            @Arg(column = "id", javaType = Long.class),
            @Arg(column = "projectId", javaType = Long.class),
            @Arg(column = "parentDocumentId", javaType = Long.class),
            @Arg(column = "title", javaType = String.class),
            @Arg(column = "sortOrder", javaType = Integer.class),
            @Arg(column = "version", javaType = Long.class),
            @Arg(column = "favorited", javaType = boolean.class),
            @Arg(column = "updatedAt", javaType = java.time.LocalDateTime.class),
            @Arg(column = "contentFormat", javaType = String.class)
    })
    List<ProjectDocumentTreeNode> selectFavoriteTreeNodes(@Param("userId") Long userId);

    record IndexQuery(Long userId, List<Long> projectIds, Long parentDocumentId, boolean recent,
                      boolean archived, boolean includeArchivedProject, Integer limit, long offset) {}

    // 列表与总数共用同一可见范围。项目单页可显式读取已归档项目。
    String INDEX_SCOPE = """
            FROM project_documents d
            INNER JOIN projects p ON p.id = d.project_id
            INNER JOIN project_members m ON m.project_id = d.project_id AND m.user_id = #{userId}
            LEFT JOIN project_document_favorites favorite
                ON favorite.document_id = d.id AND favorite.user_id = #{userId}
            WHERE 1 = 1
            <if test="!includeArchivedProject">AND p.archived_at IS NULL</if>
            <choose>
                <when test="archived">AND d.archived_at IS NOT NULL</when>
                <otherwise>AND d.archived_at IS NULL</otherwise>
            </choose>
            <if test="!projectIds.isEmpty()">
                AND d.project_id IN
                <foreach collection="projectIds" item="pid" open="(" separator="," close=")">#{pid}</foreach>
            </if>
            <if test="parentDocumentId != null">
                <choose>
                    <when test="parentDocumentId == 0">AND d.parent_document_id IS NULL</when>
                    <otherwise>AND d.parent_document_id = #{parentDocumentId}</otherwise>
                </choose>
            </if>
            """;

    @Select("<script>SELECT COUNT(*) " + INDEX_SCOPE + "</script>")
    long countIndex(IndexQuery query);

    @Select("""
            <script>
            SELECT d.id, d.project_id AS projectId, d.parent_document_id AS parentDocumentId,
                   d.title, d.sort_order AS sortOrder, d.version,
                   favorite.id IS NOT NULL AS favorited, d.updated_at AS updatedAt,
                   d.content_format AS contentFormat
            """ + INDEX_SCOPE + """
            <choose>
                <when test="recent">ORDER BY d.updated_at DESC, d.id DESC</when>
                <otherwise>
                    ORDER BY p.kind = 'PERSONAL' DESC, m.sort_order, d.project_id,
                             d.parent_document_id, d.sort_order, d.id
                </otherwise>
            </choose>
            <if test="limit != null">LIMIT #{limit} OFFSET #{offset}</if>
            </script>
            """)
    @ConstructorArgs({
            @Arg(column = "id", javaType = Long.class),
            @Arg(column = "projectId", javaType = Long.class),
            @Arg(column = "parentDocumentId", javaType = Long.class),
            @Arg(column = "title", javaType = String.class),
            @Arg(column = "sortOrder", javaType = Integer.class),
            @Arg(column = "version", javaType = Long.class),
            @Arg(column = "favorited", javaType = boolean.class),
            @Arg(column = "updatedAt", javaType = java.time.LocalDateTime.class),
            @Arg(column = "contentFormat", javaType = String.class)
    })
    List<ProjectDocumentTreeNode> selectIndex(IndexQuery query);

    /** 按精确标题查询当前用户可访问的文档，标题重复时由查询服务拒绝不确定结果。 */
    @Select("""
            SELECT d.*
            FROM project_documents d
            INNER JOIN project_members member
              ON member.project_id = d.project_id AND member.user_id = #{userId}
            INNER JOIN projects p ON p.id = d.project_id AND p.archived_at IS NULL
            WHERE d.title = #{title} AND d.archived_at IS NULL
            ORDER BY d.id ASC
            """)
    List<ProjectDocument> selectAccessibleByTitle(
            @Param("title") String title,
            @Param("userId") Long userId);

    @Update("""
            UPDATE project_documents
            SET last_editor_id = #{editorId}, version = #{nextVersion}, updated_at = CURRENT_TIMESTAMP
            WHERE id = #{id} AND version = #{expectedVersion} AND archived_at IS NULL
            """)
    int updateVersionAndEditorIfMatches(@Param("id") Long id, @Param("expectedVersion") Long expectedVersion,
                                        @Param("nextVersion") Long nextVersion, @Param("editorId") Long editorId);

    @Update("""
            UPDATE project_documents
            SET title = #{title}, last_editor_id = #{editorId}, version = #{nextVersion},
                updated_at = CURRENT_TIMESTAMP
            WHERE id = #{id} AND title = #{expectedTitle} AND version = #{expectedVersion}
              AND archived_at IS NULL
            """)
    int updateTitleIfMatches(@Param("id") Long id, @Param("expectedTitle") String expectedTitle,
                             @Param("title") String title, @Param("expectedVersion") Long expectedVersion,
                             @Param("nextVersion") Long nextVersion, @Param("editorId") Long editorId);

    @Update("""
            UPDATE project_documents SET archived_at = UTC_TIMESTAMP()
            WHERE id = #{id} AND archived_at IS NULL
            """)
    int archiveIfActive(@Param("id") Long id);

    @Update("""
            UPDATE project_documents SET archived_at = NULL
            WHERE id = #{id} AND archived_at IS NOT NULL
            """)
    int unarchiveIfArchived(@Param("id") Long id);

    @Update("""
            UPDATE project_documents
            SET title = #{title}, last_editor_id = #{editorId}, version = #{nextVersion},
                updated_at = CURRENT_TIMESTAMP
            WHERE id = #{id} AND version = #{expectedVersion} AND archived_at IS NULL
            """)
    int updateCollaborationRestoreIfVersionMatches(@Param("id") Long id,
                                                   @Param("expectedVersion") Long expectedVersion,
                                                   @Param("nextVersion") Long nextVersion,
                                                   @Param("editorId") Long editorId,
                                                   @Param("title") String title);

    @Update("""
            UPDATE project_documents
            SET parent_document_id = #{parentDocumentId}, sort_order = #{sortOrder},
                updated_at = CURRENT_TIMESTAMP
            WHERE id = #{id}
            """)
    int updatePosition(
            @Param("id") Long id,
            @Param("parentDocumentId") Long parentDocumentId,
            @Param("sortOrder") Integer sortOrder);

    /** 新建文档插入 0 号位时一次性后移同级兄弟，替代逐行 N+1 UPDATE。 */
    @Update("""
            <script>
            UPDATE project_documents
            SET sort_order = sort_order + 1
            WHERE project_id = #{projectId}
              AND archived_at IS NULL
              <choose>
                  <when test="parentDocumentId == null">
                      AND parent_document_id IS NULL
                  </when>
                  <otherwise>
                      AND parent_document_id = #{parentDocumentId}
                  </otherwise>
              </choose>
            </script>
            """)
    int shiftSiblingsRight(
            @Param("projectId") Long projectId,
            @Param("parentDocumentId") Long parentDocumentId);

    /** 数据库递归查询是循环校验和子树操作的唯一后代关系来源。 */
    @Select("""
            WITH RECURSIVE document_subtree AS (
                SELECT id FROM project_documents WHERE id = #{documentId} AND project_id = #{projectId}
                UNION ALL
                SELECT child.id FROM project_documents child
                INNER JOIN document_subtree parent ON child.parent_document_id = parent.id
                WHERE child.project_id = #{projectId}
            )
            SELECT id FROM document_subtree
            """)
    List<Long> selectSubtreeIds(@Param("projectId") Long projectId, @Param("documentId") Long documentId);

    @Select("SELECT id FROM project_documents WHERE project_id = #{projectId} ORDER BY id ASC")
    List<Long> selectProjectDocumentIds(@Param("projectId") Long projectId);

    @Select("SELECT EXISTS (SELECT 1 FROM project_document_collab_state WHERE document_id = #{id} AND transition_id IS NOT NULL)")
    boolean hasTransition(@Param("id") Long id);

    // 拿到项目锁后复核归属和协同围栏，防止等待期间发生移动或归档。
    @Select("""
            SELECT NOT EXISTS (
                SELECT 1 FROM project_documents d
                JOIN projects p ON p.id = d.project_id AND p.archived_at IS NULL
                LEFT JOIN project_document_collab_state s ON s.document_id = d.id
                WHERE d.id = #{documentId} AND d.project_id = #{projectId}
                    AND d.archived_at IS NULL AND s.transition_id IS NULL
            )
            """)
    boolean mutationBlocked(@Param("documentId") Long documentId, @Param("projectId") Long projectId);

    @Select("SELECT EXISTS (SELECT 1 FROM projects WHERE id = #{projectId} AND archived_at IS NOT NULL)")
    boolean projectArchived(@Param("projectId") Long projectId);

    /** 项目行是文档树写入的固定互斥点，即使项目尚无文档也能串行化首次创建。 */
    @Select("SELECT id FROM projects WHERE id = #{projectId} FOR UPDATE")
    Long lockProjectDocumentMutations(@Param("projectId") Long projectId);

    /** 历史快照与恢复共用文档行锁，避免定时任务和编辑请求并发写入重复快照。 */
    @Select("SELECT * FROM project_documents WHERE id = #{documentId} FOR UPDATE")
    ProjectDocument selectByIdForUpdate(@Param("documentId") Long documentId);

    /** 空闲阈值使用数据库时钟，避免 JVM 与数据库时区不同造成每次编辑都被判定为空闲。 */
    @Select("""
            SELECT updated_at <= CURRENT_TIMESTAMP - INTERVAL 2 MINUTE
            FROM project_documents
            WHERE id = #{documentId}
            """)
    Boolean selectUpdatedBeforeIdle(@Param("documentId") Long documentId);
}
