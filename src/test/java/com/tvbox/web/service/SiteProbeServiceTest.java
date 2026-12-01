package com.tvbox.web.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import com.tvbox.web.model.SiteDefinition;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;

import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class SiteProbeServiceTest {

    private static final ObjectMapper MAPPER = new ObjectMapper();
    private static HttpServer server;
    private static String base;

    @BeforeAll
    static void startServer() throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        base = "http://127.0.0.1:" + server.getAddress().getPort();

        // 正常 HLS：主清单 -> 媒体清单 -> TS 分片
        serve("/ok/master.m3u8", 200, "application/vnd.apple.mpegurl",
                "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000\nmedia.m3u8\n".getBytes(StandardCharsets.UTF_8));
        serve("/ok/media.m3u8", 200, "application/vnd.apple.mpegurl",
                "#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6,\nseg0.ts\n#EXT-X-ENDLIST\n".getBytes(StandardCharsets.UTF_8));
        serve("/ok/seg0.ts", 200, "video/mp2t", transportStream());

        // 清单能读，但分片 404
        serve("/gone/media.m3u8", 200, "application/vnd.apple.mpegurl",
                "#EXTM3U\n#EXTINF:6,\nmissing.ts\n#EXT-X-ENDLIST\n".getBytes(StandardCharsets.UTF_8));

        // 播放地址其实是网页
        serve("/page.html", 200, "text/html; charset=utf-8", "<!doctype html><html><body>解析页</body></html>".getBytes(StandardCharsets.UTF_8));

        // 直链 mp4
        byte[] mp4 = new byte[2048];
        System.arraycopy("ftypisom".getBytes(StandardCharsets.ISO_8859_1), 0, mp4, 4, 8);
        serve("/movie.mp4", 200, "video/mp4", mp4);

        server.start();
    }

    @AfterAll
    static void stopServer() {
        server.stop(0);
    }

    private static void serve(String path, int status, String type, byte[] body) {
        server.createContext(path, exchange -> {
            exchange.getResponseHeaders().add("Content-Type", type);
            exchange.getResponseHeaders().add("Access-Control-Allow-Origin", "*");
            exchange.sendResponseHeaders(status, body.length);
            exchange.getResponseBody().write(body);
            exchange.close();
        });
    }

    private static byte[] transportStream() {
        byte[] ts = new byte[188 * 60];
        for (int i = 0; i < ts.length; i += 188) {
            ts[i] = 0x47;
        }
        return ts;
    }

    private static SiteProbeService serviceFor(String playJson, String searchJson) throws Exception {
        TvboxFacadeService facade = mock(TvboxFacadeService.class);
        SiteDefinition site = new SiteDefinition();
        site.setUid("s1");
        site.setKey("k1");
        site.setName("测试站");
        when(facade.getSite(any(), eq("s1"))).thenReturn(site);
        when(facade.search(any(), eq("s1"), eq("仙逆"), eq(false))).thenReturn(MAPPER.readTree(searchJson));
        when(facade.detail(any(), eq("s1"), eq("1"))).thenReturn(MAPPER.readTree(
                "{\"list\":[{\"vod_id\":\"1\",\"vod_name\":\"仙逆\",\"vod_play_from\":\"线路一\",\"vod_play_url\":\"第1集$ep1#第2集$ep2\"}]}"));
        when(facade.play(any(), eq("s1"), eq("线路一"), eq("ep1"))).thenReturn(MAPPER.readTree(playJson));
        return new SiteProbeService(facade, MAPPER);
    }

    private static final String ONE_HIT = "{\"list\":[{\"vod_id\":\"1\",\"vod_name\":\"仙逆\"}]}";

    @Test
    void hlsWithMasterAndSegmentIsPlayable() throws Exception {
        JsonNode result = serviceFor("{\"parse\":0,\"url\":\"" + base + "/ok/master.m3u8\"}", ONE_HIT).probe(null, "s1", "仙逆");
        assertEquals("playable", result.get("status").asText());
        assertEquals("hls", result.get("media").get("type").asText());
        assertTrue(result.get("media").get("cors").asBoolean());
        assertEquals("线路一", result.get("flag").asText());
    }

    @Test
    void htmlPlayUrlIsExplained() throws Exception {
        JsonNode result = serviceFor("{\"parse\":0,\"url\":\"" + base + "/page.html\"}", ONE_HIT).probe(null, "s1", "仙逆");
        assertEquals("no_stream", result.get("status").asText());
        assertTrue(result.get("reason").asText().contains("网页"));
    }

    @Test
    void missingSegmentIsReported() throws Exception {
        JsonNode result = serviceFor("{\"parse\":0,\"url\":\"" + base + "/gone/media.m3u8\"}", ONE_HIT).probe(null, "s1", "仙逆");
        assertEquals("no_stream", result.get("status").asText());
        assertTrue(result.get("reason").asText().contains("分片"));
        assertTrue(result.get("reason").asText().contains("404"));
    }

    @Test
    void directMp4IsPlayable() throws Exception {
        JsonNode result = serviceFor("{\"parse\":0,\"url\":\"" + base + "/movie.mp4\"}", ONE_HIT).probe(null, "s1", "仙逆");
        assertEquals("playable", result.get("status").asText());
        assertEquals("file", result.get("media").get("type").asText());
    }

    @Test
    void parseModeJoinsPlayUrlAndRawUrl() throws Exception {
        // parse=1 且原地址是网页：和前端一样直接用原地址，结果是网页，应判为无法播放
        String play = "{\"parse\":1,\"playUrl\":\"" + base + "/jx?url=\",\"url\":\"" + base + "/page.html\"}";
        JsonNode result = serviceFor(play, ONE_HIT).probe(null, "s1", "仙逆");
        assertEquals("no_stream", result.get("status").asText());
    }

    @Test
    void noSearchResultIsNotAnError() throws Exception {
        JsonNode result = serviceFor("{}", "{\"list\":[]}").probe(null, "s1", "仙逆");
        assertEquals("no_result", result.get("status").asText());
        assertEquals("search", result.get("stage").asText());
    }

    @Test
    void searchFailureIsTranslated() throws Exception {
        TvboxFacadeService facade = mock(TvboxFacadeService.class);
        SiteDefinition site = new SiteDefinition();
        site.setUid("s1");
        site.setKey("k1");
        site.setName("测试站");
        when(facade.getSite(any(), eq("s1"))).thenReturn(site);
        when(facade.search(any(), eq("s1"), eq("仙逆"), eq(false))).thenThrow(new IllegalStateException("Spider 调用超时(25s): x / search"));
        JsonNode result = new SiteProbeService(facade, MAPPER).probe(null, "s1", "仙逆");
        assertEquals("error", result.get("status").asText());
        assertEquals("UPSTREAM_TIMEOUT", result.get("code").asText());
        assertTrue(result.get("reason").asText().contains("超时"));
    }

    @Test
    void fallsBackToSecondKeyword() throws Exception {
        TvboxFacadeService facade = mock(TvboxFacadeService.class);
        SiteDefinition site = new SiteDefinition();
        site.setUid("s1");
        site.setKey("k1");
        when(facade.getSite(any(), eq("s1"))).thenReturn(site);
        when(facade.search(any(), eq("s1"), eq("仙逆"), eq(false))).thenReturn(MAPPER.readTree("{\"list\":[]}"));
        when(facade.search(any(), eq("s1"), eq("庆余年"), eq(false))).thenReturn(MAPPER.readTree(
                "{\"list\":[{\"vod_id\":\"1\",\"vod_name\":\"庆余年\"}]}"));
        when(facade.detail(any(), eq("s1"), eq("1"))).thenReturn(MAPPER.readTree(
                "{\"list\":[{\"vod_id\":\"1\",\"vod_name\":\"庆余年\",\"vod_play_from\":\"a\",\"vod_play_url\":\"1$x\"}]}"));
        when(facade.play(any(), eq("s1"), eq("a"), eq("x"))).thenReturn(MAPPER.readTree("{\"parse\":0,\"url\":\"" + base + "/movie.mp4\"}"));
        JsonNode result = new SiteProbeService(facade, MAPPER).probe(null, "s1", "仙逆,庆余年");
        assertEquals("playable", result.get("status").asText());
        assertEquals("庆余年", result.get("keyword").asText());
    }
}
