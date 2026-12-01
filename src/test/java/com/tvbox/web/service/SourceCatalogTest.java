package com.tvbox.web.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.mock.web.MockHttpSession;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;
import static org.junit.jupiter.api.Assertions.*;

class SourceCatalogTest {
    @TempDir Path dir;
    private final ObjectMapper mapper = new ObjectMapper();
    private final ConfigService configs = new ConfigService(mapper,null);
    private final AtomicBoolean online = new AtomicBoolean(true);
    private HttpServer server;
    private String base;
    @BeforeEach void start() throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        server.createContext("/", exchange -> {
            String site = exchange.getRequestURI().getPath().substring(1);
            byte[] bytes = ("{\"sites\":[{\"name\":\""+site+"\",\"key\":\"same\",\"api\":\"example\"}]}").getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(online.get()?200:404,bytes.length);
            exchange.getResponseBody().write(bytes);
            exchange.close();
        });
        server.start();
        base = "http://127.0.0.1:" + server.getAddress().getPort() + "/";
    }
    @AfterEach void stop() { server.stop(0); }
    private String add(SourceCatalog catalog,String name) {
        var rows = mapper.valueToTree(catalog.save(null,name,base+name)).path("sources");
        return rows.findParents("name").stream().filter(n->name.equals(n.path("name").asText())).findFirst().orElseThrow().path("id").asText();
    }
    @Test void contextsRollbackAndPersistence() throws Exception {
        SourceCatalog catalog = new SourceCatalog(configs,mapper,dir.toString());
        String a = add(catalog,"A");
        catalog.activate(a);
        String viewer = catalog.currentContext(a,"viewer");
        String b = add(catalog,"B");
        var other = catalog.sourceForProbe(b);
        String probe = catalog.bind(other,"probe");
        assertEquals("B",configs.getSite(probe,"s0").orElseThrow().getName());
        assertEquals("A",configs.getSite(viewer,"s0").orElseThrow().getName());
        catalog.rememberProbe(other, mapper.createObjectNode().put("key","same").put("status","playable").put("checkedAt",1));
        assertTrue(mapper.valueToTree(catalog.current()).path("results").isEmpty());
        online.set(false);
        assertThrows(IllegalStateException.class,()->catalog.activate(b));
        assertEquals(a,catalog.activeId());
        online.set(true);
        catalog.activate(b);
        assertEquals("SOURCE_CHANGED", assertThrows(CatalogException.class,()->catalog.currentContext(a,"viewer")).code);
        assertEquals("A",configs.getSite(viewer,"s0").orElseThrow().getName());
        online.set(false);
        var restarted = new SourceCatalog(configs,mapper,dir.toString());
        var result = mapper.valueToTree(restarted.current());
        assertEquals(b,result.path("id").asText());
        assertEquals("playable",result.path("results").path("same").path("status").asText());
        assertFalse(result.path("sites").get(0).has("api"));
    }
    @Test void backupMaskAndAtomicRestore() throws Exception {
        var catalog = new SourceCatalog(configs,mapper,dir.toString());
        var id = add(catalog,"A");
        catalog.activate(id);
        catalog.updateSettings(mapper.createObjectNode().put("aiUrl","https://a.example").put("aiKey","secret").put("aiEnabled",true));
        var backup = (com.fasterxml.jackson.databind.node.ObjectNode)mapper.valueToTree(catalog.backup());
        assertFalse(backup.toString().contains("secret"));
        assertTrue(catalog.settings().get("aiKeyConfigured").asBoolean());
        catalog.restore(backup);
        assertTrue(catalog.settings().get("aiKeyConfigured").asBoolean());
        assertThrows(CatalogException.class,()->catalog.restore(backup.deepCopy().put("activeId","missing")));
        assertEquals(id,catalog.activeId());
        ((com.fasterxml.jackson.databind.node.ObjectNode) backup.get("settings")).put("aiUrl","https://b.example");
        catalog.restore(backup);
        assertFalse(catalog.settings().get("aiKeyConfigured").asBoolean());
    }
    @Test void proxyGrantBoundToViewAndSession() throws Exception {
        var session = new MockHttpSession();
        var grants = PlaybackAccess.of(session);
        var play = mapper.readTree("{\"url\":\"http://127.0.0.1:18080/proxy?k=original\"}");
        var target = Map.of("k","original");
        assertThrows(CatalogException.class, () -> grants.requireEpisode("ctx","s0","line","ep"));
        grants.play("ctx","s0","line","ep",play);
        assertThrows(CatalogException.class,()->grants.proxyContext(target));
        grants.detail("ctx","s0",mapper.readTree("{\"list\":[{\"vod_play_from\":\"line\",\"vod_play_url\":\"first$ep\"}]}"));
        grants.play("ctx","s0","line","ep",play);
        assertEquals("ctx",grants.proxyContext(target));
        String list = PlaybackAccess.publicPlaylist("#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI=\"http://localhost:18080/proxy?k=hls-key\"\n/proxy?k=seg\n");
        grants.playlist("ctx", list);
        assertEquals("ctx", grants.proxyContext(Map.of("k","hls-key")));
        assertEquals("ctx", grants.proxyContext(Map.of("k","seg")));
        assertThrows(CatalogException.class,()->grants.proxyContext(Map.of("k","other")));
        assertThrows(CatalogException.class,()->PlaybackAccess.of(new MockHttpSession()).proxyContext(target));
    }
}
