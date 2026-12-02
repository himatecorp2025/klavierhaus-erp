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

function createRouteRegistry(configured = {}) {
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
  return {
    routes,
    errors,
    get(key, language) { return routes[key]?.[language === "hu" ? "hu" : "en"] || defaultRoute(key, language); },
    resolve(path) { return byPath.get(path) || null; },
    previous(path) { return defaults.get(path) || null; }
  };
}

function getRoute(key, language) {
  return context.getStore()?.get(key, language) || defaultRoute(key, language);
}

module.exports = { createRouteRegistry, getRoute, routeContext: context };
