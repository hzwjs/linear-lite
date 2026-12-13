package com.linearlite.server.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.linearlite.server.entity.ProjectMember;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

import java.util.List;

@Mapper
public interface ProjectMemberMapper extends BaseMapper<ProjectMember> {
    @Update("UPDATE project_members SET pinned = #{pinned} WHERE project_id = #{projectId} AND user_id = #{userId}")
    int setPinned(@Param("projectId") Long projectId, @Param("userId") Long userId, @Param("pinned") boolean pinned);

    @Update("UPDATE project_members SET pinned = 0 WHERE project_id = #{projectId}")
    int clearPins(@Param("projectId") Long projectId);

    @Select("SELECT id FROM projects WHERE id = #{projectId} AND archived_at IS NULL FOR UPDATE")
    Long lockActiveProject(@Param("projectId") Long projectId);

    @Select("""
            SELECT u.id AS userId, u.username, u.avatar_url AS avatarUrl, u.principal_type AS principalType
            FROM project_members pm JOIN users u ON u.id = pm.user_id
            WHERE pm.project_id = #{projectId} ORDER BY pm.sort_order, u.username
            """)
    List<MemberAssigneeRow> selectAssignees(@Param("projectId") Long projectId);
    /** 一次形成搜索权限快照，项目元数据不进入 Qdrant，避免项目改名后索引过期。 */
    @Select("""
            SELECT DISTINCT pm.project_id AS projectId,
                   p.identifier AS projectIdentifier,
                   p.name AS projectName
            FROM project_members pm
            INNER JOIN projects p ON p.id = pm.project_id
            WHERE pm.user_id = #{userId} AND p.archived_at IS NULL
            ORDER BY pm.project_id
            """)
    List<ProjectPermissionScope> selectSearchPermissionScopes(@Param("userId") Long userId);

    record ProjectPermissionScope(Long projectId, String projectIdentifier, String projectName) {
    }

    record MemberAssigneeRow(Long userId, String username, String avatarUrl, String principalType) {
    }
}
