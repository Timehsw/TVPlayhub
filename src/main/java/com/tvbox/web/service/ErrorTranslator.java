package com.tvbox.web.service;

import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 把后端内部异常翻译成用户看得懂的中文说明。
 * 原始异常文本只放进 detail 供排查，不直接展示给普通用户。
 */
public final class ErrorTranslator {

    public record Friendly(String code, String message, String hint, String detail) {
    }

    private static final Pattern STATUS_PATTERN = Pattern.compile("status=(\\d{3})");
    private static final int DETAIL_LIMIT = 300;

    private ErrorTranslator() {
    }

    public static Friendly translate(Throwable ex) {
        String text = collectText(ex);
        String lower = text.toLowerCase(Locale.ROOT);
        String detail = trim(text);

        if (text.contains("尚未加载配置")) {
            return new Friendly("CONFIG_NOT_LOADED", "还没有加载配置。",
                    "请先在站点栏选择内置配置，或在设置里输入配置地址。", detail);
        }
        if (text.contains("找不到站点")) {
            return new Friendly("SITE_NOT_FOUND", "当前会话里没有这个站点。",
                    "通常是服务刚重启过，页面会自动重新加载配置。", detail);
        }
        if (text.contains("配置地址不能为空")) {
            return new Friendly("CONFIG_URL_EMPTY", "配置地址不能为空。", "请输入以 http:// 或 https:// 开头的地址。", detail);
        }
        if (text.contains("拉取配置失败")) {
            return configFetchFailure(text, lower, detail);
        }
        if (text.contains("配置解析失败")) {
            return new Friendly("CONFIG_INVALID", "该地址返回的内容不是标准的 TVBox 配置。",
                    "可能返回了网页、带注释或加密的内容，请换一个地址。", detail);
        }
        if (lower.contains("executor busy") || lower.contains("script executor busy")) {
            return new Friendly("BUSY", "服务正忙，请稍后再试。", "同时测试的站点过多时会出现，稍等几秒即可。", detail);
        }
        if (lower.contains("调用超时") || lower.contains("script timeout") || lower.contains("timed out")
                || lower.contains("timeoutexception") || lower.contains("超时")) {
            return new Friendly("UPSTREAM_TIMEOUT", "站点响应超时。", "可能是站点本身较慢或已失效，可稍后重试。", detail);
        }
        if (text.contains("远端请求失败")) {
            return remoteFailure(text, detail);
        }
        if (lower.contains("script download failed")) {
            Matcher m = STATUS_PATTERN.matcher(text);
            String status = m.find() ? m.group(1) : "";
            return new Friendly("SCRIPT_GONE", "站点脚本已失效" + (status.isEmpty() ? "。" : "（" + status + "）。"),
                    "脚本地址无法下载，站点可能已下线。", detail);
        }
        if (lower.contains("js spider failed") || lower.contains("py spider failed")
                || lower.contains("script runner missing") || lower.contains("no usable")) {
            return new Friendly("SCRIPT_FAILED", "站点脚本运行出错。", "该站点可能已失效，或脚本与当前服务不兼容。", detail);
        }
        if (lower.contains("dex") || lower.contains("dex2jar") || lower.contains("spider-bridge-url")
                || lower.contains("noclassdeffounderror") || lower.contains("android/")
                || lower.contains("unsatisfiedlinkerror") || text.contains("JS Spider")) {
            return new Friendly("SPIDER_RUNTIME", "该站点的插件依赖 Android 环境，服务端无法运行。",
                    "这类站点已被自动归为不可用，不影响其他站点。", detail);
        }
        if (lower.contains("all classnames failed") || text.contains("创建 Spider 失败")) {
            return new Friendly("SPIDER_LOAD", "站点插件加载失败。", "插件缺失或与当前服务端不兼容。", detail);
        }
        if (text.contains("下载 jar 失败") || lower.contains("jar md5 mismatch")) {
            return new Friendly("SPIDER_JAR", "站点插件包下载失败。", "插件地址可能已失效，或当前网络无法访问。", detail);
        }
        if (text.contains("Spider 调用失败") || text.contains("调用失败")) {
            return new Friendly("SPIDER_FAILED", "站点插件执行出错。", "该站点可能已失效，可稍后重试。", detail);
        }
        return new Friendly("INTERNAL", "服务处理请求时出错。", "请稍后重试，如果持续出现请查看服务日志。", detail);
    }

    public static Friendly forHttpStatus(int status) {
        return switch (status) {
            case 400 -> new Friendly("BAD_REQUEST", "请求参数不正确。", "请检查输入后重试。", "HTTP 400");
            case 404 -> new Friendly("NOT_FOUND", "请求的页面或资源不存在。", "服务本身是正常的，请检查地址是否正确。", "HTTP 404");
            case 405 -> new Friendly("METHOD_NOT_ALLOWED", "不支持这种请求方式。", "", "HTTP 405");
            case 415 -> new Friendly("UNSUPPORTED_MEDIA", "请求内容格式不受支持。", "", "HTTP 415");
            default -> new Friendly("REQUEST_FAILED", "请求无法处理。", "请稍后重试。", "HTTP " + status);
        };
    }

    private static Friendly configFetchFailure(String text, String lower, String detail) {
        Matcher m = STATUS_PATTERN.matcher(text);
        if (m.find()) {
            int status = Integer.parseInt(m.group(1));
            if (status == 404) {
                return new Friendly("CONFIG_NOT_FOUND", "配置地址不存在（404）。", "请检查地址是否写错，或该配置已下线。", detail);
            }
            if (status == 401 || status == 403) {
                return new Friendly("CONFIG_FORBIDDEN", "配置服务器拒绝访问（" + status + "）。", "该地址可能限制了来源，请换一个地址。", detail);
            }
            if (status >= 500) {
                return new Friendly("CONFIG_SERVER_ERROR", "配置服务器出错（" + status + "）。", "请稍后重试。", detail);
            }
            return new Friendly("CONFIG_FETCH", "配置地址返回了异常状态（" + status + "）。", "请检查地址后重试。", detail);
        }
        if (lower.contains("timed out") || lower.contains("timeout")) {
            return new Friendly("CONFIG_TIMEOUT", "连接配置服务器超时。", "请检查网络或代理设置后重试。", detail);
        }
        if (lower.contains("unsupported uri") || lower.contains("illegal character")) {
            return new Friendly("CONFIG_URL_INVALID", "配置地址格式不正确。", "地址含中文或特殊字符时，请换成转码后的地址再试。", detail);
        }
        if (lower.contains("subject alternative") || lower.contains("pkix") || lower.contains("ssl")
                || lower.contains("handshake") || lower.contains("certificate")) {
            return new Friendly("CONFIG_TLS", "配置服务器的 HTTPS 证书有问题。", "可以尝试改用 http:// 地址，或换一个地址。", detail);
        }
        if (lower.contains("unknownhost") || lower.contains("unresolved") || lower.contains("nodename")
                || lower.contains("name or service not known")) {
            return new Friendly("CONFIG_DNS", "配置域名无法解析。", "请检查域名是否正确，或网络是否可用。", detail);
        }
        return new Friendly("CONFIG_FETCH", "无法获取配置，服务器没有响应。", "请检查地址是否可访问，或稍后重试。", detail);
    }

    private static Friendly remoteFailure(String text, String detail) {
        Matcher m = STATUS_PATTERN.matcher(text);
        if (m.find()) {
            int status = Integer.parseInt(m.group(1));
            if (status == 404) {
                return new Friendly("SITE_API_GONE", "站点接口已失效（404）。", "该站点可能已下线。", detail);
            }
            if (status == 401 || status == 403) {
                return new Friendly("SITE_API_FORBIDDEN", "站点拒绝了请求（" + status + "）。", "该站点可能限制了访问来源。", detail);
            }
            if (status >= 500) {
                return new Friendly("SITE_API_ERROR", "站点服务器出错（" + status + "）。", "可稍后重试。", detail);
            }
        }
        return new Friendly("SITE_API_FAILED", "站点接口请求失败。", "该站点可能已失效，可稍后重试。", detail);
    }

    private static String collectText(Throwable ex) {
        StringBuilder sb = new StringBuilder();
        Throwable current = ex;
        for (int depth = 0; current != null && depth < 6; depth++) {
            String message = current.getMessage();
            if (message != null && !message.isBlank() && sb.indexOf(message) < 0) {
                if (sb.length() > 0) {
                    sb.append(" | ");
                }
                sb.append(message);
            }
            if (current.getCause() == current) {
                break;
            }
            current = current.getCause();
        }
        if (sb.length() == 0 && ex != null) {
            sb.append(ex.getClass().getSimpleName());
        }
        return sb.toString();
    }

    private static String trim(String text) {
        String compact = text.replaceAll("\\s+", " ").trim();
        return compact.length() <= DETAIL_LIMIT ? compact : compact.substring(0, DETAIL_LIMIT) + "…";
    }
}
