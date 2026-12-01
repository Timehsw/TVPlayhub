package com.tvbox.web.service;

import com.fasterxml.jackson.databind.JsonNode;
import jakarta.servlet.http.HttpSession;
import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.*;

/** Only a play URL from a catalog episode can authorize this session's exact local proxy request. */
public final class PlaybackAccess {
    private static final String ATTRIBUTE = PlaybackAccess.class.getName();
    private record Episode(String context,String site,String flag,String id) {}
    private record Grant(String context,long expires) {}
    private final Map<Episode,Boolean> episodes = new LinkedHashMap<>();
    private final Map<Map<String,String>,Grant> permits = new LinkedHashMap<>();
    private PlaybackAccess() {}
    public static PlaybackAccess of(HttpSession session) {
        synchronized(session) {
            var value = (PlaybackAccess) session.getAttribute(ATTRIBUTE);
            if (value == null) { value=new PlaybackAccess(); session.setAttribute(ATTRIBUTE,value); }
            return value;
        }
    }
    private static <K,V> void store(Map<K,V> map,K key,V value,int limit) {
        map.put(key,value);
        if (map.size() > limit) map.remove(map.keySet().iterator().next());
    }
    public synchronized void detail(String context,String site,JsonNode detail) {
        if (detail.hasNonNull("vod_play_url")) {
            String[] flags = detail.path("vod_play_from").asText().split("\\$\\$\\$");
            String[] lines = detail.path("vod_play_url").asText().split("\\$\\$\\$");
            for(int n=0;n<Math.min(lines.length,flags.length);n++) for(String episode: lines[n].split("#")) {
                String id = episode.substring(episode.indexOf('$')+1).trim();
                if (!id.isBlank() && id.length() < 8192) {
                    store(episodes, new Episode(context, site, flags[n].trim(), id), true, 4096);
                    String normalized = TvboxFacadeService.sanitizePlayableUrl(id);
                    if (!id.equals(normalized)) store(episodes, new Episode(context, site, flags[n].trim(), normalized), true, 4096);
                }
            }
        } else if(detail.isContainerNode()) for (JsonNode child:detail) if(child.isContainerNode()) detail(context,site,child);
    }
    public synchronized void requireEpisode(String context, String site, String flag, String id) {
        if (!episodes.containsKey(new Episode(context, site, flag, id))) {
            throw new CatalogException(403, "EPISODE_FORBIDDEN", "请打开影片详情并重新选集");
        }
    }
    public synchronized void play(String context,String site,String flag,String id,JsonNode result) {
        if (!episodes.containsKey(new Episode(context,site,flag,id))) return;
        Map<String,String> params = localProxy(result.path("url").asText());
        if (params != null) store(permits,params,new Grant(context,System.currentTimeMillis()+86_400_000L),256);
    }
    public synchronized String proxyContext(Map<String,String> params) {
        Grant grant = permits.get(params);
        if (grant == null || grant.expires < System.currentTimeMillis()) throw new CatalogException(403,"MEDIA_FORBIDDEN","当前会话没有该播放地址，请重新打开影片");
        return grant.context;
    }
    public static String publicPlaylist(String body) {
        // Map plugin-generated loopback proxy links back to this application's public origin.
        return body.replaceAll("(?i)https?://(?:localhost|127\\.0\\.0\\.1|\\[::1\\])(?::[0-9]+)?/proxy\\?", "/proxy?");
    }
    /** Extend a grant only with exact local URLs published by its authorized upstream playlist. */
    public synchronized void playlist(String context, String playlist) {
        var attributes = java.util.regex.Pattern.compile("\\bURI=\"([^\"]+)\"");
        playlist.lines().map(String::trim).forEach(line -> {
            if (line.startsWith("#")) {
                var matcher = attributes.matcher(line);
                while (matcher.find()) allowChild(context, matcher.group(1));
            } else if (!line.isEmpty()) {
                allowChild(context, line);
            }
        });
    }
    private void allowChild(String context, String url) {
        if (url.startsWith("?")) url = "/proxy" + url;
        Map<String,String> params = localProxy(url);
        if (params != null) store(permits, params, new Grant(context,System.currentTimeMillis()+86_400_000L),4096);
    }
    static Map<String,String> localProxy(String url) {
        try {
            URI uri = URI.create(url);
            if (!"/proxy".equals(uri.getPath()) || (uri.getHost()!=null && !Set.of("localhost","127.0.0.1","[::1]").contains(uri.getHost()))) return null;
            var params = new HashMap<String,String>();
            if (uri.getRawQuery()==null) return null;
            for (String pair: uri.getRawQuery().split("&")) {
                String[] value = pair.split("=",2);
                String key = URLDecoder.decode(value[0],StandardCharsets.UTF_8);
                if (params.putIfAbsent(key,value.length==2?URLDecoder.decode(value[1],StandardCharsets.UTF_8):"") != null) return null;
            }
            return Map.copyOf(params);
        } catch(IllegalArgumentException ex) { return null; }
    }
}
