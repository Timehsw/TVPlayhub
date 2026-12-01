package com.tvbox.web.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.tvbox.web.model.ConfigPayload;
import com.tvbox.web.model.SiteDefinition;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.net.URI;
import java.nio.file.*;
import java.util.*;

/** Immutable published manifest. Network validation runs outside the writer lock. */
@Service
public class SourceCatalog {
    public record Source(String id, String name, String url, boolean builtin, String revision,
                         ConfigPayload payload, Map<String, JsonNode> results) {
        Source validated(ConfigPayload config) {
            return new Source(id,name,url,builtin,uuid(),config,Map.of());
        }
    }
    private record State(int version, String activeId, Map<String,Source> sources, ObjectNode settings) {}
    private final ConfigService configs;
    private final ObjectMapper mapper;
    private final Path file;
    private volatile State state;
    private static final int LIMIT = 128;
    private static final Set<String> STRING_FIELDS = Set.of("currentSiteKey","aiUrl","aiModel","aiKey","liveSourceUrl","liveEpgUrl");

    public SourceCatalog(ConfigService configs, ObjectMapper mapper, @Value("${PLAYHUB_DATA_DIR:./data}") String directory) throws IOException {
        this.configs = configs;
        this.mapper = mapper;
        this.file = Path.of(directory).toAbsolutePath().resolve("catalog.json");
        Files.createDirectories(file.getParent());
        if (Files.exists(file)) {
            state = mapper.readValue(file.toFile(), State.class);
            if (state.version != 1 || !state.sources.containsKey(state.activeId) || state.settings == null) throw new IOException("数据源目录损坏");
        } else {
            commit(new State(1,"dongli",builtins(),defaults()));
        }
    }
    private static String uuid() { return UUID.randomUUID().toString(); }
    private Map<String,Source> builtins() {
        var sources = new LinkedHashMap<String,Source>();
        sources.put("dongli",new Source("dongli","东篱","https://16151.kstore.space",true,uuid(),null,Map.of()));
        sources.put("feimao",new Source("feimao","肥猫","http://xn--z7x900a.net/tv",true,uuid(),null,Map.of()));
        return sources;
    }
    private ObjectNode defaults() {
        var node = mapper.createObjectNode().put("searchScope","all").put("aiEnabled",false);
        STRING_FIELDS.forEach(key -> node.put(key,""));
        return node;
    }
    private void commit(State next) {
        Path tmp = null;
        try {
            tmp = Files.createTempFile(file.getParent(),".catalog-",".tmp");
            mapper.writeValue(tmp.toFile(),next);
            if (Files.size(tmp) > 40_000_000L) throw bad("数据源目录容量已满，请清理未使用的数据源");
            Files.move(tmp,file,StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);
            state = next;
        } catch (IOException e) {
            throw new IllegalStateException("无法写入数据源目录",e);
        } finally {
            if (tmp != null) try { Files.deleteIfExists(tmp); } catch (IOException ignored) {}
        }
    }
    private void publish(Source source,String activeId) {
        var next = new LinkedHashMap<>(state.sources);
        next.put(source.id,source);
        var settings = state.settings;
        if (!state.activeId.equals(activeId)) settings = settings.deepCopy().put("searchScope","all").put("currentSiteKey","");
        commit(new State(1,activeId,next,settings));
    }
    private static CatalogException bad(String message) { return new CatalogException(400,"INVALID_CATALOG",message); }
    private static CatalogException conflict(String message) { return new CatalogException(409,"SOURCE_CONFLICT",message); }
    private static Source require(State s,String id) {
        Source src = s.sources.get(id);
        if (src == null) throw new CatalogException(404,"SOURCE_NOT_FOUND","未找到数据源");
        return src;
    }
    private static String text(String value,String label,int max) {
        if (value == null || value.isBlank() || value.strip().length() > max) throw bad(label + "为空或过长");
        return value.strip();
    }
    private static String url(String raw) {
        String value = text(raw,"配置地址",4096);
        String[] parts = value.split(";pk;",2);
        try {
            URI addr = URI.create(ConfigService.toAsciiUrl(parts[0]));
            if (addr.getHost() == null || !("http".equalsIgnoreCase(addr.getScheme()) || "https".equalsIgnoreCase(addr.getScheme())) || addr.getUserInfo() != null || addr.getFragment() != null) throw new IllegalArgumentException();
            return addr.toASCIIString() + (parts.length == 2 ? ";pk;" + parts[1] : "");
        } catch (IllegalArgumentException ex) { throw bad("请输入有效的 HTTP 或 HTTPS 配置地址"); }
    }
    private static void unique(Collection<Source> sources,String id,String address) {
        String target = address.split(";pk;",2)[0].replaceFirst("/+$","");
        for (Source other : sources) {
            if (!other.id.equals(id) && URI.create(other.url.split(";pk;",2)[0].replaceFirst("/+$","")).equals(URI.create(target))) throw conflict("该地址已属于数据源「" + other.name + "」");
        }
    }
    public Map<String,Object> list() {
        State snapshot = state;
        return Map.of("activeId",snapshot.activeId,"sources",snapshot.sources.values().stream().map(s -> Map.of("id",s.id,"name",s.name,"url",s.url,"builtin",s.builtin,"active",s.id.equals(snapshot.activeId),"siteCount",s.payload == null ? 0 : s.payload.getSites().size())).toList());
    }
    public int validate(String id,String raw) {
        String address = url(raw);
        unique(state.sources.values(),id,address);
        return configs.fetchConfig(address).getSites().size();
    }
    public Map<String,Object> save(String id,String rawName,String rawUrl) {
        State start = state;
        Source original = id == null ? null : require(start,id);
        if (original != null && original.builtin) throw conflict("内置数据源不能编辑");
        String address = url(rawUrl), name = text(rawName,"名称",100);
        unique(start.sources.values(),id,address);
        boolean changed = original == null || !original.url.equals(address);
        if (changed && original != null && id.equals(start.activeId)) throw conflict("请先切换到其他源，再修改当前源地址");
        ConfigPayload payload = changed ? configs.fetchConfig(address) : original.payload;
        synchronized (this) {
            if (original != null && require(state,id) != original) throw conflict("该数据源已更新，请刷新");
            if (original == null && state.sources.size() >= LIMIT) throw bad("数据源数量已达上限");
            if (original != null && changed && id.equals(state.activeId)) throw conflict("请先切换到其他源");
            unique(state.sources.values(),id,address);
            Source next = new Source(id == null ? uuid() : id,name,address,false,changed ? uuid() : original.revision,payload,changed ? Map.of() : original.results);
            publish(next,state.activeId);
            return list();
        }
    }
    public synchronized Map<String,Object> remove(String id) {
        Source s = require(state,id);
        if (s.builtin || id.equals(state.activeId)) throw conflict("内置源或全站使用中的源不能删除");
        var next = new LinkedHashMap<>(state.sources);
        next.remove(id);
        commit(new State(1,state.activeId,next,state.settings));
        return list();
    }
    public Map<String,Object> activate(String id) {
        Source before = require(state,id);
        ConfigPayload payload = configs.fetchConfig(before.url);
        synchronized (this) {
            Source latest = require(state,id);
            if (!latest.revision.equals(before.revision)) throw conflict("验证期间数据源已变更，请重试");
            boolean same = latest.payload != null && mapper.valueToTree(latest.payload).equals(mapper.valueToTree(payload));
            publish(same ? latest : latest.validated(payload),id);
            return list();
        }
    }
    private final Object bootstrapLock = new Object();
    private Source loaded(String id) {
        Source source = require(state,id);
        if (source.payload != null) return source;
        synchronized (bootstrapLock) {
            source = require(state,id);
            if (source.payload != null) return source;
            ConfigPayload payload = configs.fetchConfig(source.url);
            synchronized (this) {
                var latest = require(state,id);
                if (!latest.revision.equals(source.revision)) throw conflict("数据源已变更，请刷新");
                var next = latest.validated(payload);
                publish(next,state.activeId);
                return next;
            }
        }
    }
    private static void checkActive(String expected,String active) {
        if (expected != null && !expected.equals(active)) throw new CatalogException(409,"SOURCE_CHANGED","全站片源已变更，请使用当前源重新搜索");
    }
    public String searchContext(String expected, String session, String key) {
        String context = currentContext(expected, session);
        State snapshot = state;
        if ("current".equals(snapshot.settings.path("searchScope").asText())) {
            String selected = snapshot.settings.path("currentSiteKey").asText();
            var site = configs.getSite(context, key).orElseThrow(() -> bad("未找到站点"));
            if (!selected.equals(site.getUid()) && !selected.equals(site.getKey())) throw new CatalogException(403,"SEARCH_SCOPE","该站点不在当前搜索范围内");
        }
        return context;
    }
    public String currentContext(String expected,String session) {
        String id = state.activeId;
        checkActive(expected,id);
        Source source = loaded(id);
        checkActive(id,state.activeId);
        return bind(source,"viewer:" + session);
    }
    public String bind(Source source,String namespace) { return configs.bind(source.revision,namespace,source.url,source.payload); }
    public String activeId() { return state.activeId; }
    public Source sourceForProbe(String id) { return loaded(id); }
    public synchronized void rememberProbe(Source tested,JsonNode result) {
        Source current = require(state,tested.id);
        if (!current.revision.equals(tested.revision)) throw conflict("测试期间配置已变更，结果未保存");
        String key = result.path("key").asText("");
        if (key.isBlank()) key = result.path("uid").asText();
        var results = new LinkedHashMap<>(current.results);
        results.put(key,result);
        publish(new Source(current.id,current.name,current.url,current.builtin,current.revision,current.payload,results),state.activeId);
    }
    public Map<String,Object> sites(String id) {
        Source s = loaded(id);
        return Map.of("sites",s.payload.getSites(),"results",s.results);
    }
    public Map<String,Object> current() {
        Source s = loaded(state.activeId);
        State snapshot = state;
        checkActive(s.id,snapshot.activeId);
        var settings = snapshot.settings.deepCopy().retain("searchScope","currentSiteKey","aiEnabled");
        var sites = s.payload.getSites().stream().map(site -> mapper.valueToTree(site)).map(node -> ((ObjectNode)node).retain("uid","key","name","type","searchable","quickSearch","filterable")).toList();
        var results = mapper.createObjectNode();
        s.results.forEach((key, result) -> results.set(key,((ObjectNode)result.deepCopy()).retain("uid","key","status","checkedAt")));
        return Map.of("id",s.id,"name",s.name,"sites",sites,"results",results,"settings",settings);
    }
    public ObjectNode settings() {
        var settings = state.settings.deepCopy();
        settings.put("aiKeyConfigured",!settings.path("aiKey").asText("").isBlank());
        settings.remove("aiKey");
        return settings;
    }
    ObjectNode aiSettings() { return state.settings.deepCopy().retain("aiEnabled","aiKey","aiUrl","aiModel"); }
    private ObjectNode mergeSettings(ObjectNode base,JsonNode input) {
        if (input == null || !input.isObject()) throw bad("设置格式无效");
        var next = base.deepCopy();
        for (String key : STRING_FIELDS) if (input.has(key)) {
            if (!input.get(key).isTextual() || input.get(key).textValue().length() > 4096) throw bad("设置项格式无效：" + key);
            next.put(key,input.get(key).textValue().strip());
        }
        if (!next.path("aiUrl").equals(base.path("aiUrl")) && !input.has("aiKey")) next.put("aiKey","");
        if (input.has("aiEnabled")) {
            if (!input.get("aiEnabled").isBoolean()) throw bad("AI 开关格式无效");
            next.put("aiEnabled",input.get("aiEnabled").asBoolean());
        }
        if (input.has("searchScope")) {
            String scope = input.get("searchScope").asText();
            if (!Set.of("all","current").contains(scope)) throw bad("搜索范围无效");
            next.put("searchScope",scope);
        }
        return next;
    }
    public synchronized ObjectNode updateSettings(ObjectNode input) {
        var settings = mergeSettings(state.settings,input);
        verifyScope(settings,require(state,state.activeId));
        commit(new State(1,state.activeId,state.sources,settings));
        return settings();
    }
    private void verifyScope(ObjectNode settings,Source source) {
        if ("current".equals(settings.path("searchScope").asText())) {
            String key = settings.path("currentSiteKey").asText();
            if (key.isBlank() || source.payload == null || source.payload.getSites().stream().noneMatch(s -> key.equals(s.getKey()) || key.equals(s.getUid()))) throw bad("请在当前数据源中指定搜索站点");
        }
    }
    public Map<String,Object> backup() {
        State snapshot = state;
        var settings = snapshot.settings.deepCopy();
        settings.remove("aiKey");
        return Map.of("version",1,"activeId",snapshot.activeId,"settings",settings,"sources",snapshot.sources.values().stream().map(s -> Map.of("id",s.id,"name",s.name,"url",s.url,"builtin",s.builtin)).toList());
    }
    public void restore(ObjectNode backup) {
        State start = state;
        if (backup.path("version").asInt() != 1 || !backup.path("sources").isArray() || backup.path("sources").size() > LIMIT || !backup.path("settings").isObject()) throw bad("备份版本或内容无效");
        var next = builtins();
        var seen = new HashSet<String>();
        var builtInIds = Set.copyOf(next.keySet());
        for (JsonNode row : backup.get("sources")) {
            String id = row.path("id").asText("");
            if (!id.matches("[a-zA-Z0-9_-]{1,64}") || !seen.add(id)) throw bad("备份的数据源标识无效或重复");
            String address = url(row.path("url").asText());
            if (builtInIds.contains(id) && !next.get(id).url.equals(address)) throw bad("备份修改了内置源地址");
            unique(next.values(),id,address);
            String name = builtInIds.contains(id) ? next.get(id).name : text(row.path("name").asText(),"名称",100);
            Source existing = start.sources.get(id);
            boolean unchanged = existing != null && existing.url.equals(address);
            next.put(id,new Source(id,name,address,builtInIds.contains(id),unchanged ? existing.revision : uuid(),unchanged ? existing.payload : null,unchanged ? existing.results : Map.of()));
        }
        String activeId = backup.path("activeId").asText("");
        Source active = next.get(activeId);
        if (active == null) throw bad("备份中未找到全站使用的数据源");
        if (active.payload == null || !start.activeId.equals(activeId)) {
            var payload = configs.fetchConfig(active.url);
            next.put(activeId,active.validated(payload));
        }
        var input = ((ObjectNode)backup.get("settings")).deepCopy();
        input.remove("aiKey");
        var settings = mergeSettings(defaults(),input);
        if (settings.path("aiUrl").equals(start.settings.path("aiUrl"))) settings.set("aiKey",start.settings.path("aiKey"));
        verifyScope(settings,next.get(activeId));
        synchronized (this) {
            if (state != start) throw conflict("恢复期间全站设置或站测结果发生变化，请重试");
            commit(new State(1,activeId,next,settings));
        }
    }
}
