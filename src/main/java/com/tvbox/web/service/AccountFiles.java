package com.tvbox.web.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.channels.FileChannel;
import java.nio.file.*;
import java.nio.file.attribute.PosixFilePermissions;
import static java.nio.file.StandardCopyOption.*;

/** Single-instance store. Replace whole files so readers never see partial JSON. */
final class AccountFiles {
    static final ObjectMapper JSON = new ObjectMapper();
    private AccountFiles() {}

    static void save(Path target, Object value) {
        try {
            Files.createDirectories(target.getParent());
            Path temp = Files.createTempFile(target.getParent(), ".playhub-", ".tmp");
            try {
                if (Files.getFileStore(temp).supportsFileAttributeView("posix")) {
                    Files.setPosixFilePermissions(temp, PosixFilePermissions.fromString("rw-------"));
                }
                Files.write(temp, value instanceof byte[] bytes ? bytes : JSON.writeValueAsBytes(value));
                try (FileChannel file = FileChannel.open(temp, StandardOpenOption.WRITE)) { file.force(true); }
                Files.move(temp, target, ATOMIC_MOVE, REPLACE_EXISTING);
            } finally {
                Files.deleteIfExists(temp);
            }
        } catch (IOException failure) {
            throw new UncheckedIOException("无法保存持久化数据", failure);
        }
    }
}
