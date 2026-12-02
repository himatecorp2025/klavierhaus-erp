"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { inspectImageFile } = require("./upload-middleware");
const { registerSeoCenter } = require("./seo-center");
const {dynamicKey,pageEntries,allocateSlug,rememberEntityRoutes}=require("./seo-page-registry");

const { SAMPLE_VERSION_KEY } = require("./sample-content");
const { createIntegrationCipher, saveIntegrationProvider, getIntegrationProvider, testIntegrationProvider, marketingGoogleAccessToken } = require("./system-integrations");
const {providerJson}=require("./seo-measurements");

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PROVIDERS = new Set(["GA4", "SEARCH_CONSOLE", "GOOGLE_OAUTH", "CLARITY"]);
const LEAD_STATUSES = new Set(["NEW", "CONTACTED", "IN_DISCUSSION", "APPOINTMENT_SCHEDULED", "CLOSED", "REJECTED"]);
const SEO_PAGE_KEYS = Object.freeze(["home", "story", "pianos", "steinway", "services", "restoration", "tuning", "concert", "artists", "mission", "contact", "privacy"]);
const DEFAULT_SEO_SETTINGS = Object.freeze({
  enabled: true,
  global_keywords_en: ["Klavierhaus", "piano restoration", "piano tuning", "concert piano services", "piano showroom New York", "Steinway pianos New York", "Fazioli pianos New York", "concert piano services New York"],
  global_keywords_hu: ["Klavierhaus", "zongorafelújítás", "zongorahangolás", "koncertzongora szolgáltatás", "zongorabemutatóterem New York", "Steinway zongorák", "Fazioli zongorák", "koncertzongora szolgáltatás New York"],
  page_keywords_en: {},
  page_keywords_hu: {}
});

function clean(value, max = 20000) {
  return String(value ?? "").replace(/\u0000/g, "").trim().slice(0, max);
}

function identifier(prefix) {
  return `${prefix}-${Date.now()}-${crypto.randomBytes(6).toString("hex")}`;
}

function flag(value, fallback = false) {
  if (value === undefined || value === null || value === "") return fallback ? 1 : 0;
  return [true, 1, "1", "true", "yes", "on"].includes(value) ? 1 : 0;
}

function parseJson(value, fallback = {}) {
  try { return JSON.parse(value || ""); } catch (_error) { return fallback; }
}

function normalizeKeywordList(value, maxItems = 40) {
  const source = Array.isArray(value) ? value : String(value ?? "").split(/[\n,;]/);
  const seen = new Set();
  return source.map((item) => clean(item, 120)).filter((item) => {
    const key = item.toLocaleLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, maxItems);
}

function normalizeSeoSettings(value, includeDefaults = true) {
  const source = value && typeof value === "object" ? value : {};
  const base = includeDefaults ? DEFAULT_SEO_SETTINGS : { enabled: true, global_keywords_en: [], global_keywords_hu: [], page_keywords_en: {}, page_keywords_hu: {} };
  const normalizePages = (input, fallback) => Object.fromEntries([...new Set([...SEO_PAGE_KEYS,...Object.keys(input||{}).filter(dynamicKey),...Object.keys(fallback||{}).filter(dynamicKey)])].map((key) => [key, normalizeKeywordList(input?.[key] ?? fallback?.[key] ?? [])]));
  return {
    enabled: source.enabled !== false,
    global_keywords_en: normalizeKeywordList(source.global_keywords_en ?? base.global_keywords_en),
    global_keywords_hu: normalizeKeywordList(source.global_keywords_hu ?? base.global_keywords_hu),
    page_keywords_en: normalizePages(source.page_keywords_en, base.page_keywords_en),
    page_keywords_hu: normalizePages(source.page_keywords_hu, base.page_keywords_hu)
  };
}

function normalizeGallery(value, maxItems = 12) {
  const source = Array.isArray(value) ? value : parseJson(value, []);
  if (!Array.isArray(source)) return [];
  return source.slice(0, maxItems).map((item) => {
    const entry = typeof item === "string" ? { url: item } : (item && typeof item === "object" ? item : {});
    const url = clean(entry.url || entry.image_url, 1000);
    if (!url || (!/^https?:\/\//i.test(url) && !url.startsWith("/"))) return null;
    return { url, alt_en: clean(entry.alt_en, 500), alt_hu: clean(entry.alt_hu, 500) };
  }).filter(Boolean);
}

function localizedGallery(value, language, fallbackAlt) {
  return normalizeGallery(value).map((item) => ({ url: item.url, alt: item[language === "hu" ? "alt_hu" : "alt_en"] || fallbackAlt }));
}

function absoluteAsset(value, erpBaseUrl) {
  const src = clean(value, 1000);
  return src.startsWith("/uploads/") && erpBaseUrl ? `${erpBaseUrl}${src}` : src;
}

function slugify(value){return clean(value,300).normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"")||"item";}
function uniqueSlug(db, table, column, value, excludeId = "") {
  return allocateSlug(db,table,column,slugify(value),excludeId);
}

function localizedArtist(row, language, baseUrl) {
  const lang = language === "hu" ? "hu" : "en";
  return {
    id: row.id,
    slug: row[`slug_${lang}`],
    alternate_slug: row[`slug_${lang === "hu" ? "en" : "hu"}`],
    name: row.name,
    role: row[`role_${lang}`] || "",
    biography: row[`biography_${lang}`] || "",
    portrait_url: absoluteAsset(row.portrait_url, baseUrl),
    portrait_alt: row[`portrait_alt_${lang}`] || row.name,
    gallery: localizedGallery(row.gallery_json, lang, row.name),
    featured: Number(row.featured) === 1
  };
}

function createCipher(secret) {
  const key = crypto.createHash("sha256").update(String(secret || "")).digest();
  return {
    encrypt(value) {
      if (!value) return null;
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
      const payload = Buffer.concat([cipher.update(String(value), "utf8"), cipher.final()]);
      return `v1.${iv.toString("base64url")}.${cipher.getAuthTag().toString("base64url")}.${payload.toString("base64url")}`;
    },
    decrypt(value) {
      if (!value) return "";
      const [version, iv, tag, payload] = String(value).split(".");
      if (version !== "v1" || !iv || !tag || !payload) throw new Error("INVALID_ENCRYPTED_INTEGRATION_SECRET");
      const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
      decipher.setAuthTag(Buffer.from(tag, "base64url"));
      return Buffer.concat([decipher.update(Buffer.from(payload, "base64url")), decipher.final()]).toString("utf8");
    }
  };
}

function registerWebsitePlatformRoutes(options) {
  const {
    app, db, auth, permit, requireSuperadmin, audit, websiteImageUpload, websiteImageDir,
    erpBaseUrl = "", websiteBaseUrl = "", transactionalEmail, env = process.env, notifications, isSuspended
  } = options;
  const admin = permit("ADMIN");
  const keywordStore = registerSeoCenter({ app, db, auth, permit, requireSuperadmin, audit, env, normalizeSeoSettings, websiteBaseUrl, notifications, isSuspended });
  const baseUrl = String(erpBaseUrl || "").replace(/\/$/, "");
  const publicWebsiteUrl = String(websiteBaseUrl || "").replace(/\/$/, "");
  const sampleAsset = (fileName) => `${publicWebsiteUrl}/assets/media/${fileName}`;
  const upload = websiteImageUpload.single("website_image");
  const deviceSecret = clean(env.WEBSITE_DEVICE_SECRET || env.JWT_SECRET);
  const cipher = createIntegrationCipher(env);
  const recentRequests = new Map();

  function rateLimited(key, limit = 8, windowMs = 60000) {
    const now = Date.now();
    const values = (recentRequests.get(key) || []).filter((time) => now - time < windowMs);
    values.push(now);
    recentRequests.set(key, values);
    return values.length > limit;
  }

  function sendError(res, error, fallback = "WEBSITE_OPERATION_FAILED") {
    const code = clean(error?.message || fallback, 120) || fallback;
    const status = Number(error?.status || (code.includes("NOT_FOUND") ? 404 : code.includes("DUPLICATE") ? 409 : 400));
    res.status(status).json({ error: code });
  }

  app.get("/api/public/website-artists", (req, res) => {
    const language = req.query.lang === "hu" ? "hu" : "en";
    const rows = db.prepare("SELECT * FROM website_artists WHERE published=1 ORDER BY featured DESC,sort_order,created_at").all();
    res.setHeader("Cache-Control", "public, max-age=30, stale-while-revalidate=120");
    res.json(rows.map((row) => localizedArtist(row, language, baseUrl)));
  });

  app.get("/api/public/website-artists/:slug", (req, res) => {
    const language = req.query.lang === "hu" ? "hu" : "en";
    const column = language === "hu" ? "slug_hu" : "slug_en";
    const row = db.prepare(`SELECT * FROM website_artists WHERE ${column}=? AND published=1`).get(req.params.slug);
    if (!row) return res.status(404).json({ error: "WEBSITE_ARTIST_NOT_FOUND" });
    res.json(localizedArtist(row, language, baseUrl));
  });

  app.get("/api/website-artists", auth, admin, (_req, res) => res.json(db.prepare("SELECT * FROM website_artists ORDER BY sort_order,created_at").all()));

  app.post("/api/website-artists", auth, admin, (req, res) => {
    const body = req.body || {};
    const name = clean(body.name, 200);
    const portrait = clean(body.portrait_url, 1000);
    if (!name || !portrait) return res.status(400).json({ error: "ARTIST_NAME_AND_IMAGE_REQUIRED" });
    const value = {
      id: identifier("WART"), name,
      slug_en: uniqueSlug(db, "website_artists", "slug_en", body.slug_en || name),
      slug_hu: uniqueSlug(db, "website_artists", "slug_hu", body.slug_hu || name),
      role_en: clean(body.role_en, 500), role_hu: clean(body.role_hu, 500),
      biography_en: clean(body.biography_en), biography_hu: clean(body.biography_hu),
      portrait_url: portrait, portrait_alt_en: clean(body.portrait_alt_en, 500), portrait_alt_hu: clean(body.portrait_alt_hu, 500),
      gallery_json: JSON.stringify(normalizeGallery(body.gallery ?? body.gallery_json)),
      featured: flag(body.featured), published: flag(body.published, true), sort_order: Number(body.sort_order || 0), user_id: req.user.id
    };
    db.prepare(`INSERT INTO website_artists(id,slug_en,slug_hu,name,role_en,role_hu,biography_en,biography_hu,portrait_url,portrait_alt_en,portrait_alt_hu,gallery_json,featured,published,sort_order,created_by_user_id,updated_by_user_id)
      VALUES(@id,@slug_en,@slug_hu,@name,@role_en,@role_hu,@biography_en,@biography_hu,@portrait_url,@portrait_alt_en,@portrait_alt_hu,@gallery_json,@featured,@published,@sort_order,@user_id,@user_id)`).run(value);
    const row = db.prepare("SELECT * FROM website_artists WHERE id=?").get(value.id);
    audit(req, "CREATE", "website_artists", row.id, null, row, 1, "Public artist created");
    res.status(201).json(row);
  });

  app.put("/api/website-artists/:id", auth, admin, (req, res) => {
    const before = db.prepare("SELECT * FROM website_artists WHERE id=?").get(req.params.id);
    if (!before) return res.status(404).json({ error: "WEBSITE_ARTIST_NOT_FOUND" });
    const body = { ...before, ...(req.body || {}) };
    if (!clean(body.name) || !clean(body.portrait_url)) return res.status(400).json({ error: "ARTIST_NAME_AND_IMAGE_REQUIRED" });
    const slugEn = before.name === body.name ? before.slug_en : uniqueSlug(db, "website_artists", "slug_en", body.name, before.id);
    const slugHu = before.name === body.name ? before.slug_hu : uniqueSlug(db, "website_artists", "slug_hu", body.name, before.id);
    db.transaction(()=>{
    db.prepare(`UPDATE website_artists SET slug_en=?,slug_hu=?,name=?,role_en=?,role_hu=?,biography_en=?,biography_hu=?,portrait_url=?,portrait_alt_en=?,portrait_alt_hu=?,gallery_json=?,featured=?,published=?,sort_order=?,updated_by_user_id=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`)
      .run(slugEn, slugHu, clean(body.name, 200), clean(body.role_en, 500), clean(body.role_hu, 500), clean(body.biography_en), clean(body.biography_hu), clean(body.portrait_url, 1000), clean(body.portrait_alt_en, 500), clean(body.portrait_alt_hu, 500), JSON.stringify(normalizeGallery(body.gallery ?? body.gallery_json)), flag(body.featured), flag(body.published, true), Number(body.sort_order || 0), req.user.id, before.id);
    rememberEntityRoutes(db,"website_artists",before,{slug_en:slugEn,slug_hu:slugHu});
    })();
    const after = db.prepare("SELECT * FROM website_artists WHERE id=?").get(before.id);
    audit(req, "UPDATE", "website_artists", before.id, before, after, 1, "Public artist updated");
    res.json(after);
  });

  app.delete("/api/website-artists/:id", auth, admin, (req, res) => {
    const before = db.prepare("SELECT * FROM website_artists WHERE id=?").get(req.params.id);
    if (!before) return res.status(404).json({ error: "WEBSITE_ARTIST_NOT_FOUND" });
    db.transaction(()=>{rememberEntityRoutes(db,"website_artists",before,{slug_en:"",slug_hu:""});db.prepare("DELETE FROM website_artists WHERE id=?").run(before.id);})();
    audit(req, "DELETE", "website_artists", before.id, before, null, 1, "Public artist deleted");
    res.json({ ok: true });
  });

  app.get("/api/website-media", auth, admin, (_req, res) => res.json(db.prepare("SELECT * FROM website_media ORDER BY created_at DESC").all()));
  app.post("/api/website-media", auth, admin, upload, (req, res) => {
    if (!req.file) return res.status(400).json({ error: "WEBSITE_IMAGE_REQUIRED" });
    const details = inspectImageFile(req.file.path);
    if (!details || details.width < 600 || details.height < 400) {
      try { fs.unlinkSync(req.file.path); } catch (_error) {}
      return res.status(400).json({ error: details ? "WEBSITE_IMAGE_TOO_SMALL" : "INVALID_WEBSITE_IMAGE" });
    }
    const row = {
      id: identifier("WMED"), file_url: `/uploads/website/${path.basename(req.file.path)}`, file_name: clean(req.file.originalname, 500),
      mime_type: details.type, width: details.width, height: details.height, file_size: Number(req.file.size || 0),
      alt_en: clean(req.body?.alt_en, 500), alt_hu: clean(req.body?.alt_hu, 500), usage_type: clean(req.body?.usage_type || "GENERAL", 60).toUpperCase(), user_id: req.user.id
    };
    db.prepare(`INSERT INTO website_media(id,file_url,file_name,mime_type,width,height,file_size,alt_en,alt_hu,usage_type,created_by_user_id)
      VALUES(@id,@file_url,@file_name,@mime_type,@width,@height,@file_size,@alt_en,@alt_hu,@usage_type,@user_id)`).run(row);
    audit(req, "UPLOAD", "website_media", row.id, null, row, 1, "Website media uploaded");
    res.status(201).json({ ...row, absolute_url: `${baseUrl}${row.file_url}` });
  });
  app.put("/api/website-media/:id", auth, admin, (req, res) => {
    const before = db.prepare("SELECT * FROM website_media WHERE id=?").get(req.params.id);
    if (!before) return res.status(404).json({ error: "WEBSITE_MEDIA_NOT_FOUND" });
    db.prepare("UPDATE website_media SET alt_en=?,alt_hu=?,usage_type=?,updated_at=CURRENT_TIMESTAMP WHERE id=?")
      .run(clean(req.body?.alt_en, 500), clean(req.body?.alt_hu, 500), clean(req.body?.usage_type || before.usage_type, 60).toUpperCase(), before.id);
    res.json(db.prepare("SELECT * FROM website_media WHERE id=?").get(before.id));
  });
  app.delete("/api/website-media/:id", auth, admin, (req, res) => {
    const before = db.prepare("SELECT * FROM website_media WHERE id=?").get(req.params.id);
    if (!before) return res.status(404).json({ error: "WEBSITE_MEDIA_NOT_FOUND" });
    const fileName = path.basename(clean(before.file_url, 1000));
    const diskPath = path.resolve(websiteImageDir, fileName);
    const safeRoot = `${path.resolve(websiteImageDir)}${path.sep}`;
    if (!diskPath.startsWith(safeRoot)) return res.status(400).json({ error: "INVALID_WEBSITE_MEDIA_PATH" });
    try { fs.unlinkSync(diskPath); } catch (error) { if (error.code !== "ENOENT") return sendError(res, error, "WEBSITE_MEDIA_FILE_DELETE_FAILED"); }
    db.prepare("DELETE FROM website_media WHERE id=?").run(before.id);
    audit(req, "DELETE", "website_media", before.id, before, null, 1, "Website media deleted");
    res.json({ ok: true });
  });

  app.post("/api/public/contact-leads", (req, res) => {
    const ipKey = clean(req.ip || req.socket?.remoteAddress, 120);
    if (rateLimited(`lead:${ipKey}`, 5, 10 * 60 * 1000)) return res.status(429).json({ error: "TOO_MANY_REQUESTS" });
    const body = req.body || {};
    const name = clean(body.name, 200); const email = clean(body.email, 320).toLowerCase();
    if (!name || !EMAIL_PATTERN.test(email) || !flag(body.consent_contact)) return res.status(400).json({ error: "VALID_CONTACT_AND_CONSENT_REQUIRED" });
    const serviceId = clean(body.service_id, 120) || null;
    const phone = clean(body.phone, 80);
    const serviceAddress = clean(body.service_address, 1000);
    if (serviceId) {
      const service = db.prepare("SELECT slug_en,slug_hu,title_en,title_hu FROM website_services WHERE id=? AND visible=1").get(serviceId);
      if (!service) return res.status(400).json({ error: "WEBSITE_SERVICE_NOT_AVAILABLE" });
      if (!phone || !serviceAddress || !clean(body.preferred_time, 240)) return res.status(400).json({ error: "SERVICE_PHONE_ADDRESS_AND_TIME_REQUIRED" });
      const concertService = /concert|koncert/i.test(`${service.slug_en} ${service.slug_hu} ${service.title_en} ${service.title_hu}`);
      if (concertService && [body.event_date, body.event_venue, body.instrument_requirements, body.rental_duration].some((value) => !clean(value, 3000))) {
        return res.status(400).json({ error: "CONCERT_SERVICE_DETAILS_REQUIRED" });
      }
    }
    const row = {
      id: identifier("LEAD"), lead_type: clean(body.lead_type || "SERVICE_CALLBACK", 40).toUpperCase(), name, email,
      phone, service_id: serviceId, message: clean(body.message, 5000),
      piano_brand: clean(body.piano_brand, 160), piano_model: clean(body.piano_model, 160),
      service_address: serviceAddress, preferred_time: clean(body.preferred_time, 240),
      event_date: clean(body.event_date, 80), event_venue: clean(body.event_venue, 1000),
      instrument_requirements: clean(body.instrument_requirements, 3000),
      rental_duration: clean(body.rental_duration, 300),
      preferred_contact: ["EMAIL", "PHONE", "EITHER"].includes(clean(body.preferred_contact, 20).toUpperCase()) ? clean(body.preferred_contact, 20).toUpperCase() : "EMAIL",
      language: body.language === "hu" ? "hu" : "en", consent_contact: 1, consent_marketing: flag(body.consent_marketing),
      source_path: clean(body.source_path, 1000), utm_source: clean(body.utm_source, 500), utm_medium: clean(body.utm_medium, 500), utm_campaign: clean(body.utm_campaign, 500)
    };
    db.prepare(`INSERT INTO website_contact_leads(id,lead_type,name,email,phone,service_id,piano_brand,piano_model,service_address,preferred_time,event_date,event_venue,instrument_requirements,rental_duration,message,preferred_contact,language,consent_contact,consent_marketing,source_path,utm_source,utm_medium,utm_campaign)
      VALUES(@id,@lead_type,@name,@email,@phone,@service_id,@piano_brand,@piano_model,@service_address,@preferred_time,@event_date,@event_venue,@instrument_requirements,@rental_duration,@message,@preferred_contact,@language,@consent_contact,@consent_marketing,@source_path,@utm_source,@utm_medium,@utm_campaign)`).run(row);
    res.status(201).json({ ok: true, id: row.id });
  });
  app.get("/api/website-contact-leads", auth, admin, (req, res) => {
    const status = clean(req.query.status, 20).toUpperCase();
    res.json(status && LEAD_STATUSES.has(status) ? db.prepare("SELECT * FROM website_contact_leads WHERE status=? ORDER BY created_at DESC").all(status) : db.prepare("SELECT * FROM website_contact_leads ORDER BY created_at DESC").all());
  });
  app.put("/api/website-contact-leads/:id", auth, admin, (req, res) => {
    const before = db.prepare("SELECT * FROM website_contact_leads WHERE id=?").get(req.params.id);
    if (!before) return res.status(404).json({ error: "WEBSITE_LEAD_NOT_FOUND" });
    const status = clean(req.body?.status || before.status, 40).toUpperCase();
    if (!LEAD_STATUSES.has(status)) return res.status(400).json({ error: "INVALID_LEAD_STATUS" });
    const assignee = clean(req.body?.assigned_user_id, 120) || null;
    if (assignee && !db.prepare("SELECT 1 FROM users WHERE id=? AND status='Active'").get(assignee)) return res.status(400).json({ error: "INVALID_LEAD_ASSIGNEE" });
    const contactDate = clean(req.body?.contact_date, 40) || null;
    const appointment = clean(req.body?.agreed_appointment_at, 40) || null;
    if (contactDate && Number.isNaN(new Date(contactDate).getTime())) return res.status(400).json({ error: "INVALID_LEAD_CONTACT_DATE" });
    if (appointment && Number.isNaN(new Date(appointment).getTime())) return res.status(400).json({ error: "INVALID_LEAD_APPOINTMENT" });
    if (status === "APPOINTMENT_SCHEDULED" && !appointment) return res.status(400).json({ error: "LEAD_APPOINTMENT_REQUIRED" });
    db.prepare("UPDATE website_contact_leads SET status=?,assigned_user_id=?,internal_notes=?,contact_date=?,agreed_appointment_at=?,updated_at=CURRENT_TIMESTAMP WHERE id=?")
      .run(status, assignee, clean(req.body?.internal_notes, 10000), contactDate, appointment, before.id);
    const after = db.prepare("SELECT * FROM website_contact_leads WHERE id=?").get(before.id);
    audit(req, "UPDATE", "website_leads", before.id, before, after, 1, "Website lead updated");
    res.json(after);
  });

  app.get("/api/public/device-token", (req, res) => {
    const nonce = crypto.randomBytes(24).toString("base64url");
    const signature = crypto.createHmac("sha256", deviceSecret).update(nonce).digest("base64url");
    res.setHeader("Cache-Control", "no-store");
    res.json({ device_token: `${nonce}.${signature}` });
  });

  function deviceHash(value) {
    const [nonce, signature] = clean(value, 300).split(".");
    if (!nonce || !signature) return "";
    const expected = crypto.createHmac("sha256", deviceSecret).update(nonce).digest("base64url");
    if (signature.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return "";
    return crypto.createHmac("sha256", deviceSecret).update(`repeat:${nonce}`).digest("hex");
  }

  app.post("/api/public/tracking-events", (req, res) => {
    if (!flag(req.body?.analytics_consent)) return res.status(204).end();
    const token = deviceHash(req.body?.device_token);
    if (!token) return res.status(400).json({ error: "INVALID_DEVICE_TOKEN" });
    if (rateLimited(`track:${token}`, 60, 60 * 1000)) return res.status(429).json({ error: "TOO_MANY_REQUESTS" });
    const metadata = req.body?.metadata && typeof req.body.metadata === "object" ? req.body.metadata : {};
    db.prepare(`INSERT INTO website_tracking_events(id,event_name,anonymous_session_hash,source_path,language,metadata_json,analytics_consent,marketing_consent)
      VALUES(?,?,?,?,?,?,?,?)`).run(identifier("MTRK"), clean(req.body?.event_name, 120), token, clean(req.body?.source_path, 1000), req.body?.language === "hu" ? "hu" : "en", JSON.stringify(metadata).slice(0, 10000), 1, flag(req.body?.marketing_consent));
    res.status(201).json({ ok: true });
  });

  app.get("/api/public/tracking-config", (_req, res) => {
    const rows = db.prepare("SELECT provider,status,public_config_json FROM website_integration_settings WHERE provider IN ('GA4','CLARITY') AND status IN ('CONFIGURED','CONNECTED')").all();
    const output = { ga4_measurement_id: "", clarity_project_id: "" };
    for (const row of rows) {
      const config = parseJson(row.public_config_json);
      if (row.provider === "GA4" && /^G-[A-Z0-9]{4,20}$/i.test(clean(config.measurement_id))) output.ga4_measurement_id = clean(config.measurement_id);
      if (row.provider === "CLARITY" && /^[A-Za-z0-9_-]{4,80}$/.test(clean(config.project_id))) output.clarity_project_id = clean(config.project_id);
    }
    res.setHeader("Cache-Control", "public, max-age=60, stale-while-revalidate=300");
    res.json(output);
  });

  app.get("/api/public/website-seo", (_req, res) => {
    const row = db.prepare("SELECT setting_value,updated_at FROM app_settings WHERE setting_key='website_seo_settings'").get();
    res.setHeader("Cache-Control", "public, max-age=60, stale-while-revalidate=300");
    const value=normalizeSeoSettings(parseJson(row?.setting_value, {}));
    const published=new Set(pageEntries(db).map(page=>page.keyword_key));
    for(const lang of ["en","hu"])value["page_keywords_"+lang]=Object.fromEntries(Object.entries(value["page_keywords_"+lang]).filter(([key])=>published.has(key)));
    res.json({ ...value, updated_at: row?.updated_at || null });
  });

  app.get("/api/marketing/overview", auth, admin, (_req, res) => {
    const integrations = db.prepare("SELECT provider,status,public_config_json,last_tested_at,last_sync_at,last_error,updated_at FROM website_integration_settings ORDER BY provider").all().map((row) => ({ ...row, public_config: parseJson(row.public_config_json) }));
    const metrics = db.prepare(`SELECT event_name,COUNT(*) AS count,COUNT(DISTINCT anonymous_session_hash) AS unique_sessions FROM website_tracking_events
      WHERE created_at>=datetime('now','-30 days') GROUP BY event_name ORDER BY count DESC`).all();
    const leads = db.prepare("SELECT status,COUNT(*) AS count FROM website_contact_leads GROUP BY status").all();
    res.json({ integrations, metrics, leads, note: "Only consented first-party measurements are shown. Disconnected providers never return fabricated data." });
  });

  app.get("/api/marketing/seo", auth, admin, (_req, res) => {
    const row = db.prepare("SELECT setting_value,updated_at,updated_by FROM app_settings WHERE setting_key='website_seo_settings'").get();
    res.json({ ...normalizeSeoSettings(parseJson(row?.setting_value, {})), updated_at: row?.updated_at || null, updated_by: row?.updated_by || null });
  });

  app.put("/api/marketing/seo", auth, admin, (req, res) => {
    const beforeRow = db.prepare("SELECT setting_value FROM app_settings WHERE setting_key='website_seo_settings'").get();
    const prior=normalizeSeoSettings(parseJson(beforeRow?.setting_value,{}));
    const next = normalizeSeoSettings(req.body || {}, false);
    const known=new Set(pageEntries(db,{includeHidden:true}).map(page=>page.keyword_key));
    for(const lang of ["en","hu"]){const name="page_keywords_"+lang;for(const [key,value] of Object.entries(prior[name]))if(dynamicKey(key)&&!Object.hasOwn(next[name],key))next[name][key]=value;
      if(Object.keys(next[name]).some(key=>dynamicKey(key)&&!known.has(key)&&!Object.hasOwn(prior[name],key)))return res.status(400).json({error:"SEO_INVALID_ASSIGNMENTS"});
    }
    db.transaction(()=>{
      db.prepare(`INSERT INTO app_settings(setting_key,setting_value,updated_by,updated_at)
        VALUES(?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(setting_key) DO UPDATE SET setting_value=excluded.setting_value,
        updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP`)
        .run("website_seo_settings", JSON.stringify(next), req.user.name || req.user.id || "SUPERADMIN");
      keywordStore.sync();
    })();
    audit(req, "UPDATE", "marketing_seo", "website", parseJson(beforeRow?.setting_value, {}), next, 1, "Website SEO keywords and page targeting updated");
    const saved = db.prepare("SELECT setting_value,updated_at,updated_by FROM app_settings WHERE setting_key='website_seo_settings'").get();
    res.json({ ...normalizeSeoSettings(parseJson(saved?.setting_value, {}), false), updated_at: saved?.updated_at || null, updated_by: saved?.updated_by || null });
  });

  app.get("/api/marketing/heatmap", auth, admin, (req, res) => {
    const days = Math.min(90, Math.max(1, Number.parseInt(req.query.days, 10) || 30));
    const sourcePath = clean(req.query.path, 1000);
    const where = ["event_name='heatmap_batch'", "created_at>=datetime('now', ?)"];
    const params = [`-${days} days`];
    if (sourcePath) { where.push("source_path=?"); params.push(sourcePath); }
    const rows = db.prepare(`SELECT source_path,anonymous_session_hash,metadata_json,created_at FROM website_tracking_events WHERE ${where.join(" AND ")} ORDER BY created_at DESC LIMIT 5000`).all(...params);
    const cells = new Map();
    const exitCells = new Map();
    const sessions = new Set();
    let pointerSamples = 0;
    let clicks = 0;
    let maxScroll = 0;
    let totalDuration = 0;
    let durationSamples = 0;
    const addCell = (collection, x, y, value) => {
      const safeX = Math.min(23, Math.max(0, Number.parseInt(x, 10) || 0));
      const safeY = Math.min(31, Math.max(0, Number.parseInt(y, 10) || 0));
      const key = `${safeX}:${safeY}`;
      collection.set(key, (collection.get(key) || 0) + Math.min(1000, Math.max(0, Number(value) || 0)));
    };
    rows.forEach((row) => {
      sessions.add(row.anonymous_session_hash);
      const metadata = parseJson(row.metadata_json, {});
      pointerSamples += Math.min(100000, Math.max(0, Number(metadata.pointer_samples) || 0));
      clicks += Math.min(100000, Math.max(0, Number(metadata.clicks) || 0));
      const scroll = Math.min(1, Math.max(0, Number(metadata.max_scroll_ratio) || 0));
      maxScroll = Math.max(maxScroll, scroll);
      const duration = Math.min(86400000, Math.max(0, Number(metadata.duration_ms) || 0));
      if (duration) { totalDuration += duration; durationSamples += 1; }
      Object.entries(metadata.cells && typeof metadata.cells === "object" ? metadata.cells : {}).slice(0, 500).forEach(([key, value]) => {
        const [x, y] = String(key).split(":");
        const move = typeof value === "object" ? value.move : value;
        const click = typeof value === "object" ? value.click : 0;
        addCell(cells, x, y, move);
        if (click) addCell(cells, x, y, click * 3);
      });
      const exit = metadata.exit_cell && typeof metadata.exit_cell === "object" ? metadata.exit_cell : null;
      if (exit) addCell(exitCells, exit.x, exit.y, 1);
    });
    const paths = db.prepare("SELECT source_path,COUNT(*) AS batches,COUNT(DISTINCT anonymous_session_hash) AS unique_sessions FROM website_tracking_events WHERE event_name='heatmap_batch' AND created_at>=datetime('now', ?) GROUP BY source_path ORDER BY batches DESC LIMIT 100").all(`-${days} days`);
    res.json({
      days,
      path: sourcePath,
      paths,
      cells: [...cells.entries()].map(([key, value]) => { const [x, y] = key.split(":"); return { x: Number(x), y: Number(y), value }; }),
      exit_cells: [...exitCells.entries()].map(([key, value]) => { const [x, y] = key.split(":"); return { x: Number(x), y: Number(y), value }; }),
      totals: { batches: rows.length, unique_sessions: sessions.size, pointer_samples: pointerSamples, clicks, max_scroll_ratio: maxScroll, average_duration_ms: durationSamples ? Math.round(totalDuration / durationSamples) : 0 }
    });
  });

  app.get("/api/marketing/integrations", auth, admin, (_req, res) => res.json(PROVIDERS.size ? [...PROVIDERS].map((provider) => {
    if (["GA4","CLARITY","SEARCH_CONSOLE"].includes(provider)) return getIntegrationProvider(db, provider, env);
    const row = db.prepare("SELECT * FROM website_integration_settings WHERE provider=?").get(provider);
    return row ? { provider, status: row.status, config: parseJson(row.public_config_json), has_secret: Boolean(row.encrypted_secret), last_tested_at: row.last_tested_at, last_sync_at: row.last_sync_at, last_error: row.last_error } : { provider, status: "DISCONNECTED", config: {}, has_secret: false };
  }) : []));

  app.put("/api/marketing/integrations/:provider", auth, requireSuperadmin, (req, res) => {
    const provider = clean(req.params.provider, 40).toUpperCase();
    if (!PROVIDERS.has(provider)) return res.status(404).json({ error: "INTEGRATION_PROVIDER_NOT_FOUND" });
    if (["GA4","CLARITY","SEARCH_CONSOLE"].includes(provider)) {
      try { saveIntegrationProvider(db, provider, req.body || {}, req.user, env); return res.json(getIntegrationProvider(db, provider, env)); }
      catch (error) { return res.status(error.status || 400).json({ error: error.message }); }
    }
    const config = {client_id:clean(req.body?.config?.client_id,300)};
    if(!/\.apps\.googleusercontent\.com$/.test(config.client_id))return res.status(400).json({error:"GOOGLE_OAUTH_CLIENT_ID_INVALID"});
    const prior=db.prepare("SELECT public_config_json,encrypted_secret,status FROM website_integration_settings WHERE provider=?").get(provider);
    if(!req.body?.secret&&(!prior?.encrypted_secret||parseJson(prior.public_config_json).client_id!==config.client_id))return res.status(400).json({error:"GOOGLE_OAUTH_CLIENT_SECRET_REQUIRED"});
    if(!req.body?.secret&&prior?.status==="CONNECTED")return res.json({provider,status:prior.status,config,has_secret:true});
    if (req.body?.secret && !cipher.ready()) return res.status(503).json({ error: "SYSTEM_INTEGRATION_ENCRYPTION_KEY_REQUIRED" });
    const secret = clean(req.body?.secret, 10000);
    db.prepare(`INSERT INTO website_integration_settings(provider,status,public_config_json,encrypted_secret,updated_by_user_id,updated_at)
      VALUES(?,?,?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(provider) DO UPDATE SET status=excluded.status,public_config_json=excluded.public_config_json,
      encrypted_secret=CASE WHEN excluded.encrypted_secret IS NULL THEN website_integration_settings.encrypted_secret ELSE excluded.encrypted_secret END,updated_by_user_id=excluded.updated_by_user_id,updated_at=CURRENT_TIMESTAMP`)
      .run(provider, "CONFIGURED", JSON.stringify(config).slice(0, 20000), secret ? cipher.encrypt(secret) : null, req.user.id);
    res.json({ provider, status: "CONFIGURED", config, has_secret: Boolean(secret || db.prepare("SELECT encrypted_secret FROM website_integration_settings WHERE provider=?").get(provider)?.encrypted_secret) });
  });

  app.post("/api/marketing/integrations/:provider/test", auth, admin, async (req, res) => {
    const provider = clean(req.params.provider, 40).toUpperCase();
    if (["GA4","CLARITY","SEARCH_CONSOLE"].includes(provider)) {
      try { const details = await testIntegrationProvider({ db, provider, body: req.body || {}, env }); return res.json({ ok: true, provider, ...details }); }
      catch (error) { return res.status(error.status || 400).json({ ok: false, provider, error: error.message }); }
    }
    const row = db.prepare("SELECT * FROM website_integration_settings WHERE provider=?").get(provider);
    if (!row) return res.status(404).json({ error: "INTEGRATION_NOT_CONFIGURED" });
    const config = parseJson(row.public_config_json);
    const valid = provider === "GOOGLE_OAUTH" && /\.apps\.googleusercontent\.com$/.test(clean(config.client_id)) && Boolean(row.encrypted_secret);
    db.prepare("UPDATE website_integration_settings SET status=?,last_tested_at=CURRENT_TIMESTAMP,last_error=?,updated_at=CURRENT_TIMESTAMP WHERE provider=?").run(valid ? row.status : "ERROR", valid ? null : "INVALID_OR_INCOMPLETE_CONFIGURATION", provider);
    res.status(valid ? 200 : 400).json({ ok: valid, provider, status: valid ? row.status : "ERROR", live_data: false });
  });
  app.post("/api/marketing/google/connect", auth, requireSuperadmin, (req, res) => {
    const row = db.prepare("SELECT * FROM website_integration_settings WHERE provider='GOOGLE_OAUTH'").get();
    const config = parseJson(row?.public_config_json);
    if (!row || !/\.apps\.googleusercontent\.com$/.test(clean(config.client_id)) || !row.encrypted_secret) return res.status(400).json({ error: "GOOGLE_OAUTH_NOT_CONFIGURED" });
    if(!cipher.ready())return res.status(503).json({error:"SYSTEM_INTEGRATION_ENCRYPTION_KEY_REQUIRED"});
    const rawState = crypto.randomBytes(32).toString("base64url");
    const stateHash = crypto.createHash("sha256").update(rawState).digest("hex");
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    db.prepare("DELETE FROM website_integration_oauth_states WHERE datetime(expires_at)<=CURRENT_TIMESTAMP").run();
    db.prepare("INSERT INTO website_integration_oauth_states(state_hash,provider,user_id,expires_at) VALUES(?,'GOOGLE',?,?)").run(stateHash, req.user.id, expiresAt);
    const redirectUri = `${baseUrl}/api/marketing/google/callback`;
    const query = new URLSearchParams({
      client_id: clean(config.client_id), redirect_uri: redirectUri, response_type: "code", access_type: "offline", prompt: "consent",
      include_granted_scopes: "true", state: rawState,
      scope: "openid email "+(req.body?.sitemap_write===true?"https://www.googleapis.com/auth/webmasters":"https://www.googleapis.com/auth/webmasters.readonly")+" https://www.googleapis.com/auth/analytics.readonly"+(req.body?.keyword_planning===true?" https://www.googleapis.com/auth/adwords":"")
    });
    res.json({ authorization_url: `https://accounts.google.com/o/oauth2/v2/auth?${query.toString()}`, redirect_uri: redirectUri, expires_at: expiresAt });
  });

  app.get("/api/marketing/google/callback", async (req, res) => {
    const stateHash = crypto.createHash("sha256").update(clean(req.query.state, 500)).digest("hex");
    const state = db.prepare("SELECT * FROM website_integration_oauth_states WHERE state_hash=? AND datetime(expires_at)>CURRENT_TIMESTAMP").get(stateHash);
    if (!state || !clean(req.query.code, 3000)) return res.status(400).send("Google OAuth state expired or invalid.");
    db.prepare("DELETE FROM website_integration_oauth_states WHERE state_hash=?").run(stateHash);
    const row = db.prepare("SELECT * FROM website_integration_settings WHERE provider='GOOGLE_OAUTH'").get();
    const config = parseJson(row?.public_config_json);
    let storedSecret;
    try { storedSecret = cipher.decrypt(row?.encrypted_secret); } catch (_error) { return res.status(400).send("Google OAuth secret cannot be decrypted."); }
    const prior = parseJson(storedSecret, null);
    const clientSecret = typeof prior === "object" && prior?.client_secret ? prior.client_secret : storedSecret;
    try {
      const tokenResponse = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ code: clean(req.query.code, 3000), client_id: clean(config.client_id), client_secret: clientSecret, redirect_uri: `${baseUrl}/api/marketing/google/callback`, grant_type: "authorization_code" }),redirect:"error",signal:AbortSignal.timeout(20000) });
      const tokens = await tokenResponse.json();
      if (!tokenResponse.ok || !tokens.access_token) throw new Error(clean(tokens.error_description || tokens.error || "GOOGLE_TOKEN_EXCHANGE_FAILED", 500));
      if(!tokens.refresh_token&&prior?.tokens?.refresh_token)tokens.refresh_token=prior.tokens.refresh_token;
      tokens.expires_at = Date.now() + Number(tokens.expires_in || 3600) * 1000;
      db.prepare("UPDATE website_integration_settings SET status='CONNECTED',encrypted_secret=?,last_tested_at=CURRENT_TIMESTAMP,last_error=NULL,updated_at=CURRENT_TIMESTAMP WHERE provider='GOOGLE_OAUTH'")
        .run(cipher.encrypt(JSON.stringify({ client_secret: clientSecret, tokens })));
      res.redirect(`${baseUrl}/#seo`);
    } catch (error) {
      db.prepare("UPDATE website_integration_settings SET status='ERROR',last_error=?,updated_at=CURRENT_TIMESTAMP WHERE provider='GOOGLE_OAUTH'").run("GOOGLE_OAUTH_TOKEN_EXCHANGE_FAILED");
      res.status(502).send("Google OAuth token exchange failed.");
    }
  });

  app.get("/api/marketing/google/resources", auth, admin, async (req, res) => {
    res.setHeader("Cache-Control","no-store");
    if(rateLimited("google-resources:"+req.user.id,5,60000))return res.status(429).json({error:"SEO_LOCAL_QUOTA"});
    try {
      const token=await marketingGoogleAccessToken(db,env);
      const sites=await providerJson(fetch,"https://www.googleapis.com/webmasters/v3/sites",token);
      if(!sites||typeof sites!=="object"||Array.isArray(sites)||sites.siteEntry!==undefined&&!Array.isArray(sites.siteEntry))throw new Error("SEO_PROVIDER_INVALID_RESPONSE");
      const accounts=[];let pageToken="";
      for(let page=0;page<20;page++){
        const query=new URLSearchParams({pageSize:"200",...(pageToken?{pageToken}:{})});
        const data=await providerJson(fetch,"https://analyticsadmin.googleapis.com/v1beta/accountSummaries?"+query,token);
        if(!data||typeof data!=="object"||Array.isArray(data)||data.accountSummaries!==undefined&&!Array.isArray(data.accountSummaries))throw new Error("SEO_PROVIDER_INVALID_RESPONSE");
        accounts.push(...(data.accountSummaries||[]));
        pageToken=data.nextPageToken||"";
        if(!pageToken)break;
      }
      if(pageToken)throw new Error("SEO_RESOURCE_PAGE_LIMIT");
      db.prepare("UPDATE website_integration_settings SET last_sync_at=CURRENT_TIMESTAMP,last_error=NULL WHERE provider='GOOGLE_OAUTH'").run();
      res.json({search_console_sites:sites.siteEntry||[],analytics_accounts:accounts,live_data:true});
    }catch(error){
      const code=/^(?:SEO_|GOOGLE_OAUTH_)[A-Z0-9_]+$/.test(error.message||"")?error.message:"GOOGLE_RESOURCE_SYNC_FAILED";
      db.prepare("UPDATE website_integration_settings SET last_error=? WHERE provider='GOOGLE_OAUTH'").run(code);
      res.status(error.status===429?429:502).json({error:code});
    }
  });
  app.delete("/api/marketing/integrations/:provider", auth, requireSuperadmin, (req, res) => {
    const provider = clean(req.params.provider, 40).toUpperCase();
    if (["GA4","CLARITY","SEARCH_CONSOLE"].includes(provider)) return res.status(409).json({ error: "USE_SYSTEM_INTEGRATIONS_DELETE_FLOW" });
    if (!PROVIDERS.has(provider)) return res.status(404).json({ error: "INTEGRATION_PROVIDER_NOT_FOUND" });
    db.prepare("DELETE FROM website_integration_settings WHERE provider=?").run(provider);
    res.json({ ok: true });
  });

  app.get("/api/marketing/campaigns", auth, admin, (_req, res) => res.json(db.prepare("SELECT * FROM marketing_campaigns ORDER BY updated_at DESC").all()));
  app.post("/api/marketing/campaigns", auth, admin, (req, res) => {
    const body = req.body || {};
    if (!clean(body.name) || !clean(body.utm_campaign) || !/^https?:\/\//.test(clean(body.destination_url))) return res.status(400).json({ error: "CAMPAIGN_REQUIRED_FIELDS" });
    const row = { id: identifier("MCMP"), name: clean(body.name, 300), utm_source: clean(body.utm_source, 200), utm_medium: clean(body.utm_medium, 200), utm_campaign: clean(body.utm_campaign, 200), utm_term: clean(body.utm_term, 200), utm_content: clean(body.utm_content, 200), destination_url: clean(body.destination_url, 1500), active: flag(body.active, true), user_id: req.user.id };
    db.prepare(`INSERT INTO marketing_campaigns(id,name,utm_source,utm_medium,utm_campaign,utm_term,utm_content,destination_url,active,created_by_user_id)
      VALUES(@id,@name,@utm_source,@utm_medium,@utm_campaign,@utm_term,@utm_content,@destination_url,@active,@user_id)`).run(row);
    res.status(201).json(db.prepare("SELECT * FROM marketing_campaigns WHERE id=?").get(row.id));
  });
  app.put("/api/marketing/campaigns/:id", auth, admin, (req, res) => {
    const before = db.prepare("SELECT * FROM marketing_campaigns WHERE id=?").get(req.params.id);
    if (!before) return res.status(404).json({ error: "MARKETING_CAMPAIGN_NOT_FOUND" });
    const body = { ...before, ...(req.body || {}) };
    if (!clean(body.name) || !clean(body.utm_campaign) || !/^https?:\/\//.test(clean(body.destination_url))) return res.status(400).json({ error: "CAMPAIGN_REQUIRED_FIELDS" });
    db.prepare(`UPDATE marketing_campaigns SET name=?,utm_source=?,utm_medium=?,utm_campaign=?,utm_term=?,utm_content=?,destination_url=?,active=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`)
      .run(clean(body.name, 300), clean(body.utm_source, 200), clean(body.utm_medium, 200), clean(body.utm_campaign, 200), clean(body.utm_term, 200), clean(body.utm_content, 200), clean(body.destination_url, 1500), flag(body.active, true), before.id);
    const after = db.prepare("SELECT * FROM marketing_campaigns WHERE id=?").get(before.id);
    audit(req, "UPDATE", "marketing_campaigns", before.id, before, after, 1, "Marketing campaign updated");
    res.json(after);
  });
  app.delete("/api/marketing/campaigns/:id", auth, admin, (req, res) => {
    const before = db.prepare("SELECT * FROM marketing_campaigns WHERE id=?").get(req.params.id);
    if (!before) return res.status(404).json({ error: "MARKETING_CAMPAIGN_NOT_FOUND" });
    db.prepare("DELETE FROM marketing_campaigns WHERE id=?").run(before.id);
    audit(req, "DELETE", "marketing_campaigns", before.id, before, null, 1, "Marketing campaign deleted");
    res.json({ ok: true });
  });

  app.delete("/api/demo-content", auth, requireSuperadmin, (req, res) => {
    const removed = db.transaction(() => {
      const result = {};
      result.artists = db.prepare("DELETE FROM website_artists WHERE is_sample=1").run().changes;
      result.pianos = db.prepare("DELETE FROM website_showroom_pianos WHERE is_sample=1").run().changes;
      result.services = db.prepare("DELETE FROM website_services WHERE is_sample=1").run().changes;
      result.reviews = db.prepare("DELETE FROM website_reviews WHERE is_sample=1").run().changes;
      db.prepare("DELETE FROM app_settings WHERE setting_key='website_sample_content_v1'").run();
      db.prepare("DELETE FROM app_settings WHERE setting_key=?").run(SAMPLE_VERSION_KEY);
      return result;
    })();
    res.json({ ok: true, removed });
  });
  return {seoRuntime:keywordStore.runtime};
}

module.exports = { registerWebsitePlatformRoutes, localizedArtist, createCipher };
