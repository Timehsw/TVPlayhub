package com.tvbox.web.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.tvbox.web.config.AccountAccessFilter;
import com.tvbox.web.controller.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.web.servlet.*;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class AccountHistoryTest {
    @TempDir Path directory;
    ObjectMapper json = new ObjectMapper();
    MockMvc mvc;
    AccountService accounts;
    @BeforeEach void boot() throws Exception {
        accounts = new AccountService(directory.toString());
        mvc = MockMvcBuilders.standaloneSetup(new AccountController(accounts), new HistoryController(new HistoryService(directory.toString())))
                .setControllerAdvice(new AccountErrorHandler(), new GlobalExceptionHandler())
                .addFilters(new AccountAccessFilter(accounts,json)).build();
    }
    MockHttpSession setup() throws Exception {
        MvcResult result = mvc.perform(post("/api/auth/setup").contentType("application/json").content(json.writeValueAsBytes(
                Map.of("username","管理员","password","deploy-secret"))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.user.role").value("admin")).andReturn();
        assertFalse(Files.exists(directory.resolve("setup-token")));
        return (MockHttpSession) result.getRequest().getSession(false);
    }
    MockHttpSession login(String username, String password) throws Exception {
        return (MockHttpSession)mvc.perform(post("/api/auth/login").contentType("application/json").content(json.writeValueAsBytes(
                Map.of("username",username,"password",password)))).andExpect(status().isOk()).andReturn().getRequest().getSession(false);
    }
    String create(MockHttpSession admin, String username) throws Exception {
        MvcResult result = mvc.perform(post("/api/admin/users").session(admin).contentType("application/json").content(json.writeValueAsBytes(
                Map.of("username",username,"password","viewer-secret")))).andExpect(status().isOk()).andExpect(jsonPath("$.user.role").value("user")).andReturn();
        return json.readTree(result.getResponse().getContentAsByteArray()).at("/user/id").asText();
    }
    @Test void initializationSurvivesRestartAndHasSingleWinner() throws Exception {
        Files.writeString(directory.resolve("setup-token"), "obsolete"); // Legacy uninitialized volume.
        boot();
        mvc.perform(get("/api/auth/status")).andExpect(status().isOk()).andExpect(content().json("{\"initialized\":false,\"user\":null}"));
        mvc.perform(post("/api/auth/setup").contentType("application/json").content("{}"))
                .andExpect(status().isBadRequest());
        ExecutorService executor = Executors.newFixedThreadPool(2);
        try {
            String credentials = json.writeValueAsString(Map.of("username","owner","password","owner-secret"));
            Callable<Integer> attempt = () -> mvc.perform(post("/api/auth/setup").contentType("application/json").content(credentials))
                    .andReturn().getResponse().getStatus();
            List<Future<Integer>> results = executor.invokeAll(List.of(attempt,attempt));
            assertEquals(Set.of(200,409),Set.of(results.get(0).get(),results.get(1).get()));
        } finally { executor.shutdownNow(); }
        boot();
        mvc.perform(post("/api/auth/setup").contentType("application/json").content("{}"))
                .andExpect(status().isConflict());
        assertFalse(Files.readString(directory.resolve("accounts.json")).contains("owner-secret"));
        login("owner","owner-secret");
    }
    @Test void protectedRoutesAndSessionRevocation() throws Exception {
        MockHttpSession admin = setup();
        String id = create(admin,"viewer");
        MockHttpSession viewer = login("viewer","viewer-secret");
        for(String path : List.of("/api/admin/users","/api/config","/api/health","/api/source/site/probe","/api/source/site/home","/actuator/metrics","/mock/api","/data/accounts.json","/api/progress/x","/api/new-route")) {
            mvc.perform(get(path)).andExpect(status().isUnauthorized());
            mvc.perform(get(path).session(viewer)).andExpect(status().isForbidden());
        }
        mvc.perform(get("/proxy")).andExpect(status().isUnauthorized());
        mvc.perform(post("/spider/play").session(admin)).andExpect(status().isForbidden());
        mvc.perform(post("/api/live/bootstrap").session(viewer)).andExpect(status().isForbidden());
        mvc.perform(get("/api/admin/users").session(admin)).andExpect(jsonPath("$.users.length()").value(2));
        mvc.perform(post("/api/me/history/search").session(viewer).header("Origin","https://unrelated.invalid")).andExpect(status().isForbidden());
        mvc.perform(get("/api/me/history").session(viewer).header("X-PlayHub-User","another-account")).andExpect(status().isUnauthorized());
        mvc.perform(patch("/api/admin/users/"+id).session(admin).contentType("application/json").content("{\"password\":\"replacement\"}")).andExpect(status().isOk());
        mvc.perform(get("/api/me/history").session(viewer)).andExpect(status().isUnauthorized());
        MockHttpSession again = login("viewer","replacement");
        mvc.perform(patch("/api/admin/users/"+id).session(admin).contentType("application/json").content("{\"enabled\":false}")).andExpect(status().isOk());
        mvc.perform(get("/api/me/history").session(again)).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/auth/login").contentType("application/json").content("{\"username\":\"viewer\",\"password\":\"replacement\"}")).andExpect(status().isUnauthorized());
        mvc.perform(patch("/api/admin/users/"+id).session(admin).contentType("application/json").content("{\"enabled\":true}")).andExpect(status().isOk());
        login("viewer","replacement");
        mvc.perform(post("/api/auth/logout").session(admin)).andExpect(status().isOk());
        assertTrue(admin.isInvalid());
    }
    @Test void ownHistorySynchronizesAndSurvivesReopen() throws Exception {
        MockHttpSession admin = setup();
        create(admin,"viewer");
        MockHttpSession viewer = login("viewer","viewer-secret");
        for(int time : List.of(0,75)) {
            mvc.perform(put("/api/me/history/watch").session(viewer).contentType("application/json").content(json.writeValueAsBytes(Map.of(
                    "packageId","dongli","vodId","123","sourceUid","site","episodeIndex",11,"currentTime",time))))
                    .andExpect(status().isOk());
        }
        for(String keyword : List.of("仙逆","庆余年","仙逆")) {
            mvc.perform(post("/api/me/history/search").session(viewer).contentType("application/json").content(json.writeValueAsBytes(Map.of("keyword",keyword))))
                    .andExpect(status().isOk());
        }
        mvc.perform(get("/api/me/history").session(admin)).andExpect(jsonPath("$.watchHistory").isEmpty()).andExpect(jsonPath("$.searchHistory").isEmpty());
        boot();
        MockHttpSession second = login("viewer","viewer-secret");
        mvc.perform(get("/api/me/history").session(second)).andExpect(jsonPath("$.watchHistory.length()").value(1))
                .andExpect(jsonPath("$.watchHistory[0].currentTime").value(75)).andExpect(jsonPath("$.searchHistory.length()").value(2))
                .andExpect(jsonPath("$.searchHistory[0]").value("仙逆"));
        mvc.perform(delete("/api/me/history/watch").param("id","123").param("sourceKey","site").param("packageId","dongli").session(second)).andExpect(status().isOk());
        mvc.perform(delete("/api/me/history/search").param("keyword","仙逆").session(second)).andExpect(status().isOk());
        mvc.perform(get("/api/me/history").session(second)).andExpect(jsonPath("$.watchHistory").isEmpty()).andExpect(jsonPath("$.searchHistory[0]").value("庆余年"));
    }
}
