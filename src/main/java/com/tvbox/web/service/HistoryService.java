package com.tvbox.web.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import java.io.IOException;
import java.nio.file.*;
import java.util.*;

/** Histories are scoped to the authenticated account, independent of the current package and device. */
@Service
public class HistoryService {
    public record History(List<ObjectNode> watchHistory, List<String> searchHistory) {}
    private final Path directory;
    public HistoryService(@Value("${PLAYHUB_DATA_DIR:./data}") String dataDirectory) {
        directory = Path.of(dataDirectory).toAbsolutePath().normalize().resolve("history");
    }
    private Path file(String accountId) {
        return directory.resolve(UUID.fromString(accountId) + ".json");
    }
    public synchronized History get(String accountId) throws IOException {
        Path f = file(accountId);
        if (Files.notExists(f)) return new History(new ArrayList<>(), new ArrayList<>());
        return AccountFiles.JSON.readValue(f.toFile(), History.class);
    }
    public synchronized void watch(String accountId, ObjectNode input) throws IOException {
        if (input == null) throw AccountProblem.bad("缺少观看记录。");
        ObjectNode record = input.deepCopy();
        record.remove(List.of("detail", "userId", "username", "role"));
        if (AccountFiles.JSON.writeValueAsBytes(record).length > 64_000) throw AccountProblem.bad("观看记录过大。");
        if (video(record).isBlank() || source(record).isBlank() || packageId(record).isBlank()) {
            throw AccountProblem.bad("观看记录需要影片、站点和数据源标识。");
        }
        JsonNode time = record.get("currentTime");
        if (time != null && (!time.isNumber() || !Double.isFinite(time.asDouble()) || time.asDouble() < 0)) {
            throw AccountProblem.bad("播放进度无效。");
        }
        record.put("timestamp", System.currentTimeMillis());
        History history = get(accountId);
        List<ObjectNode> items = history.watchHistory();
        items.removeIf(old -> sameRecord(old, record));
        items.add(0, record);
        if (items.size() > 120) items.subList(120, items.size()).clear();
        AccountFiles.save(file(accountId), history);
    }
    private boolean sameRecord(ObjectNode a, ObjectNode b) {
        if (!packageId(a).equals(packageId(b))) return false;
        return video(a).equals(video(b)) && source(a).equals(source(b));
    }
    private static String video(ObjectNode n) { return n.path("vodId").asText(n.path("id").asText("")); }
    private static String source(ObjectNode n) { return n.path("sourceUid").asText(n.path("sourceKey").asText("")); }
    private static String packageId(ObjectNode n) { return n.path("packageId").asText(""); }
    public synchronized void deleteWatch(String accountId, String id, String sourceKey, String packageId) throws IOException {
        History history = get(accountId);
        history.watchHistory().removeIf(item -> (id == null || id.equals(video(item)))
                && (sourceKey == null || sourceKey.equals(source(item)))
                && (packageId == null || packageId.equals(packageId(item))));
        AccountFiles.save(file(accountId), history);
    }
    public synchronized void search(String accountId, String keyword) throws IOException {
        String word = keyword == null ? "" : keyword.strip();
        if (word.isEmpty() || word.length() > 256) throw AccountProblem.bad("关键词需为 1 至 256 个字符。");
        History history = get(accountId);
        List<String> words = history.searchHistory();
        words.remove(word);
        words.add(0, word);
        if (words.size() > 20) words.subList(20, words.size()).clear();
        AccountFiles.save(file(accountId), history);
    }
    public synchronized void deleteSearch(String accountId, String keyword) throws IOException {
        History history = get(accountId);
        if (keyword == null) history.searchHistory().clear();
        else history.searchHistory().remove(keyword.strip());
        AccountFiles.save(file(accountId), history);
    }
}
