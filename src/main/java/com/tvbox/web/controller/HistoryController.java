package com.tvbox.web.controller;

import com.fasterxml.jackson.databind.node.ObjectNode;
import com.tvbox.web.config.AccountAccessFilter;
import com.tvbox.web.service.AccountService.User;
import com.tvbox.web.service.HistoryService;
import org.springframework.web.bind.annotation.*;
import java.io.IOException;
import java.util.Map;

@RestController
@RequestMapping("/api/me/history")
public class HistoryController {
    private final HistoryService histories;
    public HistoryController(HistoryService histories) { this.histories = histories; }
    public record Search(String keyword) {}

    @GetMapping
    public Map<String,Object> get(@RequestAttribute(AccountAccessFilter.PRINCIPAL) User user) throws IOException {
        HistoryService.History history = histories.get(user.id());
        return Map.of("ok", true, "watchHistory", history.watchHistory(), "searchHistory", history.searchHistory());
    }
    @PutMapping("/watch")
    public Map<String,Object> watch(@RequestAttribute(AccountAccessFilter.PRINCIPAL) User user, @RequestBody ObjectNode entry) throws IOException {
        histories.watch(user.id(), entry);
        return Map.of("ok", true);
    }
    @DeleteMapping("/watch")
    public Map<String,Object> deleteWatch(@RequestAttribute(AccountAccessFilter.PRINCIPAL) User user, @RequestParam(required=false) String id,
            @RequestParam(required=false) String sourceKey, @RequestParam(required=false) String packageId) throws IOException {
        histories.deleteWatch(user.id(), id, sourceKey, packageId);
        return Map.of("ok", true);
    }
    @PostMapping("/search")
    public Map<String,Object> search(@RequestAttribute(AccountAccessFilter.PRINCIPAL) User user, @RequestBody Search search) throws IOException {
        histories.search(user.id(), search.keyword());
        return Map.of("ok", true);
    }
    @DeleteMapping("/search")
    public Map<String,Object> deleteSearch(@RequestAttribute(AccountAccessFilter.PRINCIPAL) User user, @RequestParam(required=false) String keyword) throws IOException {
        histories.deleteSearch(user.id(), keyword);
        return Map.of("ok", true);
    }
}
