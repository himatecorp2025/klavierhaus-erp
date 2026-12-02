"use strict";

const assert = require("node:assert/strict");
const http = require("node:http");
const test = require("node:test");
const { createApp } = require("../server/index");
const { createRouteRegistry } = require("../server/seo-route-registry");

async function withServer(options, fn) {
  const server = createApp({ baseUrl: "https://klavierhaus.com", allowIndexing: true, enforceCanonicalHost: true, ...options }).listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  const port = server.address().port;
  const get = (path, host = "klavierhaus.com") => new Promise((resolve, reject) => {
    const req = http.request({ hostname: "127.0.0.1", port, path, headers: { Host: host } }, res => {
      res.setEncoding("utf8");
      let body = "";
      res.on("data", chunk => body += chunk);
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on("error", reject);
    req.end();
  });
  try { await fn(get); }
  finally { await new Promise(resolve => server.close(resolve)); }
}

function erpMock({ routes = {}, outage = "", brands = [] } = {}) {
  return async url => {
    const p = new URL(url).pathname;
    if (outage && p.endsWith(outage)) return Response.json({ error: "UPSTREAM_DOWN" }, { status: 503 });
    if (p.endsWith("/service-status")) return Response.json({ available: true });
    if (p.endsWith("/website-page-settings")) return Response.json({ routes });
    if (p.endsWith("/piano-brands")) return Response.json(brands);
    if (/\/(?:showroom-pianos|website-services|website-artists|website-reviews|landing-sections)$/.test(p)) return Response.json([]);
    if (/\/(?:showroom-pianos|website-services|website-artists)\//.test(p)) return Response.json({}, { status: 404 });
    return Response.json({});
  };
}

test("production domain redirects known aliases; API, previews and health never become indexable", async () => {
  await withServer({}, async get => {
    const home = await get("/");
    assert.equal(home.status, 200);
    assert.equal(home.headers["x-robots-tag"], undefined);
    assert.match(home.body, /name="robots" content="index, follow"/);
    assert.match(home.body, /rel="canonical" href="https:\/\/klavierhaus\.com\/"/);
    for (const host of ["www.klavierhaus.com", "klavierhaus-home.onrender.com"]) {
      const redirect = await get("/hu/?campaign=1", host);
      assert.equal(redirect.status, 308);
      assert.equal(redirect.headers.location, "https://klavierhaus.com/hu/?campaign=1");
      assert.equal((await get("/health", host)).status, 200);
      const api = await get("/api/site/seo-config", host);
      assert.notEqual(api.status, 308);
      assert.match(api.headers["x-robots-tag"], /noindex/);
      const preview = await get("/preview/invalid-token", host);
      assert.notEqual(preview.status, 308);
      assert.match(preview.headers["x-robots-tag"], /noindex/);
      assert.match(preview.headers["cache-control"], /no-store/);
    }
    const unknownHost = await get("/", "untrusted.example");
    assert.equal(unknownHost.status, 421);
    assert.equal(unknownHost.headers.location, undefined);
    assert.match(unknownHost.headers["x-robots-tag"], /noindex/);
    for (const [path, status] of [["/nonexistent", 404], ["/private-consultation", 410]]) {
      const result = await get(path);
      assert.equal(result.status, status);
      assert.match(result.headers["x-robots-tag"], /noindex/);
    }
    assert.equal((await get("/story")).headers.location, "/our");
    assert.equal((await get("/hu/tortenetunk")).headers.location, "/hu/rolunk");
    assert.match((await get("/robots.txt")).body, /Sitemap: https:\/\/klavierhaus\.com\/sitemap\.xml/);
  });
});

test("indexing requested on the Render hostname remains blocked with explicit health diagnostic", async () => {
  await withServer({ baseUrl: "https://klavierhaus-home.onrender.com" }, async get => {
    const health = JSON.parse((await get("/health")).body);
    assert.equal(health.indexing, "disabled");
    assert.equal(health.indexing_error, "INVALID_CANONICAL_DOMAIN");
    assert.match((await get("/")).headers["x-robots-tag"], /noindex/);
    assert.match((await get("/robots.txt")).body, /Disallow: \//);
    assert.equal((await get("/sitemap.xml")).status, 404);
  });
});

test("custom bilingual routes agree across canonical, hreflang, navigation, redirects and sitemap", async () => {
  const routes = { our: { en: "/our-studio", hu: "/hu/studionk" }, tuning: { en: "/piano-tuning", hu: "/hu/hangolas" } };
  const fetchImpl = erpMock({ routes, brands: [{ slug: "fazioli", name: "Fazioli", count: 0 }] });
  await withServer({ eventApiBaseUrl: "https://erp.example", fetchImpl }, async get => {
    const [en, hu] = await Promise.all([get("/our-studio"), get("/hu/studionk")]);
    for (const result of [en, hu]) {
      assert.equal(result.status, 200);
      assert.match(result.body, /hreflang="en-US" href="https:\/\/klavierhaus\.com\/our-studio"/);
      assert.match(result.body, /hreflang="hu-HU" href="https:\/\/klavierhaus\.com\/hu\/studionk"/);
    }
    assert.match(en.body, /rel="canonical" href="https:\/\/klavierhaus\.com\/our-studio"/);
    assert.match(hu.body, /rel="canonical" href="https:\/\/klavierhaus\.com\/hu\/studionk"/);
    assert.match(en.body, /href="\/our-studio"/);
    assert.match(hu.body, /href="\/hu\/studionk"/);
    assert.equal((await get("/our?x=1")).headers.location, "/our-studio?x=1");
    assert.equal((await get("/story")).headers.location, "/our-studio");
    const tuning = await get("/piano-tuning");
    assert.equal(tuning.status, 200);
    assert.match(tuning.body, /rel="canonical" href="https:\/\/klavierhaus\.com\/piano-tuning"/);
    const sitemap = await get("/sitemap.xml");
    assert.equal(sitemap.status, 200);
    assert.match(sitemap.body, /<loc>https:\/\/klavierhaus\.com\/our-studio<\/loc>/);
    assert.match(sitemap.body, /<loc>https:\/\/klavierhaus\.com\/pianos\/fazioli<\/loc>/);
    assert.doesNotMatch(sitemap.body, /<loc>https:\/\/klavierhaus\.com\/our<\/loc>/);
    assert.doesNotMatch(sitemap.body, /bosendorfer/);
    const locs = [...sitemap.body.matchAll(/<loc>(.*?)<\/loc>/g)].map(match => new URL(match[1]).pathname);
    assert.equal(new Set(locs).size, locs.length);
    for (const path of locs) {
      const page = await get(path);
      assert.equal(page.status, 200, path);
      assert.ok(page.body.includes('rel="canonical" href="https://klavierhaus.com' + path + '"'), path);
    }
  });
});

test("route registry rejects reserved, language-mismatched and colliding paths", () => {
  const registry = createRouteRegistry({
    home: { en: "/landing" },
    our: { en: "/api/private", hu: "/hu" },
    contact: { en: "/artists/custom", hu: "/contact-us" },
    privacy: { en: "/contact" },
    mission: { en: "/about-music", hu: "/hu/zene" }
  });
  assert.equal(registry.errors.length, 6);
  assert.equal(registry.get("home", "en"), "/");
  assert.equal(registry.get("our", "hu"), "/hu/rolunk");
  assert.equal(registry.get("mission", "en"), "/about-music");
  assert.deepEqual(registry.resolve("/hu/zene"), { key: "mission", language: "hu" });
});

test("sitemap does not publish misleading partial results during upstream route or catalogue failure", async () => {
  for (const outage of ["website-page-settings", "website-services"]) {
    await withServer({ eventApiBaseUrl: "https://erp.example", fetchImpl: erpMock({ outage }) }, async get => {
      const sitemap = await get("/sitemap.xml");
      assert.equal(sitemap.status, 503);
      assert.equal(sitemap.headers["retry-after"], "300");
      assert.match(sitemap.headers["x-robots-tag"], /noindex/);
      assert.doesNotMatch(sitemap.body, /<urlset/);
    });
  }
});


test("page-specific targets take precedence over a full global keyword list", async()=>{
  const mock=erpMock();
  const fetchImpl=async url=>{
    if(new URL(url).pathname.endsWith("/website-seo"))return Response.json({
      enabled:true,global_keywords_en:Array.from({length:40},(_,i)=>"Global keyword "+i),
      global_keywords_hu:Array.from({length:40},(_,i)=>"Globális kulcsszó "+i),
      page_keywords_en:{story:["Our exclusive studio target"]},page_keywords_hu:{story:["Exkluzív műhely cél"]}
    });
    return mock(url);
  };
  await withServer({eventApiBaseUrl:"https://erp.example",fetchImpl},async get=>{
    for(const [path,target] of [["/our","Our exclusive studio target"],["/hu/rolunk","Exkluzív műhely cél"]]){
      const res=await get(path);assert.equal(res.status,200);
      const scripts=[...res.body.matchAll(/<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)];
      const objects=scripts.flatMap(match=>{const parsed=JSON.parse(match[1]);return Array.isArray(parsed)?parsed:[parsed];});
      const page=objects.find(item=>item["@type"]==="WebPage");
      assert.ok(page,path);assert.equal(page.keywords.length,32);assert.equal(page.keywords[0],target,path);
    }
  });
});
