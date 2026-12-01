package com.tvbox.web.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.stereotype.Service;
import java.net.URI;
import java.net.http.*;
import java.time.Duration;
import java.util.Set;
import java.util.concurrent.Semaphore;

@Service
public class CatalogAiService {
    private final SourceCatalog catalog;
    private final ObjectMapper mapper;
    private final Semaphore slots = new Semaphore(4);
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
    public CatalogAiService(SourceCatalog catalog,ObjectMapper mapper) { this.catalog=catalog; this.mapper=mapper; }
    public void test() {
        var messages = mapper.createArrayNode();
        messages.addObject().put("role","user").put("content","回复 OK");
        chat(messages,true);
    }
    public String chat(JsonNode input,boolean test) {
        var config = catalog.aiSettings();
        if (!test && !config.path("aiEnabled").asBoolean()) throw new CatalogException(403,"AI_DISABLED","管理员未启用 AI");
        String base = config.path("aiUrl").asText().replaceFirst("/+$","");
        String key = config.path("aiKey").asText();
        if (base.isBlank() || key.isBlank()) throw new CatalogException(400,"AI_CONFIG","请先保存接口地址和密钥");
        URI uri;
        try { uri = URI.create(base + (base.endsWith("/v1") ? "" : "/v1") + "/chat/completions"); }
        catch (IllegalArgumentException ex) { throw new CatalogException(400,"AI_CONFIG","AI 地址格式错误"); }
        if (uri.getHost() == null || !Set.of("http","https").contains(uri.getScheme()) || uri.getUserInfo() != null || uri.getQuery() != null || uri.getFragment() != null) throw new CatalogException(400,"AI_CONFIG","AI 地址格式错误");
        if (!input.isArray() || input.isEmpty() || input.size()>12) throw new CatalogException(400,"AI_INPUT","消息数量无效");
        var messages = mapper.createArrayNode();
        int length = 0;
        for (var row : input) {
            String role = row.path("role").asText(), content = row.path("content").asText();
            length += content.length();
            if (!Set.of("user","assistant","system").contains(role) || content.isBlank() || length > 24000) throw new CatalogException(400,"AI_INPUT","消息格式无效或过长");
            messages.addObject().put("role",role).put("content",content);
        }
        var request = mapper.createObjectNode().put("model",config.path("aiModel").asText().isBlank()?"gpt-4o-mini":config.path("aiModel").asText()).put("max_tokens",test?10:2048);
        request.set("messages",messages);
        if (!slots.tryAcquire()) throw new CatalogException(429,"AI_BUSY","AI 服务繁忙，请稍后重试");
        try {
            var upstream = http.send(HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(60)).header("Authorization","Bearer " + key).header("Content-Type","application/json").POST(HttpRequest.BodyPublishers.ofString(request.toString())).build(),HttpResponse.BodyHandlers.ofString());
            if (upstream.statusCode() / 100 != 2) throw new CatalogException(502,"AI_UPSTREAM","AI 接口返回 HTTP " + upstream.statusCode());
            String result = mapper.readTree(upstream.body()).path("choices").path(0).path("message").path("content").asText("");
            if (result.isBlank()) throw new CatalogException(502,"AI_UPSTREAM","AI 接口回复为空");
            return result;
        } catch (CatalogException e) { throw e; }
        catch (InterruptedException e) { Thread.currentThread().interrupt(); throw new CatalogException(503,"AI_INTERRUPTED","AI 请求已中断"); }
        catch (Exception e) { throw new CatalogException(502,"AI_UPSTREAM","无法连接 AI 接口或回复格式无效"); }
        finally { slots.release(); }
    }
}
