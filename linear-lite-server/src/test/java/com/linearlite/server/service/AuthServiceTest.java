package com.linearlite.server.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.linearlite.server.dto.LoginResponse;
import com.linearlite.server.dto.RegisterRequest;
import com.linearlite.server.dto.ResetPasswordRequest;
import com.linearlite.server.entity.EmailVerificationCode;
import com.linearlite.server.entity.ProjectInvitation;
import com.linearlite.server.entity.User;
import com.linearlite.server.exception.UnauthorizedException;
import com.linearlite.server.mapper.EmailVerificationCodeMapper;
import com.linearlite.server.mapper.ProjectInvitationMapper;
import com.linearlite.server.mapper.ProjectMemberMapper;
import com.linearlite.server.mapper.UserMapper;
import com.linearlite.server.util.JwtUtil;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.security.crypto.password.PasswordEncoder;

import java.time.LocalDateTime;
import java.util.List;
import java.util.function.Supplier;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class AuthServiceTest {

    @Mock
    private UserMapper userMapper;
    @Mock
    private EmailVerificationCodeMapper emailVerificationCodeMapper;
    @Mock
    private ProjectMemberMapper projectMemberMapper;
    @Mock
    private ProjectInvitationMapper projectInvitationMapper;
    @Mock
    private JwtUtil jwtUtil;
    @Mock
    private EmailService emailService;
    @Mock
    private PasswordEncoder passwordEncoder;
    @Mock
    private Supplier<String> verificationCodeGenerator;

    @Mock
    private ProjectService projectService;
    private AuthService authService;

    @BeforeEach
    void setUp() {
        authService = new AuthService(
                projectService,
                userMapper,
                emailVerificationCodeMapper,
                projectMemberMapper,
                projectInvitationMapper,
                jwtUtil,
                emailService,
                passwordEncoder,
                verificationCodeGenerator
        );
    }

    @Test
    void loginSupportsEmailIdentity() {
        User user = new User();
        user.setId(9L);
        user.setUsername("alice");
        user.setEmail("alice@example.com");
        user.setPassword("$2a$10$hash");

        when(userMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(user);
        when(passwordEncoder.matches("secret123", "$2a$10$hash")).thenReturn(true);
        when(jwtUtil.generateToken(9L, "alice")).thenReturn("jwt-token");
        when(projectInvitationMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of());

        LoginResponse response = authService.login("alice@example.com", "secret123");

        assertEquals("jwt-token", response.getToken());
        assertEquals(9L, response.getUserId());
        assertEquals("alice", response.getUsername());
    }

    @Test
    void loginRejectsWrongPassword() {
        User user = new User();
        user.setId(9L);
        user.setUsername("alice");
        user.setEmail("alice@example.com");
        user.setPassword("$2a$10$hash");

        when(userMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(user);
        when(passwordEncoder.matches("bad-pass", "$2a$10$hash")).thenReturn(false);

        UnauthorizedException error = assertThrows(
                UnauthorizedException.class,
                () -> authService.login("alice@example.com", "bad-pass")
        );

        assertEquals("Incorrect email/username or password.", error.getMessage());
    }

    @Test
    void loginAcceptsPendingProjectInvitations() {
        User user = new User();
        user.setId(9L);
        user.setUsername("alice");
        user.setEmail("alice@example.com");
        user.setPassword("$2a$10$hash");

        ProjectInvitation invitation = new ProjectInvitation();
        invitation.setId(12L);
        invitation.setProjectId(5L);
        invitation.setEmail("alice@example.com");

        when(userMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(user);
        when(passwordEncoder.matches("secret123", "$2a$10$hash")).thenReturn(true);
        when(jwtUtil.generateToken(9L, "alice")).thenReturn("jwt-token");
        when(projectInvitationMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(invitation));
        when(projectMemberMapper.selectCount(any(LambdaQueryWrapper.class))).thenReturn(0L);

        authService.login("alice@example.com", "secret123");

        var member = ArgumentCaptor.forClass(com.linearlite.server.entity.ProjectMember.class);
        verify(projectMemberMapper).insert(member.capture());
        assertEquals(true, member.getValue().getPinned());
        verify(projectInvitationMapper).updateById(any(ProjectInvitation.class));
    }

    @Test
    void pendingInvitationToArchivedProjectDoesNotGrantAccessOrBlockLogin() {
        User user = new User();
        user.setId(9L);
        user.setUsername("alice");
        user.setEmail("alice@example.com");
        user.setPassword("$2a$10$hash");
        ProjectInvitation invitation = new ProjectInvitation();
        invitation.setProjectId(5L);
        when(userMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(user);
        when(passwordEncoder.matches("secret123", "$2a$10$hash")).thenReturn(true);
        when(jwtUtil.generateToken(9L, "alice")).thenReturn("jwt-token");
        when(projectInvitationMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of(invitation));
        when(projectService.deferInvitation(5L)).thenReturn(true);

        assertEquals("jwt-token", authService.login(user.getEmail(), "secret123").getToken());
        verify(projectMemberMapper, never()).insert(any());
        verify(projectInvitationMapper, never()).updateById(any(ProjectInvitation.class));
    }

    @Test
    void sendRegisterCodeStoresCodeAndSendsEmail() {
        when(userMapper.selectCount(any(LambdaQueryWrapper.class))).thenReturn(0L);
        when(verificationCodeGenerator.get()).thenReturn("123456");

        authService.sendRegisterCode("new@example.com");

        ArgumentCaptor<EmailVerificationCode> codeCaptor = ArgumentCaptor.forClass(EmailVerificationCode.class);
        verify(emailVerificationCodeMapper).insert(codeCaptor.capture());
        verify(emailVerificationCodeMapper).update(any(), any(LambdaQueryWrapper.class));
        verify(emailService).sendVerificationCode("new@example.com", "123456");

        EmailVerificationCode saved = codeCaptor.getValue();
        assertEquals("new@example.com", saved.getEmail());
        assertEquals("123456", saved.getCode());
        assertEquals("register", saved.getPurpose());
    }

    @Test
    void sendPasswordResetCodeStoresCodeAndSendsEmail() {
        User user = new User();
        user.setId(9L);
        user.setEmail("alice@example.com");
        when(userMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(user);
        when(verificationCodeGenerator.get()).thenReturn("654321");

        authService.sendPasswordResetCode("alice@example.com");

        ArgumentCaptor<EmailVerificationCode> codeCaptor = ArgumentCaptor.forClass(EmailVerificationCode.class);
        verify(emailVerificationCodeMapper).insert(codeCaptor.capture());
        verify(emailVerificationCodeMapper).update(any(), any(LambdaQueryWrapper.class));
        verify(emailService).sendVerificationCode("alice@example.com", "654321");

        EmailVerificationCode saved = codeCaptor.getValue();
        assertEquals("alice@example.com", saved.getEmail());
        assertEquals("654321", saved.getCode());
        assertEquals("reset-password", saved.getPurpose());
    }

    @Test
    void resetPasswordUpdatesPasswordAndConsumesCode() {
        ResetPasswordRequest request = new ResetPasswordRequest();
        request.setEmail("alice@example.com");
        request.setCode("654321");
        request.setPassword("new-secret");

        User user = new User();
        user.setId(9L);
        user.setEmail("alice@example.com");
        user.setPassword("old-secret");
        EmailVerificationCode code = new EmailVerificationCode();
        code.setId(7L);
        code.setEmail("alice@example.com");
        code.setCode("654321");
        code.setPurpose("reset-password");
        code.setExpiresAt(LocalDateTime.now().plusMinutes(10));

        when(userMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(user);
        when(emailVerificationCodeMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(code);
        when(passwordEncoder.encode("new-secret")).thenReturn("encoded-new-secret");

        authService.resetPassword(request);

        ArgumentCaptor<User> userCaptor = ArgumentCaptor.forClass(User.class);
        verify(userMapper).updateById(userCaptor.capture());
        verify(emailVerificationCodeMapper).updateById(code);
        assertEquals("encoded-new-secret", userCaptor.getValue().getPassword());
        org.junit.jupiter.api.Assertions.assertNotNull(code.getUsedAt());
    }

    @Test
    void registerRejectsExpiredCode() {
        RegisterRequest request = new RegisterRequest();
        request.setEmail("new@example.com");
        request.setCode("123456");
        request.setUsername("new-user");
        request.setPassword("secret123");

        EmailVerificationCode code = new EmailVerificationCode();
        code.setId(5L);
        code.setEmail("new@example.com");
        code.setCode("123456");
        code.setPurpose("register");
        code.setExpiresAt(LocalDateTime.now().minusMinutes(1));

        when(userMapper.selectCount(any(LambdaQueryWrapper.class))).thenReturn(0L);
        when(emailVerificationCodeMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(code);

        IllegalArgumentException error = assertThrows(
                IllegalArgumentException.class,
                () -> authService.register(request)
        );

        assertEquals("Verification code has expired.", error.getMessage());
        verify(userMapper, never()).insert(any(User.class));
    }

    @Test
    void registerCreatesUserMarksCodeUsedAndReturnsLoginPayload() {
        RegisterRequest request = new RegisterRequest();
        request.setEmail("new@example.com");
        request.setCode("123456");
        request.setUsername("new-user");
        request.setPassword("secret123");

        EmailVerificationCode code = new EmailVerificationCode();
        code.setId(5L);
        code.setEmail("new@example.com");
        code.setCode("123456");
        code.setPurpose("register");
        code.setExpiresAt(LocalDateTime.now().plusMinutes(10));

        when(userMapper.selectCount(any(LambdaQueryWrapper.class))).thenReturn(0L);
        when(emailVerificationCodeMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(code);
        doAnswer(invocation -> {
            User user = invocation.getArgument(0);
            user.setId(42L);
            return 1;
        }).when(userMapper).insert(any(User.class));
        when(passwordEncoder.encode("secret123")).thenReturn("encoded-secret");
        when(jwtUtil.generateToken(42L, "new-user")).thenReturn("jwt-token");
        when(projectInvitationMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of());

        LoginResponse response = authService.register(request);
        verify(projectService).createPersonalSpace(42L);

        ArgumentCaptor<User> userCaptor = ArgumentCaptor.forClass(User.class);
        verify(userMapper).insert(userCaptor.capture());
        verify(emailVerificationCodeMapper).updateById(any(EmailVerificationCode.class));

        User saved = userCaptor.getValue();
        assertEquals("new-user", saved.getUsername());
        assertEquals("new@example.com", saved.getEmail());
        assertEquals("encoded-secret", saved.getPassword());
        assertEquals("jwt-token", response.getToken());
    }

    @Test
    void loginMigratesLegacyPlaintextPasswordAfterSuccessfulLogin() {
        User user = new User();
        user.setId(9L);
        user.setUsername("alice");
        user.setEmail("alice@example.com");
        user.setPassword("secret123");

        when(userMapper.selectOne(any(LambdaQueryWrapper.class))).thenReturn(user);
        when(passwordEncoder.encode("secret123")).thenReturn("encoded-secret");
        when(jwtUtil.generateToken(9L, "alice")).thenReturn("jwt-token");
        when(projectInvitationMapper.selectList(any(LambdaQueryWrapper.class))).thenReturn(List.of());

        authService.login("alice@example.com", "secret123");

        verify(userMapper).updateById(any(User.class));
    }
}
