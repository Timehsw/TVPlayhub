package com.tvbox.web.service;

public class CatalogException extends RuntimeException {
    public final int status;
    public final String code;
    public CatalogException(int status, String code, String message) {
        super(message);
        this.status = status;
        this.code = code;
    }
}
