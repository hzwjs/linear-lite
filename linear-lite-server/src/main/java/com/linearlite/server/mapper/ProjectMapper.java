package com.linearlite.server.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.linearlite.server.entity.Project;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

import java.time.LocalDateTime;

@Mapper
public interface ProjectMapper extends BaseMapper<Project> {
    @Update("UPDATE projects SET archived_at = #{archivedAt} WHERE id = #{projectId} AND kind = 'STANDARD'")
    int setArchivedAt(@Param("projectId") Long projectId, @Param("archivedAt") LocalDateTime archivedAt);

    @Select("SELECT * FROM projects WHERE id = #{projectId} FOR UPDATE")
    Project selectByIdForUpdate(@Param("projectId") Long projectId);
}
