"use strict";

const crypto = require("node:crypto");
const { routeDefinitions } = require("../website/server/site-content");
const { createRouteRegistry } = require("../website/server/seo-route-registry");
const { activePianoRows, visibleBrandRows } = require("./website-brand-registry");
const { getIntegrationProvider } = require("./system-integrations");
const { createKeywordStore, registerKeywordRoutes } = require("./seo-keywords");
const {pageEntries}=require("./seo-page-registry");
const {registerSeoMeasurementRoutes}=require("./seo-measurements");
const {registerKeywordResearchRoutes}=require("./seo-keyword-research");
const {registerCompetitorRoutes}=require("./seo-competitors");
const {registerSeoAuditRoutes}=require("./seo-audit-engine");
const {registerPerformanceRoutes}=require("./seo-performance");
const {registerSeoRuntimeRoutes}=require("./seo-scheduler");
const {registerSeoReportingRoutes}=require("./seo-reporting");

const KEY = "website_seo_settings";
const ROUTES_KEY = "website_page_route_settings";
const PROVIDERS = ["SEARCH_CONSOLE", "GA4", "CLARITY", "GOOGLE_OAUTH"];
const STATIC_PAGES = Object.keys(routeDefinitions);

function parse(value, fallback = {}) {
  try { return JSON.parse(value || ""); } catch (_) { return fallback; }
}

function registerSeoCenter({ app, db, auth, permit, requireSuperadmin, audit, env, normalizeSeoSettings, websiteBaseUrl, notifications, isSuspended }) {
  const admin = permit("ADMIN");
  const noStore = (_req, res, next) => { res.setHeader("Cache-Control", "no-store"); next(); };
  const keywordStore=createKeywordStore(db,normalizeSeoSettings);
  keywordStore.sync();
  registerKeywordRoutes({app,auth,admin,noStore,audit,store:keywordStore});
  const researchService=registerKeywordResearchRoutes({app,db,store:keywordStore,auth,admin,requireSuperadmin,noStore,audit,env});
  const competitorService=registerCompetitorRoutes({app,db,store:keywordStore,auth,admin,noStore,audit,env,websiteBaseUrl});
  const measurementService=registerSeoMeasurementRoutes({app,db,auth,admin,requireSuperadmin,noStore,audit,env,websiteBaseUrl});
  const performance=registerPerformanceRoutes({app,db,auth,admin,noStore,audit,env});
  const auditService=registerSeoAuditRoutes({app,db,store:keywordStore,auth,admin,noStore,audit,env,websiteBaseUrl,measurementService,performance});
  const reporting=registerSeoReportingRoutes({app,db,auth,admin,noStore,audit,measurement:measurementService});
  const runtime=registerSeoRuntimeRoutes({app,db,auth,admin,requireSuperadmin,noStore,audit,env,notifications,websiteBaseUrl,isSuspended,performance,auditService,measurementService,competitorService,researchService,store:keywordStore,reporting});
  Object.defineProperty(keywordStore,"runtime",{value:runtime});
  performance.setObserver(runtime.alerts.performance);
  auditService.setObserver(()=>runtime.alerts.reconcileAudit());
  const read = () => {
    const row = db.prepare("SELECT setting_value,updated_at,updated_by FROM app_settings WHERE setting_key=?").get(KEY);
    const settings = normalizeSeoSettings(parse(row?.setting_value), !row);
    const revision = crypto.createHash("sha256").update(row ? row.setting_value : "defaults").digest("hex");
    return { ...settings, revision, updated_at: row?.updated_at || null, updated_by: row?.updated_by || null };
  };

  function pages() {
    return pageEntries(db,{includeHidden:true});
  }

  function integrations() {
    return PROVIDERS.map(provider => {
      let row;
      if (provider === "GOOGLE_OAUTH") row = db.prepare("SELECT status,last_sync_at,last_tested_at,last_error FROM website_integration_settings WHERE provider=?").get(provider);
      else row = getIntegrationProvider(db, provider, env);
      return { provider, status: row?.status || "DISCONNECTED", last_sync_at: row?.last_sync_at || null, last_tested_at: row?.last_tested_at || null, error_present: Boolean(row?.last_error), enabled: row?.enabled ?? null };
    });
  }

  app.get("/api/seo/overview", auth, admin, noStore, (_req, res) => {
    const settings = read();
    const counts = {
      global_keywords_en: settings.global_keywords_en.length,
      global_keywords_hu: settings.global_keywords_hu.length,
      targeted_pages: pages().filter(page => (settings.page_keywords_en[page.keyword_key]?.length || settings.page_keywords_hu[page.keyword_key]?.length)).length,
      static_page_pairs: STATIC_PAGES.length,
      published_pianos: activePianoRows(db).length,
      visible_brands: visibleBrandRows(db).length,
      visible_services: db.prepare("SELECT COUNT(*) AS n FROM website_services WHERE visible=1").get().n,
      published_artists: db.prepare("SELECT COUNT(*) AS n FROM website_artists WHERE published=1").get().n
    };
    const observed=measurementService.overview(),auditObservation=auditService.overview();
    const auditSummary=auditObservation.last_measurement?.summary;
    const currentAudit=auditObservation.latest_attempt?.id===auditObservation.last_measurement?.id&&!auditObservation.overdue;
    const search=observed.search.status==="MEASURED"?observed.search.measurement?.result?.totals:null;
    res.json({
      config: { enabled: settings.enabled, source: settings.updated_at ? "SAVED" : "DEFAULTS", updated_at: settings.updated_at },
      counts, integrations: integrations(),
      measurements: { seo_health_score: currentAudit?auditSummary?.score??null:null, indexed_urls: null, clicks: search?.clicks??null, impressions: search?.impressions??null, ctr: search?.ctr??null, average_position: search?.average_position??null, status: search?"MEASURED":"NOT_MEASURED" },
      provider_observations:observed,
      audit_observation:auditObservation,
      scheduler:runtime.scheduler.overview(),
      alerts:{active:runtime.alerts.list({state:"ACTIVE",limit:1}).total},
      generated_at: new Date().toISOString()
    });
  });
  app.get("/api/seo/settings", auth, admin, noStore, (_req, res) => res.json({ ...read(), pages: pages() }));

  function validList(value) {
    return Array.isArray(value) && value.length <= 40 && value.every(item => typeof item === "string" && item.trim().length > 0 && item.length <= 120 && !/[\u0000-\u001f]/.test(item));
  }

  const update = db.transaction((body, actor) => {
    const current = read();
    if (body.revision !== current.revision) return { error: "SEO_REVISION_CONFLICT", status: 409 };
    const next = {
      enabled: current.enabled,
      global_keywords_en: current.global_keywords_en,
      global_keywords_hu: current.global_keywords_hu,
      page_keywords_en: { ...current.page_keywords_en },
      page_keywords_hu: { ...current.page_keywords_hu }
    };
    if (!validList(body.en) || !validList(body.hu)) return { error: "SEO_INVALID_KEYWORDS", status: 400 };
    if (body.scope === "global") {
      if (typeof body.enabled !== "boolean") return { error: "SEO_INVALID_SETTINGS", status: 400 };
      next.enabled = body.enabled; next.global_keywords_en = body.en; next.global_keywords_hu = body.hu;
    } else if (body.scope === "page") {
      const page = pages().find(item => item.key === body.page_key);
      if (!page) return { error: "SEO_PAGE_NOT_FOUND", status: 404 };
      next.page_keywords_en[page.keyword_key] = body.en;
      next.page_keywords_hu[page.keyword_key] = body.hu;
    } else return { error: "SEO_INVALID_SCOPE", status: 400 };
    const normalized = normalizeSeoSettings(next, false);
    db.prepare("INSERT INTO app_settings(setting_key,setting_value,updated_by,updated_at) VALUES(?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(setting_key) DO UPDATE SET setting_value=excluded.setting_value,updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP").run(KEY, JSON.stringify(normalized), actor);
    keywordStore.sync();
    return { before: current, after: read() };
  });

  app.patch("/api/seo/settings", auth, admin, noStore, (req, res) => {
    const result = update(req.body || {}, req.user.name || req.user.id);
    if (result.error) return res.status(result.status).json({ error: result.error });
    audit(req, "UPDATE", "marketing_seo", req.body.scope === "page" ? req.body.page_key : "website", result.before, result.after, 1, "SEO settings updated through SEO Center");
    res.json({ ...result.after, pages: pages() });
  });
  return keywordStore;
}

module.exports = { registerSeoCenter };
