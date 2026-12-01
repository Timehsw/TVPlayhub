package com.tvbox.web.service;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class ErrorTranslatorTest {

    private static ErrorTranslator.Friendly of(String message) {
        return ErrorTranslator.translate(new IllegalStateException(message));
    }

    @Test
    void androidSpiderIsExplainedNotLeaked() {
        ErrorTranslator.Friendly f = of("Spider 调用失败: 创建 Spider 失败: all classNames failed. Last: com.github.catvod.spider.aiNewHuaJuan -> "
                + "Spider JAR 为 Android dex 格式，本地转换失败: dex2jar 命令执行失败(exit=127)");
        assertEquals("SPIDER_RUNTIME", f.code());
        assertFalse(f.message().contains("dex2jar"));
        assertTrue(f.detail().contains("dex2jar"));
    }

    @Test
    void timeoutsAreFriendly() {
        assertEquals("UPSTREAM_TIMEOUT", of("Spider 调用超时(25s): 站点 / search").code());
        assertEquals("UPSTREAM_TIMEOUT", of("script timeout").code());
    }

    @Test
    void busyIsDetectedBeforeTimeout() {
        assertEquals("BUSY", of("Spider executor busy: active=2, pool=2, queued=4, max=2").code());
        assertEquals("BUSY", of("script executor busy").code());
    }

    @Test
    void configFetchErrorsAreSpecific() {
        assertEquals("CONFIG_NOT_FOUND", of("拉取配置失败: 拉取配置失败: status=404").code());
        assertEquals("CONFIG_TIMEOUT", of("拉取配置失败: HTTP connect timed out").code());
        assertEquals("CONFIG_URL_INVALID", of("拉取配置失败: unsupported URI https://欧歌.v.nxog.top/m").code());
        assertEquals("CONFIG_TLS", of("拉取配置失败: No subject alternative DNS name matching x found.").code());
        assertEquals("CONFIG_FETCH", of("拉取配置失败: null").code());
    }

    @Test
    void invalidConfigAndMissingSession() {
        assertEquals("CONFIG_INVALID", of("配置解析失败: Unexpected character ('<')").code());
        assertEquals("CONFIG_NOT_LOADED", of("尚未加载配置，请先输入配置 URL").code());
        assertEquals("SITE_NOT_FOUND", ErrorTranslator.translate(new IllegalArgumentException("找不到站点: s7")).code());
    }

    @Test
    void scriptFailures() {
        assertEquals("SCRIPT_GONE", of("PY Spider failed: api=x script download failed, status=404, url=https://x").code());
        assertEquals("SCRIPT_FAILED", of("JS Spider failed: action=search, api=x exitCode=1").code());
    }

    @Test
    void causeChainIsInspected() {
        ErrorTranslator.Friendly f = ErrorTranslator.translate(
                new RuntimeException("wrapper", new IllegalStateException("script executor busy")));
        assertEquals("BUSY", f.code());
    }

    @Test
    void httpStatusMessagesAreNotScary() {
        ErrorTranslator.Friendly f = ErrorTranslator.forHttpStatus(404);
        assertTrue(f.message().contains("不存在"));
        assertTrue(f.hint().contains("正常"));
    }

    @Test
    void unknownErrorsDoNotLeakRawText() {
        ErrorTranslator.Friendly f = of("鍒濆鍖?Spider Init 澶辫触: boom");
        assertEquals("INTERNAL", f.code());
        assertFalse(f.message().contains("鍒"));
    }
}
