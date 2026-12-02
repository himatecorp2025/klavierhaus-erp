"use strict";

const crypto = require("node:crypto");
const path = require("node:path");
const express = require("express");
const compression = require("compression");
const multer = require("multer");
const { createErpClient } = require("./erp-client");
const PRIVATE_PICKER_ASSET_REV = "calendar-contact-header-20261005-2-gallery-fitpan-v3-showroom-pricing-v1";
const {
  VERSION,
  findRoute,
  getAlternateLanguage,
  getGlobal,
  getLanguageFromPath,
  getPage,
  normalizePathname,
  routeDefinitions,
  shared
} = require("./site-content");
const { createRouteRegistry, getRoute, routeContext } = require("./seo-route-registry");

require("dotenv").config();

const DEFAULT_BASE_URL = "https://klavierhaus-home.onrender.com";
const PRODUCTION_BASE_URL = "https://klavierhaus.com";
const NO_INDEX = "noindex, nofollow, noarchive";
const PRODUCTION_ALIASES = new Set(["www.klavierhaus.com", "klavierhaus-home.onrender.com"]);

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function escapeJson(value) {
  return JSON.stringify(value).replaceAll("<", "\\u003c");
}

const FALLBACK_SEO_CONFIG = Object.freeze({
  enabled: true,
  global_keywords_en: ["Klavierhaus", "piano restoration", "piano tuning", "concert piano services", "piano showroom New York", "Steinway pianos New York", "Fazioli pianos New York", "concert piano services New York"],
  global_keywords_hu: ["Klavierhaus", "zongorafelújítás", "zongorahangolás", "koncertzongora szolgáltatás", "zongorabemutatóterem New York", "Steinway zongorák", "Fazioli zongorák", "koncertzongora szolgáltatás New York"],
  page_keywords_en: {},
  page_keywords_hu: {}
});

function normalizedSeoKeywords(value) {
  const source = Array.isArray(value) ? value : [];
  const seen = new Set();
  return source.map((item) => String(item || "").trim().replace(/\s+/g, " ").slice(0, 120)).filter((item) => {
    const key = item.toLocaleLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 40);
}

function normalizedSeoConfig(value) {
  const source = value && typeof value === "object" ? value : {};
  const normalizePages = (input) => Object.fromEntries(Object.entries(input && typeof input === "object" ? input : {}).map(([key, keywords]) => [key, normalizedSeoKeywords(keywords)]));
  return {
    enabled: source.enabled !== false,
    global_keywords_en: normalizedSeoKeywords(source.global_keywords_en || FALLBACK_SEO_CONFIG.global_keywords_en),
    global_keywords_hu: normalizedSeoKeywords(source.global_keywords_hu || FALLBACK_SEO_CONFIG.global_keywords_hu),
    page_keywords_en: normalizePages(source.page_keywords_en),
    page_keywords_hu: normalizePages(source.page_keywords_hu)
  };
}

function derivedSeoKeywords(values, language) {
  const stopWords = new Set(language === "hu"
    ? ["a", "az", "és", "egy", "vagy", "hogy", "nem", "mint", "is", "azt", "aki", "ami", "ez", "ezek", "meg", "fel", "al", "new", "york"]
    : ["the", "and", "for", "with", "from", "that", "this", "are", "our", "your", "into", "only", "not", "new", "york"]);
  const counts = new Map();
  values.filter(Boolean).join(" ").toLocaleLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'-]{2,}/gu)?.forEach((word) => {
    if (stopWords.has(word) || word.length < 4) return;
    counts.set(word, (counts.get(word) || 0) + 1);
  });
  return [...counts.entries()].sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0])).slice(0, 12).map(([word]) => word);
}

function seoKeywords({ seoConfig, key, parentKeys = [], language, page = null, title = "", description = "" }) {
  const config = normalizedSeoConfig(seoConfig);
  if (!config.enabled) return [];
  const pageMap=language==="hu"?config.page_keywords_hu:config.page_keywords_en;
  const pageKeywords=[key,...parentKeys].flatMap(k=>pageMap[k]||pageMap[k==="our"?"story":k]||[]);
  const configured = [...(Array.isArray(pageKeywords) ? pageKeywords : []), ...(language === "hu" ? config.global_keywords_hu : config.global_keywords_en)];
  const sectionText = Array.isArray(page?.sections) ? page.sections.flatMap((section) => [section?.title, section?.intro, ...(Array.isArray(section?.body) ? section.body : [section?.body])]) : [];
  return normalizedSeoKeywords([...configured, ...derivedSeoKeywords([title, description, page?.hero?.title, page?.hero?.lead, ...sectionText], language)]).slice(0, 32);
}

function seoPageMeta(key,language){return routeContext.getStore()?.metadata(key,language)||{};}
function seoCanonical(key){return routeContext.getStore()?.canonical(key)||null;}
function seoIsCanonical(key){return !seoCanonical(key);}
function seoHeadValues({key,language,baseUrl,title,description,imageUrl,imageAlt}){
  const meta=seoPageMeta(key,language);
  const str=(name,fallback)=>typeof meta[name]==="string"&&meta[name]?meta[name]:fallback;
  const img=(name)=>{const src=str(name,imageUrl||shared.heroImage);return pageUrl(baseUrl,src);};
  return {ogTitle:str("og_title",title),ogDescription:str("og_description",description),ogImage:img("og_image"),ogImageAlt:str("og_image_alt",imageAlt||title),twitterTitle:str("twitter_title",title),twitterDescription:str("twitter_description",description),twitterImage:img("twitter_image"),twitterImageAlt:str("twitter_image_alt",imageAlt||title)};
}
function webPageStructuredData({ title, description, canonicalUrl, keywords = [] }) {
  return { "@context": "https://schema.org", "@type": "WebPage", name: title, description, url: canonicalUrl, ...(keywords.length ? { keywords } : {}) };
}

function normalizeBaseUrl(value) {
  try {
    const url = new URL(String(value || DEFAULT_BASE_URL));
    if (!/^https?:$/.test(url.protocol)) throw new Error("Unsupported protocol");
    url.pathname = "/";
    url.search = "";
    url.hash = "";
    return url.toString().replace(/\/$/, "");
  } catch (_error) {
    return DEFAULT_BASE_URL;
  }
}

function pageUrl(baseUrl, route) {
  if (/^https?:\/\//i.test(String(route))) return String(route);
  return `${baseUrl}${route === "/" ? "/" : route}`;
}

function renderParagraphs(paragraphs, className = "section-copy") {
  if (!Array.isArray(paragraphs)) return "";
  return paragraphs.map((paragraph) => `<p class="${className}">${escapeHtml(paragraph)}</p>`).join("");
}

function renderPublicArrow(direction = "external") {
  const paths = {
    external: '<path d="M5 19 19 5"/><path d="M8 5h11v11"/>',
    previous: '<path d="m14.5 5-7 7 7 7"/>',
    next: '<path d="m9.5 5 7 7-7 7"/>'
  };
  const safeDirection = Object.prototype.hasOwnProperty.call(paths, direction) ? direction : "external";
  return `<svg class="button-arrow-icon button-arrow-icon--${safeDirection}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${paths[safeDirection]}</svg>`;
}

function renderTextLink(link, language, className = "text-link") {
  if (!link || !link.label || !link.key) return "";
  if (/^(?:piano|service|artist|piano-brand)--/.test(link.key)&&!routeContext.getStore()?.dynamicRoute(link.key,language))return "";
  if (link.key === "consultation") return `<button class="${escapeHtml(className)}" type="button" data-private-viewing-open><span>${escapeHtml(link.label)}</span><span class="button-arrow" aria-hidden="true">${renderPublicArrow("external")}</span></button>`;
  return `<a class="${className}" href="${escapeHtml(getRoute(link.key, language))}">
    <span>${escapeHtml(link.label)}</span>
    <span class="button-arrow" aria-hidden="true">${renderPublicArrow("external")}</span>
  </a>`;
}

function renderButton(link, language, variant = "primary") {
  if (!link || !link.label || !link.key) return "";
  if (/^(?:piano|service|artist|piano-brand)--/.test(link.key)&&!routeContext.getStore()?.dynamicRoute(link.key,language))return "";
  if (link.key === "consultation") return `<button class="button button--${escapeHtml(variant)}" type="button" data-private-viewing-open><span>${escapeHtml(link.label)}</span><span class="button-arrow" aria-hidden="true">${renderPublicArrow("external")}</span></button>`;
  return `<a class="button button--${escapeHtml(variant)}" href="${escapeHtml(getRoute(link.key, language))}">
    <span>${escapeHtml(link.label)}</span>
    <span class="button-arrow" aria-hidden="true">${renderPublicArrow("external")}</span>
  </a>`;
}

function renderPicture(src, alt, className, options = {}) {
  const loading = options.eager ? "eager" : "lazy";
  const priority = options.eager ? ' fetchpriority="high"' : "";
  return `<figure class="${escapeHtml(className)}">
    <img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" loading="${loading}" decoding="async"${priority}>
  </figure>`;
}

function isNavigationActive(itemKey, currentKey) {
  if (itemKey === currentKey) return true;
  if (itemKey === "pianos" && currentKey === "steinway") return true;
  return itemKey === "services" && ["restoration", "tuning", "concert"].includes(currentKey);
}

function resolveBrand(copy = {}) {
  const brand = copy.brand && typeof copy.brand === "object" ? copy.brand : {};
  return {
    name: brand.name || "Klavierhaus",
    wordmark: brand.wordmark || "KLAVIERHAUS",
    logoImage: brand.logoImage || shared.logo,
    addressLine1: brand.addressLine1 || shared.addressLines[0],
    addressLine2: brand.addressLine2 || shared.addressLines[1],
    phoneDisplay: brand.phoneDisplay || shared.phoneDisplay,
    phoneHref: brand.phoneHref || shared.phoneHref,
    emailDisplay: brand.emailDisplay || shared.emailDisplay,
    emailHref: brand.emailHref || shared.emailHref,
    footerLocations: brand.footerLocations || "New York · France",
    schemaStreetAddress: brand.schemaStreetAddress || "790 11th Avenue",
    schemaLocality: brand.schemaLocality || "New York",
    schemaRegion: brand.schemaRegion || "NY",
    schemaPostalCode: brand.schemaPostalCode || "10019",
    schemaCountry: brand.schemaCountry || "US"
  };
}

function renderHeader({ copy, language, currentKey, alternateRouteOverride = "", activeLandingKeys = null }) {
  const brand = resolveBrand(copy);
  const alternateLanguage = getAlternateLanguage(language);
  const alternateRoute = alternateRouteOverride || getRoute(currentKey, alternateLanguage);
  const hiddenNavKeys = activeLandingKeys ? new Set([
    ...(!activeLandingKeys.has("featured_pianos") ? ["pianos"] : []),
    ...(!activeLandingKeys.has("craftsmanship") ? ["services"] : []),
    ...(!activeLandingKeys.has("contact_cta") ? ["contact"] : [])
  ]) : new Set();
  const navItems = copy.nav.filter((item) => !hiddenNavKeys.has(item.key)).map((item) => {
    const active = isNavigationActive(item.key, currentKey) ? ' aria-current="page"' : "";
    return `<li><a href="${escapeHtml(getRoute(item.key, language))}"${active}>${escapeHtml(item.label)}</a></li>`;
  }).join("");

  const chatCopy = language === "hu" ? {
    welcome: "Üdvözöljük a Klavierhausnál. Miben segíthetünk?",
    title: "Klavierhaus Ügyfélszolgálat", lead: "Online • Általában pár percen belül válaszolunk", name: "Név", email: "E-mail-cím", topic: "Milyen témában segíthetünk?", message: "Írj üzenetet…", attachments: "Média", consent: "Hozzájárulok, hogy a megkeresésemmel kapcsolatban felvegyék velem a kapcsolatot.", send: "Beszélgetés indítása", lookup: "Korábbi beszélgetések keresése", lookupPlaceholder: "E-mail-cím a korábbi ügyekhez", lookupSend: "Keresés", close: "Bezárás"
  } : {
    welcome: "Welcome to Klavierhaus. How may we assist you?",
    title: "Klavierhaus Customer Service", lead: "Online • Usually replies within a few minutes", name: "Name", email: "Email", topic: "What can we help with?", message: "Write a message…", attachments: "Media", consent: "I consent to being contacted about this enquiry.", send: "Start conversation", lookup: "Find previous conversations", lookupPlaceholder: "Email address for previous cases", lookupSend: "Find", close: "Close"
  };
  return `<a class="skip-link" href="#main-content">${escapeHtml(copy.skipLabel)}</a>
  <header class="site-header" data-site-header>
    <a class="brand" href="${escapeHtml(getRoute("home", language))}" aria-label="${escapeHtml(copy.brandAriaLabel)}">
      <img class="brand-logo" src="${escapeHtml(brand.logoImage)}" alt="${escapeHtml(copy.logoAlt)}" width="320" height="333">
      <span class="brand-wordmark">${escapeHtml(brand.wordmark)}</span>
    </a>
    <div class="header-quick-contact header-quick-contact--mobile" aria-label="${escapeHtml(language==="hu"?"Gyors kapcsolat":"Quick contact")}">
      <a class="header-contact-icon" href="${escapeHtml(brand.phoneHref)}" aria-label="${escapeHtml((language==="hu"?"Telefonhívás: ":"Call: ")+brand.phoneDisplay)}" title="${escapeHtml(brand.phoneDisplay)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.1 3.5 4.8 4.7c-.7.4-1 1.2-.8 2 1.6 6.4 6.7 11.5 13.1 13.1.8.2 1.6-.1 2-.8l1.2-2.3c.3-.6.1-1.4-.5-1.8l-3-1.8c-.5-.3-1.2-.2-1.6.2l-1.4 1.4a13.1 13.1 0 0 1-4.5-4.5l1.4-1.4c.4-.4.5-1.1.2-1.6l-1.8-3c-.4-.6-1.2-.8-2-.5Z"/></svg></a>
      <a class="header-contact-icon" href="${escapeHtml(brand.emailHref)}" aria-label="${escapeHtml((language==="hu"?"E-mail küldése: ":"Email: ")+brand.emailDisplay)}" title="${escapeHtml(brand.emailDisplay)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 5.5h17v13h-17z"/><path d="m4.5 7 7.5 5.5L19.5 7"/></svg></a>
    </div>
    <button class="menu-toggle" type="button" aria-expanded="false" aria-controls="site-navigation" aria-label="${escapeHtml(copy.menuOpenLabel)}" data-menu-toggle data-open-label="${escapeHtml(copy.menuOpenLabel)}" data-close-label="${escapeHtml(copy.menuCloseLabel)}">
      <span></span><span></span>
    </button>
    <div class="navigation-panel" id="site-navigation" data-navigation-panel>
      <nav class="primary-navigation" aria-label="${escapeHtml(copy.navigationLabel)}">
        <ul>${navItems}</ul>
      </nav>
      <div class="header-actions">
        <a class="language-switch" href="${escapeHtml(alternateRoute)}" hreflang="${alternateLanguage === "hu" ? "hu-HU" : "en-US"}">${escapeHtml(copy.alternateLabel)}</a>
        <button class="header-consultation" type="button" data-private-viewing-open><span class="header-consultation__label">${escapeHtml(copy.consultationLabel)}</span><span class="button-arrow" aria-hidden="true">${renderPublicArrow("external")}</span></button>

      </div>
    </div>
    <div class="header-quick-contact header-quick-contact--desktop" aria-label="${escapeHtml(language==="hu"?"Gyors kapcsolat":"Quick contact")}">
      <a class="header-contact-icon" href="${escapeHtml(brand.phoneHref)}" aria-label="${escapeHtml((language==="hu"?"Telefonhívás: ":"Call: ")+brand.phoneDisplay)}" title="${escapeHtml(brand.phoneDisplay)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.1 3.5 4.8 4.7c-.7.4-1 1.2-.8 2 1.6 6.4 6.7 11.5 13.1 13.1.8.2 1.6-.1 2-.8l1.2-2.3c.3-.6.1-1.4-.5-1.8l-3-1.8c-.5-.3-1.2-.2-1.6.2l-1.4 1.4a13.1 13.1 0 0 1-4.5-4.5l1.4-1.4c.4-.4.5-1.1.2-1.6l-1.8-3c-.4-.6-1.2-.8-2-.5Z"/></svg></a>
      <a class="header-contact-icon" href="${escapeHtml(brand.emailHref)}" aria-label="${escapeHtml((language==="hu"?"E-mail küldése: ":"Email: ")+brand.emailDisplay)}" title="${escapeHtml(brand.emailDisplay)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 5.5h17v13h-17z"/><path d="m4.5 7 7.5 5.5L19.5 7"/></svg></a>
    </div>
  </header>
  <aside class="customer-chat" data-customer-chat data-language="${escapeHtml(language)}">
    <div class="customer-chat__welcome" data-chat-welcome role="status"><span>${escapeHtml(chatCopy.welcome)}</span><button type="button" data-chat-welcome-close aria-label="${escapeHtml(chatCopy.close)}">×</button></div>
    <button class="customer-chat__toggle" type="button" data-chat-toggle aria-expanded="false" aria-controls="customer-chat-panel" aria-label="${escapeHtml(chatCopy.title)}"><span class="customer-chat__toggle-icon" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false"><path d="M20 11.5a7.5 7.5 0 0 1-8 7.5 8.4 8.4 0 0 1-3.2-.7L4 20l1.5-4A7.3 7.3 0 0 1 4 11.5 7.5 7.5 0 0 1 12 4a7.5 7.5 0 0 1 8 7.5Z"/><path d="M8.5 12h.01M12 12h.01M15.5 12h.01"/></svg></span></button>
    <div class="customer-chat__panel" id="customer-chat-panel" data-chat-panel hidden>
      <div class="customer-chat__heading">
        <div class="customer-chat__heading-actions">
          <button class="customer-chat__booking-open" type="button" data-chat-booking-open aria-label="${language === "hu" ? "Privát időpont foglalása" : "Book a private appointment"}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3v3M18 3v3M4 8h16M5 5h14a1 1 0 0 1 1 1v13H4V6a1 1 0 0 1 1-1Z"/></svg></button>
          <button class="customer-chat__panel-close" type="button" data-chat-panel-close aria-label="${escapeHtml(chatCopy.close)}">×</button>
        </div>
        <div class="customer-chat__identity"><span class="customer-chat__identity-mark"><img class="customer-chat__logo customer-chat__logo--identity" data-chat-logo src="" alt="Klavierhaus" hidden><span class="customer-chat__piano-avatar customer-chat__logo-fallback" aria-hidden="true"><svg viewBox="0 0 64 64"><path d="M13 28c10-14 27-17 39-10-3 7-10 12-21 15v13M31 33H18l-6 11h35M18 44v8M43 44v8M33 20l-5 10"/></svg></span></span><div><p class="eyebrow">Klavierhaus</p><h2>${escapeHtml(chatCopy.title)}</h2><p>${escapeHtml(chatCopy.lead)}</p></div></div>
        <p class="customer-chat__status" data-chat-support-status aria-live="polite"></p>
      </div>
      <div class="customer-chat__messages" data-chat-messages aria-live="polite"></div>
      <dialog class="customer-chat__booking-dialog" data-chat-booking-dialog>
        <form class="customer-chat__booking-form" data-chat-booking-form>
          <div class="customer-chat__booking-head"><div><p class="eyebrow">Klavierhaus</p><h3>${language === "hu" ? "Privát időpont" : "Private appointment"}</h3></div><button type="button" data-chat-booking-close aria-label="${escapeHtml(chatCopy.close)}">×</button></div>
          <div class="customer-chat__booking-grid">
            <label>${chatCopy.name}<input name="name" maxlength="200" autocomplete="name" required></label>
            <label>${chatCopy.email}<input name="email" type="email" maxlength="320" autocomplete="email" required></label>
            <label>${language === "hu" ? "Telefonszám" : "Phone"}<input name="phone" maxlength="80" autocomplete="tel" required></label>
            <label>${language === "hu" ? "Privát időpont oka" : "Appointment purpose"}<select name="appointment_reason" required><option value="" selected disabled>${language === "hu" ? "Válasszon ügyet" : "Choose purpose"}</option><option value="PIANO_VIEWING">${language === "hu" ? "Zongora megtekintés" : "Piano viewing"}</option><option value="SERVICE_REQUEST">${language === "hu" ? "Szolgáltatás igénybevétele" : "Service request"}</option><option value="OTHER">${language === "hu" ? "Egyéb ügy" : "Other"}</option></select></label>
            ${renderPrivateAppointmentPicker(language)}
            <label class="service-field-wide">${language === "hu" ? "Rövid megjegyzés" : "Short note"}<textarea name="note" maxlength="1000" rows="3"></textarea></label>
          </div>
          <button class="button button--primary" type="submit">${language === "hu" ? "Időpont kérése" : "Request appointment"}</button>
          <p class="form-result" data-chat-booking-result aria-live="polite"></p>
        </form>
      </dialog>
      <form class="customer-chat__form" data-chat-form>
        <div class="customer-chat__intake" data-chat-intake-fields>
          <label>${escapeHtml(chatCopy.name)}<input name="name" maxlength="200" autocomplete="name" required></label>
          <label>${escapeHtml(chatCopy.email)}<input name="email" type="email" maxlength="320" autocomplete="email" required></label>
          <label>${escapeHtml(chatCopy.topic)}<select name="category" required><option value="SERVICE">${language === "hu" ? "Szolgáltatás igénybevétele" : "Service enquiry"}</option><option value="TECHNICAL">${language === "hu" ? "Technikai probléma" : "Technical problem"}</option><option value="PIANO">${language === "hu" ? "Zongora és bemutatóterem" : "Piano & showroom"}</option><option value="REPAIR">${language === "hu" ? "Javítás és szerviz" : "Repair & service"}</option><option value="PRIVATE_CONSULTATION">${language === "hu" ? "Privát látogatás / időpont" : "Private visit / appointment"}</option><option value="BILLING">${language === "hu" ? "Számlázás" : "Billing"}</option><option value="OTHER">${language === "hu" ? "Egyéb ügy" : "Other"}</option></select></label>
          <label class="checkbox-row customer-chat__consent"><input name="consent_contact" type="checkbox" required><span>${escapeHtml(chatCopy.consent)}</span></label>
          <button class="button button--primary customer-chat__start" type="submit">${escapeHtml(chatCopy.send)}</button>
        </div>
        <div class="customer-chat__composer" data-chat-composer hidden>
          <button class="customer-chat__media-button" type="button" data-chat-camera aria-label="${language === "hu" ? "Legfeljebb egyperces videó készítése" : "Record up to one minute of video"}"><svg viewBox="0 0 24 24"><rect x="3" y="6" width="13" height="12" rx="3"/><path d="m16 10 5-3v10l-5-3"/></svg></button>
          <label class="customer-chat__media-button" aria-label="${language === "hu" ? "Fotó készítése vagy csatolása" : "Take or attach a photo"}"><input data-chat-photo-input type="file" multiple accept="image/*,.heic,.heif,.avif"><svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="15" rx="3"/><circle cx="9" cy="10" r="2"/><path d="m5 18 5-5 3 3 2-2 4 4"/></svg></label>
          <button class="customer-chat__media-button" type="button" data-chat-voice aria-label="${language === "hu" ? "Hangüzenet rögzítése" : "Record voice message"}"><svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3M8 21h8"/></svg></button>
          <div class="customer-chat__input-shell">
            <textarea id="customer-chat-message" name="message" maxlength="5000" rows="1" enterkeyhint="send" aria-label="${escapeHtml(chatCopy.message)}" placeholder="${escapeHtml(chatCopy.message)}"></textarea>
            <button class="customer-chat__emoji-button" type="button" data-chat-emoji aria-label="${language === "hu" ? "Emoji" : "Emoji"}">☺</button>
            <div class="customer-chat__emoji-picker" data-chat-emoji-picker hidden></div>
          </div>
        </div>
        <div class="customer-chat__recording" data-chat-recording hidden></div>
        <div class="customer-chat__file-list" data-chat-file-list></div>
        <p class="form-result" data-chat-result aria-live="polite"></p>
      </form>
      <form class="customer-chat__lookup" data-chat-lookup-form>
        <label>${escapeHtml(chatCopy.lookup)}<input name="lookup_email" type="email" placeholder="${escapeHtml(chatCopy.lookupPlaceholder)}" autocomplete="email" required></label>
        <button class="button button--ghost" type="submit">${escapeHtml(chatCopy.lookupSend)}</button>
        <p class="form-result" data-chat-lookup-result aria-live="polite"></p>
      </form>
    </div>
  </aside>`;
}

function renderHero(page, language, globalCopyOverride = null) {
  const hero = page.hero;
  const copy = globalCopyOverride || getGlobal(language);
  const hasImage = Boolean(hero.image);
  const actions = hero.primary || hero.secondary
    ? `<div class="hero-actions">
        ${renderButton(hero.primary, language, "primary")}
        ${renderButton(hero.secondary, language, "ghost")}
      </div>`
    : "";

  if (page.template === "home") {
    return `<section class="hero hero--home" aria-labelledby="page-title">
      ${renderPicture(hero.image, hero.imageAlt, "hero-media", { eager: true })}
      <div class="hero-shade" aria-hidden="true"></div>
      <div class="hero-ornament" aria-hidden="true"><span></span><span></span><span></span></div>
      <div class="hero-content" data-reveal>
        <p class="eyebrow">${escapeHtml(hero.eyebrow)}</p>
        <h1 id="page-title">${escapeHtml(hero.title)}</h1>
        <p class="hero-lead">${escapeHtml(hero.lead)}</p>
        ${actions}
      </div>
      <a class="hero-scroll" href="#manifesto"><span aria-hidden="true"></span>${escapeHtml(copy.scrollLabel)}</a>
    </section>`;
  }

  return `<section class="hero hero--inner${hasImage ? " hero--with-image" : " hero--legal"}" aria-labelledby="page-title">
    ${hasImage ? renderPicture(hero.image, hero.imageAlt, "hero-media", { eager: true }) : ""}
    ${hasImage ? '<div class="hero-shade" aria-hidden="true"></div>' : ""}
    <div class="hero-content" data-reveal>
      <p class="eyebrow">${escapeHtml(hero.eyebrow)}</p>
      <h1 id="page-title">${escapeHtml(hero.title)}</h1>
      <p class="hero-lead">${escapeHtml(hero.lead)}</p>
    </div>
  </section>`;
}

function renderStatement(section, language) {
  return `<section class="section section--statement${section.image ? " has-image" : ""}" id="${escapeHtml(section.id)}" data-reveal>
    <div class="section-marker"><span>${escapeHtml(section.eyebrow)}</span></div>
    <div class="statement-content">
      <h2>${escapeHtml(section.title)}</h2>
      <div class="statement-lower"><div><div class="statement-copy">${renderParagraphs(section.body)}</div>${renderTextLink(section.link, language)}</div>${section.image ? renderPicture(section.image, section.imageAlt || "", "statement-image") : ""}</div>
    </div>
  </section>`;
}

function renderVisual(section, language) {
  return `<section class="section section--visual${section.reverse ? " is-reversed" : ""}" id="${escapeHtml(section.id)}">
    <div class="visual-media" data-reveal>${renderPicture(section.image, section.imageAlt, "editorial-image")}</div>
    <div class="visual-copy" data-reveal>
      <p class="eyebrow">${escapeHtml(section.eyebrow)}</p>
      <h2>${escapeHtml(section.title)}</h2>
      ${renderParagraphs(section.body)}
      ${renderTextLink(section.link, language)}
    </div>
  </section>`;
}

function renderQuote(section) {
  return `<section class="section section--quote" id="${escapeHtml(section.id)}" data-reveal>
    <div class="quote-mark" aria-hidden="true">“</div>
    <blockquote>
      <p>${escapeHtml(section.quote)}</p>
      <footer>— ${escapeHtml(section.attribution)}</footer>
    </blockquote>
  </section>`;
}

function renderEditorial(section, language) {
  return `<section class="section section--editorial" id="${escapeHtml(section.id)}" data-reveal>
    <p class="eyebrow">${escapeHtml(section.eyebrow)}</p>
    <div class="editorial-grid${section.image ? " editorial-grid--with-image" : ""}">
      <h2>${escapeHtml(section.title)}</h2>
      <div class="editorial-grid__copy">${renderParagraphs(section.body)}${renderTextLink(section.link, language)}</div>
      ${section.image ? renderPicture(section.image, section.imageAlt || "", "editorial-feature-image") : ""}
    </div>
  </section>`;
}

function renderCards(section, language) {
  const items = section.items.map((item) => `<article class="luxury-card" data-reveal>
    <h3>${escapeHtml(item.title)}</h3>
    <p>${escapeHtml(item.body)}</p>
    ${renderTextLink(item.link, language, "card-link")}
  </article>`).join("");

  return `<section class="section section--cards" id="${escapeHtml(section.id)}">
    <div class="section-heading" data-reveal>
      <p class="eyebrow">${escapeHtml(section.eyebrow)}</p>
      <h2>${escapeHtml(section.title)}</h2>
      <p>${escapeHtml(section.intro)}</p>
    </div>
    <div class="card-grid">${items}</div>
  </section>`;
}

function renderGallery(items, label) {
  if (!Array.isArray(items) || !items.length) return "";
  return `<section class="detail-gallery" aria-label="${escapeHtml(label)}" data-zoom-gallery>${items.map((item) => `<figure><button class="gallery-thumb-trigger" type="button" data-gallery-open data-gallery-full="${escapeHtml(item.url)}" aria-label="${escapeHtml(item.alt || label)} · ${escapeHtml(label)}"><img data-gallery-image src="${escapeHtml(item.url)}" alt="${escapeHtml(item.alt || label)}" loading="lazy" decoding="async"></button></figure>`).join("")}</section>`;
}

function renderCta(section, language) {
  return `<section class="section section--cta" id="${escapeHtml(section.id)}" data-reveal>
    <div class="cta-ornament" aria-hidden="true"><span></span><span></span></div>
    <p class="eyebrow">${escapeHtml(section.eyebrow)}</p>
    <h2>${escapeHtml(section.title)}</h2>
    <p>${escapeHtml(section.body)}</p>
    ${renderButton(section.link, language, "primary")}
  </section>`;
}

function renderNotice(section) {
  return `<section class="section section--notice" id="${escapeHtml(section.id)}" data-reveal>
    <span class="notice-line" aria-hidden="true"></span>
    <div>
      <p class="eyebrow">${escapeHtml(section.eyebrow)}</p>
      <h2>${escapeHtml(section.title)}</h2>
      <p>${escapeHtml(section.body)}</p>
    </div>
  </section>`;
}


function renderContactMap(copy, language) {
  const brand=resolveBrand(copy),address=[brand.schemaStreetAddress,brand.schemaLocality,brand.schemaRegion,brand.schemaPostalCode].filter(Boolean).join(", ");
  const query=encodeURIComponent(address),hu=language==="hu";
  return `<div class="contact-map-shell">
    <iframe class="contact-map-frame" title="${escapeHtml(hu?"Klavierhaus New York térkép":"Klavierhaus New York map")}" src="https://www.google.com/maps?q=${query}&output=embed" loading="lazy" referrerpolicy="no-referrer-when-downgrade" allowfullscreen></iframe>
    <div class="contact-map-card">
      <strong>${escapeHtml(brand.addressLine1)}</strong>
      <span>${escapeHtml(brand.addressLine2)}</span>
      <a href="https://www.google.com/maps/search/?api=1&query=${query}" target="_blank" rel="noopener noreferrer">${escapeHtml(hu?"Megnyitás térképen":"Open in Maps")}</a>
    </div>
  </div>`;
}

function renderContact(section, mapHtml = "") {
  const details = section.details.map((detail) => {
    const value = escapeHtml(detail.value).replaceAll("\n", "<br>");
    const content = detail.href
      ? `<a href="${escapeHtml(detail.href)}">${value}</a>`
      : `<span>${value}</span>`;
    return `<div class="contact-detail"><dt>${escapeHtml(detail.label)}</dt><dd>${content}</dd></div>`;
  }).join("");

  return `<section class="section section--contact${mapHtml?" section--contact-with-map":""}" id="${escapeHtml(section.id)}" data-reveal>
    <div class="contact-visit-column">
      ${mapHtml}
      <div class="contact-copy">
        <p class="eyebrow">${escapeHtml(section.eyebrow)}</p>
        <h2>${escapeHtml(section.title)}</h2>
        <p>${escapeHtml(section.body)}</p>
      </div>
    </div>
    <dl>${details}</dl>
  </section>`;
}

function renderLegal(section) {
  const list = Array.isArray(section.list)
    ? `<ul>${section.list.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`
    : "";
  const documentText=String(section.content||"").trim();
  return `<section class="section section--legal" id="${escapeHtml(section.id)}" data-reveal>
    <h2>${escapeHtml(section.title)}</h2>
    ${documentText?`<div class="legal-document">${escapeHtml(documentText)}</div>`:renderParagraphs(section.paragraphs, "legal-copy")}
    ${list}
    ${section.note ? `<aside>${escapeHtml(section.note)}</aside>` : ""}
  </section>`;
}

function renderSection(section, language) {
  switch (section.type) {
    case "statement": return renderStatement(section, language);
    case "visual": return renderVisual(section, language);
    case "quote": return renderQuote(section);
    case "editorial": return renderEditorial(section, language);
    case "cards": return renderCards(section, language);
    case "cta": return renderCta(section, language);
    case "notice": return renderNotice(section);
    case "contact": return renderContact(section);
    case "legal": return renderLegal(section);
    default: return "";
  }
}

function renderSocialLinks(links) {
  if(!Array.isArray(links))return "";
  // Only approved platform identifiers can select an icon. URLs are validated on the ERP.
  const icons={
    instagram:'<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.4" cy="6.8" r="1" fill="currentColor" stroke="none"/>',
    facebook:'<path d="M14 21v-8h3l.6-4H14V7c0-1.2.4-2 2-2h2V2h-3c-3.6 0-5 1.8-5 5v2H7v4h3v8"/>',
    youtube:'<rect x="2" y="5" width="20" height="14" rx="4"/><path d="m10 9 6 3-6 3z"/>',
    linkedin:'<rect x="2" y="2" width="20" height="20" rx="3"/><path d="M7 10v8M7 7v.2M11 18v-8M11 13c0-4 6-4 6 0v5"/>',
    tiktok:'<path d="M13 3v12a5 5 0 1 1-5-5M13 3c1 4 3 5 7 5"/>'
  };
  const values=links.filter(row=>row&&Object.prototype.hasOwnProperty.call(icons,row.platform)&&/^https:\/\//i.test(String(row.url||"")));
  if(!values.length)return "";
  return '<div class="footer-social-links" aria-label="Social media">'+values.map(row=>
    '<a href="'+escapeHtml(row.url)+'" target="_blank" rel="noopener noreferrer" aria-label="'+escapeHtml(row.platform)+'" title="'+escapeHtml(row.platform)+'">'+
    '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+icons[row.platform]+'</svg></a>'
  ).join("")+'</div>';
}

function renderFooter(copy, language, activeLandingKeys = null) {
  const brand = resolveBrand(copy);
  const enabled = (key) => { if (activeLandingKeys) return activeLandingKeys.has(key); const navKey={featured_pianos:"pianos",craftsmanship:"services",contact_cta:"contact"}[key]; return !navKey || copy.nav.some((item)=>item.key===navKey); };
  return `<footer class="site-footer">
    <div class="footer-primary">
      <div class="footer-brand">
        <img src="${escapeHtml(brand.logoImage)}" alt="" width="320" height="333" loading="lazy" decoding="async">
        <p>${escapeHtml(copy.footerStatement)}</p>
      </div>
      <div class="footer-column">
        <p class="footer-label">${escapeHtml(copy.footerExplore)}</p>
        <a href="${escapeHtml(getRoute("our", language))}">${escapeHtml(copy.footerOur || (language === "hu" ? "Rólunk" : "Our"))}</a>
        <a href="${escapeHtml(getRoute("artists", language))}">${escapeHtml(copy.nav.find((item) => item.key === "artists")?.label || (language === "hu" ? "Művészek" : "Artists"))}</a>
        ${enabled("featured_pianos") ? `<a href="${escapeHtml(getRoute("pianos", language))}">${escapeHtml(copy.nav.find((item) => item.key === "pianos")?.label || (language === "hu" ? "Zongorák" : "Pianos"))}</a>` : ""}
      </div>
      <div class="footer-column">
        <p class="footer-label">${escapeHtml(copy.footerVisit)}</p>
        <address>${escapeHtml(brand.addressLine1)}<br>${escapeHtml(brand.addressLine2)}</address>
        <a href="${escapeHtml(brand.phoneHref)}">${escapeHtml(brand.phoneDisplay)}</a>
        <a href="${escapeHtml(brand.emailHref)}">${escapeHtml(brand.emailDisplay)}</a>
        ${renderSocialLinks(copy.social_links)}
        ${enabled("contact_cta") ? `<a href="${escapeHtml(getRoute("contact", language))}">${escapeHtml(copy.footerContact)}</a>` : ""}
      </div>
      <div class="footer-column">
        <p class="footer-label">${escapeHtml(copy.footerLegal)}</p>
        <a href="${escapeHtml(getRoute("privacy", language))}">${escapeHtml(copy.footerPrivacy)}</a>
        <button class="footer-privacy-button" type="button" data-privacy-settings>${escapeHtml(language === "hu" ? "Követési beállítások" : "Tracking settings")}</button>
      </div>
    </div>
    <div class="footer-bottom">
      <span>© <span data-current-year></span> ${escapeHtml(brand.name)}. ${escapeHtml(copy.rights)}</span>
      <span>${escapeHtml(brand.footerLocations)}</span>
    </div>
  </footer>${renderPrivacyControls(language)}`;
}

function renderPrivacyControls(language) {
  const hu = language === "hu";
  return `<section class="consent-banner" data-consent-banner hidden aria-labelledby="consent-title"><div><p class="eyebrow">${hu ? "Adatvédelem" : "Privacy"}</p><h2 id="consent-title">${hu ? "Ön dönt a mérésről." : "You decide about measurement."}</h2><p>${hu ? "A szükséges tárolás mindig aktív. Analitikai és marketingmérés csak az Ön hozzájárulása után indul." : "Essential storage is always active. Analytics and marketing measurement starts only after your consent."}</p></div><div class="consent-actions"><button class="button button--ghost" type="button" data-consent-essential>${hu ? "Csak szükséges" : "Essential only"}</button><button class="button button--primary" type="button" data-consent-all>${hu ? "Mind elfogadom" : "Accept all"}</button><button class="text-link" type="button" data-consent-settings>${hu ? "Beállítások" : "Settings"}</button></div></section>
  <dialog class="privacy-dialog" data-consent-dialog><form method="dialog"><button type="button" class="dialog-close" value="cancel" aria-label="${hu ? "Bezárás" : "Close"}">×</button><p class="eyebrow">${hu ? "Követési beállítások" : "Tracking settings"}</p><h2>${hu ? "Adatvédelmi választás" : "Privacy choices"}</h2><label><input type="checkbox" checked disabled> ${hu ? "Szükséges működés" : "Essential functionality"}</label><label><input type="checkbox" data-consent-analytics> ${hu ? "Analitika" : "Analytics"}</label><label><input type="checkbox" data-consent-marketing> ${hu ? "Marketing" : "Marketing"}</label><button class="button button--primary" value="save" data-consent-save>${hu ? "Választás mentése" : "Save choices"}</button></form></dialog>`;
}

function organizationStructuredData(baseUrl, copy = {}) {
  const brand = resolveBrand(copy);
  return {
    "@context": "https://schema.org",
    "@type": ["LocalBusiness", "Organization"],
    name: brand.name,
    url: `${baseUrl}/`,
    logo: pageUrl(baseUrl, brand.logoImage),
    email: brand.emailDisplay,
    telephone: brand.phoneDisplay,
    address: {
      "@type": "PostalAddress",
      streetAddress: /^(?:coming soon|hamarosan|tbd|n\/a)$/i.test(String(brand.schemaStreetAddress||"").trim()) ? undefined : brand.schemaStreetAddress,
      addressLocality: brand.schemaLocality,
      addressRegion: brand.schemaRegion,
      postalCode: brand.schemaPostalCode,
      addressCountry: brand.schemaCountry
    }
  };
}

function renderReviewShowcase(reviews, language, fallbackSection = null, globalOverride = null) {
  const labels = (globalOverride || getGlobal(language)).collectionLabels || {};
  const items = reviews.length ? reviews : (fallbackSection ? [{ person_name: fallbackSection.attribution, quote: fallbackSection.quote, role: "", image_url: shared.artistSalonImage, image_alt: fallbackSection.attribution }] : []);
  if (!items.length) return "";
  const cards = items.map((review, index) => `<article class="review-card" data-review-card data-reveal>
    <img src="${escapeHtml(review.image_url || shared.artistSalonImage)}" alt="${escapeHtml(review.image_alt || review.person_name || "Klavierhaus guest")}" loading="lazy" decoding="async">
    <div><span class="review-card__quote" aria-hidden="true">“</span><blockquote>${escapeHtml(review.quote || "")}</blockquote><p><strong>${escapeHtml(review.person_name || "")}</strong>${review.role ? `<span>${escapeHtml(review.role)}</span>` : ""}</p></div>
    <span class="review-card__number" aria-hidden="true">${String(index + 1).padStart(2, "0")}</span>
  </article>`).join("");
  return `<section class="section review-showcase" id="reviews"><div class="collection-heading"><p class="eyebrow">${escapeHtml(labels.reviewsEyebrow || (language === "hu" ? "Vélemények" : "Reflections"))}</p><h2>${escapeHtml(labels.reviewsTitle || (language === "hu" ? "A zene emléke tovább él." : "The memory of music remains."))}</h2></div><div class="review-carousel" data-review-carousel><div class="review-track">${cards}</div><div class="review-controls"><button type="button" data-review-previous aria-label="${escapeHtml(language === "hu" ? "Előző vélemény" : "Previous review")}">${renderPublicArrow("previous")}</button><div class="review-dots" data-review-dots></div><button type="button" data-review-next aria-label="${escapeHtml(language === "hu" ? "Következő vélemény" : "Next review")}">${renderPublicArrow("next")}</button></div></div></section>`;
}

function showroomPath(item, language) {
  return language === "hu" ? `/hu/zongorak/${item.slug}` : `/pianos/${item.slug}`;
}

const pianoBrands = Object.freeze([
  { slug: "steinway", label: "Steinway & Sons", matches: (value) => /^steinway/i.test(value) },
  { slug: "fazioli", label: "Fazioli", matches: (value) => /^fazioli/i.test(value) },
  { slug: "bosendorfer", label: "Bösendorfer", matches: (value) => /^(bösendorfer|bosendorfer)/i.test(value) }
]);
function pianoBrandSlug(value) {
  const source=String(value||"").trim();
  const known=pianoBrands.find((brand)=>brand.matches(source));if(known)return known.slug;
  return source.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/&/g," and ").replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"").slice(0,80);
}
function pianoBrandPath(brand, language) {
  if (brand.slug === "steinway") return getRoute("steinway", language);
  return language === "hu" ? `/hu/zongorak/${brand.slug}` : `/pianos/${brand.slug}`;
}
function pianoBrandContentKey(brand){return brand.slug==="steinway"?"steinway":`piano-brand--${brand.slug}`;}
function resolvePianoBrand(value) {
  const source=String(value||"").trim();if(!source)return null;
  const known=pianoBrands.find((brand)=>brand.matches(source));if(known)return known;
  const slug=pianoBrandSlug(source);return slug?{slug,label:source,matches:(candidate)=>pianoBrandSlug(candidate)===slug}:null;
}
function uniquePianoBrands(items=[], configured=[]) {
  const map=new Map();
  for(const meta of configured){
    const slug=String(meta?.slug||"").trim().toLowerCase();
    if(!slug||map.has(slug))continue;
    const label=meta.name||meta.label||slug;
    map.set(slug,{slug,label,cover_url:meta.cover_url||"",
      matches:(candidate)=>{
        if(candidate&&typeof candidate==="object")return candidate.brand_slug===slug||resolvePianoBrand(candidate.brand)?.slug===slug;
        return resolvePianoBrand(candidate)?.slug===slug;
      }});
  }
  for(const item of items) {
    const slug=item?.brand_slug||resolvePianoBrand(item?.brand)?.slug;
    if(!slug||map.has(slug))continue;
    const label=item?.brand_label||resolvePianoBrand(item?.brand)?.label||item.brand;
    map.set(slug,{slug,label,cover_url:"",
      matches:(candidate)=>{
        if(candidate&&typeof candidate==="object")return candidate.brand_slug===slug||resolvePianoBrand(candidate.brand)?.slug===slug;
        return resolvePianoBrand(candidate)?.slug===slug;
      }});
  }
  return [...map.values()];
}

function servicePath(item, language) {
  const bundled = (language === "hu" ? "/hu/szolgaltatasok/" : "/services/") + item.slug;
  const match = routeContext.getStore()?.previous(bundled);
  return match ? getRoute(match.key, match.language) : bundled;
}

function artistPath(item, language) {
  return language === "hu" ? `/hu/muveszek/${item.slug}` : `/artists/${item.slug}`;
}

function renderArtistCollection(items, language, options = {}) {
  if (!items.length) return "";
  const labels = (options.copy || getGlobal(language)).collectionLabels || {};
  const cards = items.map((item) => `<article class="catalog-card artist-profile-card" data-reveal><a class="catalog-card__image" href="${escapeHtml(artistPath(item, language))}"><img src="${escapeHtml(item.portrait_url)}" alt="${escapeHtml(item.portrait_alt || item.name)}" loading="lazy" decoding="async"></a><div class="catalog-card__body"><p class="eyebrow">${escapeHtml(item.role || labels.artistFallbackRole || (language === "hu" ? "Művész" : "Artist"))}</p><h3 class="word-safe-title"><a href="${escapeHtml(artistPath(item, language))}">${escapeHtml(item.name)}</a></h3>${item.biography ? `<p>${escapeHtml(String(item.biography).replace(/\s+/g, " ").slice(0, 150))}${String(item.biography).length > 150 ? "…" : ""}</p>` : ""}<a class="button button--ghost" href="${escapeHtml(artistPath(item, language))}"><span>${escapeHtml(labels.artistProfile || (language === "hu" ? "Művészprofil" : "Artist profile"))}</span><span class="button-arrow" aria-hidden="true">${renderPublicArrow("external")}</span></a></div></article>`).join("");
  return `<section class="section artist-collection${options.compact ? " artist-collection--home" : ""}" id="artist-directory"><div class="collection-heading"><p class="eyebrow">${escapeHtml(labels.artistsEyebrow || (language === "hu" ? "Művészeink" : "Our artists"))}</p><h2>${escapeHtml(labels.artistsTitle || (language === "hu" ? "Akik lélegzetet adnak a hangszernek." : "The people who give the instrument breath."))}</h2></div><div class="artist-profile-grid">${cards}</div></section>`;
}

function renderPianoPrice(item,language) {
  if (!Number.isSafeInteger(item.price_cents)||item.price_cents<0) return "";
  const formatter=new Intl.NumberFormat(language==="hu"?"hu-HU":"en-US",{style:"currency",currency:"USD",maximumFractionDigits:2});
  const original=formatter.format(item.price_cents/100);
  const sale=Number.isSafeInteger(item.sale_price_cents)&&item.sale_price_cents>=0&&item.sale_price_cents<item.price_cents?formatter.format(item.sale_price_cents/100):null;
  return `<div class="piano-public-price" aria-label="${escapeHtml(language==="hu"?"Eladási ár":"Asking price")}">${sale?`<del class="piano-public-price__original">${escapeHtml(original)}</del><strong class="piano-public-price__current">${escapeHtml(sale)}</strong>`:`<strong class="piano-public-price__current">${escapeHtml(original)}</strong>`}</div>`;
}

function publicPianoReferenceText(item, language, { includeSerial = false } = {}) {
  const parts=[];
  if(includeSerial && item.serial_no) parts.push(`SN: ${item.serial_no}`);
  const size=String(item.size_display || [item.size_cm ? `${item.size_cm} cm` : "", item.size_in ? `(${item.size_in})` : ""].filter(Boolean).join(" ")).trim();
  if(size) parts.push(`${language === "hu" ? "Méret" : "Size"}: ${size}`);
  if(item.build_year){
    const age=Number(item.age ?? Math.max(0,new Date().getFullYear()-Number(item.build_year)));
    parts.push(language === "hu" ? `Gyártás: ${item.build_year} (${age} éves)` : `Built: ${item.build_year} (${age} ${age===1 ? "year old" : "years old"})`);
  }
  return parts.join(" · ");
}

function renderShowroomCollection(items, language, options = {}) {
  if (!items.length && !options.brands?.length) return "";
  const compact = Boolean(options.compact);
  const labels = (options.copy || getGlobal(language)).collectionLabels || {};
  const grouped = uniquePianoBrands(items, options.brands||[]).map((brand) => ({ brand, items: items.filter((item) => brand.matches(item)) }));
  const cards = grouped.map(({ brand, items: brandItems }) => {
    const item = brandItems[0] || {image_url:brand.cover_url||shared.heroImage,image_alt:brand.label,title:brand.label};
    const path = pianoBrandPath(brand, language);
    return `<article class="catalog-card piano-brand-card" data-reveal>
      <a class="catalog-card__image" href="${escapeHtml(path)}"><img src="${escapeHtml(item.image_url)}" alt="${escapeHtml(item.image_alt || item.title)}" loading="lazy" decoding="async"></a>
      <div class="catalog-card__body"><p class="eyebrow">${escapeHtml(labels.showroomCardEyebrow || "Klavierhaus showroom")}</p><h3 class="word-safe-title"><a href="${escapeHtml(path)}">${escapeHtml(brand.label)}</a></h3>${publicPianoReferenceText(item,language) ? `<p class="piano-age">${escapeHtml(publicPianoReferenceText(item,language))}</p>` : ""}<p>${escapeHtml(`${brandItems.length} ${brandItems.length === 1 ? labels.showroomInstrumentSingular : labels.showroomInstrumentPlural}`)}</p><a class="button button--ghost" href="${escapeHtml(path)}"><span>${escapeHtml(labels.showroomDiscover || (language === "hu" ? "A hangszerek felfedezése" : "Discover the instruments"))}</span><span class="button-arrow" aria-hidden="true">${renderPublicArrow("external")}</span></a></div>
    </article>`;
  }).join("");
  return `<section class="section catalog-showcase${compact ? " catalog-showcase--home" : ""}" id="showroom-pianos"><div class="collection-heading"><p class="eyebrow">${escapeHtml(labels.showroomEyebrow || (language === "hu" ? "Bemutatótermi zongorák" : "The showroom"))}</p><h2>${escapeHtml(labels.showroomTitle || (language === "hu" ? "Kivételes hangszerek, személyes találkozásra." : "Exceptional instruments, encountered in person."))}</h2><p>${escapeHtml(labels.showroomLead || (language === "hu" ? "Egy zongora valódi karaktere csak a hangján és az érintésén keresztül ismerhető meg." : "A piano's true character is known only through tone, touch, and time in the room."))}</p></div><div class="catalog-grid">${cards}</div></section>`;
}

function renderPrivateAppointmentPicker(language) {
  const hu=language==="hu";
  return `<div class="service-field-wide private-booking-picker" data-private-slot-picker data-language="${hu?"hu":"en"}">
    <span class="private-booking-label">${hu?"Dátum és szabad időpont · New York-i idő":"Date and available time · New York"}</span>
    <div class="private-date-control">
      <button class="private-date-trigger" type="button" data-private-date-trigger aria-expanded="false">
        <span data-private-date-value>${hu?"Válasszon dátumot":"Choose a date"}</span>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3v3M18 3v3M4 8h16M5 5h14a1 1 0 0 1 1 1v13H4V6a1 1 0 0 1 1-1Z"/></svg>
      </button>
      <div class="private-calendar-popover" data-private-calendar hidden>
        <div class="private-calendar-controls ${hu?"is-hu":"is-en"}">
          <select data-private-calendar-year aria-label="${hu?"Év":"Year"}"></select>
          <select data-private-calendar-month aria-label="${hu?"Hónap":"Month"}"></select>
        </div>
        <div class="private-calendar-weekdays" data-private-weekdays aria-hidden="true"></div>
        <div class="private-calendar-grid" data-private-calendar-grid></div>
      </div>
    </div>
    <div class="private-slot-panel">
      <small data-private-slot-hint>${hu?"Válasszon dátumot, majd a rendszer csak a ténylegesen szabad kezdési időpontokat mutatja.":"Choose a date and we will show only genuinely available start times."}</small>
      <div class="private-slot-grid" data-private-slots aria-live="polite"></div>
    </div>
    <input type="hidden" name="scheduled_at" data-private-scheduled-at>
    <input type="hidden" name="duration_min" value="60">
    <small class="private-date-hint">${hu?"60 perces privát konzultáció · 15 perces puffer minden foglalás előtt és után":"60-minute private consultation · 15-minute buffer before and after every booking"}</small>
  </div>`;
}

function renderServiceCollection(items, language, options = {}) {
  if (!items.length) return "";
  const labels = (options.copy || getGlobal(language)).collectionLabels || {};
  const cards = items.map((item) => `<article class="catalog-card service-catalog-card" data-reveal data-service-card tabindex="0" role="button" aria-label="${escapeHtml(item.title)}">
    <a class="catalog-card__image" href="${escapeHtml(servicePath(item, language))}"><img src="${escapeHtml(item.image_url)}" alt="${escapeHtml(item.image_alt || item.title)}" loading="lazy" decoding="async"></a>
    <div class="catalog-card__body"><p class="eyebrow">${escapeHtml(labels.serviceCardEyebrow || "Klavierhaus atelier")}</p><h3 class="word-safe-title">${escapeHtml(item.title)}</h3>${item.summary ? `<p>${escapeHtml(item.summary)}</p>` : ""}<button class="button button--ghost" type="button" data-service-request data-service-id="${escapeHtml(item.id)}" data-service-title="${escapeHtml(item.title)}" data-service-image="${escapeHtml(item.image_url || "")}"><span>${escapeHtml(labels.serviceAssessment || (language === "hu" ? "Személyes felmérés egyeztetése" : "Arrange a private assessment"))}</span><span class="button-arrow" aria-hidden="true">${renderPublicArrow("external")}</span></button></div>
  </article>`).join("");
  const hu = language === "hu";
  return `<section class="section catalog-showcase${options.compact ? " catalog-showcase--home" : ""}" id="bespoke-services"><div class="collection-heading"><p class="eyebrow">${escapeHtml(labels.servicesEyebrow || (hu ? "Személyre szabott gondoskodás" : "Bespoke care"))}</p><h2>${escapeHtml(labels.servicesTitle || (hu ? "Minden hangszerhez külön figyelem tartozik." : "Every instrument deserves individual attention."))}</h2><p>${escapeHtml(labels.servicesLead || (hu ? "Díjmentes első felmérés, személyes konzultáció és a hangszerhez igazított egyedi ajánlat." : "A private initial assessment, considered consultation, and a proposal shaped around the individual instrument."))}</p></div><div class="catalog-grid">${cards}</div></section><dialog class="service-dialog private-appointment-dialog" data-service-dialog aria-labelledby="service-dialog-title"><form method="dialog" data-service-form><button type="button" class="dialog-close" value="cancel" aria-label="${hu ? "Bezárás" : "Close"}">×</button><img class="service-dialog__image" data-service-image alt=""><p class="eyebrow">Klavierhaus</p><h2 id="service-dialog-title">${hu ? "Privát szolgáltatási időpont" : "Private service appointment"}</h2><p data-service-title></p><input type="hidden" name="service_id"><div class="service-form-grid private-appointment-grid"><label>${hu ? "Név" : "Name"}<input name="name" maxlength="200" autocomplete="name" required></label><label>${hu ? "E-mail" : "Email"}<input name="email" type="email" maxlength="320" autocomplete="email" required></label><label>${hu ? "Telefonszám" : "Phone"}<input name="phone" maxlength="80" autocomplete="tel" required></label><label>${hu ? "Privát időpont oka" : "Appointment purpose"}<select name="appointment_reason" required><option value="PIANO_VIEWING">${hu ? "Zongora megtekintés" : "Piano viewing"}</option><option value="SERVICE_REQUEST" selected>${hu ? "Szolgáltatás igénybevétele" : "Service request"}</option><option value="OTHER">${hu ? "Egyéb ügy" : "Other"}</option></select></label>${renderPrivateAppointmentPicker(language)}<label class="service-field-wide">${hu ? "Rövid megjegyzés" : "Short note"}<textarea name="note" maxlength="1000" rows="3" placeholder="${hu ? "Röviden, miben segíthetünk?" : "Briefly, how can we help?"}"></textarea></label></div><button class="button button--primary" type="submit">${hu ? "Időpontot kérek" : "Request appointment"}</button><p class="form-result" data-service-result aria-live="polite"></p></form></dialog>`;
}

function renderPrivateViewingDialog(language) {
  const hu = language === "hu";
  return `<dialog class="service-dialog private-appointment-dialog" data-private-viewing-dialog aria-labelledby="private-viewing-title"><form method="dialog" data-private-viewing-form><button type="button" class="dialog-close" value="cancel" aria-label="${hu ? "Bezárás" : "Close"}">×</button><p class="eyebrow">Klavierhaus</p><h2 id="private-viewing-title">${hu ? "Privát megtekintés egyeztetése" : "Arrange a private viewing"}</h2><p data-private-viewing-context></p><input type="hidden" name="piano_id"><input type="hidden" name="service_id"><div class="service-form-grid private-appointment-grid"><label>${hu ? "Név" : "Name"}<input name="name" maxlength="200" autocomplete="name" required></label><label>${hu ? "E-mail" : "Email"}<input name="email" type="email" maxlength="320" autocomplete="email" required></label><label>${hu ? "Telefonszám" : "Phone"}<input name="phone" maxlength="80" autocomplete="tel" required></label><label>${hu ? "Privát időpont oka" : "Appointment purpose"}<select name="appointment_reason" required><option value="PIANO_VIEWING">${hu ? "Zongora megtekintés" : "Piano viewing"}</option><option value="SERVICE_REQUEST">${hu ? "Szolgáltatás igénybevétele" : "Service request"}</option><option value="OTHER">${hu ? "Egyéb ügy" : "Other"}</option></select></label>${renderPrivateAppointmentPicker(language)}<label class="service-field-wide">${hu ? "Rövid megjegyzés" : "Short note"}<textarea name="note" maxlength="1000" rows="3" placeholder="${hu ? "Röviden, mit szeretne megnézni vagy megbeszélni?" : "Briefly, what would you like to view or discuss?"}"></textarea></label></div><button class="button button--primary" type="submit">${hu ? "Időpontot kérek" : "Request appointment"}</button><p class="form-result" data-private-viewing-result aria-live="polite"></p></form></dialog>`;
}

function renderDocument({ route, baseUrl, allowIndexing, nonce, reviews = [], showroomPianos = [], showroomBrands = [], websiteServices = [], artists = [], landingSections = null, pageOverride = null, globalOverride = null, seoConfig = null }) {
  const { key, language } = route;
  const copy = globalOverride || getGlobal(language);
  const page = pageOverride || getPage(key, language);
  const alternateLanguage = getAlternateLanguage(language);
  const canonicalRoute = getRoute(key, language);
  const alternateRoute = getRoute(key, alternateLanguage);
  const canonicalOverride=seoCanonical(key);
  const englishUrl = pageUrl(baseUrl, canonicalOverride?.routes.en||getRoute(key, "en"));
  const hungarianUrl = pageUrl(baseUrl, canonicalOverride?.routes.hu||getRoute(key, "hu"));
  const canonicalUrl = pageUrl(baseUrl, canonicalOverride?.routes[language]||canonicalRoute);
  const robots = allowIndexing ? "index, follow" : "noindex, nofollow, noarchive";
  const pageTitle = page.seo?.title || `${page.hero?.title || key} | Klavierhaus`;
  const pageDescription = page.seo?.description || page.hero?.lead || "Klavierhaus";
  const social=seoHeadValues({key,language,baseUrl,title:pageTitle,description:pageDescription,imageUrl:page.hero.image||shared.heroImage,imageAlt:page.hero.imageAlt||page.hero.title});
  const keywords = seoKeywords({ seoConfig, key, language, page, title: pageTitle, description: pageDescription });
  const testimonial = page.sections.find((section) => section.id === "testimonial") || null;
  const landing = Array.isArray(landingSections) && landingSections.length ? landingSections : [
    {section_key:"hero",is_active:1,order_index:0},{section_key:"featured_pianos",is_active:1,order_index:1},{section_key:"craftsmanship",is_active:1,order_index:2},{section_key:"testimonials",is_active:1,order_index:3},{section_key:"contact_cta",is_active:1,order_index:4}
  ];
  const activeLandingKeys = new Set(landing.filter((row) => Number(row.is_active) === 1).map((row) => row.section_key));
  let sections;
  if (key === "home") {
    const byId = Object.fromEntries(page.sections.map((section) => [section.id, section]));
    const homeBlocks = {
      hero: () => renderHero(page, language, copy),
      featured_pianos: () => (showroomPianos.length || showroomBrands.length) ? renderShowroomCollection(showroomPianos, language, { compact: true, copy, brands: showroomBrands }) : renderSection(byId.pianos, language),
      craftsmanship: () => websiteServices.length ? renderServiceCollection(websiteServices, language, { compact: true, copy }) : renderSection(byId.craft, language),
      testimonials: () => renderReviewShowcase(reviews, language, testimonial, copy),
      contact_cta: () => renderSection(byId.consultation, language)
    };
    sections = landing.filter((row) => Number(row.is_active) === 1).sort((a,b)=>Number(a.order_index)-Number(b.order_index)).map((row) => row.section_key === "hero" ? homeBlocks.hero() : `<div class="content-shell">${homeBlocks[row.section_key]?.() || ""}</div>`).join("");
  } else {
    const contactMap = key === "contact" ? renderContactMap(copy, language) : "";
    sections = page.sections.filter((section) => {
      if (key === "pianos" && (showroomPianos.length || showroomBrands.length) && ["selection", "inventory"].includes(section.id)) return false;
      if (key === "services" && websiteServices.length && section.id === "services") return false;
      if (key === "artists" && artists.length && section.id === "artist-directory") return false;
      return true;
    }).map((section) => key==="contact"&&section.type==="contact" ? renderContact(section,contactMap) : renderSection(section, language)).join("") + (key === "pianos" ? renderShowroomCollection(showroomPianos, language, { copy, brands: showroomBrands }) : "") + (key === "services" ? renderServiceCollection(websiteServices, language, { copy }) : "") + (key === "artists" ? renderArtistCollection(artists, language, { copy }) : "");
  }

  return `<!doctype html>
<html lang="${escapeHtml(copy.locale)}" class="no-js" data-theme="dark">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="color-scheme" content="dark">
  <meta name="theme-color" content="#080807">
  <meta name="robots" content="${robots}">
  <meta name="description" content="${escapeHtml(pageDescription)}">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="${escapeHtml(resolveBrand(copy).name)}">
  <meta property="og:title" content="${escapeHtml(social.ogTitle)}">
  <meta property="og:description" content="${escapeHtml(social.ogDescription)}">
  <meta property="og:url" content="${escapeHtml(canonicalUrl)}">
  <meta property="og:image" content="${escapeHtml(social.ogImage)}">
  <meta property="og:image:alt" content="${escapeHtml(social.ogImageAlt)}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escapeHtml(social.twitterTitle)}">
  <meta name="twitter:description" content="${escapeHtml(social.twitterDescription)}">
  <meta name="twitter:image" content="${escapeHtml(social.twitterImage)}">
  <meta name="twitter:image:alt" content="${escapeHtml(social.twitterImageAlt)}">
  <link rel="canonical" href="${escapeHtml(canonicalUrl)}">
  ${canonicalOverride?"":`<link rel="alternate" hreflang="en-US" href="${escapeHtml(englishUrl)}">
  <link rel="alternate" hreflang="hu-HU" href="${escapeHtml(hungarianUrl)}">
  <link rel="alternate" hreflang="x-default" href="${escapeHtml(englishUrl)}">`}
  <link rel="icon" type="image/png" href="${escapeHtml(resolveBrand(copy).logoImage)}">
  <link rel="preload" as="image" href="${escapeHtml(page.hero.image || shared.heroImage)}" fetchpriority="high">
  <link rel="stylesheet" href="/assets/styles.css?v=${VERSION}-${PRIVATE_PICKER_ASSET_REV}">
  <script src="/assets/app.js?v=${VERSION}-${PRIVATE_PICKER_ASSET_REV}" defer></script>
  <script src="/assets/gallery-zoom.js?v=${VERSION}-fitpan-v3" defer></script>
  <script type="application/ld+json" nonce="${escapeHtml(nonce)}">${escapeJson(organizationStructuredData(baseUrl, copy))}</script>
  <script type="application/ld+json" nonce="${escapeHtml(nonce)}">${escapeJson(webPageStructuredData({ title: pageTitle, description: pageDescription, canonicalUrl, keywords }))}</script>
  <title>${escapeHtml(pageTitle)}</title>
</head>
<body class="template-${escapeHtml(page.template)}" data-language="${escapeHtml(language)}" data-page="${escapeHtml(key)}">
  ${renderHeader({ copy, language, currentKey: key, activeLandingKeys })}
  <main id="main-content">
    ${key === "home" ? sections : `${renderHero(page, language, copy)}<div class="content-shell">${sections}</div>`}
  </main>
  ${renderFooter(copy, language, activeLandingKeys)}
  ${renderPrivateViewingDialog(language)}
</body>
</html>`;
}








function titleLengthClass(value) {
  const text = String(value || "");
  const longest = text.split(/\s+/).reduce((max, word) => Math.max(max, word.length), 0);
  if (longest >= 22 || text.length >= 54) return " title-length--long";
  if (longest >= 15 || text.length >= 36) return " title-length--medium";
  return "";
}







function renderDynamicHead({ key, baseUrl, language, title, description, canonicalUrl, alternateUrl, imageUrl, imageAlt = "", robots, nonce, structuredData = [], globalCopyOverride = null, keywords = [] }) {
  const copy = globalCopyOverride || getGlobal(language);
  const brand = resolveBrand(copy);
  const override=seoCanonical(key);
  if(override){canonicalUrl=pageUrl(baseUrl,override.routes[language]);alternateUrl=pageUrl(baseUrl,override.routes[getAlternateLanguage(language)]);}
  const social=seoHeadValues({key,language,baseUrl,title,description,imageUrl,imageAlt});
  const englishUrl = language === "en" ? canonicalUrl : alternateUrl;
  return `<meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="color-scheme" content="dark">
  <meta name="theme-color" content="#080807">
  <meta name="robots" content="${escapeHtml(robots)}">
  <meta name="description" content="${escapeHtml(description)}">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="${escapeHtml(brand.name)}">
  <meta property="og:title" content="${escapeHtml(social.ogTitle)}">
  <meta property="og:description" content="${escapeHtml(social.ogDescription)}">
  <meta property="og:url" content="${escapeHtml(canonicalUrl)}">
  <meta property="og:image" content="${escapeHtml(social.ogImage)}">
  <meta property="og:image:alt" content="${escapeHtml(social.ogImageAlt)}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escapeHtml(social.twitterTitle)}">
  <meta name="twitter:description" content="${escapeHtml(social.twitterDescription)}">
  <meta name="twitter:image" content="${escapeHtml(social.twitterImage)}">
  <meta name="twitter:image:alt" content="${escapeHtml(social.twitterImageAlt)}">
  <link rel="canonical" href="${escapeHtml(canonicalUrl)}">
  ${override?"":`<link rel="alternate" hreflang="${language === "hu" ? "hu-HU" : "en-US"}" href="${escapeHtml(canonicalUrl)}">
  <link rel="alternate" hreflang="${language === "hu" ? "en-US" : "hu-HU"}" href="${escapeHtml(alternateUrl)}">
  <link rel="alternate" hreflang="x-default" href="${escapeHtml(englishUrl)}">`}
  <link rel="icon" type="image/png" href="${escapeHtml(brand.logoImage)}">
  <link rel="stylesheet" href="/assets/styles.css?v=${VERSION}-${PRIVATE_PICKER_ASSET_REV}">
  <script src="/assets/app.js?v=${VERSION}-${PRIVATE_PICKER_ASSET_REV}" defer></script>
  <script src="/assets/gallery-zoom.js?v=${VERSION}-fitpan-v3" defer></script>
  ${[...structuredData, webPageStructuredData({ title, description, canonicalUrl, keywords })].map((item) => `<script type="application/ld+json" nonce="${escapeHtml(nonce)}">${escapeJson(item)}</script>`).join("\n  ")}
  <title>${escapeHtml(title)}</title>
  <!-- ${escapeHtml(copy.languageName)} -->`;
}




function catalogStructuredData(item, kind, canonicalUrl) {
  if (kind === "piano") return {
    "@context": "https://schema.org", "@type": "Product", name: item.title, description: item.description || item.summary,
    image: [item.image_url], brand: item.brand ? { "@type": "Brand", name: item.brand } : undefined,
    model: item.model || undefined, url: canonicalUrl
  };
  return { "@context": "https://schema.org", "@type": "Service", name: item.title, description: item.description || item.summary, image: item.image_url, provider: { "@type": "Organization", name: "Klavierhaus" }, url: canonicalUrl };
}

function renderCatalogDetail({ item, kind, language, baseUrl, allowIndexing, nonce, globalOverride = null, seoConfig = null }) {
  const copy = globalOverride || getGlobal(language);
  const isPiano = kind === "piano";
  const currentPath = isPiano ? showroomPath(item, language) : servicePath(item, language);
  const alternatePath = isPiano ? showroomPath({ ...item, slug: item.alternate_slug }, getAlternateLanguage(language)) : servicePath({ ...item, slug: item.alternate_slug }, getAlternateLanguage(language));
  const canonicalUrl = pageUrl(baseUrl, currentPath);
  const ctaLabel = language === "hu" ? (isPiano ? "Privát megtekintés egyeztetése" : "Személyes felmérés egyeztetése") : (isPiano ? "Arrange a private viewing" : "Arrange a private assessment");
  const galleryLabel = language === "hu" ? `${item.title} galériája` : `${item.title} gallery`;
  const key=kind+"--"+item.id,meta=seoPageMeta(key,language);
  const title = meta.title||`${item.title} | Klavierhaus`;
  const description = meta.description||item.summary||item.description||item.title;
  const serviceIdentity = `${item.slug || ""} ${item.title || ""}`.toLocaleLowerCase();
  const seoKey = isPiano
    ? "pianos"
    : /restor|restaur|ujjaepites|rebuild/.test(serviceIdentity)
      ? "restoration"
      : /tuning|hangol/.test(serviceIdentity)
        ? "tuning"
        : /concert|koncert/.test(serviceIdentity)
          ? "concert"
          : "services";
  const keywords = seoKeywords({ seoConfig, key, parentKeys:[seoKey], language, title, description });
  return `<!doctype html><html lang="${escapeHtml(copy.locale)}" class="no-js" data-theme="dark"><head>${renderDynamicHead({ key, baseUrl, language, title, description, canonicalUrl, alternateUrl: pageUrl(baseUrl, alternatePath), imageUrl: item.image_url, imageAlt:item.image_alt, robots: allowIndexing ? "index, follow" : "noindex, nofollow, noarchive", nonce, structuredData: [organizationStructuredData(baseUrl, copy), catalogStructuredData(item, kind, canonicalUrl)], globalCopyOverride: copy, keywords })}</head><body class="template-catalog-detail" data-language="${escapeHtml(language)}" data-page="${isPiano ? "pianos" : "services"}">${renderHeader({ copy, language, currentKey: isPiano ? "pianos" : "services", alternateRouteOverride: alternatePath })}<main id="main-content"><article id="instrument-details" class="catalog-detail">${isPiano?`<button class="gallery-main-trigger" type="button" data-gallery-open data-gallery-full="${escapeHtml(item.image_url)}" aria-label="${escapeHtml(language==="hu"?"Zongorakép megnyitása és nagyítása":"Open and zoom piano photo")}"><img src="${escapeHtml(item.image_url)}" alt="${escapeHtml(item.image_alt || item.title)}" fetchpriority="high" decoding="async"><span class="gallery-open-hint" aria-hidden="true">⊕ ${escapeHtml(language==="hu"?"Nagyítás":"Zoom")}</span></button>`:`<img src="${escapeHtml(item.image_url)}" alt="${escapeHtml(item.image_alt || item.title)}" fetchpriority="high" decoding="async">`}<div class="catalog-detail__copy" data-reveal><p class="eyebrow">${escapeHtml(isPiano ? [item.brand, item.model].filter(Boolean).join(" · ") : "Klavierhaus atelier")}</p><h1 class="word-safe-title${titleLengthClass(item.title)}">${escapeHtml(item.title)}</h1>${isPiano && publicPianoReferenceText(item,language,{includeSerial:true}) ? `<p class="piano-age">${escapeHtml(publicPianoReferenceText(item,language,{includeSerial:true}))}</p>` : ""}${isPiano?renderPianoPrice(item,language):""}${item.summary ? `<p class="catalog-detail__lead">${escapeHtml(item.summary)}</p>` : ""}${item.description ? renderParagraphs(String(item.description).split(/\n+/).filter(Boolean)) : ""}<div class="catalog-detail__actions">${isPiano ? `<a class="button button--ghost" href="#instrument-details"><span>${escapeHtml(language === "hu" ? "A hangszer részletei" : "Explore the instrument")}</span><span class="button-arrow" aria-hidden="true">${renderPublicArrow("external")}</span></a>` : ""}<button class="button button--primary" type="button" data-private-viewing-open data-piano-id="${escapeHtml(isPiano ? item.id : "")}" data-service-id="${escapeHtml(!isPiano ? item.id : "")}" data-context-title="${escapeHtml(item.title || "")}" data-piano-brand="${escapeHtml(item.brand || "")}" data-piano-model="${escapeHtml(item.model || item.title || "")}">${escapeHtml(ctaLabel)} <span class="button-arrow" aria-hidden="true">${renderPublicArrow("external")}</span></button></div></div></article>${renderGallery(item.gallery, galleryLabel)}</main>${renderFooter(copy, language)}${renderPrivateViewingDialog(language)}</body></html>`;
}

function renderPianoBrandPage({ brand, items, language, baseUrl, allowIndexing, nonce, pageOverride = null, globalOverride = null, seoConfig = null }) {
  const copy = globalOverride || getGlobal(language);
  const labels = copy.collectionLabels || {};
  const alternateLanguage = getAlternateLanguage(language);
  const canonicalPath = pianoBrandPath(brand, language);
  const alternatePath = pianoBrandPath(brand, alternateLanguage);
  const canonicalUrl = pageUrl(baseUrl, canonicalPath);
  const hu = language === "hu";
  const defaultDescription = hu
    ? `${brand.label} zongorák a Klavierhaus New York-i bemutatótermében, személyes meghallgatásra és privát kiválasztásra.`
    : `${brand.label} pianos in the Klavierhaus New York showroom, available for private listening and personal selection.`;
  const description=pageOverride?.seo?.description||defaultDescription;
  const title=pageOverride?.seo?.title||`${brand.label} Pianos | Klavierhaus`;
  const hero=pageOverride?.hero||{};
  const cta=pageOverride?.cta||(Array.isArray(pageOverride?.sections)?pageOverride.sections.find(section=>section?.type==="cta"):null)||{};
  const key=pianoBrandContentKey(brand);
  const keywords=seoKeywords({seoConfig,key,parentKeys:["pianos"],language,title,description});
  const itemList = {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: `${brand.label} · Klavierhaus`,
    itemListElement: items.map((item, index) => ({ "@type": "ListItem", position: index + 1, url: pageUrl(baseUrl, showroomPath(item, language)), name: item.title }))
  };
  const instruments = items.map((item, index) => `<article class="piano-brand-instrument${index % 2 ? " piano-brand-instrument--reverse" : ""}" data-reveal>
    <a class="piano-brand-instrument__media" href="${escapeHtml(showroomPath(item, language))}"><img src="${escapeHtml(item.image_url)}" alt="${escapeHtml(item.image_alt || item.title)}" loading="lazy" decoding="async"></a>
    <div class="piano-brand-instrument__copy"><p class="eyebrow">${escapeHtml([item.brand, item.model].filter(Boolean).join(" · "))}</p><h2 class="word-safe-title">${escapeHtml(item.title)}</h2>${publicPianoReferenceText(item,language,{includeSerial:true}) ? `<p class="piano-age">${escapeHtml(publicPianoReferenceText(item,language,{includeSerial:true}))}</p>` : ""}${item.summary ? `<p>${escapeHtml(item.summary)}</p>` : ""}${renderPianoPrice(item,language)}<span class="catalog-status">${escapeHtml(hu ? ({ AVAILABLE: "Megtekinthető", RESERVED: "Foglalt", SOLD: "Elkelt" }[item.availability_status] || item.availability_status) : ({ AVAILABLE: "Available for private viewing", RESERVED: "Reserved", SOLD: "Sold" }[item.availability_status] || item.availability_status))}</span><div class="piano-brand-instrument__actions"><a class="text-link" href="${escapeHtml(showroomPath(item, language))}"><span>${escapeHtml(labels.brandInstrumentDetails || (hu ? "A hangszer részletei" : "Explore the instrument"))}</span><span class="button-arrow" aria-hidden="true">${renderPublicArrow("external")}</span></a><button class="button button--ghost" type="button" data-private-viewing-open data-piano-id="${escapeHtml(item.id)}" data-context-title="${escapeHtml(item.title || "")}" data-piano-brand="${escapeHtml(item.brand || brand.label)}" data-piano-model="${escapeHtml(item.model || item.title || "")}"><span>${escapeHtml(labels.brandInstrumentViewing || (hu ? "Privát megtekintés egyeztetése" : "Arrange a private viewing"))}</span><span class="button-arrow" aria-hidden="true">${renderPublicArrow("external")}</span></button></div></div>
  </article>`).join("");
  return `<!doctype html><html lang="${escapeHtml(copy.locale)}" class="no-js" data-theme="dark"><head>${renderDynamicHead({ key, baseUrl, language, title, description, canonicalUrl, alternateUrl: pageUrl(baseUrl, alternatePath), imageUrl: hero.image||items[0]?.image_url||shared.heroImage, imageAlt:hero.imageAlt||items[0]?.image_alt||brand.label, robots: allowIndexing ? "index, follow" : "noindex, nofollow, noarchive", nonce, structuredData: [organizationStructuredData(baseUrl, copy), itemList], globalCopyOverride: copy, keywords })}</head><body class="template-piano-brand" data-language="${escapeHtml(language)}" data-page="pianos">${renderHeader({ copy, language, currentKey: "pianos", alternateRouteOverride: alternatePath })}<main id="main-content"><section class="hero hero--inner hero--with-image" aria-labelledby="page-title">${renderPicture(hero.image||items[0]?.image_url||shared.heroImage,hero.imageAlt||items[0]?.image_alt||brand.label,"hero-media",{eager:true})}<div class="hero-shade" aria-hidden="true"></div><div class="hero-content" data-reveal><p class="eyebrow">${escapeHtml(hero.eyebrow||labels.showroomCardEyebrow||"Klavierhaus showroom")}</p><h1 id="page-title" class="word-safe-title">${escapeHtml(hero.title||brand.label)}</h1><p class="hero-lead">${escapeHtml(hero.lead||labels.brandLead||(hu?"A kiválasztás hallgatással kezdődik. Minden hangszer külön karakter, külön érintés és külön zenei találkozás.":"Selection begins with listening. Every instrument offers an individual character, touch, and musical encounter."))}</p></div></section><section class="piano-brand-list">${instruments}</section><section class="section section--cta"><div class="cta-inner"><p class="eyebrow">${escapeHtml(cta.eyebrow||labels.brandPrivateSelection||(hu?"Személyes kiválasztás":"Private selection"))}</p><h2>${escapeHtml(cta.title||labels.brandCtaTitle||(hu?"Találkozzon a hangszerrel, mielőtt döntést hoz.":"Meet the instrument before making a decision."))}</h2><button class="button button--primary" type="button" data-private-viewing-open data-piano-brand="${escapeHtml(brand.label)}">${escapeHtml(cta.buttonLabel||cta.link?.label||labels.brandCta||(hu?"Privát időpont egyeztetése":"Arrange a private appointment"))} <span class="button-arrow" aria-hidden="true">${renderPublicArrow("external")}</span></button></div></section></main>${renderFooter(copy, language)}${renderPrivateViewingDialog(language)}</body></html>`;
}

function renderArtistDetail({ artist, language, baseUrl, allowIndexing, nonce, globalOverride = null, seoConfig = null }) {
  const copy = globalOverride || getGlobal(language);
  const currentPath = artistPath(artist, language);
  const alternatePath = artistPath({ ...artist, slug: artist.alternate_slug }, getAlternateLanguage(language));
  const canonicalUrl = pageUrl(baseUrl, currentPath);
  const key="artist--"+artist.id,meta=seoPageMeta(key,language);
  const title = meta.title||`${artist.name} | Klavierhaus`;
  const description = meta.description||artist.biography||artist.role||artist.name;
  const keywords = seoKeywords({ seoConfig, key, parentKeys:["artists"], language, title, description });
  const personSchema = { "@context": "https://schema.org", "@type": "Person", name: artist.name, description, image: artist.portrait_url, url: canonicalUrl };
  const galleryLabel = language === "hu" ? `${artist.name} galériája` : `${artist.name} gallery`;
  return `<!doctype html><html lang="${escapeHtml(copy.locale)}" class="no-js" data-theme="dark"><head>${renderDynamicHead({ key, baseUrl, language, title, description, canonicalUrl, alternateUrl: pageUrl(baseUrl, alternatePath), imageUrl: artist.portrait_url, imageAlt:artist.portrait_alt, robots: allowIndexing ? "index, follow" : "noindex, nofollow, noarchive", nonce, structuredData: [organizationStructuredData(baseUrl, copy), personSchema], globalCopyOverride: copy, keywords })}</head><body class="template-artist-detail" data-language="${escapeHtml(language)}" data-page="artists">${renderHeader({ copy, language, currentKey: "artists", alternateRouteOverride: alternatePath })}<main id="main-content"><section class="hero hero--inner hero--with-image" aria-labelledby="page-title">${renderPicture(artist.portrait_url, artist.portrait_alt || artist.name, "hero-media", { eager: true })}<div class="hero-shade" aria-hidden="true"></div><div class="hero-content" data-reveal><p class="eyebrow">${escapeHtml(artist.role || (language === "hu" ? "Művész" : "Artist"))}</p><h1 id="page-title">${escapeHtml(artist.name)}</h1><p class="hero-lead">${escapeHtml(String(artist.biography||artist.role||artist.name).replace(/\s+/g, " ").slice(0, 320))}</p></div></section><article class="artist-detail"><div class="artist-detail__copy" data-reveal>${artist.biography ? renderParagraphs(String(artist.biography).split(/\n+/).filter(Boolean)) : ""}</div></article>${renderGallery(artist.gallery, galleryLabel)}</main>${renderFooter(copy, language)}</body></html>`;
}


function renderTechnicalUnavailable(language="en",nonce=""){
  const hu=language==="hu";
  const title=hu?"Weboldalunk átmenetileg nem elérhető":"We’re temporarily unavailable";
  const body=hu?"Technikai okok miatt weboldalunk jelenleg nem érhető el. Kérjük, próbálja meg később.":"Our website is currently unavailable due to technical reasons. Please try again later.";
  return `<!doctype html><html lang="${hu?"hu-HU":"en-US"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="color-scheme" content="dark"><meta name="robots" content="noindex,nofollow,noarchive"><title>${escapeHtml(title)} | Klavierhaus</title><style nonce="${escapeHtml(nonce)}">
  :root{color-scheme:dark}*{box-sizing:border-box}body{margin:0;min-height:100svh;display:grid;place-items:center;padding:28px;background:radial-gradient(circle at 50% 20%,#24211d 0,#11100f 46%,#080807 100%);color:#f4efe6;font-family:Georgia,"Times New Roman",serif}
  main{width:min(680px,100%);text-align:center;padding:clamp(28px,6vw,58px);border:1px solid rgba(221,190,126,.26);border-radius:28px;background:rgba(7,7,6,.78);box-shadow:0 28px 90px rgba(0,0,0,.42)}
  .piano{width:126px;height:126px;margin:0 auto 24px;display:grid;place-items:center;border:1px solid rgba(221,190,126,.38);border-radius:50%;background:#111;color:#ddbe7e}
  .piano svg{width:78px;height:78px;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}.piano .face{stroke-width:2.1}
  .eyebrow{margin:0 0 10px;color:#ddbe7e;font:700 11px/1.2 Arial,sans-serif;letter-spacing:.22em;text-transform:uppercase}h1{margin:0;font-size:clamp(34px,6vw,58px);font-weight:500;line-height:1.05}p{margin:20px auto 0;max-width:540px;color:#c9c1b5;font:400 16px/1.7 Arial,sans-serif}
  </style></head><body><main><div class="piano" aria-hidden="true"><svg viewBox="0 0 96 96"><path d="M17 27h62v38H17z"/><path d="M17 49h62M29 27v38M41 27v38M53 27v38M65 27v38"/><path d="M25 27v14h8V27M49 27v14h8V27M69 27v14h7V27"/><path class="face" d="M35 56c3-3 6-3 9 0M52 56c3-3 6-3 9 0M39 62c6 5 12 5 18 0"/></svg></div><p class="eyebrow">KLAVIERHAUS · NEW YORK</p><h1>${escapeHtml(title)}</h1><p>${escapeHtml(body)}</p></main></body></html>`;
}

function renderNotFound({ language, baseUrl, allowIndexing, nonce }) {
  const copy = getGlobal(language);
  const robots = allowIndexing ? "noindex, follow" : "noindex, nofollow, noarchive";
  return `<!doctype html>
<html lang="${escapeHtml(copy.locale)}" class="no-js" data-theme="dark">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="color-scheme" content="dark">
  <meta name="theme-color" content="#080807">
  <meta name="robots" content="${robots}">
  <link rel="stylesheet" href="/assets/styles.css?v=${VERSION}-${PRIVATE_PICKER_ASSET_REV}">
  <script src="/assets/app.js?v=${VERSION}-${PRIVATE_PICKER_ASSET_REV}" defer></script>
  <script src="/assets/gallery-zoom.js?v=${VERSION}-fitpan-v3" defer></script>
  <title>${escapeHtml(copy.notFoundTitle)} | Klavierhaus</title>
</head>
<body class="template-not-found" data-language="${escapeHtml(language)}">
  ${renderHeader({ copy, language, currentKey: "home" })}
  <main id="main-content" class="not-found-shell">
    <section class="not-found" data-reveal>
      <p class="eyebrow">${escapeHtml(copy.notFoundEyebrow)}</p>
      <h1>${escapeHtml(copy.notFoundTitle)}</h1>
      <p>${escapeHtml(copy.notFoundBody)}</p>
      ${renderButton({ label: copy.backHome, key: "home" }, language, "primary")}
    </section>
  </main>
  ${renderFooter(copy, language)}
  <script type="application/ld+json" nonce="${escapeHtml(nonce)}">${escapeJson(organizationStructuredData(baseUrl, copy))}</script>
</body>
</html>`;
}

function createApp(options = {}) {
  const app = express();
  const baseUrl = normalizeBaseUrl(options.baseUrl ?? process.env.WEBSITE_BASE_URL);
  const indexingRequested = options.allowIndexing ?? String(process.env.WEBSITE_ALLOW_INDEXING || "false").toLowerCase() === "true";
  const allowIndexing = indexingRequested && baseUrl === PRODUCTION_BASE_URL;
  if (indexingRequested && !allowIndexing) console.error("[website] Indexing blocked: WEBSITE_BASE_URL must be https://klavierhaus.com");
  const enforceCanonicalHost = options.enforceCanonicalHost ?? Boolean(process.env.RENDER);
  const erpClient = createErpClient({
    baseUrl: options.eventApiBaseUrl ?? process.env.ERP_PUBLIC_API_URL,
    timeoutMs: options.eventApiTimeoutMs ?? process.env.EVENT_API_TIMEOUT_MS,
    fetchImpl: options.fetchImpl
  });
  const customerChatUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 50 * 1024 * 1024, files: 10 },
    fileFilter: (_req, file, callback) => {
      const extension = path.extname(file.originalname || "").toLowerCase();
      const allowed = new Set([".jpg", ".jpeg", ".png", ".webp", ".gif", ".avif", ".heic", ".heif", ".tif", ".tiff", ".bmp", ".mp4", ".mov", ".m4v", ".webm", ".3gp", ".mp3", ".m4a", ".aac", ".wav", ".ogg", ".oga", ".pdf", ".doc", ".docx"]);
      callback(allowed.has(extension) ? null : new Error("INVALID_CUSTOMER_ATTACHMENT"), allowed.has(extension));
    }
  });
  const customerChatUploadMiddleware = (req, res, next) => customerChatUpload.array("attachments", 10)(req, res, (error) => {
    if (!error) return next();
    const code = error.code === "LIMIT_FILE_SIZE" ? "CUSTOMER_ATTACHMENT_TOO_LARGE" : error.message || "INVALID_CUSTOMER_ATTACHMENT";
    return res.status(400).json({ error: code });
  });
  async function loadSeoConfig() {
    if (!erpClient.configured) return null;
    try { return await erpClient.seoConfig(); } catch (_error) { return null; }
  }
  let serviceAvailability={available:true,checkedAt:0};
  async function publicServiceAvailable(){
    if(!erpClient.configured)return true;
    const now=Date.now();
    if(now-serviceAvailability.checkedAt<1500)return serviceAvailability.available;
    try{
      const status=await erpClient.serviceStatus();
      serviceAvailability={available:status?.available!==false,checkedAt:now};
    }catch(_error){
      serviceAvailability={available:false,checkedAt:now};
    }
    return serviceAvailability.available;
  }

  app.disable("x-powered-by");
  app.enable("strict routing");
  app.use(compression());
  // Never redirect API requests, private preview tokens or platform health checks.
  app.use((req, res, next) => {
    const host = String(req.get("host") || "").toLowerCase().replace(/:\d+$/, "");
    const excluded = /^\/(?:api|preview)(?:\/|$)/i.test(req.path) || req.path.toLowerCase() === "/health";
    if (allowIndexing && PRODUCTION_ALIASES.has(host) && !excluded && ["GET", "HEAD"].includes(req.method)) {
      const target = req.originalUrl;
      if (!target.startsWith("/") || target.startsWith("//")) return res.status(400).type("text").send("Invalid request target");
      return res.redirect(308, PRODUCTION_BASE_URL + target);
    }
    if (allowIndexing && enforceCanonicalHost && host !== "klavierhaus.com" && !PRODUCTION_ALIASES.has(host) && req.path.toLowerCase() !== "/health") {
      return res.set("X-Robots-Tag", NO_INDEX).status(421).type("text").send("Misdirected Request");
    }
    next();
  });
  app.use(express.urlencoded({ extended: false, limit: "16kb" }));
  app.use(express.json({ limit: "32kb" }));
  app.use((req, res, next) => {
    const nonce = crypto.randomBytes(16).toString("base64");
    res.locals.cspNonce = nonce;
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    res.setHeader("Permissions-Policy", "camera=(self), microphone=(self), geolocation=(), payment=()");
    res.setHeader("Content-Security-Policy", `default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; img-src 'self' data: https:; style-src 'self' 'nonce-${nonce}'; script-src 'self' 'nonce-${nonce}' https://www.googletagmanager.com https://www.clarity.ms; connect-src 'self' https://www.google-analytics.com https://region1.google-analytics.com https://www.clarity.ms; frame-src https://www.google.com https://maps.google.com; font-src 'self'; form-action 'self' https://checkout.stripe.com mailto:`);
    if (!allowIndexing || /^\/(?:api|preview)(?:\/|$)/i.test(req.path) || req.path.toLowerCase() === "/health") res.setHeader("X-Robots-Tag", NO_INDEX);
    if (/^\/preview(?:\/|$)/i.test(req.path)) res.setHeader("Cache-Control", "no-store");
    next();
  });

  app.use("/assets", express.static(path.join(__dirname, "..", "public"), {
    fallthrough: false,
    maxAge: "1h",
    etag: true,
    immutable: false
  }));

  app.get("/health", (_req, res) => {
    res.status(200).json({
      status: "ok",
      service: "klavierhaus-public-website",
      version: VERSION,
      commit: String(process.env.RENDER_GIT_COMMIT || process.env.GIT_COMMIT_SHA || process.env.COMMIT_SHA || "unknown").trim() || "unknown",
      indexing: allowIndexing ? "enabled" : "disabled",
      ...(indexingRequested && !allowIndexing ? { indexing_error: "INVALID_CANONICAL_DOMAIN" } : {}),
      erp_api: erpClient.configured ? "configured" : "not-configured"
    });
  });

  app.use(async(req,res,next)=>{
    if(req.path.startsWith("/preview/"))return next();
    if(await publicServiceAvailable())return next();
    res.setHeader("Cache-Control","no-store");res.setHeader("Retry-After","3600");res.setHeader("X-Robots-Tag","noindex, nofollow, noarchive");
    if(req.path.startsWith("/api/"))return res.status(503).json({error:"SITE_TEMPORARILY_UNAVAILABLE"});
    const language=req.path==="/hu"||req.path.startsWith("/hu/")?"hu":"en";
    return res.status(503).type("html").send(renderTechnicalUnavailable(language,res.locals.cspNonce));
  });

  app.get("/robots.txt", (_req, res) => {
    res.type("text/plain");
    res.send(allowIndexing
      ? `User-agent: *\nAllow: /\nSitemap: ${baseUrl}/sitemap.xml\n`
      : "User-agent: *\nDisallow: /\n");
  });

  let lastRouteRegistry = createRouteRegistry();
  let verifiedRouteRegistry = !erpClient.configured;
  // One request-scoped registry drives navigation, canonical, hreflang and sitemap.
  app.use(async (req, res, next) => {
    if (!["GET", "HEAD"].includes(req.method) || /^\/(?:api|preview)(?:\/|$)/i.test(req.path) || (!allowIndexing && req.path === "/sitemap.xml")) return next();
    if (erpClient.configured) {
      try {
        const settings = await erpClient.pageSettings();
        if (!settings?.routes) throw new Error("Missing route settings");
        const candidate = createRouteRegistry(settings.routes,settings);
        if (candidate.errors.length) console.warn("[website] Ignored invalid CMS routes: " + candidate.errors.map(item => item.key + ":" + item.language).join(","));
        if (candidate.errors.length) throw new Error("Invalid CMS route configuration");
        lastRouteRegistry = candidate;
        verifiedRouteRegistry = true;
      } catch (error) {
        console.warn("[website] CMS routes unavailable; using last known route registry");
        if (!verifiedRouteRegistry) res.setHeader("X-Robots-Tag", NO_INDEX);
        if (req.path === "/sitemap.xml") return res.set("Retry-After", "300").set("X-Robots-Tag", NO_INDEX).status(503).type("text").send("Route registry temporarily unavailable.");
      }
    }
    const registry = lastRouteRegistry;
    const requested = req.path;
    const query = req.url.slice(requested.length);
    const historical=registry.historical(requested);
    if(historical)return res.redirect(308,historical+query);
    const previous = registry.previous(requested);
    if (previous && registry.get(previous.key, previous.language) !== requested) {
      return res.redirect(308, registry.get(previous.key, previous.language) + query);
    }
    const resolved = registry.resolve(requested);
    if (resolved) {
      const bundled = routeDefinitions[resolved.key][resolved.language];
      if (bundled !== requested) req.url = bundled + query;
    }
    return routeContext.run(registry, next);
  });

  app.get("/sitemap.xml", async (_req, res) => {
    if (!allowIndexing) {
      res.status(404).type("text/plain").send("Not available while indexing is disabled.");
      return;
    }
    const staticRoutes = Object.keys(routeDefinitions)
      .filter((key) => key !== "salon" && seoIsCanonical(key))
      .flatMap((key) => [getRoute(key, "en"), getRoute(key, "hu")]);
    const dynamicRoutes = [];
    if (erpClient.configured) {
      const feeds = await Promise.allSettled([
        erpClient.showroomPianos("en"), erpClient.showroomPianos("hu"), erpClient.services("en"), erpClient.services("hu"), erpClient.artists("en"), erpClient.artists("hu"), erpClient.pianoBrands()
      ]);
      if (feeds.some(result => result.status !== "fulfilled" || !Array.isArray(result.value))) {
        return res.set("Retry-After", "300").set("X-Robots-Tag", NO_INDEX).status(503).type("text").send("Catalogue feeds temporarily unavailable.");
      }
      const values = feeds.map(result => result.value);
      dynamicRoutes.push(...values[0].filter(item=>seoIsCanonical("piano--"+item.id)).map((item) => showroomPath(item, "en")));
      dynamicRoutes.push(...values[1].filter(item=>seoIsCanonical("piano--"+item.id)).map((item) => showroomPath(item, "hu")));
      dynamicRoutes.push(...uniquePianoBrands([...values[0], ...values[1]], values[6]).flatMap((brand)=>seoIsCanonical(pianoBrandContentKey(brand))?[pianoBrandPath(brand,"en"),pianoBrandPath(brand,"hu")]:[]));
      dynamicRoutes.push(...values[2].filter(item=>seoIsCanonical("service--"+item.id)).map((item) => servicePath(item, "en")));
      dynamicRoutes.push(...values[3].filter(item=>seoIsCanonical("service--"+item.id)).map((item) => servicePath(item, "hu")));
      dynamicRoutes.push(...values[4].filter(item=>seoIsCanonical("artist--"+item.id)).map((item) => artistPath(item, "en")));
      dynamicRoutes.push(...values[5].filter(item=>seoIsCanonical("artist--"+item.id)).map((item) => artistPath(item, "hu")));
    }
    const urls = [...new Set([...staticRoutes, ...dynamicRoutes])]
      .map((route) => `<url><loc>${escapeHtml(pageUrl(baseUrl, route))}</loc></url>`).join("");
    res.setHeader("Cache-Control", "public, max-age=0, must-revalidate");
    res.type("application/xml").send(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`);
  });

  app.get("/preview/:token", async (req, res) => {
    try {
      const preview = await erpClient.preview(req.params.token);
      const route = { key: preview.page_key, language: preview.language };
      if (!routeDefinitions[route.key] && route.key !== "global") throw Object.assign(new Error("PREVIEW_NOT_FOUND"), { status: 404 });
      const content = route.key === "global" ? null : preview.content;
      const globalContent = route.key === "global" ? preview.content : await erpClient.content("global", route.language).catch(() => null);
      const seoConfig = await loadSeoConfig();
      res.setHeader("Cache-Control", "no-store"); res.setHeader("X-Robots-Tag", "noindex, nofollow, noarchive");
      // This authenticated, expiring preview is intentionally embeddable in the ERP preview dialog.
      res.removeHeader("X-Frame-Options");
      res.setHeader("Content-Security-Policy", "default-src 'self'; base-uri 'self'; object-src 'none'; img-src 'self' data: https:; style-src 'self'; script-src 'self'; font-src 'self'; frame-ancestors https://klavierhaus-erp.onrender.com http://localhost:3030 http://127.0.0.1:3030");
      res.type("html").send(renderDocument({ route: route.key === "global" ? { key: "home", language: route.language } : route, baseUrl, allowIndexing: false, nonce: res.locals.cspNonce, pageOverride: content, globalOverride: globalContent?.content || globalContent || null, seoConfig }));
    } catch (_error) { res.status(404).type("html").send(renderNotFound({ language: "en", baseUrl, allowIndexing: false, nonce: res.locals.cspNonce })); }
  });

  app.get("/api/site/device-token", async (_req, res) => {
    try { res.setHeader("Cache-Control", "no-store"); res.json(await erpClient.deviceToken()); }
    catch (_error) { res.status(503).json({ error: "MEASUREMENT_UNAVAILABLE" }); }
  });
  app.get("/api/site/tracking-config", async (_req, res) => {
    try { res.json(await erpClient.trackingConfig()); } catch (_error) { res.json({ ga4_measurement_id: "", clarity_project_id: "" }); }
  });
  app.get("/api/site/seo-config", async (_req, res) => {
    try { res.json(await erpClient.seoConfig()); } catch (_error) { res.json(FALLBACK_SEO_CONFIG); }
  });
  app.get("/api/site/design-settings", async (_req, res) => {
    try { res.setHeader("Cache-Control", "public, max-age=0, must-revalidate, stale-while-revalidate=60"); res.json(await erpClient.designSettings()); }
    catch (_error) { res.json({}); }
  });
  app.post("/api/site/track", async (req, res) => {
    try { const result = await erpClient.track(req.body || {}); res.status(201).json(result); }
    catch (error) { res.status(error.status || 503).json({ error: error.code || "MEASUREMENT_UNAVAILABLE" }); }
  });
  app.post("/api/site/contact-leads", async (req, res) => {
    try { const result = await erpClient.createLead(req.body || {}); res.status(201).json(result); }
    catch (error) { res.status(error.status || 400).json({ error: error.code || "CONTACT_REQUEST_FAILED" }); }
  });
  app.get("/api/site/private-appointment-availability", async (req, res) => {
    try { res.setHeader("Cache-Control","no-store"); res.json(await erpClient.privateAppointmentAvailability(req.query.date || "")); }
    catch (error) { res.status(error.status || 400).json({ error: error.code || "PRIVATE_APPOINTMENT_AVAILABILITY_FAILED" }); }
  });
  app.post("/api/site/private-appointments", async (req, res) => {
    try { const result = await erpClient.createPrivateAppointment(req.body || {}); res.status(201).json(result); }
    catch (error) { res.status(error.status || 400).json({ error: error.code || "PRIVATE_APPOINTMENT_FAILED" }); }
  });
  app.get("/api/site/support-status", async (_req, res) => {
    try { res.setHeader("Cache-Control","no-store"); res.json(await erpClient.supportStatus()); }
    catch (_error) { res.json({open:false,timezone:"America/New_York",opens_at:"09:00",closes_at:"17:00",reason:"UNAVAILABLE"}); }
  });
  app.post("/api/site/customer-conversations", customerChatUploadMiddleware, async (req, res) => {
    try { const result = await erpClient.createCustomerConversation(req.body || {}, req.files || []); res.status(201).json(result); }
    catch (error) { res.status(error.status || 400).json({ error: error.code || "CONVERSATION_REQUEST_FAILED" }); }
  });
  app.post("/api/site/customer-conversations/lookup", async (req, res) => {
    try { res.setHeader("Cache-Control", "no-store"); res.json(await erpClient.lookupCustomerConversations(req.body?.email || "")); }
    catch (error) { res.status(error.status || 400).json({ error: error.code || "CONVERSATION_LOOKUP_FAILED" }); }
  });
  app.get("/api/site/customer-conversations/:token", async (req, res) => {
    try { res.setHeader("Cache-Control", "no-store"); res.json(await erpClient.customerConversation(req.params.token)); }
    catch (error) { res.status(error.status || 404).json({ error: error.code || "CONVERSATION_NOT_FOUND" }); }
  });
  app.post("/api/site/customer-conversations/:token/customer-profile", async (req, res) => {
    try { res.status(201).json(await erpClient.customerProfile(req.params.token, req.body || {})); }
    catch (error) { res.status(error.status || 400).json({ error: error.code || "CUSTOMER_PROFILE_FAILED" }); }
  });
  app.post("/api/site/customer-conversations/:token/messages", customerChatUploadMiddleware, async (req, res) => {
    try { res.status(201).json(await erpClient.customerConversationMessage(req.params.token, req.body || {}, req.files || [])); }
    catch (error) { res.status(error.status || 400).json({ error: error.code || "MESSAGE_SEND_FAILED" }); }
  });
  app.post("/api/site/customer-conversations/:token/appointment-proposals/:proposalId/respond", async (req,res)=>{
    try { res.json(await erpClient.respondToCustomerAppointment(req.params.token,req.params.proposalId,req.body?.decision)); }
    catch (error) { res.status(error.status||400).json({error:error.code||"APPOINTMENT_RESPONSE_FAILED"}); }
  });
  app.get("/api/site/customer-conversations/:token/attachments/:attachmentId", async (req, res) => {
    try {
      const result = await erpClient.customerConversationAttachment(req.params.token, req.params.attachmentId);
      if (result.contentType) res.setHeader("Content-Type", result.contentType);
      if (result.contentDisposition) res.setHeader("Content-Disposition", result.contentDisposition);
      res.send(result.buffer);
    } catch (error) { res.status(error.status || 404).json({ error: error.code || "CUSTOMER_ATTACHMENT_NOT_FOUND" }); }
  });


  app.get("/story",(req,res)=>res.redirect(308,getRoute("our","en")+req.url.slice(req.path.length)));
  app.get("/hu/tortenetunk",(req,res)=>res.redirect(308,getRoute("our","hu")+req.url.slice(req.path.length)));

  // The former standalone consultation page is intentionally gone. Consultation is modal-only.
  app.all(["/private-consultation", "/hu/privat-konzultacio"], (_req, res) => {
    res.set("X-Robots-Tag", NO_INDEX).status(410).type("text").send("This page has been permanently removed.");
  });

  app.get(["/pianos/:slug", "/hu/zongorak/:slug"], async (req, res, next) => {
    if (!erpClient.configured) return next();
    const language = req.path.startsWith("/hu/") ? "hu" : "en";
    try {
      const allItems=await erpClient.showroomPianos(language);
      const allBrands=await erpClient.pianoBrands().catch(()=>[]);
      const brand=uniquePianoBrands(allItems,allBrands).find((item)=>item.slug===String(req.params.slug||"").toLowerCase());
      if(brand){
        const [pageContent,globalContent,seoConfig]=await Promise.all([
          erpClient.content(pianoBrandContentKey(brand),language).catch(()=>null),
          erpClient.content("global",language).catch(()=>null),
          loadSeoConfig()
        ]);
        const items=allItems.filter((item)=>brand.matches(item));
        res.setHeader("Cache-Control","public, max-age=30, stale-while-revalidate=120");
        return res.type("html").send(renderPianoBrandPage({brand,items,language,baseUrl,allowIndexing,nonce:res.locals.cspNonce,pageOverride:pageContent?.content||null,globalOverride:globalContent?.content||null,seoConfig}));
      }
      const [item,globalContent,seoConfig]=await Promise.all([erpClient.showroomPiano(req.params.slug,language),erpClient.content("global",language).catch(()=>null),loadSeoConfig()]);
      res.setHeader("Cache-Control","public, max-age=30, stale-while-revalidate=120");
      res.type("html").send(renderCatalogDetail({item,kind:"piano",language,baseUrl,allowIndexing,nonce:res.locals.cspNonce,globalOverride:globalContent?.content||null,seoConfig}));
    } catch (error) { if (error.status === 404) return next(); next(error); }
  });

  app.get(["/artists/:slug", "/hu/muveszek/:slug"], async (req, res, next) => {
    if (!erpClient.configured) return next();
    const language = req.path.startsWith("/hu/") ? "hu" : "en";
    try {
      const [artist, globalContent, seoConfig] = await Promise.all([erpClient.artist(req.params.slug, language), erpClient.content("global", language).catch(() => null), loadSeoConfig()]);
      res.setHeader("Cache-Control", "public, max-age=30, stale-while-revalidate=120");
      res.type("html").send(renderArtistDetail({ artist, language, baseUrl, allowIndexing, nonce: res.locals.cspNonce, globalOverride: globalContent?.content || null, seoConfig }));
    } catch (error) { if (error.status === 404) return next(); next(error); }
  });

  app.get(["/services/:slug", "/hu/szolgaltatasok/:slug"], async (req, res, next) => {
    if (!erpClient.configured) return next();
    const language = req.path.startsWith("/hu/") ? "hu" : "en";
    try {
      const [item, globalContent, seoConfig] = await Promise.all([erpClient.service(req.params.slug, language), erpClient.content("global", language).catch(() => null), loadSeoConfig()]);
      res.setHeader("Cache-Control", "public, max-age=30, stale-while-revalidate=120");
      res.type("html").send(renderCatalogDetail({ item, kind: "service", language, baseUrl, allowIndexing, nonce: res.locals.cspNonce, globalOverride: globalContent?.content || null, seoConfig }));
    } catch (error) { if (error.status === 404) return next(); next(error); }
  });

  app.use(async (req, res) => {
    const requestedPath = req.path;
    const normalizedPath = normalizePathname(requestedPath);

    if (requestedPath === "/hu") {
      res.redirect(308, "/hu/");
      return;
    }

    if (requestedPath.length > 1 && requestedPath !== "/hu/" && requestedPath.endsWith("/")) {
      res.redirect(308, normalizedPath);
      return;
    }

    const route = findRoute(normalizedPath);
    if (!route) {
      const language = getLanguageFromPath(normalizedPath);
      res.set("X-Robots-Tag", NO_INDEX).status(404).type("html").send(renderNotFound({
        language,
        baseUrl,
        allowIndexing,
        nonce: res.locals.cspNonce
      }));
      return;
    }

    let reviews = [];
    let showroomPianos = [];
    let showroomBrands = [];
    let websiteServices = [];
    let artists = [];
    let landingSections = null;
    let pageOverride = null;
    let globalOverride = null;
    let seoConfig = null;
    if (erpClient.configured) {
      const requests = [
        erpClient.content(route.key, route.language),
        erpClient.content("global",route.language),
        loadSeoConfig(),
        route.key === "home" ? erpClient.reviews(route.language) : Promise.resolve([]),
        ["home","pianos"].includes(route.key) ? erpClient.showroomPianos(route.language) : Promise.resolve([]),
        ["home","services"].includes(route.key) ? erpClient.services(route.language) : Promise.resolve([]),
        ["home","artists"].includes(route.key) ? erpClient.artists(route.language) : Promise.resolve([]),
        erpClient.landingSections(),
        ["home","pianos"].includes(route.key)?erpClient.pianoBrands().catch(()=>[]):Promise.resolve([])
      ];
      const [contentResult,globalResult,seoResult,reviewResult,pianoResult,serviceResult,artistResult,landingResult,brandResult] = await Promise.allSettled(requests);
      if (contentResult.status === "fulfilled") pageOverride = contentResult.value?.content || null;
      else console.warn(`[website] Page content fallback: ${contentResult.reason?.code || contentResult.reason?.message}`);
      if (globalResult.status === "fulfilled") globalOverride = globalResult.value?.content || null;
      if (seoResult.status === "fulfilled") seoConfig = seoResult.value || null;
      if (reviewResult.status === "fulfilled") reviews = reviewResult.value;
      if (pianoResult.status === "fulfilled") showroomPianos = pianoResult.value;
      if (brandResult.status === "fulfilled") showroomBrands = brandResult.value;
      if (serviceResult.status === "fulfilled") websiteServices = serviceResult.value;
      if (artistResult.status === "fulfilled") artists = artistResult.value;
      if (landingResult.status === "fulfilled") landingSections = landingResult.value;
    }
    res.setHeader("Cache-Control", "public, max-age=0, must-revalidate, stale-while-revalidate=60");
    res.type("html").send(renderDocument({
      route,
      baseUrl,
      allowIndexing,
      nonce: res.locals.cspNonce,
      reviews,
      showroomPianos,
      showroomBrands,
      websiteServices,
      artists,
      landingSections,
      pageOverride,
      globalOverride,
      seoConfig
    }));
  });

  return app;
}

if (require.main === module) {
  const port = Number(process.env.PORT || 10000);
  createApp().listen(port, "0.0.0.0", () => {
    console.log(`[website] Klavierhaus public website v${VERSION} listening on port ${port}`);
  });
}

module.exports = {
  createApp,
  normalizeBaseUrl,
  pageUrl,
  renderDocument
};
