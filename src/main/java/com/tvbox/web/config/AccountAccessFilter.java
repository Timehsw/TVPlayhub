package com.tvbox.web.config;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.tvbox.web.service.AccountProblem;
import com.tvbox.web.service.AccountService;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;
import java.io.IOException;
import java.net.URI;
import java.util.Locale;
import java.util.Set;

/** Authorize by HTTP method and route, including controllers outside /api and Actuator. */
@Component
@Order(10)
public class AccountAccessFilter extends OncePerRequestFilter {
    public static final String PRINCIPAL = "playhub.account.authenticatedUser";
    private static final Set<String> PUBLIC_ASSETS = Set.of("/", "/index.html", "/favicon.ico", "/tvplayhub.svg", "/apple-touch-icon.png");
    private final AccountService accounts;
    private final ObjectMapper json;
    public AccountAccessFilter(AccountService accounts, ObjectMapper json) { this.accounts = accounts; this.json = json; }

    @Override protected void doFilterInternal(HttpServletRequest req, HttpServletResponse res, FilterChain chain) throws ServletException, IOException {
        String path = req.getRequestURI().substring(req.getContextPath().length());
        String method = req.getMethod();
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Referrer-Policy", "same-origin");
        if (!cleanPath(path)) {
            deny(res, 400, "BAD_PATH", "请求路径无效。");
            return;
        }
        if ((method.equals("GET") || method.equals("HEAD")) && (PUBLIC_ASSETS.contains(path)
                || path.matches("/assets/[A-Za-z0-9_.-]+\\.(js|css|svg|png|woff2?)"))) {
            chain.doFilter(req, res);
            return;
        }
        res.setHeader("Cache-Control", "no-store");
        if (!method.equals("GET") && !method.equals("HEAD") && !sameOrigin(req)) {
            deny(res, 403, "CROSS_ORIGIN", "拒绝跨站请求。");
            return;
        }
        if ((method.equals("GET") && path.equals("/api/auth/status")) || (method.equals("POST")
                && (path.equals("/api/auth/login") || path.equals("/api/auth/setup")))) {
            chain.doFilter(req, res);
            return;
        }
        AccountService.User user = accounts.current(req);
        String expected = req.getHeader("X-PlayHub-User");
        if (user == null || (expected != null && !expected.equals(user.id()))) {
            deny(res, 401, "AUTH_REQUIRED", "登录已失效，请重新登录。");
            return;
        }
        if (!userRoute(method, path) && !("admin".equals(user.role()) && adminRoute(method, path))) {
            deny(res, 403, "FORBIDDEN", "当前账号无法访问此功能。");
            return;
        }
        req.setAttribute(PRINCIPAL, user);
        chain.doFilter(req, res);
    }

    private static boolean cleanPath(String path) {
        String lower = path.toLowerCase(Locale.ROOT);
        return !(path.contains("..") || path.contains("//") || path.contains(";") || path.contains("\\")
            || lower.matches(".*%(2e|2f|3b|5c|25|00).*"));
    }
    private static boolean userRoute(String method, String path) {
        return switch (method) {
            case "GET" -> Set.of("/proxy", "/api/catalog/current", "/api/me/history").contains(path)
                    || path.matches("/api/source/[^/]+/(search|detail|play)");
            case "POST" -> Set.of("/api/auth/logout", "/api/ai/chat", "/api/me/history/search").contains(path);
            case "PUT" -> path.equals("/api/me/history/watch");
            case "DELETE" -> Set.of("/api/me/history/search", "/api/me/history/watch").contains(path);
            default -> false;
        };
    }
    private static boolean adminRoute(String method, String path) {
        if (path.startsWith("/api/admin/")) return true;
        return switch (method) {
            case "GET" -> Set.of("/api/health", "/api/config", "/api/search/all").contains(path)
                    || path.matches("/api/(progress/[^/]+|source/[^/]+/(home|probe))");
            case "POST" -> Set.of("/api/live/bootstrap", "/api/batch/detail").contains(path)
                    || path.matches("/api/source/[^/]+/category");
            default -> false;
        };
    }
    private static boolean sameOrigin(HttpServletRequest req) {
        String site = req.getHeader("Sec-Fetch-Site");
        if (site != null && !Set.of("same-origin", "none").contains(site)) return false;
        String origin = req.getHeader("Origin");
        if (origin == null) return true; // Non-browser clients and legacy same-origin requests.
        try {
            URI source = URI.create(origin);
            int port = source.getPort() >= 0 ? source.getPort() : ("https".equalsIgnoreCase(source.getScheme()) ? 443 : 80);
            return req.getScheme().equalsIgnoreCase(source.getScheme()) && req.getServerName().equalsIgnoreCase(source.getHost())
                    && req.getServerPort() == port;
        } catch (IllegalArgumentException badOrigin) { return false; }
    }
    private void deny(HttpServletResponse res, int status, String code, String message) throws IOException {
        res.setStatus(status);
        res.setContentType("application/json;charset=UTF-8");
        json.writeValue(res.getOutputStream(), new AccountProblem(status, code, message).body());
    }
}
