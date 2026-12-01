package com.tvbox.web.controller;

import com.tvbox.web.service.AccountProblem;
import com.tvbox.web.service.AccountService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.web.bind.annotation.*;
import java.util.*;

@RestController
@RequestMapping("/api")
public class AccountController {
    public record Credentials(String username, String password) {}
    public record Changes(String password, Boolean enabled) {}
    private record Window(long until, int count) {}
    private final Map<String,Window> attempts = new LinkedHashMap<>();
    private final AccountService accounts;
    public AccountController(AccountService accounts) { this.accounts = accounts; }

    @GetMapping("/auth/status")
    public Map<String,Object> status(HttpServletRequest req) {
        return statusData(accounts.current(req));
    }
    @PostMapping("/auth/setup")
    public Map<String,Object> setup(@RequestBody Credentials data, HttpServletRequest req) {
        throttle(req);
        return statusData(accounts.setup(data.username(), data.password(), req));
    }
    @PostMapping("/auth/login")
    public Map<String,Object> login(@RequestBody Credentials data, HttpServletRequest req) {
        throttle(req);
        return statusData(accounts.login(data.username(), data.password(), req));
    }
    private Map<String,Object> statusData(AccountService.User user) {
        Map<String,Object> result = new LinkedHashMap<>();
        result.put("ok", true);
        result.put("initialized", accounts.initialized());
        result.put("user", user);
        return result;
    }
    @PostMapping("/auth/logout")
    public Map<String,Object> logout(HttpServletRequest req) {
        AccountService.logout(req);
        return Map.of("ok", true);
    }
    @GetMapping("/admin/users")
    public Map<String,Object> users() { return Map.of("ok", true, "users", accounts.list()); }
    @PostMapping("/admin/users")
    public Map<String,Object> create(@RequestBody Credentials data) {
        return Map.of("ok", true, "user", accounts.create(data.username(), data.password()));
    }
    @PatchMapping("/admin/users/{id}")
    public Map<String,Object> patch(@PathVariable String id, @RequestBody Changes data) {
        return Map.of("ok", true, "user", accounts.update(id, data.password(), data.enabled()));
    }
    private synchronized void throttle(HttpServletRequest req) {
        long now = System.currentTimeMillis();
        if (attempts.size() >= 2048) attempts.entrySet().removeIf(e -> e.getValue().until() <= now);
        String key = req.getRemoteAddr();
        Window window = attempts.get(key);
        if (window == null && attempts.size() >= 2048 || window != null && window.until() > now && window.count() >= 30) {
            throw new AccountProblem(429, "TOO_MANY_ATTEMPTS", "尝试次数过多，请稍后再试。");
        }
        attempts.put(key, window == null || window.until() <= now ? new Window(now + 60_000, 1) : new Window(window.until(), window.count()+1));
    }
}
