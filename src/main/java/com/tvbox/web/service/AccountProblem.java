package com.tvbox.web.service;

import java.util.Map;

public class AccountProblem extends RuntimeException {
    private final int status;
    private final String code;
    public AccountProblem(int status, String code, String message) {
        super(message);
        this.status = status;
        this.code = code;
    }
    public int status() { return status; }
    public Map<String, Object> body() {
        return Map.of("ok", false, "code", code, "error", getMessage(), "message", getMessage());
    }
    public static AccountProblem bad(String message) { return new AccountProblem(400, "BAD_REQUEST", message); }
}
