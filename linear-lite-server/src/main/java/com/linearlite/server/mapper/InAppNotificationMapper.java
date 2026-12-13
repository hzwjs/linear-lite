package com.linearlite.server.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.linearlite.server.entity.InAppNotification;
import com.linearlite.server.dto.InAppNotificationResponse;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

import java.time.LocalDateTime;
import java.util.List;

@Mapper
public interface InAppNotificationMapper extends BaseMapper<InAppNotification> {
    // 通知只存稳定任务主键。移动后立即按新归属检查收件人的可见范围。
    String VISIBLE = " in_app_notifications n JOIN tasks t ON t.id = n.task_id "
            + "JOIN projects p ON p.id = t.project_id AND p.archived_at IS NULL "
            + "JOIN project_members pm ON pm.project_id = t.project_id AND pm.user_id = n.user_id ";

    // 归档与恢复都通知当前成员，不能使用已排除归档项目的 VISIBLE。
    @Select("""
            SELECT DISTINCT n.user_id FROM in_app_notifications n
            JOIN tasks t ON t.id = n.task_id
            JOIN project_members pm ON pm.project_id = t.project_id AND pm.user_id = n.user_id
            WHERE t.project_id = #{projectId}
            """)
    List<Long> selectProjectRecipients(@Param("projectId") Long projectId);

    @Select("<script> SELECT n.id, n.type, n.comment_id, n.summary, n.read_at, n.created_at, "
            + "t.task_key, t.project_id FROM " + VISIBLE + "WHERE n.user_id = #{userId} "
            + "<if test='beforeId != null and beforeId &gt; 0'>AND n.id &lt; #{beforeId} </if>"
            + "<if test='unreadOnly'>AND n.read_at IS NULL </if>"
            + "ORDER BY n.id DESC LIMIT #{limit} </script>")
    List<InAppNotificationResponse> selectVisible(@Param("userId") Long userId, @Param("beforeId") Long beforeId,
                                                   @Param("limit") int limit, @Param("unreadOnly") boolean unreadOnly);

    @Select("SELECT COUNT(*) FROM " + VISIBLE + "WHERE n.user_id = #{userId} AND n.read_at IS NULL")
    long countVisibleUnread(@Param("userId") Long userId);

    @Update("<script> UPDATE " + VISIBLE + "SET n.read_at = #{now} "
            + "WHERE n.user_id = #{userId} AND n.read_at IS NULL "
            + "<if test='notificationId != null'>AND n.id = #{notificationId}</if></script>")
    int markVisibleRead(@Param("userId") Long userId, @Param("notificationId") Long notificationId,
                        @Param("now") LocalDateTime now);
}
