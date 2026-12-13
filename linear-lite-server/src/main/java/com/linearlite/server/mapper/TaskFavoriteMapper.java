package com.linearlite.server.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.linearlite.server.entity.TaskFavorite;
import com.linearlite.server.entity.Task;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.util.List;

@Mapper
public interface TaskFavoriteMapper extends BaseMapper<TaskFavorite> {
    @Select("""
            <script>
            SELECT task_id
            FROM task_favorites
            WHERE user_id = #{userId}
              AND task_id IN
            <foreach collection="taskIds" item="id" open="(" separator="," close=")">
              #{id}
            </foreach>
            </script>
            """)
    List<Long> selectFavoriteTaskIds(@Param("userId") Long userId, @Param("taskIds") List<Long> taskIds);

    @Select("""
            SELECT t.* FROM task_favorites f
            JOIN tasks t ON t.id = f.task_id
            JOIN projects p ON p.id = t.project_id AND p.archived_at IS NULL
            JOIN project_members pm ON pm.project_id = t.project_id AND pm.user_id = f.user_id
            WHERE f.user_id = #{userId}
            ORDER BY f.created_at DESC, t.id DESC
            """)
    List<Task> selectVisibleFavorites(@Param("userId") Long userId);

    @Select("""
            SELECT f.task_id FROM task_favorites f
            JOIN tasks t ON t.id = f.task_id
            JOIN projects p ON p.id = t.project_id AND p.archived_at IS NULL
            JOIN project_members pm ON pm.project_id = t.project_id AND pm.user_id = f.user_id
            WHERE f.user_id = #{userId}
            """)
    List<Long> selectFavoriteTaskIdsByUser(@Param("userId") Long userId);
}
