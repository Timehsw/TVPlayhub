package com.tvbox.web.controller;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.tvbox.web.service.*;
import org.springframework.web.bind.annotation.*;
import java.util.Map;

@RestController
@RequestMapping("/api")
public class CatalogController {
    private final SourceCatalog catalog;
    private final SiteProbeService probes;
    private final CatalogAiService ai;

    public CatalogController(SourceCatalog catalog, SiteProbeService probes, CatalogAiService ai) {
        this.catalog = catalog;
        this.probes = probes;
        this.ai = ai;
    }
    public record SourceForm(String id, String name, String url) {}
    public record ProbeForm(String key, String keywords) {}

    @GetMapping("/catalog/current")
    public Map<String,Object> current() { return catalog.current(); }
    @GetMapping("/admin/sources")
    public Map<String,Object> list() { return catalog.list(); }
    @PostMapping("/admin/sources/validate")
    public Map<String,Integer> validate(@RequestBody SourceForm form) { return Map.of("siteCount",catalog.validate(form.id(),form.url())); }
    @PostMapping("/admin/sources")
    public Map<String,Object> create(@RequestBody SourceForm form) { return catalog.save(null,form.name(),form.url()); }
    @PutMapping("/admin/sources/{id}")
    public Map<String,Object> update(@PathVariable String id,@RequestBody SourceForm form) { return catalog.save(id,form.name(),form.url()); }
    @DeleteMapping("/admin/sources/{id}")
    public Map<String,Object> remove(@PathVariable String id) { return catalog.remove(id); }
    @PostMapping("/admin/sources/{id}/activate")
    public Map<String,Object> activate(@PathVariable String id) { return catalog.activate(id); }
    @GetMapping("/admin/sources/{id}/sites")
    public Map<String,Object> sites(@PathVariable String id) { return catalog.sites(id); }
    @PostMapping("/admin/sources/{id}/probe")
    public JsonNode probe(@PathVariable String id,@RequestBody ProbeForm form) {
        String words = form.keywords() == null ? "仙逆,庆余年" : form.keywords();
        if (form.key() == null || words.length() > 256) throw new CatalogException(400,"PROBE_INVALID","站点或片名无效");
        var source = catalog.sourceForProbe(id);
        var result = probes.probe(catalog.bind(source,"probe:" + id),form.key(),words);
        catalog.rememberProbe(source,result);
        return result;
    }
    @GetMapping("/admin/settings")
    public ObjectNode settings() { return catalog.settings(); }
    @PutMapping("/admin/settings")
    public ObjectNode settings(@RequestBody ObjectNode form) { return catalog.updateSettings(form); }
    @GetMapping("/admin/settings/backup")
    public Map<String,Object> backup() { return catalog.backup(); }
    @PostMapping("/admin/settings/restore")
    public Map<String,Boolean> restore(@RequestBody ObjectNode backup) { catalog.restore(backup); return Map.of("ok",true); }
    @PostMapping("/admin/settings/test-ai")
    public Map<String,Boolean> testAi() { ai.test(); return Map.of("ok",true); }
    @PostMapping("/ai/chat")
    public Map<String,String> chat(@RequestBody ObjectNode body) { return Map.of("content",ai.chat(body.path("messages"),false)); }
}
