package com.tvbox.web.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.tvbox.web.model.SiteDefinition;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;

/**
 * 站点可用性探测：在服务端完整走一遍「搜索 -> 详情 -> 取播放地址 -> 读取视频数据」。
 * 视频数据在服务端读取，不受浏览器跨域限制影响，因此能比前端更准确地判断线路是否真的出流。
 */
@Service
public class SiteProbeService {

    private static final Logger log = LoggerFactory.getLogger(SiteProbeService.class);

    private static final long MAX_PROBE_MILLIS = 70_000L;
    private static final int MAX_PLAYLIST_BYTES = 256 * 1024;
    private static final int SEGMENT_BYTES = 8192;
    private static final int MAX_KEYWORDS = 3;
    private static final int MAX_HITS = 2;
    private static final int MAX_LINES = 3;
    private static final Set<String> FORWARD_HEADERS = Set.of("user-agent", "referer", "origin", "cookie", "authorization");
    private static final String DEFAULT_UA =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

    private final TvboxFacadeService facade;
    private final ObjectMapper mapper;
    private final HttpClient http = HttpClientFactory.create(6);
    private final Semaphore slots = new Semaphore(2, true);

    public SiteProbeService(TvboxFacadeService facade, ObjectMapper mapper) {
        this.facade = facade;
        this.mapper = mapper;
    }

    private record Failure(String stage, String code, String reason, String hint, String detail) {
    }

    private record Media(boolean ok, String type, boolean cors, String reason) {
        static Media ok(String type, boolean cors) {
            return new Media(true, type, cors, "");
        }

        static Media fail(String reason) {
            return new Media(false, "", false, reason);
        }
    }

    private record Line(String flag, String episode, String id) {
    }

    private record Fetched(int status, byte[] body, String contentType, boolean cors) {
    }

    public ObjectNode probe(String sessionId, String key, String keywords) {
        long t0 = System.currentTimeMillis();
        SiteDefinition site = facade.getSite(sessionId, key);
        ObjectNode out = mapper.createObjectNode();
        out.put("uid", site.getUid());
        out.put("key", site.getKey());
        out.put("name", site.getName());
        out.put("checkedAt", System.currentTimeMillis());

        boolean acquired = false;
        try {
            acquired = slots.tryAcquire(75, TimeUnit.SECONDS);
            if (!acquired) {
                return finish(out, t0, "error", new Failure("search", "BUSY", "服务正忙，没有轮到这个站点测试。",
                        "同时测试的站点过多，请稍后重试。", "probe queue timeout"));
            }
            return run(sessionId, key, keywords, out, t0);
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            return finish(out, t0, "error", new Failure("search", "INTERRUPTED", "测试被中断。", "", "interrupted"));
        } finally {
            if (acquired) {
                slots.release();
            }
        }
    }

    private ObjectNode run(String sessionId, String key, String keywords, ObjectNode out, long t0) {
        List<String> words = new ArrayList<>();
        for (String part : keywords.split("[,，]")) {
            String word = part.trim();
            if (!word.isEmpty() && words.size() < MAX_KEYWORDS) {
                words.add(word);
            }
        }
        if (words.isEmpty()) {
            words.add("仙逆");
        }
        out.put("keywords", String.join("、", words));

        ArrayNode tried = out.putArray("tried");
        boolean anyHit = false;
        Failure lastFailure = null;

        for (String word : words) {
            if (elapsed(t0) > MAX_PROBE_MILLIS) {
                break;
            }
            List<JsonNode> hits;
            try {
                hits = filterHits(extractList(searchWithRetry(sessionId, key, word)), word);
            } catch (Throwable ex) {
                return finish(out, t0, "error", describe("search", ex));
            }
            if (hits.isEmpty()) {
                continue;
            }
            anyHit = true;
            out.put("keyword", word);

            int checkedHits = 0;
            for (JsonNode hit : hits) {
                if (checkedHits++ >= MAX_HITS || elapsed(t0) > MAX_PROBE_MILLIS) {
                    break;
                }
                String vodId = text(hit, "vod_id", "id");
                String title = text(hit, "vod_name", "name");
                if (vodId.isEmpty()) {
                    continue;
                }
                JsonNode vod;
                try {
                    List<JsonNode> list = extractList(facade.detail(sessionId, key, vodId));
                    vod = list.isEmpty() ? hit : list.get(0);
                } catch (Throwable ex) {
                    lastFailure = describe("detail", ex);
                    tried.add(attempt("", "", false, lastFailure.reason()));
                    continue;
                }
                List<Line> lines = parseLines(vod);
                if (lines.isEmpty()) {
                    lastFailure = new Failure("detail", "NO_LINES", "搜到《" + title + "》，但站点没有返回任何播放线路。",
                            "该站点可能需要先登录或已失效。", "");
                    tried.add(attempt("", "", false, lastFailure.reason()));
                    continue;
                }
                int checkedLines = 0;
                for (Line line : lines) {
                    if (checkedLines++ >= MAX_LINES || elapsed(t0) > MAX_PROBE_MILLIS) {
                        break;
                    }
                    JsonNode play;
                    try {
                        play = facade.play(sessionId, key, line.flag(), line.id());
                    } catch (Throwable ex) {
                        lastFailure = describe("play", ex);
                        tried.add(attempt(line.flag(), line.episode(), false, lastFailure.reason()));
                        continue;
                    }
                    String target = resolveTarget(play, line.id());
                    Media media = checkMedia(sessionId, target, playHeaders(play));
                    tried.add(attempt(line.flag(), line.episode(), media.ok(), media.ok() ? "读到视频数据" : media.reason()));
                    if (media.ok()) {
                        out.put("title", title);
                        out.put("flag", line.flag());
                        out.put("episode", line.episode());
                        ObjectNode mediaNode = out.putObject("media");
                        mediaNode.put("type", media.type());
                        mediaNode.put("cors", media.cors());
                        return finish(out, t0, "playable", null);
                    }
                    lastFailure = new Failure("media", "NO_STREAM", media.reason(), "", target.length() > 160 ? target.substring(0, 160) + "…" : target);
                }
            }
        }

        if (!anyHit) {
            return finish(out, t0, "no_result", new Failure("search", "NO_RESULT",
                    "测试片名（" + String.join("、", words) + "）都没有搜到影片。",
                    "站点可能没有这些影片，也可能已失效。", ""));
        }
        if (lastFailure == null) {
            lastFailure = new Failure("media", "NO_STREAM", "搜到了影片，但抽测的线路都没有读到视频数据。", "", "");
        }
        return finish(out, t0, "no_stream", lastFailure);
    }

    private JsonNode searchWithRetry(String sessionId, String key, String word) throws InterruptedException {
        RuntimeException last = null;
        for (int attempt = 0; attempt < 3; attempt++) {
            try {
                return facade.search(sessionId, key, word, false);
            } catch (RuntimeException ex) {
                last = ex;
                if (!"BUSY".equals(ErrorTranslator.translate(ex).code())) {
                    throw ex;
                }
                Thread.sleep(3000L);
            }
        }
        throw last;
    }

    private ObjectNode finish(ObjectNode out, long t0, String status, Failure failure) {
        out.put("status", status);
        out.put("elapsedMs", elapsed(t0));
        if (failure == null) {
            out.put("stage", "media");
            out.put("reason", "已验证：能搜索、选集，并读到了视频数据。");
        } else {
            out.put("stage", failure.stage());
            out.put("code", failure.code());
            out.put("reason", failure.reason());
            if (failure.hint() != null && !failure.hint().isBlank()) {
                out.put("hint", failure.hint());
            }
            if (failure.detail() != null && !failure.detail().isBlank()) {
                out.put("detail", failure.detail());
            }
        }
        log.info("[PROBE] key={} status={} stage={} elapsed={}ms", out.path("key").asText(), status,
                out.path("stage").asText(), out.path("elapsedMs").asLong());
        return out;
    }

    private Failure describe(String stage, Throwable ex) {
        ErrorTranslator.Friendly friendly = ErrorTranslator.translate(ex);
        return new Failure(stage, friendly.code(), friendly.message(), friendly.hint(), friendly.detail());
    }

    private ObjectNode attempt(String flag, String episode, boolean ok, String reason) {
        ObjectNode node = mapper.createObjectNode();
        node.put("flag", flag);
        node.put("episode", episode);
        node.put("ok", ok);
        node.put("reason", reason);
        return node;
    }

    private long elapsed(long t0) {
        return System.currentTimeMillis() - t0;
    }

    // ---------- 搜索结果与线路解析 ----------

    private List<JsonNode> extractList(JsonNode data) {
        List<JsonNode> out = new ArrayList<>();
        if (data == null) {
            return out;
        }
        JsonNode list = null;
        if (data.path("list").isArray()) {
            list = data.get("list");
        } else if (data.path("data").path("list").isArray()) {
            list = data.get("data").get("list");
        } else if (data.path("videoList").isArray()) {
            list = data.get("videoList");
        }
        if (list != null) {
            for (JsonNode item : list) {
                if (item != null && item.isObject()) {
                    out.add(item);
                }
            }
        }
        return out;
    }

    private List<JsonNode> filterHits(List<JsonNode> items, String word) {
        List<JsonNode> exact = new ArrayList<>();
        List<JsonNode> partial = new ArrayList<>();
        for (JsonNode item : items) {
            String name = text(item, "vod_name", "name");
            if (name.equals(word)) {
                exact.add(item);
            } else if (name.contains(word)) {
                partial.add(item);
            }
        }
        exact.addAll(partial);
        return exact;
    }

    private List<Line> parseLines(JsonNode vod) {
        List<Line> lines = new ArrayList<>();
        String[] flags = text(vod, "vod_play_from").split("\\$\\$\\$");
        String[] groups = text(vod, "vod_play_url").split("\\$\\$\\$");
        for (int i = 0; i < Math.min(flags.length, groups.length); i++) {
            String flag = flags[i].trim();
            String first = groups[i].split("#", 2)[0].trim();
            if (flag.isEmpty() || first.isEmpty()) {
                continue;
            }
            int sep = first.indexOf('$');
            String name = sep < 0 ? "" : first.substring(0, sep).trim();
            String id = sep < 0 ? first : first.substring(sep + 1).trim();
            if (!id.isEmpty()) {
                lines.add(new Line(flag, name, id));
            }
        }
        return lines;
    }

    private String text(JsonNode node, String... names) {
        if (node == null) {
            return "";
        }
        for (String name : names) {
            JsonNode value = node.get(name);
            if (value != null && !value.isNull() && !value.asText().isBlank()) {
                return value.asText().trim();
            }
        }
        return "";
    }

    // ---------- 播放地址 ----------

    private String resolveTarget(JsonNode play, String fallbackId) {
        String raw = sanitize(text(play, "url"));
        if (raw.isEmpty()) {
            raw = sanitize(fallbackId);
        }
        String playUrl = sanitize(text(play, "playUrl"));
        boolean parse = "1".equals(text(play, "parse"));
        String target = raw;
        if (parse && !playUrl.isEmpty()) {
            if (hasScheme(raw)) {
                target = raw;
            } else if (raw.startsWith("/")) {
                try {
                    target = URI.create(playUrl).resolve(raw).toString();
                } catch (IllegalArgumentException ex) {
                    target = playUrl + raw;
                }
            } else {
                target = playUrl + raw;
            }
        }
        return target.startsWith("//") ? "https:" + target : target;
    }

    private boolean hasScheme(String value) {
        String lower = value.toLowerCase(Locale.ROOT);
        return lower.startsWith("http://") || lower.startsWith("https://") || lower.startsWith("//")
                || lower.startsWith("rtmp://") || lower.startsWith("rtsp://") || lower.startsWith("magnet:")
                || lower.startsWith("thunder:") || lower.startsWith("ed2k://") || lower.startsWith("ftp://");
    }

    private String sanitize(String input) {
        if (input == null) {
            return "";
        }
        String url = input.trim();
        if (hasScheme(url) && url.contains("/")) {
            return url;
        }
        for (String separator : new String[]{"@", ",", "，", "#", "|", ";", "~"}) {
            if (!url.contains(separator)) {
                continue;
            }
            for (String part : url.split(java.util.regex.Pattern.quote(separator))) {
                String trimmed = part.trim();
                if (hasScheme(trimmed) && trimmed.contains("/")) {
                    return trimmed;
                }
            }
        }
        return url;
    }

    private Map<String, String> playHeaders(JsonNode play) {
        Map<String, String> headers = new LinkedHashMap<>();
        JsonNode node = play == null ? null : (play.has("header") ? play.get("header") : play.get("headers"));
        if (node == null || node.isNull()) {
            return headers;
        }
        try {
            if (node.isTextual()) {
                node = mapper.readTree(node.asText());
            }
            if (node != null && node.isObject()) {
                Iterator<Map.Entry<String, JsonNode>> it = node.fields();
                while (it.hasNext()) {
                    Map.Entry<String, JsonNode> entry = it.next();
                    String name = entry.getKey().toLowerCase(Locale.ROOT);
                    String value = entry.getValue().asText();
                    if (FORWARD_HEADERS.contains(name) && !value.isBlank() && value.indexOf('\r') < 0 && value.indexOf('\n') < 0) {
                        headers.put(name, value);
                    }
                }
            }
        } catch (IOException | RuntimeException ignored) {
            // 请求头解析失败时按没有额外请求头处理
        }
        return headers;
    }

    // ---------- 读取视频数据 ----------

    private Media checkMedia(String context, String url, Map<String, String> headers) {
        String lower = url.toLowerCase(Locale.ROOT);
        if (!(lower.startsWith("http://") || lower.startsWith("https://"))) {
            return Media.fail("播放地址不是网页能播放的 HTTP 链接（可能是磁力、网盘或站内标识）。");
        }
        try {
            Fetched first = fetch(context, url, headers, MAX_PLAYLIST_BYTES, -1);
            if (first.status() >= 400) {
                return Media.fail("视频地址返回 HTTP " + first.status() + "，链接可能已过期、需要登录或被站点拒绝。");
            }
            String head = new String(first.body(), 0, Math.min(first.body().length, 16384), StandardCharsets.UTF_8);
            if (head.stripLeading().startsWith("#EXTM3U")) {
                return checkHls(context, url, headers, new String(first.body(), StandardCharsets.UTF_8), first.cors(), 0);
            }
            String type = first.contentType().toLowerCase(Locale.ROOT);
            if (looksLikeVideo(first.body()) || type.startsWith("video/")) {
                return Media.ok("file", first.cors());
            }
            if (type.contains("html") || head.toLowerCase(Locale.ROOT).contains("<html")) {
                return Media.fail("播放地址返回的是网页，不是视频文件。这类线路需要解析接口提取真实地址，当前版本暂不支持。");
            }
            return Media.fail("播放地址返回的内容不是视频" + (type.isEmpty() ? "。" : "（类型：" + type + "）。"));
        } catch (HttpTimeoutException ex) {
            return Media.fail("连接视频服务器超时。");
        } catch (IllegalArgumentException ex) {
            return Media.fail("视频地址格式不正确。");
        } catch (IOException ex) {
            return Media.fail("无法连接视频服务器。");
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            return Media.fail("检测被中断。");
        }
    }

    private Media checkHls(String context, String baseUrl, Map<String, String> headers, String playlist, boolean cors, int depth)
            throws IOException, InterruptedException {
        List<String> lines = playlist.lines().map(String::trim).filter(s -> !s.isEmpty()).toList();
        String variant = null;
        for (int i = 0; i < lines.size(); i++) {
            if (lines.get(i).startsWith("#EXT-X-STREAM-INF")) {
                for (int j = i + 1; j < lines.size(); j++) {
                    if (!lines.get(j).startsWith("#")) {
                        variant = lines.get(j);
                        break;
                    }
                }
                break;
            }
        }
        if (variant != null) {
            if (depth >= 2) {
                return Media.fail("视频清单嵌套层级过深，无法检测。");
            }
            String variantUrl = URI.create(baseUrl).resolve(variant).toString();
            Fetched sub = fetch(context, variantUrl, headers, MAX_PLAYLIST_BYTES, -1);
            if (sub.status() >= 400) {
                return Media.fail("视频清单能读取，但子清单无法下载（HTTP " + sub.status() + "）。");
            }
            String subText = new String(sub.body(), StandardCharsets.UTF_8);
            if (!subText.stripLeading().startsWith("#EXTM3U")) {
                return Media.fail("视频子清单不是有效的 m3u8。");
            }
            return checkHls(context, variantUrl, headers, subText, cors || sub.cors(), depth + 1);
        }

        String segment = null;
        for (String line : lines) {
            if (!line.startsWith("#")) {
                segment = line;
                break;
            }
        }
        if (segment == null) {
            return Media.fail("视频清单里没有视频分片，可能是空清单或已失效。");
        }
        boolean encrypted = playlist.contains("#EXT-X-KEY") && !playlist.contains("METHOD=NONE");
        String segmentUrl = URI.create(baseUrl).resolve(segment).toString();
        Fetched part = fetch(context, segmentUrl, headers, SEGMENT_BYTES, SEGMENT_BYTES - 1);
        if (part.status() >= 400) {
            return Media.fail("视频清单能读取，但视频分片无法下载（HTTP " + part.status() + "）。");
        }
        byte[] body = part.body();
        String type = part.contentType().toLowerCase(Locale.ROOT);
        String head = new String(body, 0, Math.min(body.length, 512), StandardCharsets.UTF_8).stripLeading().toLowerCase(Locale.ROOT);
        if (type.contains("html") || head.startsWith("<!doctype") || head.startsWith("<html")) {
            return Media.fail("视频分片地址返回的是网页，可能需要登录或已被站点拒绝。");
        }
        if (looksLikeVideo(body) || type.startsWith("video/") || (encrypted && body.length >= 16)) {
            return Media.ok("hls", cors || part.cors());
        }
        return Media.fail("视频分片的格式无法识别，浏览器大概率播放不了。");
    }

    private boolean looksLikeVideo(byte[] b) {
        if (b == null || b.length < 12) {
            return false;
        }
        // MP4 / fMP4: ftyp, styp, moof
        String box = new String(b, 4, 4, StandardCharsets.ISO_8859_1);
        if (box.equals("ftyp") || box.equals("styp") || box.equals("moof")) {
            return true;
        }
        // FLV
        if (b[0] == 'F' && b[1] == 'L' && b[2] == 'V') {
            return true;
        }
        // Matroska / WebM
        if ((b[0] & 0xFF) == 0x1A && (b[1] & 0xFF) == 0x45 && (b[2] & 0xFF) == 0xDF && (b[3] & 0xFF) == 0xA3) {
            return true;
        }
        // MPEG-TS：允许前面带少量伪装头，找到相隔 188 字节的同步字节即可
        int limit = Math.min(b.length - 189, 1024);
        for (int off = 0; off <= limit; off++) {
            if (b[off] == 0x47 && b[off + 188] == 0x47) {
                return true;
            }
        }
        return false;
    }

    private Fetched fetch(String context, String url, Map<String, String> headers, int maxBytes, int rangeEnd)
            throws IOException, InterruptedException {
        Map<String,String> local = PlaybackAccess.localProxy(url);
        if (local != null) {
            var media = facade.proxyForProbe(context, local);
            if (media == null) return new Fetched(404, new byte[0], "", false);
            try (InputStream body = media.body()) {
                return new Fetched(media.status(), body.readNBytes(maxBytes), media.contentType(), true);
            }
        }
        HttpRequest.Builder builder = HttpRequest.newBuilder(URI.create(url))
                .timeout(Duration.ofSeconds(8))
                .header("User-Agent", headers.getOrDefault("user-agent", DEFAULT_UA))
                .header("Accept", "*/*")
                .header("Origin", headers.getOrDefault("origin", "http://localhost"));
        for (Map.Entry<String, String> entry : headers.entrySet()) {
            String name = entry.getKey();
            if (!name.equals("user-agent") && !name.equals("origin")) {
                builder.header(name, entry.getValue());
            }
        }
        if (rangeEnd >= 0) {
            builder.header("Range", "bytes=0-" + rangeEnd);
        }
        HttpResponse<InputStream> response = http.send(builder.GET().build(), HttpResponse.BodyHandlers.ofInputStream());
        try (InputStream in = response.body()) {
            ByteArrayOutputStream buffer = new ByteArrayOutputStream(Math.min(maxBytes, 16384));
            byte[] chunk = new byte[8192];
            int read;
            while (buffer.size() < maxBytes && (read = in.read(chunk, 0, Math.min(chunk.length, maxBytes - buffer.size()))) >= 0) {
                buffer.write(chunk, 0, read);
            }
            String contentType = response.headers().firstValue("Content-Type").orElse("");
            boolean cors = response.headers().firstValue("Access-Control-Allow-Origin").isPresent();
            return new Fetched(response.statusCode(), buffer.toByteArray(), contentType, cors);
        }
    }
}
