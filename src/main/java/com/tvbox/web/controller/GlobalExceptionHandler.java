package com.tvbox.web.controller;

import com.tvbox.web.service.ErrorTranslator;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.ResponseEntity;
import org.springframework.validation.FieldError;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.context.request.WebRequest;
import org.springframework.web.servlet.mvc.method.annotation.ResponseEntityExceptionHandler;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * 统一异常出口。所有错误都返回同一结构：
 * ok=false, code(机器可读), error/message(用户可读中文), hint(建议), detail(技术细节)。
 * 前端只展示 message 和 hint，detail 折叠起来供排查。
 */
@RestControllerAdvice
public class GlobalExceptionHandler extends ResponseEntityExceptionHandler {

    private static final Logger log = LoggerFactory.getLogger(GlobalExceptionHandler.class);

    @ExceptionHandler(com.tvbox.web.service.CatalogException.class)
    public ResponseEntity<Object> handleCatalog(com.tvbox.web.service.CatalogException ex) {
        return respond(HttpStatus.valueOf(ex.status), new ErrorTranslator.Friendly(ex.code, ex.getMessage(), "", ""));
    }

    @ExceptionHandler(IllegalArgumentException.class)
    public ResponseEntity<Object> handleBadRequest(IllegalArgumentException ex) {
        return respond(HttpStatus.BAD_REQUEST, ErrorTranslator.translate(ex));
    }

    @ExceptionHandler(IllegalStateException.class)
    public ResponseEntity<Object> handleIllegalState(IllegalStateException ex) {
        return respond(HttpStatus.BAD_REQUEST, ErrorTranslator.translate(ex));
    }

    @ExceptionHandler(Exception.class)
    public ResponseEntity<Object> handleException(Exception ex) {
        log.warn("Unhandled exception: {}", ex.toString());
        return respond(HttpStatus.INTERNAL_SERVER_ERROR, ErrorTranslator.translate(ex));
    }

    /** 参数校验失败时，直接使用校验注解里写好的中文说明（如「配置地址不能为空」）。 */
    @Override
    protected ResponseEntity<Object> handleMethodArgumentNotValid(MethodArgumentNotValidException ex, HttpHeaders headers,
                                                                  HttpStatusCode status, WebRequest request) {
        String message = ex.getBindingResult().getFieldErrors().stream()
                .map(FieldError::getDefaultMessage)
                .filter(m -> m != null && !m.isBlank())
                .findFirst()
                .orElse("请求参数不正确");
        if (!message.endsWith("。")) {
            message = message + "。";
        }
        return respond(status, new ErrorTranslator.Friendly("BAD_REQUEST", message, "请检查输入后重试。", "validation failed"));
    }

    /** Spring MVC 自带异常（404、405、参数缺失等）统一成同样的结构，避免前端只看到一个孤零零的状态码。 */
    @Override
    protected ResponseEntity<Object> handleExceptionInternal(Exception ex, Object body, HttpHeaders headers,
                                                             HttpStatusCode statusCode, WebRequest request) {
        return respond(statusCode, ErrorTranslator.forHttpStatus(statusCode.value()));
    }

    private ResponseEntity<Object> respond(HttpStatusCode status, ErrorTranslator.Friendly friendly) {
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("ok", false);
        data.put("code", friendly.code());
        data.put("error", friendly.message());
        data.put("message", friendly.message());
        if (friendly.hint() != null && !friendly.hint().isBlank()) {
            data.put("hint", friendly.hint());
        }
        data.put("detail", friendly.detail());
        return ResponseEntity.status(status).body(data);
    }
}
