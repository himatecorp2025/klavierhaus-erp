# Klavierhaus SEO 2.0 – local release ledger

Date: 2026-12-02
Branch: fix/seo-production-20261202
Baseline: e09b41ceedb70632932d166244538b2b6898f3a2

## Workspace policy

All Klavierhaus development work must stay under C:\Users\Panni\Documents\ChatGPT\Klavierhaus.
The FLUP game project must not be used. Do not push or merge into develop, modify live Render configuration, enable billable services, or activate AI integrations before the applicable release approval. The SEO branch is local until all twelve rounds and release gates are complete. Preserve existing authentication, ERP suspension controls, consent and customer data.

## Rounds

| Round | Scope | Status |
| --- | --- | --- |
| 01 | Local repo isolation, baseline, backup Git ref | LOCAL_PASS (production DB backup required before migration) |
| 02 | Production indexing guard, canonical host, robots, sitemap, route registry | LOCAL_PASS / PENDING_PRODUCTION |
| 03 | SEO Control Center | LOCAL_PASS / PENDING_PRODUCTION |
| 04 | Global/page keyword management | LOCAL_PASS / PENDING_PRODUCTION |
| 05 | Page SEO, CMS and historical URL redirects | LOCAL_PASS / PENDING_PRODUCTION |
| 06 | Google integrations | LOCAL_PASS / EXTERNAL_CONFIGURATION_UNVERIFIED / PENDING_PRODUCTION |
| 07 | Keyword research | LOCAL_PASS / EXTERNAL_CONFIGURATION_UNVERIFIED / PENDING_PRODUCTION |
| 08 | Competitor analysis | PENDING |
| 09 | Automated audit | PENDING |
| 10 | Performance, scheduler and alerts | PENDING |
| 11 | Dashboard, history, reports | PENDING |
| 12 | Release gate, database backup, deploy and acceptance | PENDING |

## Round 02 acceptance

- Website existing test suite plus new SEO regression suite: 25/25.
- ERP CMS SEO contract: 3/3 after replacing the obsolete hardcoded redirect contract with the CMS route-based contract and preserving actual HTTP redirect tests.
- ERP schema/syntax checks, manifest checks and website syntax checks passed.
- ERP login HTML and private API noindex headers verified by a real HTTP integration test fixture (1/1); public website image assets remain crawlable. ERP robots.txt now blocks API and non-website uploads.
- A local server used the existing live public, read-only ERP API, generated 56 unique sitemap URLs and returned 200, self canonical and index/follow for 10 sampled static/dynamic bilingual pages.
- Production is still on the previous build/configuration. Local pass is not live acceptance.
- New CMS routes must be safe, localized and unique, and cannot shadow reserved endpoints or dynamic catalog namespaces. Previously configured arbitrary intermediate slugs will require persistent redirect history in round 05.
- Existing route fallback is preserved; sitemap responds 503 instead of publishing a misleading partial feed during upstream errors.
- No production database writes or migration were needed for round 02.

## Round 03 acceptance

- Dedicated administrator-only SEO Center in the existing desktop sidebar and mobile More menu; existing ERP authentication, session, language, light/dark theme, and PWA caching reused.
- All twelve planned navigation sections are registered. Overview, Keywords, Page SEO (basic per-page targets and CMS link), and Integrations (stored status) have actual API connections. Other sections explicitly show their assigned development round until implemented; no fabricated metrics.
- New authenticated no-store endpoints: GET /api/seo/overview, GET /api/seo/settings, PATCH /api/seo/settings. Same app_settings website_seo_settings storage as the legacy marketing API. Scoped edits, 40 phrases per language/120 characters, revision conflict 409, audit log and public readback. The legacy story key remains compatible with the public Our page. Rich keyword model, bulk management and priority algorithm follow in round 04.
- Keyword management uses the existing ADMIN-or-SUPERADMIN backend permission. External provider credential changes retain their original permissions; the SEO Center does not activate or reveal provider secrets.
- New SEO suite: 5/5, including actual isolated ERP + Chrome test at 1440, 1024, 768, 390 and 320 px viewport widths. Verified save, readback, localization, theme, mobile navigation, missing-data state and unauthorized deep-link denial. Fixture DB only; screenshots saved in seo-evidence/round03.
- Related ERP regression suite: 41/41; PWA/cache contract suite: 44/44; public website regression suite: 25/25; schema/syntax and manifests passed. First complete ERP run: 292/294; two obsolete static assertions (sidebar icon count and sitemap brand feed expression) were updated to match the tested new behavior. Repeat full ERP suite: 294/294, no failures or skips. Full five-run release gate remains round 12.
- No production configuration, data, paid service or remote branch was modified.

## Round 04 acceptance

- Four normalized SQLite tables: seo_keywords, seo_page_keywords, seo_keyword_metrics, seo_keyword_state. Existing website_seo_settings remains the public compatibility projection; old and new management APIs reconcile transactionally. Existing legacy phrase identities are preserved with unspecified geography rather than inventing location data. New UI defaults to en / US / New York, editable.
- Verified pre-schema SQLite backup on a legacy fixture (VACUUM INTO and integrity_check); migration is idempotent and preserves exact original legacy JSON. The production database has not been opened or migrated. Website backup/restore now includes all four SEO tables; older snapshots reconcile legacy targets without deleting rich catalogue records. Page reset restores default targets while retaining catalogue/history.
- Authenticated no-store routes: GET/POST /api/seo/keywords, PUT/DELETE /api/seo/keywords/:id (soft archive), POST /api/seo/keywords/bulk, POST /api/seo/keywords/import, GET /api/seo/keywords/export, GET /api/seo/keywords/:id/history. Admin and Superadmin access only. Parameterized queries; optimistic row/catalog revisions; no partial mutation on import/bulk/assignment errors. Existing audited scoped and legacy edits remain functional.
- Locale identity: normalized phrase + language + country + normalized region. Country accepts a two-letter code; provider-specific geography validation follows in round 07. Country/region distinctions are for measurement and management; public publication deduplicates language/phrase per scope. Archive keeps assignments/history but excludes the record from publication.
- Catalogue is not limited to 40 records. Existing publication contract keeps up to 40 distinct active phrases per language and scope; assigning a 41st fails with HTTP 409, no silent data loss. Renderer prioritizes page targets within its existing 32 structured-data phrase cap. Dynamic piano/artist/service page-specific targeting and full route registry extension follow in round 05.
- CSV import accepts UTF-8 comma/semicolon, 500 rows / 1 MB per batch, preview before confirmation, skip duplicates (no overwrite), atomic validation. Export applies filters, up to 10,000 rows, UTF-8 BOM, quote and spreadsheet formula-injection escaping. Metrics are not accepted as arbitrary CSV metadata; sourced volume imports follow round 07.
- Priority algorithm: 25% volume (log scale), 30% business relevance, 20% position opportunity, 15% intent, 10% trend. Missing values excluded from denominator, weighted coverage shown, complete/partial/not measured separated; computed sort places complete results first. Manual priority is independent. Formula is a project heuristic, not a Google ranking prediction. Measured identity cannot change while retaining old observations. No live search-volume or position data imported; external integration follows rounds 06/07.
- Bilingual visual catalogue with search, filters, pagination, create/edit, bulk archive/restore/category/intent/priority/assignment, CSV preview/export, source/timestamp per metric. PWA cache v34. Chrome: 1440/1024/768/390/320 px, creation/edit/filter/bulk archive and layout containment tested. Horizontal scrolling is intentional inside the wide table.
- Full ERP final run: 299/299, including 10/10 SEO Center tests; full public website suite 26/26, including 6/6 production SEO tests. Initial Chrome reuse/overflow issues corrected; final complete regression run passed. Schema, syntax, manifests and git diff checks passed. Test records and metrics are isolated fixtures only. Full five-run release gate remains round 12.
- Production configuration/database, paid services, AI and remote branch unchanged. Pre-release real database backup remains required.

## Round 05 acceptance

- Native CMS integration: shared bilingual title/description/H1, CMS H2/H3 and internal link fields; native image ALT and catalogue gallery ALT, dedicated dynamic SEO title/description only where the catalogue lacks SEO fields. Artist shared names remain editable in the artist CMS. No arbitrary H4-H6 editor; native template hierarchy is preserved.
- Four normalized SQLite tables: seo_page_metadata, seo_page_canonical, seo_page_history, seo_redirects. Pre-migration VACUUM INTO backup with integrity verification; existing website snapshot/restore includes all four tables. No production migration or writes.
- Admin-only no-store page list/read/write/history endpoints with optimistic revision, transaction, audit, CMS versions, safe social image URLs, canonical target validation and rollback. Internal links accept known published static/dynamic page keys or the existing consultation action; hidden/deleted dynamic targets are suppressed on public render.
- Stable page keys for piano, brand, artist and service, separate EN/HU targets, primary-first keyword ordering with parent/global inheritance, compatibility projection and hidden target exclusion. Per-page keyword and renderer limits from round 04 unchanged.
- Public SSR: per-page metadata, OG/Twitter, canonical and reciprocal hreflang, WebPage plus appropriate Product/Service/Person/ItemList schemas, canonical-source exclusion from sitemap. Canonical overrides require published same-kind bilingual targets, prevent chains/cycles; invalid saved targets fall back to self canonical. Search preview is approximate, not a Google result.
- Historical route ownership and direct HTTP 308 redirects preserve query strings across repeated CMS/catalogue slug changes. Deleted entity paths remain reserved and return 404 without a valid target. New brand/piano collisions are avoided. Arbitrary past intermediate slugs from before persistent tracking cannot be reconstructed without an independent historical source.
- Page SEO Chrome save and database readback tested at 1440/1024/768/390/320 px; desktop/mobile screenshots in seo-evidence/round05, isolated test data only. PWA cache v35. Targeted integration and CMS contract suite 17/17; full ERP suite 303/303; public website suite 26/26. No failures or skips. Schema, syntax, manifests, migration smoke and git diff checks passed.
- Fixed pre-existing HU home-route normalization on a second CMS route edit, and regression assertion now distinguishes SEO link elements from the visible language switch. Added native H3, internal link, deletion and automatic brand collision tests.
- Release gate: review explicitly destructive website factory-reset semantics for the four new page SEO tables and historical route ownership. Current page reset retains extension overrides/history; snapshots predating round 05 do not overwrite these new tables. Normal edits, public rendering and migration pass, but reset defaults and recovery semantics need a dedicated round-12 acceptance check before production. Verify the real street address separately; placeholder "Coming Soon" is not emitted as streetAddress.
- Production configuration/database, paid services, AI and remote branch unchanged. Five-run final release gate and production backup remain round 12.

## Round 06 acceptance

- New authenticated no-store endpoints for integrations/status, search-performance saved report, integration sync, published URL inspection, submitted sitemap read and explicit sitemap submission. Existing SEO Center and System Integrations UI share the existing ERP session and provider settings. Search Performance, Indexing and Integrations now have real backend paths.
- Three SQLite tables: seo_provider_reports, seo_sync_history, seo_indexing_status. Property-scoped measurement snapshots, request metadata, source, UTC observation timestamp, prior successful observations retained after failed attempts. Missing data remains null. Full database migration backup precedes table creation; analytics observations are not website CMS content snapshot data. Dedicated analytics retention/restore and factory-reset decisions remain release-gate checks.
- Search Console: finalized Web-search totals queried separately from date/query/page/country/device detail, exact filters, 7/28/90/183/365-day presets and custom dates, up to 366-day query range. Local detail limit 5,000 rows, explicitly not exhaustive. GSC impressions are not market search volume; no unsupported language/region attribution or automatic keyword identity merging. Property must cover the configured website origin.
- GA4: numeric Property ID distinct from measurement tag ID; reporting uses OAuth Data API and Organic Search channel filter. Separate period totals and daily rows; user counts are not summed; thresholding/data-loss flags shown. Tag delivery/Measurement Protocol validation does not establish reporting access.
- Clarity: project ID and encrypted write-only export token in existing provider storage. Project changes clear prior credentials unless new token supplied. Numeric aggregate export only, 24/48/72-hour rolling window, 10 attempts per rolling 24 hours per project; no visitor recordings, referrer URLs or overlapping-window summation.
- Shared Google OAuth refresh single-flight, 20-second HTTP timeout, encrypted token persistence guarded against concurrent configuration change. Resource discovery paginates Analytics account summaries and no longer converts provider errors into successful empty results. Expiry comparison fixed for stored ISO OAuth states. Superadmin credential management and read-only Google authorization by default. Existing system enable flags honored for reporting.
- URL Inspection shows Google's known indexed-version result (not a live URL test); actual registry URLs only. Counts are inspected sample size and PASS verdicts, not entire Google index counts. Sitemap listing reads Google data. Submission requires Superadmin, explicit confirmation, webmasters write scope, own HTTPS property and a reachable non-noindex XML sitemap. No actual sitemap was submitted in this development round.
- Report calls are manually initiated, use fixed provider endpoints, timeout and conservative local quota/cooldown; failure codes do not expose provider response bodies or tokens. Automatic persistent scheduling/retry policy is round 10; dashboard comparison, historical reports/export and retention review are round 11/12.
- Isolated ERP integration tests use controlled external API responses, not live provider credentials. Full ERP run: 306/306; website suite: 26/26; final targeted SEO suite 17/17 after index-status label fix. Schema, syntax, manifests, migration smoke and git diff checks passed. Chrome checked saved GSC, GA4, Clarity, indexing and integration views; 1440/1024/768/390/320 px, desktop/mobile evidence in seo-evidence/round06. PWA cache v36.
- External acceptance remains unverified: configure/verify actual GSC property, Google OAuth client/redirect URI and enabled Search Console, Analytics Admin and Analytics Data APIs, authorized GA4 numeric property, Clarity project and valid export token. Obtain explicit consent for optional sitemap write scope and confirm live sitemap availability after release. No fake live data, no production changes, no paid resources, no AI, no remote push.

## Round 07 acceptance

- New Keyword Research module with English/Hungarian UI, Google Ads connection settings, verified geographic selection, seed ideas and historical metrics, 1-48 completed months, saved history, sortable/paged results, separate responsive monthly chart and calendar-month averages. Default target US / New York, with provider-verified city/state distinction; no fabricated location IDs. Google Search network only.
- Google Ads API v26 REST (current major version at 2026-12-02). Developer tokens sunset 2026-09-09; access is managed per Google Cloud project. KeywordPlanIdeaService requires Basic or Standard access and authorized use. Optional adwords OAuth scope requested only by Superadmin; scope itself is broad, but this module strictly allows only GeoTargetConstants:suggest, generateKeywordIdeas and generateKeywordHistoricalMetrics. It has no campaign creation, mutation, billing or budget endpoints. No paid services enabled. Official reference: https://developers.google.com/google-ads/api/docs/api-policy/developer-token ; https://developers.google.com/google-ads/api/docs/api-policy/access-levels ; https://developers.google.com/google-ads/api/docs/keyword-planning/generate-historical-metrics ; https://developers.google.com/google-ads/api/docs/keyword-planning/generate-keyword-ideas .
- Local limits: 20 seeds for ideas, 100 for historical; up to 500 result rows / 3 provider pages, explicit truncation and unmatched inputs. Request history and seven-day cache, 60-second identical request cooldown, 3-second planning-run spacing, 100 provider runs per customer per rolling 24 hours, inter-page delay and 25-second HTTP timeout. Quota/permission/network failures stored as sanitized error codes; prior successful data retained. Location verification cached for up to 30 days.
- New tables seo_keyword_research_runs, seo_keyword_research_links, seo_keyword_geo_targets; verified SQLite pre-migration backup and existing CMS website snapshot/restore include research data and link provenance. No credentials in research tables. Connection settings stay outside CMS backup. Old snapshots without new research tables retain the independent research history but cannot restore links that were not present in the old snapshot; release-gate reset/recovery review remains required.
- Results maintain canonical grouped keyword and close variants, separate approximate numeric volume, range or unknown, ad competition index and monthly series. No duplication of one grouped volume across variants; no inference of organic ranking difficulty from ads competition. Trend = percentage change of last three requested months versus preceding three, only if six months are present and previous sum is positive. Calendar-month averages include sample counts. Missing and zero are different.
- CSV import supports normalized UTF-8 comma/semicolon schema: phrase,avg_monthly_searches; optional competition,competition_index,close_variants and YYYY-MM monthly columns. Up to 500 rows / 1 MB. Explicit language, country, region, period, original export date, reference and attestation of Google Search targeting. SHA-256 binds exact file and metadata to preview; only confirmed import persists. Imported source is ADMIN_DECLARED_NOT_PROVIDER_VERIFIED, not claimed as Google API verification. Numeric ranges are never converted to a midpoint. Conflicting same-source/date/period observations fail atomically. Empty CSV template provided in UI.
- Selected research results are linked transactionally and idempotently to exact phrase/language/country/region identity. Existing metadata, archived state and publication assignments preserved; new records unassigned. Creation source uses existing MANUAL or CSV enum; measurement provenance recorded separately. Latest research observation keeps volume, competition and trend from a single source, including unknowns. Score recalculates using existing weighted policy; absent inputs remain missing. Search Console property-level impressions/positions are not assigned to a language/city without matching scope. GSC reports remain separate; no automatic query-to-locale attribution.
- Full ERP final run 311/311; public website regression 26/26; SEO Center includes 22 passing integration/browser tests. Earlier legacy migration fixture needed dependent research tables removed before old keyword tables; fixed. Chrome actual CSV upload/preview, post-preview attestation, import and catalogue link tested; history/seasonality panel verified at 1440/1024/768/390/320 px, mobile screenshot visually checked after chart moved out of wide table. PWA cache v37. Schema, syntax, manifests, migration smoke, git diff checks passed.
- External acceptance remains unverified: authorized Google Ads customer ID, optional manager login ID, Google Cloud project API enabled and Basic/Standard planning access, actual Google OAuth Ads consent and successful real response. No live volume data retrieved; tests use controlled external API fixtures, CSV fixtures isolated from production. Automatic refresh scheduling is round 10. No production config/database writes, paid activation, AI or remote push.

## Deployment checklist (after round 12)

For existing website Render service klavierhaus-home, merge, do not replace, the environment variables:
- WEBSITE_BASE_URL=https://klavierhaus.com
- WEBSITE_ALLOW_INDEXING=true
- ERP_PUBLIC_API_URL=https://klavierhaus-erp.onrender.com (preserve the existing verified URL)

For existing ERP Render service klavierhaus-erp:
- WEBSITE_BASE_URL=https://klavierhaus.com
- Preserve the existing APP_BASE_URL, secrets, database disk, storage, and other settings.

Check domain ownership, HTTPS edge redirect, correct forwarded Host behavior, consent/privacy, backup, branch and commit, and production service plan before deployment. No new paid service. Development/preview indexing must remain false. Verify the existing Render workspace/service before any change, and do not deploy intermediate builds. Verify production health, robots.txt, sitemap, all listed 200/canonical URLs, hreflang, alias redirects, admin/preview noindex, and all key ERP workflows after deployment. Google Search Console property verification and sitemap submission are separate authenticated actions; do not claim indexing based on local metadata or a sitemap.
