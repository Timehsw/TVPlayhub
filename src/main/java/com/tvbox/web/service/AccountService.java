package com.tvbox.web.service;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpSession;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.PBEKeySpec;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.*;
import java.util.*;

@Service
public class AccountService {
    public record User(String id, String username, String role) {}
    public record ManagedUser(String id, String username, String role, boolean enabled) {}
    private record Entry(String id, String username, String role, boolean enabled, String salt, String hash, long version) {
        User user() { return new User(id, username, role); }
        ManagedUser managed() { return new ManagedUser(id, username, role, enabled); }
    }
    private static final SecureRandom RANDOM = new SecureRandom();
    private static final String SESSION_ID = "playhub.account.id", SESSION_VERSION = "playhub.account.version";
    private final Path accountsFile;
    private List<Entry> users = List.of();
    // Match the cost of an unknown login to one real password check.
    private final String dummySalt = random(16);

    public AccountService(@Value("${PLAYHUB_DATA_DIR:./data}") String directory) throws IOException {
        Path dir = Path.of(directory).toAbsolutePath().normalize();
        Files.createDirectories(dir);
        accountsFile = dir.resolve("accounts.json");
        if (Files.exists(accountsFile)) {
            users = List.of(AccountFiles.JSON.readValue(accountsFile.toFile(), Entry[].class));
            if (users.stream().filter(e -> "admin".equals(e.role) && e.enabled).count() != 1) {
                throw new IOException("账号数据不完整，请从备份恢复。");
            }
        }
    }

    public synchronized boolean initialized() { return !users.isEmpty(); }

    public synchronized User setup(String name, String password, HttpServletRequest request) {
        if (initialized()) throw new AccountProblem(409, "ALREADY_INITIALIZED", "管理员已创建，请登录。");
        Entry admin = newEntry(name, password, "admin");
        save(List.of(admin));
        return startSession(request, admin);
    }

    public User login(String name, String password, HttpServletRequest request) {
        Entry candidate;
        synchronized (this) {
            candidate = users.stream().filter(e -> e.username.equalsIgnoreCase(name == null ? "" : name.strip())).findFirst().orElse(null);
        }
        if (password == null || password.length() > 128) throw invalidLogin();
        String digest = derive(password, candidate == null ? dummySalt : candidate.salt);
        synchronized (this) {
            if (candidate == null || !candidate.enabled || !users.contains(candidate) || !MessageDigest.isEqual(
                    digest.getBytes(StandardCharsets.US_ASCII), candidate.hash.getBytes(StandardCharsets.US_ASCII))) {
                throw invalidLogin();
            }
            return startSession(request, candidate);
        }
    }

    private static AccountProblem invalidLogin() {
        return new AccountProblem(401, "LOGIN_FAILED", "账号或密码不正确，或账号已停用。");
    }

    public synchronized User current(HttpServletRequest request) {
        HttpSession session = request.getSession(false);
        if (session == null) return null;
        try {
            Object id = session.getAttribute(SESSION_ID), version = session.getAttribute(SESSION_VERSION);
            if (id == null) return null;
            Entry entry = users.stream().filter(e -> e.id.equals(id) && e.enabled && Objects.equals(e.version, version)).findFirst().orElse(null);
            if (entry != null) return entry.user();
            session.invalidate();
        } catch (IllegalStateException alreadyInvalidated) { /* concurrent logout */ }
        return null;
    }

    public static void logout(HttpServletRequest request) {
        HttpSession old = request.getSession(false);
        if (old != null) {
            try { old.invalidate(); } catch (IllegalStateException alreadyInvalidated) { /* concurrent logout */ }
        }
    }

    private User startSession(HttpServletRequest request, Entry entry) {
        logout(request);
        HttpSession session = request.getSession(true);
        session.setAttribute(SESSION_ID, entry.id);
        session.setAttribute(SESSION_VERSION, entry.version);
        return entry.user();
    }

    public synchronized List<ManagedUser> list() { return users.stream().map(Entry::managed).toList(); }
    public synchronized ManagedUser create(String name, String password) {
        Entry user = newEntry(name, password, "user");
        List<Entry> next = new ArrayList<>(users);
        next.add(user);
        save(next);
        return user.managed();
    }
    private Entry newEntry(String name, String password, String role) {
        String username = name == null ? "" : name.strip();
        if (username.isEmpty() || username.length() > 64 || username.chars().anyMatch(Character::isISOControl)) {
            throw AccountProblem.bad("账号需为 1 至 64 个字符。");
        }
        if (users.stream().anyMatch(e -> e.username.equalsIgnoreCase(username))) {
            throw new AccountProblem(409, "USERNAME_TAKEN", "该账号已存在。");
        }
        checkPassword(password);
        String salt = random(16);
        return new Entry(UUID.randomUUID().toString(), username, role, true, salt, derive(password, salt), 1);
    }
    public synchronized ManagedUser update(String id, String password, Boolean enabled) {
        Entry old = users.stream().filter(e -> e.id.equals(id)).findFirst()
                .orElseThrow(() -> new AccountProblem(404, "USER_NOT_FOUND", "用户不存在。"));
        if (!"user".equals(old.role)) throw new AccountProblem(403, "ADMIN_PROTECTED", "此处仅可管理普通用户。");
        if (password == null && enabled == null) throw AccountProblem.bad("请填写新密码或账号状态。");
        if (password != null) checkPassword(password);
        boolean nextEnabled = enabled == null ? old.enabled : enabled;
        if (password == null && old.enabled == nextEnabled) return old.managed();
        String salt = password == null ? old.salt : random(16);
        Entry next = new Entry(old.id, old.username, old.role, nextEnabled, salt,
                password == null ? old.hash : derive(password, salt), old.version + 1);
        List<Entry> all = new ArrayList<>(users);
        all.set(all.indexOf(old), next);
        save(all);
        return next.managed();
    }
    private void save(List<Entry> next) {
        AccountFiles.save(accountsFile, next);
        users = List.copyOf(next);
    }
    private static void checkPassword(String password) {
        if (password == null || password.length() < 8 || password.length() > 128 || password.isBlank()) {
            throw AccountProblem.bad("密码需为 8 至 128 个字符，不能全部为空白。");
        }
    }
    private static String random(int length) {
        byte[] bytes = new byte[length];
        RANDOM.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }
    private static String derive(String password, String salt) {
        PBEKeySpec spec = new PBEKeySpec(password.toCharArray(), Base64.getUrlDecoder().decode(salt), 600_000, 256);
        try {
            return Base64.getEncoder().encodeToString(SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).getEncoded());
        } catch (GeneralSecurityException failure) {
            throw new IllegalStateException("缺少密码散列算法", failure);
        } finally {
            spec.clearPassword();
        }
    }
}
