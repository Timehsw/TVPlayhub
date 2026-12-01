package com.tvbox.web.service;

import javax.net.ssl.SSLContext;
import java.net.http.HttpClient;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;

/** Use the JVM trust store for upstream configuration, scripts and media. */
public final class HttpClientFactory {
    private HttpClientFactory() {}

    public static SSLContext sslContext() {
        try {
            return SSLContext.getDefault();
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("无法初始化系统 TLS 证书库", ex);
        }
    }

    public static HttpClient create(int connectTimeoutSeconds) {
        return HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(connectTimeoutSeconds))
                .followRedirects(HttpClient.Redirect.NORMAL)
                .sslContext(sslContext())
                .build();
    }
}
