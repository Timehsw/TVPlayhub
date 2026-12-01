package com.tvbox.web.controller;

import com.tvbox.web.service.JarSpiderService;
import jakarta.servlet.http.HttpSession;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.StreamingResponseBody;

import java.io.InputStream;
import java.util.Map;

@RestController
public class ProxyController {

    private final JarSpiderService jarSpiderService;

    public ProxyController(JarSpiderService jarSpiderService) {
        this.jarSpiderService = jarSpiderService;
    }

    @GetMapping("/proxy")
    public ResponseEntity<StreamingResponseBody> proxy(HttpSession session,
                                                       @RequestParam Map<String, String> params) {
        var grants = com.tvbox.web.service.PlaybackAccess.of(session);
        String context = grants.proxyContext(params);
        JarSpiderService.ProxyResponse response = jarSpiderService.proxy(context, params);
        if (response == null) {
            return ResponseEntity.notFound().build();
        }

        StreamingResponseBody body = outputStream -> {
            try (InputStream inputStream = response.body()) {
                if (inputStream != null) {
                    byte[] prefix = inputStream.readNBytes(7);
                    if (java.util.Arrays.equals(prefix, "#EXTM3U".getBytes(java.nio.charset.StandardCharsets.US_ASCII))) {
                        final int limit = 2 * 1024 * 1024;
                        byte[] rest = inputStream.readNBytes(limit + 1);
                        if (rest.length > limit) throw new java.io.IOException("播放清单过大");
                        String playlist = com.tvbox.web.service.PlaybackAccess.publicPlaylist("#EXTM3U" + new String(rest, java.nio.charset.StandardCharsets.UTF_8));
                        grants.playlist(context, playlist);
                        outputStream.write(playlist.getBytes(java.nio.charset.StandardCharsets.UTF_8));
                    } else {
                        outputStream.write(prefix);
                        inputStream.transferTo(outputStream);
                    }
                }
            }
        };

        HttpHeaders headers = new HttpHeaders();
        headers.add(HttpHeaders.CONTENT_TYPE, response.contentType());
        headers.set("X-Content-Type-Options", "nosniff");
        headers.set("Content-Security-Policy", "default-src 'none'; sandbox");
        headers.setCacheControl("private, no-store");
        return ResponseEntity.status(response.status())
                .headers(headers)
                .body(body);
    }
}
