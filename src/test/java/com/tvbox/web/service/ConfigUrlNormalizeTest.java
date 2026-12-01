package com.tvbox.web.service;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;

class ConfigUrlNormalizeTest {

    @Test
    void chineseDomainBecomesPunycode() {
        assertEquals("http://xn--z7x900a.net/tv", ConfigService.toAsciiUrl("http://肥猫.net/tv"));
        assertEquals("http://www.xn--nsr30bl8nb2kyt7a8vs.top/tv", ConfigService.toAsciiUrl("http://www.英格里希嗷呜.top/tv"));
    }

    @Test
    void chinesePathIsPercentEncodedAndPortKept() {
        assertEquals("http://hb.xn--yet24tmq1a.site:25252/%E4%BB%85%E4%BE%9B%E6%B5%8B%E8%AF%95",
                ConfigService.toAsciiUrl("http://hb.小虎斑.site:25252/仅供测试"));
    }

    @Test
    void asciiUrlIsUntouched() {
        String url = "https://16151.kstore.space/a%20b?x=1#y";
        assertEquals(url, ConfigService.toAsciiUrl(url));
    }

    @Test
    void queryWithChineseKeepsStructure() {
        assertEquals("https://example.com/a?q=%E4%BB%99%E9%80%86", ConfigService.toAsciiUrl("https://example.com/a?q=仙逆"));
    }
}
