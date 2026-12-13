package com.linearlite.server.service;

import com.linearlite.server.entity.ProjectTaskSeq;
import com.linearlite.server.mapper.ProjectTaskSeqMapper;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;

@Service
public class TaskSequenceService {

    private final ProjectTaskSeqMapper projectTaskSeqMapper;

    public TaskSequenceService(ProjectTaskSeqMapper projectTaskSeqMapper) {
        this.projectTaskSeqMapper = projectTaskSeqMapper;
    }

    /** 从只读快照预测编号，提交时重新分配。 */
    public long previewNextTaskNumber(Long projectId, String identifier) {
        Long nextNumber = projectTaskSeqMapper.selectNextNumber(projectId);
        long minimumNext = loadInitialNextTaskNumber(projectId, identifier);
        return nextNumber == null ? minimumNext : Math.max(nextNumber, minimumNext);
    }

    /** 在移出最大编号前保留源序号的高水位，历史导入项目即便尚未分配过序列也不重用旧编号。 */
    public void preserveSourceNumbers(Long projectId) {
        String identifier = projectTaskSeqMapper.selectProjectIdentifier(projectId);
        ProjectTaskSeq seq = projectTaskSeqMapper.selectByProjectIdForUpdate(projectId);
        long minimumNext = loadInitialNextTaskNumber(projectId, identifier);
        if (seq == null) {
            projectTaskSeqMapper.insertRow(projectId, minimumNext);
        } else if (seq.getNextNumber() < minimumNext) {
            projectTaskSeqMapper.updateNextNumber(projectId, minimumNext);
        }
    }

    public long reserveTaskNumbers(Long projectId, String identifier, int amount) {
        if (amount <= 0) {
            throw new IllegalArgumentException("amount 必须大于 0");
        }
        ProjectTaskSeq seq = projectTaskSeqMapper.selectByProjectIdForUpdate(projectId);
        if (seq == null) {
            long initialNext = loadInitialNextTaskNumber(projectId, identifier);
            try {
                projectTaskSeqMapper.insertRow(projectId, initialNext);
            } catch (DuplicateKeyException ignored) {
                // 并发下已有事务插入成功，重读加锁行即可
            }
            seq = projectTaskSeqMapper.selectByProjectIdForUpdate(projectId);
            if (seq == null) {
                throw new IllegalStateException("初始化项目任务序号失败: " + projectId);
            }
        }
        // 任务导入或历史数据修复可能让序列表落后于 tasks，分配前以现存最大编号校正，避免重用已存在的 task_key。
        long start = Math.max(seq.getNextNumber(), loadInitialNextTaskNumber(projectId, identifier));
        projectTaskSeqMapper.updateNextNumber(projectId, start + amount);
        return start;
    }

    private long loadInitialNextTaskNumber(Long projectId, String identifier) {
        int startPos = identifier.length() + 2;
        Long max = projectTaskSeqMapper.selectMaxTaskNumber(projectId, identifier, startPos);
        long next = (max == null ? 0 : max) + 1;
        return Math.max(next, 1);
    }
}
