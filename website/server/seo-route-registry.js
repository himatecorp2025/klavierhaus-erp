"use strict";

const { AsyncLocalStorage } = require("node:async_hooks");
const { routeDefinitions, getRoute: defaultRoute } = require("./site-content");

const context = new AsyncLocalStorage();
const languages = ["en", "hu"];
const reserved = /^(?:\/(?:hu\/)?(?:api|assets|preview|health|robots\.txt|sitemap\.xml|story|tortenetunk|private-consultation|privat-konzultacio|events|esemenyek|invitation|ticket-terms))(?:\/|$)/i;
const defaults = new Map(Object.entries(routeDefinitions).flatMap(([key, pair]) =>
  languages.map(language => [pair[language], { key, language }])));

function validRoute(path, key, language) {
  const fallback = routeDefinitions[key][language];
  if (path === fallback) return true;
  if (key === "home" || typeof path !== "string" || path.length > 200 || path === "/hu") return false;
  if (!/^\/[a-z0-9_-]+(?:\/[a-z0-9_-]+)*$/.test(path) || reserved.test(path)) return false;
  if ((path === "/hu" || path.startsWith("/hu/")) !== (language === "hu")) return false;
  if (defaults.has(path)) return false;
  // Do not let editable static paths shadow dynamic catalog entities.
  if (/^\/(?:pianos|services|artists|hu\/(?:zongorak|szolgaltatasok|muveszek))\//.test(path)) return false;
  return true;
}

function safePublicPath(value){return typeof value==="string"&&value.length<=512&&/^(?:\/|\/hu\/|\/[a-z0-9_-]+(?:\/[a-z0-9_-]+)*)$/.test(value);}

function createRouteRegistry(configured = {}, details = {}) {
  const routes = Object.fromEntries(Object.entries(routeDefinitions).map(([key, pair]) => [key, { ...pair }]));
  const errors = [];
  const occupied = new Set(defaults.keys());
  for (const [key, pair] of Object.entries(routes)) {
    for (const language of languages) {
      const proposed = configured?.[key]?.[language];
      if (proposed === undefined || proposed === pair[language]) continue;
      if (!validRoute(proposed, key, language) || occupied.has(proposed)) {
        errors.push({ key, language, route: proposed });
        continue;
      }
      occupied.add(proposed);
      pair[language] = proposed;
    }
  }
  const byPath = new Map(Object.entries(routes).flatMap(([key, pair]) =>
    languages.map(language => [pair[language], { key, language }])));
  const redirects=new Map(Object.entries(details.redirects||{}).filter(([from,to])=>safePublicPath(from)&&safePublicPath(to)&&from!==to&&!byPath.has(from)));
  for(const [from,to] of redirects)if(redirects.has(to))redirects.delete(from);
  const canonical=new Map(Object.entries(details.canonical||{}).filter(([key,value])=>value&&value.target_key!==key&&safePublicPath(value.routes?.en)&&safePublicPath(value.routes?.hu)&&!value.routes.en.startsWith("/hu/")&&value.routes.hu.startsWith("/hu/")));
  for(const [key,value] of canonical)if(canonical.has(value.target_key))canonical.delete(key);
  const metadata=new Map(Object.entries(details.metadata||{}));
  const dynamicRoutes=new Map(Object.entries(details.dynamic_routes||{}).filter(([key,pair])=>/^(?:piano|service|artist|piano-brand)--[a-zA-Z0-9_-]{1,160}$/.test(key)&&safePublicPath(pair?.en)&&safePublicPath(pair?.hu)&&!pair.en.startsWith("/hu/")&&pair.hu.startsWith("/hu/")));
  return {
    routes,
    errors,
    historical(path){return redirects.get(path)||null;},
    canonical(key){return canonical.get(key)||null;},
    metadata(key,language){return metadata.get(key)?.[language]||{};},
    dynamicRoute(key,language){return dynamicRoutes.get(key)?.[language==="hu"?"hu":"en"]||null;},
    get(key, language) { return routes[key]?.[language === "hu" ? "hu" : "en"] || dynamicRoutes.get(key)?.[language==="hu"?"hu":"en"] || defaultRoute(key, language); },
    resolve(path) { return byPath.get(path) || null; },
    previous(path) { return defaults.get(path) || null; }
  };
}

function getRoute(key, language) {
  return context.getStore()?.get(key, language) || defaultRoute(key, language);
}

module.exports = { createRouteRegistry, getRoute, routeContext: context };
