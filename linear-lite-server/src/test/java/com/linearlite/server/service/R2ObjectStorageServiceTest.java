package com.linearlite.server.service;

import com.linearlite.server.config.R2StorageProperties;
import com.linearlite.server.dto.ImageUploadResponse;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.mock.web.MockMultipartFile;

import java.io.ByteArrayInputStream;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;

class R2ObjectStorageServiceTest {

    private R2StorageClient storageClient;
    private R2ObjectStorageService storageService;

    @BeforeEach
    void setUp() {
        storageClient = mock(R2StorageClient.class);
        R2StorageProperties properties = new R2StorageProperties();
        properties.setBucket("linear-lite-assets");
        properties.setPublicBaseUrl("https://cdn.example.com/");
        storageService = new R2ObjectStorageService(storageClient, properties);
    }

    @Test
    void uploadImageStoresFileAndBuildsPublicUrl() {
        MockMultipartFile file = new MockMultipartFile(
                "file",
                "demo image.png",
                "image/png",
                "demo".getBytes()
        );

        ImageUploadResponse response = storageService.uploadImage(file);

        ArgumentCaptor<String> bucketCaptor = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<String> keyCaptor = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<String> typeCaptor = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<byte[]> bytesCaptor = ArgumentCaptor.forClass(byte[].class);
        verify(storageClient).putObject(bucketCaptor.capture(), keyCaptor.capture(), typeCaptor.capture(), bytesCaptor.capture());

        assertEquals("linear-lite-assets", bucketCaptor.getValue());
        assertEquals("image/png", typeCaptor.getValue());
        assertEquals("demo".getBytes().length, bytesCaptor.getValue().length);
        assertTrue(keyCaptor.getValue().matches("task-images/\\d{4}/\\d{2}/[0-9a-f\\-]+-demo-image.png"));
        assertEquals("https://cdn.example.com/" + keyCaptor.getValue(), response.getUrl());
        assertEquals(keyCaptor.getValue(), response.getKey());
    }

    @Test
    void taskAttachmentOnlyNeedsAnObjectKeyAndNoPublicCdn() {
        R2StorageProperties properties = new R2StorageProperties();
        properties.setBucket("private-assets");
        R2ObjectStorageService storage = new R2ObjectStorageService(storageClient, properties);
        MockMultipartFile file = new MockMultipartFile("file", "note.txt", "text/plain", "note".getBytes());
        String key = storage.uploadAttachment(file, 12L);
        assertTrue(key.startsWith("attachments/12/"));
        assertTrue(key.endsWith("-note.txt"));
        verify(storageClient).putObject("private-assets", key, "text/plain", "note".getBytes());
    }

    @Test
    void uploadImageRejectsUnsupportedType() {
        MockMultipartFile file = new MockMultipartFile(
                "file",
                "demo.bmp",
                "image/bmp",
                "demo".getBytes()
        );

        IllegalArgumentException error = assertThrows(IllegalArgumentException.class, () -> storageService.uploadImage(file));

        assertEquals("仅支持 png/jpg/jpeg/webp/gif/svg 图片", error.getMessage());
    }

    @Test
    void uploadImageAcceptsSvgType() {
        MockMultipartFile file = new MockMultipartFile(
                "file",
                "demo.svg",
                "image/svg+xml",
                "<svg />".getBytes()
        );

        ImageUploadResponse response = storageService.uploadImage(file);

        ArgumentCaptor<String> typeCaptor = ArgumentCaptor.forClass(String.class);
        verify(storageClient).putObject(org.mockito.ArgumentMatchers.anyString(), org.mockito.ArgumentMatchers.anyString(), typeCaptor.capture(), org.mockito.ArgumentMatchers.any(byte[].class));

        assertEquals("image/svg+xml", typeCaptor.getValue());
        assertTrue(response.getKey().endsWith(".svg"));
    }

    @Test
    void uploadImageRejectsOversizedFiles() {
        byte[] content = new byte[(int) R2ObjectStorageService.MAX_IMAGE_SIZE_BYTES + 1];
        MockMultipartFile file = new MockMultipartFile("file", "huge.png", "image/png", content);

        IllegalArgumentException error = assertThrows(IllegalArgumentException.class, () -> storageService.uploadImage(file));

        assertEquals("图片大小不能超过 10MB", error.getMessage());
    }

    @Test
    void uploadProjectDocumentAttachmentUsesDedicatedProjectAndDocumentNamespace() {
        MockMultipartFile file = new MockMultipartFile(
                "file", "扫描报告.pdf", "application/pdf", "pdf".getBytes());

        ImageUploadResponse response = storageService.uploadProjectDocumentAttachment(
                new ByteArrayInputStream("pdf".getBytes()), 3L,
                "扫描报告.pdf", "application/pdf", 7L, 11L, 50L * 1024 * 1024);

        ArgumentCaptor<String> keyCaptor = ArgumentCaptor.forClass(String.class);
        verify(storageClient).putObject(
                org.mockito.ArgumentMatchers.eq("linear-lite-assets"),
                keyCaptor.capture(),
                org.mockito.ArgumentMatchers.eq("application/pdf"),
                org.mockito.ArgumentMatchers.any(java.io.InputStream.class),
                org.mockito.ArgumentMatchers.eq(3L));
        assertTrue(keyCaptor.getValue().matches(
                "document-attachments/7/11/[0-9a-f\\-]+-[A-Za-z0-9._-]+\\.pdf"));
        assertEquals(keyCaptor.getValue(), response.getKey());
    }

    @Test
    void uploadProjectDocumentAttachmentEnforcesItsConfiguredLimit() {
        MockMultipartFile file = new MockMultipartFile(
                "file", "large.pdf", "application/pdf", new byte[5]);

        IllegalArgumentException error = assertThrows(IllegalArgumentException.class,
                () -> storageService.uploadProjectDocumentAttachment(
                        new ByteArrayInputStream(new byte[5]), 5L,
                        "large.pdf", "application/pdf", 7L, 11L, 4L));

        assertEquals("文档附件超过大小限制", error.getMessage());
    }
}
