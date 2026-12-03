"use strict";

const crypto = require("node:crypto");
const { lookupSteinwayReference, isSteinwayBrand } = require("./steinway-reference");
const { SETTING_KEY, brandGroups, savedBrandOrder, reorderPianoRows, validateOrder } = require("./website-display-order");
const { brandFor,activePianoRows,seedBrands } = require("./website-brand-registry");

function cleanText(value, max = 20000) {
  return String(value ?? "").replace(/\u0000/g, "").trim().slice(0, max);
}

function newId(prefix) {
  return `${prefix}-${Date.now()}-${crypto.randomBytes(6).toString("hex")}`;
}

function bool(value, fallback = false) {
  if (value === undefined || value === null || value === "") return fallback ? 1 : 0;
  return [true, 1, "1", "true", "on", "yes"].includes(value) ? 1 : 0;
}

function imageUrl(value, erpBaseUrl) {
  const path = cleanText(value, 1000);
  return path.startsWith("/uploads/") && erpBaseUrl ? `${erpBaseUrl}${path}` : path;
}

function normalizeGallery(value, maxItems = 12) {
  let source = value;
  if (!Array.isArray(source)) {
    try { source = JSON.parse(String(value || "[]")); } catch (_error) { source = []; }
  }
  if (!Array.isArray(source)) source = [];
  return source.slice(0, maxItems).map((item) => {
    const entry = typeof item === "string" ? { url: item } : (item && typeof item === "object" ? item : {});
    const url = cleanText(entry.url || entry.image_url, 1000);
    if (!url || (!/^https?:\/\//i.test(url) && !url.startsWith("/"))) return null;
    return { url, alt_en: cleanText(entry.alt_en, 500), alt_hu: cleanText(entry.alt_hu, 500) };
  }).filter(Boolean);
}

function localized(row, language, erpBaseUrl) {
  const lang = language === "hu" ? "hu" : "en";
  const gallery = normalizeGallery(row.gallery_json).map((item) => ({
    url: imageUrl(item.url, erpBaseUrl),
    alt: item[`alt_${lang}`] || row[`image_alt_${lang}`] || row[`title_${lang}`] || "Klavierhaus"
  }));
  const value = {
    id: row.id,
    slug: row[`slug_${lang}`] || "",
    alternate_slug: row[`slug_${lang === "hu" ? "en" : "hu"}`] || "",
    title: row[`title_${lang}`] || "",
    summary: row[`summary_${lang}`] || "",
    description: row[`description_${lang}`] || "",
    role: row[`role_${lang}`] || "",
    quote: row[`quote_${lang}`] || "",
    image_url: imageUrl(row.image_url || row.portrait_url, erpBaseUrl),
    image_alt: row[`image_alt_${lang}`] || row[`portrait_alt_${lang}`] || row[`title_${lang}`] || row.person_name || "Klavierhaus",
    gallery
  };
  if (row.person_name !== undefined) value.person_name = row.person_name;
  if (row.brand !== undefined) value.brand = row.brand;
  if (row.model !== undefined) value.model = row.model;
  if (row.serial_no !== undefined) value.serial_no = row.serial_no;
  if (row.size_cm !== undefined) value.size_cm = row.size_cm;
  if (row.size_in !== undefined) value.size_in = row.size_in;
  if (row.size_display !== undefined) value.size_display = row.size_display;
  if (row.build_year !== undefined) { value.build_year = row.build_year ? Number(row.build_year) : null; value.age = value.build_year ? Math.max(0, new Date().getFullYear() - value.build_year) : null; }
  if (row.availability_status !== undefined) value.availability_status = row.availability_status;
  if (row.featured !== undefined) value.featured = Number(row.featured) === 1;
  if (row.price_cents !== undefined) value.price_cents = row.price_cents;
  if (row.sale_price_cents !== undefined) value.sale_price_cents = row.sale_price_cents;
  return value;
}

function pianoPricing(body) {
  const price = body.price_cents === "" || body.price_cents == null ? null : Number(body.price_cents);
  const sale = body.sale_price_cents === "" || body.sale_price_cents == null ? null : Number(body.sale_price_cents);
  const valid = n => n === null || (Number.isSafeInteger(n) && n >= 0 && n <= 999999999999);
  if (!valid(price) || !valid(sale) || (sale !== null && (price === null || sale >= price))) throw new Error("INVALID_PIANO_PRICE");
  return { price_cents: price, sale_price_cents: sale };
}

function slugify(value){return cleanText(value,300).normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"")||"item";}

function uniqueSlug(db, table, column, title, excludeId = "") {
  return require("./seo-page-registry").allocateSlug(db,table,column,slugify(title),excludeId);
}

function registerWebsiteCatalogRoutes({ app, db, auth, permit, audit, erpBaseUrl = "" }) {
  const admin = permit("ADMIN");
  const baseUrl = String(erpBaseUrl || "").replace(/\/$/, "");

  function sendError(res, error, fallback) {
    const code = cleanText(error?.message || fallback, 120) || fallback;
    res.status(String(error?.message || "").includes("UNIQUE") ? 409 : 400).json({ error: code });
  }

  // Only published, non-hidden piano brands receive customer-facing positions.
  function publicPianoRows() {
    return activePianoRows(db);
  }
  function displayedPianoGroups() {
    const fromPianos=brandGroups(publicPianoRows(),savedBrandOrder(db));
    const bySlug=new Map(fromPianos.map(row=>[row.id,row]));
    const all=db.prepare("SELECT slug,name,archived FROM website_piano_brands WHERE archived=0 ORDER BY created_at,slug").all();
    for(const row of all) {
      const current=bySlug.get(row.slug);
      bySlug.set(row.slug,{id:row.slug,label:row.name,count:current?.count||0});
    }
    const preference=new Map(savedBrandOrder(db).map((id,index)=>[id,index]));
    return [...bySlug.values()].sort((a,b)=>(preference.get(a.id)??Infinity)-(preference.get(b.id)??Infinity)
      ||(fromPianos.findIndex(row=>row.id===a.id)+1||9999)-(fromPianos.findIndex(row=>row.id===b.id)+1||9999)
      ||a.label.localeCompare(b.label)).map((row,index)=>({...row,position:index+1}));
  }
  function visibleServices() {
    return db.prepare("SELECT id,title_en,title_hu,sort_order FROM website_services WHERE visible=1 ORDER BY sort_order,created_at,id").all();
  }
  function orderItems(rows, label) {
    return rows.map((row, index) => ({ id: row.id, label: row[label] || row.title_en || row.id, position: index + 1 }));
  }

  app.get("/api/website-catalog-order/pianos", auth, admin, (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json({ items: displayedPianoGroups() });
  });

  app.put("/api/website-catalog-order/pianos", auth, admin, (req, res) => {
    try {
      const change = db.transaction(() => {
        const before = displayedPianoGroups();
        const ids = validateOrder(req.body?.ids, before.map((row) => row.id));
        db.prepare("INSERT INTO app_settings(setting_key,setting_value,updated_by,updated_at) "+
          "VALUES(?,?,?,CURRENT_TIMESTAMP) "+
          "ON CONFLICT(setting_key) DO UPDATE SET setting_value=excluded.setting_value,updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP")
          .run(SETTING_KEY, JSON.stringify(ids), req.user.name || req.user.id);
        return { before, after: displayedPianoGroups() };
      })();
      audit(req, "REORDER", "website_piano_brands", SETTING_KEY,
        { ids: change.before.map((row) => row.id) }, { ids: change.after.map((row) => row.id) }, 1, "Public piano brand order updated");
      res.setHeader("Cache-Control", "no-store");
      res.json({ items: change.after });
    } catch (error) {
      res.status(400).json({ error: error.message === "INVALID_DISPLAY_ORDER" ? "INVALID_DISPLAY_ORDER" : "PIANO_BRAND_ORDER_FAILED" });
    }
  });

  function instrumentOrder() {
    const manual=db.prepare("SELECT setting_value FROM app_settings WHERE setting_key='website_piano_instrument_order_enabled'").get()?.setting_value==='1';
    return db.prepare("SELECT id,brand,model,title_en,sort_order FROM website_showroom_pianos ORDER BY "+(manual?"sort_order,created_at,id":"featured DESC,sort_order,created_at,id")).all();
  }
  app.get("/api/website-catalog-order/instruments", auth, admin, (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const rows=instrumentOrder();
    res.json({ items: rows.map((row,index)=>({...row,label: [row.brand,row.model||row.title_en].filter(Boolean).join(" · "),position:index+1})) });
  });
  app.put("/api/website-catalog-order/instruments", auth, admin, (req, res) => {
    try {
      const change=db.transaction(()=>{
        const before=instrumentOrder().map(row=>row.id);
        const ids=validateOrder(req.body?.ids,before);
        const update=db.prepare("UPDATE website_showroom_pianos SET sort_order=?,updated_by_user_id=?,updated_at=CURRENT_TIMESTAMP WHERE id=?");
        ids.forEach((id,index)=>update.run(index+1,req.user.id,id));
        db.prepare("INSERT INTO app_settings(setting_key,setting_value,updated_by,updated_at) VALUES('website_piano_instrument_order_enabled','1',?,CURRENT_TIMESTAMP) ON CONFLICT(setting_key) DO UPDATE SET setting_value='1',updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP").run(req.user.name||req.user.id);
        return {before,after:ids};
      })();
      audit(req,"REORDER","website_showroom_pianos","all",{ids:change.before},{ids:change.after},1,"Individual public piano order updated");
      res.setHeader("Cache-Control","no-store");
      res.json({items:change.after.map((id,index)=>({id,position:index+1}))});
    }catch(error){res.status(400).json({error:error.message==="INVALID_DISPLAY_ORDER"?"INVALID_DISPLAY_ORDER":"PIANO_ORDER_FAILED"});}
  });

  app.get("/api/website-catalog-order/services", auth, admin, (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json({ items: orderItems(visibleServices(), "title_en") });
  });

  app.put("/api/website-catalog-order/services", auth, admin, (req, res) => {
    try {
      const change = db.transaction(() => {
        const before = visibleServices();
        const ids = validateOrder(req.body?.ids, before.map((row) => row.id));
        const update = db.prepare("UPDATE website_services SET sort_order=?,updated_by_user_id=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND visible=1");
        ids.forEach((id, index) => update.run(index + 1, req.user.id, id));
        return { before: before.map((row) => row.id), after: orderItems(visibleServices(), "title_en") };
      })();
      audit(req, "REORDER", "website_services", "public_display_order",
        { ids: change.before }, { ids: change.after.map((row) => row.id) }, 1, "Public service display order updated");
      res.setHeader("Cache-Control", "no-store");
      res.json({ items: change.after });
    } catch (error) {
      res.status(400).json({ error: error.message === "INVALID_DISPLAY_ORDER" ? "INVALID_DISPLAY_ORDER" : "SERVICE_ORDER_FAILED" });
    }
  });

  app.get("/api/public/website-reviews", (req, res) => {
    const language = req.query.lang === "hu" ? "hu" : "en";
    const rows = db.prepare(`SELECT r.*
      FROM website_reviews r
      WHERE r.visible=1 ORDER BY r.sort_order,r.created_at`).all();
    res.setHeader("Cache-Control", "public, max-age=30, stale-while-revalidate=120");
    res.json(rows.map((row) => ({ ...localized({ ...row, image_url: row.portrait_url }, language, baseUrl), event_slug: null })));
  });

  app.get("/api/public/showroom-pianos", (req, res) => {
    const language = req.query.lang === "hu" ? "hu" : "en";
    const rows = reorderPianoRows(publicPianoRows(), savedBrandOrder(db));
    res.setHeader("Cache-Control", "no-store");
    res.json(rows.map((row) => ({ ...localized(row, language, baseUrl), brand_slug: row.brand_slug, brand_label: row.brand_label })));
  });

  app.get("/api/public/showroom-pianos/:slug", (req, res) => {
    const language = req.query.lang === "hu" ? "hu" : "en";
    const column = language === "hu" ? "slug_hu" : "slug_en";
    const row = db.prepare(`SELECT * FROM website_showroom_pianos WHERE ${column}=? AND published=1 AND availability_status<>'HIDDEN'`).get(req.params.slug);
    if (!row || brandFor(db,row.brand)?.archived) return res.status(404).json({ error: "SHOWROOM_PIANO_NOT_FOUND" });
    const brand=brandFor(db,row.brand);
    res.json({ ...localized(row,language,baseUrl),brand_slug:brand?.slug||null,brand_label:brand?.name||row.brand });
  });

  app.get("/api/public/website-services", (req, res) => {
    const language = req.query.lang === "hu" ? "hu" : "en";
    const rows = db.prepare("SELECT * FROM website_services WHERE visible=1 ORDER BY sort_order,created_at,id").all();
    res.setHeader("Cache-Control", "no-store");
    res.json(rows.map((row) => localized(row, language, baseUrl)));
  });

  app.get("/api/public/website-services/:slug", (req, res) => {
    const language = req.query.lang === "hu" ? "hu" : "en";
    const column = language === "hu" ? "slug_hu" : "slug_en";
    const row = db.prepare(`SELECT * FROM website_services WHERE ${column}=? AND visible=1`).get(req.params.slug);
    if (!row) return res.status(404).json({ error: "WEBSITE_SERVICE_NOT_FOUND" });
    res.json(localized(row, language, baseUrl));
  });

  app.get("/api/website-reviews", auth, admin, (_req, res) => {
    res.json(db.prepare("SELECT * FROM website_reviews ORDER BY sort_order,created_at").all());
  });

  app.post("/api/website-reviews", auth, admin, (req, res) => {
    const value = {
      id: newId("WREV"), person_name: cleanText(req.body?.person_name, 200),
      role_en: cleanText(req.body?.role_en, 300), role_hu: cleanText(req.body?.role_hu, 300),
      quote_en: cleanText(req.body?.quote_en, 5000), quote_hu: cleanText(req.body?.quote_hu, 5000),
      portrait_url: cleanText(req.body?.portrait_url, 1000), portrait_alt_en: cleanText(req.body?.portrait_alt_en, 500),
      portrait_alt_hu: cleanText(req.body?.portrait_alt_hu, 500),
      visible: bool(req.body?.visible, true), sort_order: Number(req.body?.sort_order || 0), user_id: req.user.id
    };
    if (!value.person_name || !value.quote_en || !value.quote_hu || !value.portrait_url) return res.status(400).json({ error: "REVIEW_REQUIRED_FIELDS" });
    try {
      db.prepare(`INSERT INTO website_reviews(id,person_name,role_en,role_hu,quote_en,quote_hu,portrait_url,portrait_alt_en,portrait_alt_hu,visible,sort_order,created_by_user_id,updated_by_user_id)
        VALUES(@id,@person_name,@role_en,@role_hu,@quote_en,@quote_hu,@portrait_url,@portrait_alt_en,@portrait_alt_hu,@visible,@sort_order,@user_id,@user_id)`).run(value);
      const row = db.prepare("SELECT * FROM website_reviews WHERE id=?").get(value.id);
      audit(req, "CREATE", "website_reviews", row.id, null, row, 1, "Public review created");
      res.status(201).json(row);
    } catch (error) { sendError(res, error, "REVIEW_CREATE_FAILED"); }
  });

  app.put("/api/website-reviews/:id", auth, admin, (req, res) => {
    const before = db.prepare("SELECT * FROM website_reviews WHERE id=?").get(req.params.id);
    if (!before) return res.status(404).json({ error: "REVIEW_NOT_FOUND" });
    const value = { ...before, ...req.body };
    value.person_name = cleanText(value.person_name, 200); value.quote_en = cleanText(value.quote_en, 5000); value.quote_hu = cleanText(value.quote_hu, 5000); value.portrait_url = cleanText(value.portrait_url, 1000);
    if (!value.person_name || !value.quote_en || !value.quote_hu || !value.portrait_url) return res.status(400).json({ error: "REVIEW_REQUIRED_FIELDS" });
    db.prepare(`UPDATE website_reviews SET person_name=?,role_en=?,role_hu=?,quote_en=?,quote_hu=?,portrait_url=?,portrait_alt_en=?,portrait_alt_hu=?,visible=?,sort_order=?,updated_by_user_id=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`)
      .run(value.person_name, cleanText(value.role_en, 300), cleanText(value.role_hu, 300), value.quote_en, value.quote_hu, value.portrait_url, cleanText(value.portrait_alt_en, 500), cleanText(value.portrait_alt_hu, 500), bool(value.visible, true), Number(value.sort_order || 0), req.user.id, before.id);
    const after = db.prepare("SELECT * FROM website_reviews WHERE id=?").get(before.id);
    audit(req, "UPDATE", "website_reviews", before.id, before, after, 1, "Public review updated");
    res.json(after);
  });

  app.delete("/api/website-reviews/:id", auth, admin, (req, res) => {
    const before = db.prepare("SELECT * FROM website_reviews WHERE id=?").get(req.params.id);
    if (!before) return res.status(404).json({ error: "REVIEW_NOT_FOUND" });
    db.prepare("DELETE FROM website_reviews WHERE id=?").run(before.id);
    audit(req, "DELETE", "website_reviews", before.id, before, null, 1, "Public review deleted");
    res.json({ ok: true });
  });

  function catalogRoutes({ route, table, prefix, notFound, required, statuses = null }) {
    app.get(`/api/${route}`, auth, admin, (_req, res) => res.json(db.prepare(`SELECT * FROM ${table} ORDER BY sort_order,created_at`).all()));
    app.post(`/api/${route}`, auth, admin, (req, res) => {
      const body = req.body || {};
      if (required.some((field) => !cleanText(body[field]))) return res.status(400).json({ error: `${prefix}_REQUIRED_FIELDS` });
      const id = newId(prefix); const slugEn = uniqueSlug(db, table, "slug_en", body.title_en); const slugHu = uniqueSlug(db, table, "slug_hu", body.title_hu);
      const common = {
        id, slug_en: slugEn, slug_hu: slugHu, title_en: cleanText(body.title_en, 300), title_hu: cleanText(body.title_hu, 300),
        summary_en: cleanText(body.summary_en, 2000), summary_hu: cleanText(body.summary_hu, 2000), description_en: cleanText(body.description_en), description_hu: cleanText(body.description_hu),
        image_url: cleanText(body.image_url, 1000), image_alt_en: cleanText(body.image_alt_en, 500), image_alt_hu: cleanText(body.image_alt_hu, 500),
        gallery_json: JSON.stringify(normalizeGallery(body.gallery ?? body.gallery_json)),
        featured: bool(body.featured),
        sort_order: table==="website_showroom_pianos" && db.prepare("SELECT setting_value FROM app_settings WHERE setting_key='website_piano_instrument_order_enabled'").get()?.setting_value==="1"
          ? db.prepare("SELECT COALESCE(MAX(sort_order),0)+1 AS position FROM website_showroom_pianos").get().position
          : Number(body.sort_order ?? (table === "website_services"
            ? db.prepare("SELECT COALESCE(MAX(sort_order),0)+1 AS position FROM website_services").get().position : db.prepare("SELECT COALESCE(MAX(sort_order),0)+1 AS position FROM website_showroom_pianos").get().position)),
        user_id: req.user.id
      };
      try {
        if (table === "website_showroom_pianos") {
          const status = cleanText(body.availability_status || "AVAILABLE", 30).toUpperCase();
          if (!statuses.has(status)) return res.status(400).json({ error: "INVALID_SHOWROOM_STATUS" });
          const brand=cleanText(body.brand,200),model=cleanText(body.model,200),serialNo=cleanText(body.serial_no,120);
          const steinway=lookupSteinwayReference({db,brand,model,serial_no:serialNo});
          const sizeCm=cleanText(body.size_cm,60)||steinway.size_cm||null;
          const sizeIn=cleanText(body.size_in,60)||steinway.size_in||null;
          const sizeDisplay=cleanText(body.size_display,120)||((sizeCm||sizeIn)?[sizeCm?`${sizeCm} cm`:"",sizeIn?`(${sizeIn})`:""].filter(Boolean).join(" "):null)||steinway.size_display||null;
          const pricing=pianoPricing(body);
          db.prepare(`INSERT INTO website_showroom_pianos(id,slug_en,slug_hu,brand,model,serial_no,build_year,size_cm,size_in,size_display,title_en,title_hu,summary_en,summary_hu,description_en,description_hu,image_url,image_alt_en,image_alt_hu,gallery_json,availability_status,featured,published,sort_order,price_cents,sale_price_cents,created_by_user_id,updated_by_user_id)
            VALUES(@id,@slug_en,@slug_hu,@brand,@model,@serial_no,@build_year,@size_cm,@size_in,@size_display,@title_en,@title_hu,@summary_en,@summary_hu,@description_en,@description_hu,@image_url,@image_alt_en,@image_alt_hu,@gallery_json,@availability_status,@featured,@published,@sort_order,@price_cents,@sale_price_cents,@user_id,@user_id)`)
            .run({ ...common, ...pricing, brand, model, serial_no:serialNo||null, build_year: Number(body.build_year) || steinway.build_year || null, size_cm:sizeCm, size_in:sizeIn, size_display:sizeDisplay, availability_status: status, published: bool(body.published, true) });
        } else {
          db.prepare(`INSERT INTO website_services(id,slug_en,slug_hu,title_en,title_hu,summary_en,summary_hu,description_en,description_hu,image_url,image_alt_en,image_alt_hu,visible,featured,sort_order,created_by_user_id,updated_by_user_id)
            VALUES(@id,@slug_en,@slug_hu,@title_en,@title_hu,@summary_en,@summary_hu,@description_en,@description_hu,@image_url,@image_alt_en,@image_alt_hu,@visible,@featured,@sort_order,@user_id,@user_id)`)
            .run({ ...common, visible: bool(body.visible, true) });
        }
        const row = db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(id);
        if(table==="website_showroom_pianos")seedBrands(db);
        audit(req, "CREATE", route, id, null, row, 1, `${route} record created`);
        res.status(201).json(row);
      } catch (error) { sendError(res, error, `${prefix}_CREATE_FAILED`); }
    });
    app.put(`/api/${route}/:id`, auth, admin, (req, res) => {
      const before = db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(req.params.id);
      if (!before) return res.status(404).json({ error: notFound });
      const body = { ...before, ...(req.body || {}) };
      if (required.some((field) => !cleanText(body[field]))) return res.status(400).json({ error: `${prefix}_REQUIRED_FIELDS` });
      const slugEn = body.title_en === before.title_en ? before.slug_en : uniqueSlug(db, table, "slug_en", body.title_en, before.id);
      const slugHu = body.title_hu === before.title_hu ? before.slug_hu : uniqueSlug(db, table, "slug_hu", body.title_hu, before.id);
      const outcome=db.transaction(()=>{
      if (table === "website_showroom_pianos") {
        const status = cleanText(body.availability_status || "AVAILABLE", 30).toUpperCase();
        if (!statuses.has(status)) return res.status(400).json({ error: "INVALID_SHOWROOM_STATUS" });
        const brand=cleanText(body.brand,200),model=cleanText(body.model,200),serialNo=cleanText(body.serial_no,120);
        const steinway=lookupSteinwayReference({db,brand,model,serial_no:serialNo});
        const sizeCm=cleanText(body.size_cm,60)||before.size_cm||steinway.size_cm||null;
        const sizeIn=cleanText(body.size_in,60)||before.size_in||steinway.size_in||null;
        const sizeWasEdited=req.body && (Object.prototype.hasOwnProperty.call(req.body,"size_cm")||Object.prototype.hasOwnProperty.call(req.body,"size_in"));
        const derivedSizeDisplay=(sizeCm||sizeIn)?[sizeCm?`${sizeCm} cm`:"",sizeIn?`(${sizeIn})`:""].filter(Boolean).join(" "):null;
        const sizeDisplay=cleanText(body.size_display,120)||(sizeWasEdited?derivedSizeDisplay:null)||before.size_display||derivedSizeDisplay||steinway.size_display||null;
        let pricing;
        try{pricing=pianoPricing(body);}catch(_error){return res.status(400).json({error:"INVALID_PIANO_PRICE"});}
        db.prepare(`UPDATE website_showroom_pianos SET slug_en=?,slug_hu=?,brand=?,model=?,serial_no=?,build_year=?,size_cm=?,size_in=?,size_display=?,title_en=?,title_hu=?,summary_en=?,summary_hu=?,description_en=?,description_hu=?,image_url=?,image_alt_en=?,image_alt_hu=?,gallery_json=?,availability_status=?,featured=?,published=?,sort_order=?,price_cents=?,sale_price_cents=?,updated_by_user_id=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`)
          .run(slugEn, slugHu, brand, model, serialNo||null, Number(body.build_year) || before.build_year || steinway.build_year || null, sizeCm, sizeIn, sizeDisplay, cleanText(body.title_en, 300), cleanText(body.title_hu, 300), cleanText(body.summary_en, 2000), cleanText(body.summary_hu, 2000), cleanText(body.description_en), cleanText(body.description_hu), cleanText(body.image_url, 1000), cleanText(body.image_alt_en, 500), cleanText(body.image_alt_hu, 500), JSON.stringify(normalizeGallery(body.gallery ?? body.gallery_json)), status, bool(body.featured), bool(body.published, true), Number(body.sort_order || 0), pricing.price_cents, pricing.sale_price_cents, req.user.id, before.id);
      } else {
        db.prepare(`UPDATE website_services SET slug_en=?,slug_hu=?,title_en=?,title_hu=?,summary_en=?,summary_hu=?,description_en=?,description_hu=?,image_url=?,image_alt_en=?,image_alt_hu=?,visible=?,featured=?,sort_order=?,updated_by_user_id=?,updated_at=CURRENT_TIMESTAMP WHERE id=?`)
          .run(slugEn, slugHu, cleanText(body.title_en, 300), cleanText(body.title_hu, 300), cleanText(body.summary_en, 2000), cleanText(body.summary_hu, 2000), cleanText(body.description_en), cleanText(body.description_hu), cleanText(body.image_url, 1000), cleanText(body.image_alt_en, 500), cleanText(body.image_alt_hu, 500), bool(body.visible, true), bool(body.featured), Number(body.sort_order || 0), req.user.id, before.id);
      }
      require("./seo-page-registry").rememberEntityRoutes(db,table,before,{slug_en:slugEn,slug_hu:slugHu});
      })();
      if(res.headersSent)return;
      const after = db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(before.id);
      if(table==="website_showroom_pianos")seedBrands(db);
      audit(req, "UPDATE", route, before.id, before, after, 1, `${route} record updated`);
      res.json(after);
    });
    app.delete(`/api/${route}/:id`, auth, admin, (req, res) => {
      const before = db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(req.params.id);
      if (!before) return res.status(404).json({ error: notFound });
      db.transaction(()=>{
        require("./seo-page-registry").rememberEntityRoutes(db,table,before,{slug_en:"",slug_hu:""});
        db.prepare(`DELETE FROM ${table} WHERE id=?`).run(before.id);
      })();
      audit(req, "DELETE", route, before.id, before, null, 1, `${route} record deleted; ERP client pianos were not touched`);
      res.json({ ok: true });
    });
  }

  catalogRoutes({ route: "showroom-pianos", table: "website_showroom_pianos", prefix: "SHOWROOM_PIANO", notFound: "SHOWROOM_PIANO_NOT_FOUND", required: ["brand", "title_en", "title_hu", "image_url"], statuses: new Set(["AVAILABLE", "RESERVED", "SOLD", "HIDDEN"]) });
  catalogRoutes({ route: "website-services", table: "website_services", prefix: "WEBSITE_SERVICE", notFound: "WEBSITE_SERVICE_NOT_FOUND", required: ["title_en", "title_hu", "image_url"] });
}

module.exports = { registerWebsiteCatalogRoutes };
