package com.linearlite.server.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.linearlite.server.dto.TaskAssignee;
import com.linearlite.server.entity.ExternalAssignee;
import com.linearlite.server.entity.Task;
import com.linearlite.server.entity.User;
import com.linearlite.server.mapper.ExternalAssigneeMapper;
import com.linearlite.server.mapper.ProjectMemberMapper;
import com.linearlite.server.mapper.TaskAssigneeMapper;
import com.linearlite.server.mapper.TaskAssigneeMapper.AssigneeRow;
import com.linearlite.server.mapper.UserMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.util.List;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class AssigneeServiceTest {
    @Mock UserMapper userMapper;
    @Mock ProjectMemberMapper projectMemberMapper;
    @Mock ExternalAssigneeMapper externalAssigneeMapper;
    @Mock TaskAssigneeMapper taskAssigneeMapper;
    private AssigneeService service;

    @BeforeEach
    void setUp() {
        service = new AssigneeService(userMapper, projectMemberMapper, externalAssigneeMapper, taskAssigneeMapper);
    }

    @Test
    void validatesMemberAndExternalKeysInTheirOwnNamespaces() {
        User user = new User();
        user.setId(7L);
        when(userMapper.selectById(7L)).thenReturn(user);
        when(projectMemberMapper.selectCount(any(LambdaQueryWrapper.class))).thenReturn(1L);
        assertEquals("user:7", service.requireProjectAssignee(3L, "user:7"));

        ExternalAssignee external = new ExternalAssignee();
        external.setId(7L);
        external.setProjectId(3L);
        external.setDisplayName("Sam");
        when(externalAssigneeMapper.selectById(7L)).thenReturn(external);
        assertEquals("external:7", service.requireProjectAssignee(3L, "external:7"));
        assertThrows(IllegalArgumentException.class, () -> service.requireProjectAssignee(4L, "external:7"));
        assertThrows(IllegalArgumentException.class, () -> service.requireProjectAssignee(3L, "7"));
    }

    @Test
    void keepsSameNamedMemberAndExternalPersonAsDistinctOptions() {
        when(projectMemberMapper.selectAssignees(3L)).thenReturn(
                List.of(new ProjectMemberMapper.MemberAssigneeRow(7L, "Sam", null, "human")));
        ExternalAssignee external = new ExternalAssignee();
        external.setId(7L);
        external.setProjectId(3L);
        external.setDisplayName("Sam");
        when(externalAssigneeMapper.selectByProject(3L)).thenReturn(List.of(external));

        var options = service.listProjectAssignees(3L);

        assertEquals(List.of("user:7", "external:7"), options.stream().map(option -> option.getKey()).toList());
        assertEquals(List.of("Sam", "Sam"), options.stream().map(option -> option.getName()).toList());
    }

    @Test
    void resolvesMultipleAssigneesAndLeavesUnassignedTaskEmpty() {
        when(taskAssigneeMapper.selectForTasks(List.of(20L, 21L))).thenReturn(List.of(
                new AssigneeRow(20L, "external:7", "External Sam"), new AssigneeRow(20L, "user:7", "Member Sam")));

        Task assigned = task(20L);
        Task unassigned = task(21L);
        service.fillTaskAssignees(List.of(assigned, unassigned));

        assertEquals(List.of(new TaskAssignee("external:7", "External Sam"),
                new TaskAssignee("user:7", "Member Sam")), assigned.getAssignees());
        assertEquals(List.of(), unassigned.getAssignees());
    }

    @Test
    void rejectsInvalidOrUnresolvablePersistedKeys() {
        when(taskAssigneeMapper.selectForTasks(List.of(20L))).thenReturn(
                List.of(new AssigneeRow(20L, "7", "invalid")),
                List.of(new AssigneeRow(20L, "user:7", null)));
        assertThrows(IllegalStateException.class, () -> service.fillTaskAssignees(List.of(task(20L))));
        assertThrows(IllegalStateException.class, () -> service.fillTaskAssignees(List.of(task(20L))));
    }

    @Test
    void keepsCurrentAssigneeWithoutRecheckingMembershipAndRejectsNewNonMember() {
        assertEquals(List.of("user:7"), service.requireProjectAssignees(3L, List.of("user:7", "user:7"), Set.of("user:7")));
        verifyNoInteractions(userMapper, projectMemberMapper, externalAssigneeMapper);
        User nonMember = new User();
        nonMember.setId(9L);
        when(userMapper.selectById(9L)).thenReturn(nonMember);
        when(projectMemberMapper.selectCount(any(LambdaQueryWrapper.class))).thenReturn(0L);
        assertThrows(IllegalArgumentException.class,
                () -> service.requireProjectAssignees(3L, List.of("user:7", "user:9"), Set.of("user:7")));
    }

    private static Task task(Long id) {
        Task task = new Task();
        task.setId(id);
        return task;
    }
}
