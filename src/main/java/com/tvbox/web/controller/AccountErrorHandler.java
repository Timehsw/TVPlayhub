package com.tvbox.web.controller;

import com.tvbox.web.service.AccountProblem;
import org.springframework.core.annotation.Order;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import java.util.Map;

@RestControllerAdvice(assignableTypes = { AccountController.class, HistoryController.class })
@Order(0)
public class AccountErrorHandler {
    @ExceptionHandler(AccountProblem.class)
    public ResponseEntity<Map<String,Object>> problem(AccountProblem problem) {
        return ResponseEntity.status(problem.status()).body(problem.body());
    }
}
