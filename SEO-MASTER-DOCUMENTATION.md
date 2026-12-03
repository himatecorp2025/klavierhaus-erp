# Klavierhaus ERP – SEO Management Center 2.0
## Master dokumentáció, üzemeltetés és release acceptance

**Hatókör:** a Klavierhaus ERP és a klavierhaus.com nyilvános weboldal. Node.js 24 LTS, npm 10/11, Express, SQLite, meglévő natív ERP HTML/CSS/JavaScript és SSR weboldal. Nem része a HiMate/FLUP játékfejlesztésnek. Nincs AI-optimalizálás, új fizetős szolgáltatás, reklámkampány vagy új hosztolási erőforrás.

**Kiadási szabály:** a lokális sikeres teszt nem egyenlő az éles elfogadással. Az éles backup, a tényleges Render szolgáltatás, a domain, a live konfiguráció és a szolgáltatói jogosultságok ellenőrzése külön release gate. Fejlesztési napló: [SEO-RELEASE.md](SEO-RELEASE.md). A végleges SHA és a CI-bizonyíték a külön helyi release evidence könyvtárban kerül rögzítésre; GitHubra nem kerül adatbázis, éles kulcs vagy ügyféladat.

## 1. Felületek és használat

Az ERP navigációban az önálló SEO Management Center Admin és Superadmin számára érhető el. A Manager, Worker és névtelen kérés nem jogosult az admin SEO-végpontokra. A navigáció angol és magyar nyelvű, a meglévő ERP világos/sötét témáját használja.

| Modul | Funkció és elfogadás |
|---|---|
| Overview | 7/28/90/183/365 nap vagy egyedi, előző azonos időtartam, forrásjelölt KPI-k, napi grafikon, aktuális működési és történeti adatok külön. |
| Keywords | Globális EN/HU listák, normalizált katalógus, földrajz, intent, prioritás, oldal-hozzárendelés, CSV preview/commit/export, archiválás, ütközésvédelem. |
| Page SEO | Közös CMS-forrás, EN/HU meta, ALT, headings, linkek, canonical és hreflang, jóváhagyott átirányítás, történet. |
| Keyword Research | Google Ads Keyword Planner történeti volumen/ötletek, piac, havi megfigyelések, szezonális adatok; deklarált CSV külön provenance. |
| Competitors | Jóváhagyott domainlista, biztonságos robots-aware nyilvános HTML-minta, nyelv/keyword scope; deklarált SERP/backlink/laboradat külön. |
| Search Performance | Search Console és GA4 pontos időszakos lekérdezések; Clarity gördülő ablakú összesített adatok. |
| Indexing | Google ismert verziójának URL Inspection mintája; sitemap olvasás, kifejezett Superadmin-jóváhagyás és write scope esetén beküldés. |
| Technical Audit | Persistált teljes publikált URL-nyilvántartás, korlátozott batch, audit evidence, score, hibák újraellenőrzése. |
| Performance | CrUX p75 terepi adatok és PageSpeed Insights Lighthouse labor, mobil/asztali és URL/origin szétválasztása. |
| Alerts | Tartós hibajelzések, bizonyíték, deduplikáció, ellenőrzés utáni lezárás, Admin/Superadmin értesítések. |
| Reports | Változatlan heti/havi/egyedi pillanatkép, SHA-256, CSV/JSON export, időszak és adatforrás. |
| Integrations | Hitelesítési és adatmegfigyelési állapot, utolsó hiba/szinkron, kapcsolódás a meglévő System Integrations beállításokhoz. |

A beállítás mentése után a releváns CMS vagy publikus API adatot ellenőrizd. Ne adj meg fiktív metrikát. A hiányzó mérés nem nulla, a történeti adat nem aktuális. A Keyword Planner hirdetési versenye nem organikus nehézség; a GSC megjelenés nem piaci keresési volumen; egy robots.txt engedély vagy sitemap nem bizonyít Google-indexelést. A részleges auditpontszám saját alsó becslés, nem Google rangsor.

## 2. Szerver és adatbázis

A szerveroldali modulok a server/seo-*.js állományokban, a natív frontend a public/seo-*.js és public/seo-center.css fájlokban, a publikus URL registry a website/server/seo-route-registry.js fájlban található. Az ERP a /api/seo/ útvonalakon szolgálja ki a hitelesített admin műveleteket. Az admin API no-store válaszokat használ. A közös publikus SEO-konfiguráció az /api/public/website-seo végpontból származik. A privát ERP, preview és API tartalmak indexelése tiltott; publikált weboldali médiára külön szabály vonatkozik.

Az adatbázis 29 seo_ kezdetű táblát tartalmaz: kulcsszó-katalógus és metrikák, CMS oldalmeta/előzmény/redirect, szolgáltatói riportok és szinkron, Google URL-ellenőrzés, keyword research, competitor observation, audit/finding/issue, teljesítménymérés, scheduler, alerts és riport. Ezek a meglévő üzleti rekordok mellett, ugyanabban az SQLite-adatbázisban működnek. A sémafrissítés előtti megfelelő teljes SQLite snapshot automatikusan készül. A CMS website backup csak a meghatározott CMS/SEO-konfigurációs táblákat tartalmazza; az önálló audit-, mérési és riporttörténet teljes adatbázis-backup része. CMS restore nem teljes ERP restore.

A 12. körben javított három ERP háttérfeladat a tényleges HTTP-listener indulásához kötött. Leállításkor időzítőik megszűnnek, az in-flight munkák leürítésére a stopBackgroundTasks várakozható. Az SEO scheduler külön tartós lease rendszerével rendelkezik; egy folyamat megszakadásakor a lease lejártával újrafuttatható, a lezárt eredmény nem duplikálható. Ne zárd be programból a DB-kapcsolatot folyamatban lévő munka alatt.

## 3. Éles konfiguráció – kizárólag meglévő Render-szolgáltatások

A Render workspace tulajdonosának megerősítése és a két service repo/branch/root-directory/plan/persistent disk/auto-deploy ellenőrzése kötelező. Ne változtass szolgáltatáscsomagot, és ne aktiválj fizetős szolgáltatást.

### Nyilvános weboldal – klavierhaus-home

| Környezeti változó | Éles érték |
|---|---|
| WEBSITE_BASE_URL | https://klavierhaus.com |
| WEBSITE_ALLOW_INDEXING | true – kizárólag az éles végleges domain ellenőrzése után |
| ERP_PUBLIC_API_URL | A meglévő ellenőrzött ERP publikus címe, várhatóan https://klavierhaus-erp.onrender.com |
| EVENT_API_TIMEOUT_MS | Meglévő érték megőrzése (példa: 4000) |

Előnézet és fejlesztés: WEBSITE_ALLOW_INDEXING=false. A kód csak a klavierhaus.com végleges base URL esetén engedi az indexelést. Ellenőrizd az apex, www, HTTP/HTTPS, Render alias és forwarded host viselkedést, a TLS-t és a saját domain hozzárendelést. A weboldal health útvonala indexelési konfigurációt jelez, nem Google-indexelést.

### ERP – klavierhaus-erp

| Változó | Művelet |
|---|---|
| WEBSITE_BASE_URL | https://klavierhaus.com |
| APP_BASE_URL | Meglévő igazolt ERP-cím megőrzése |
| DB_PATH, UPLOAD_DIR, BACKUP_DIR | Meglévő tartós tárolási helyek megőrzése |
| JWT_SECRET | Meglévő titok megőrzése, nem generálható újra indokolatlanul |
| SYSTEM_INTEGRATION_ENCRYPTION_KEY | Meglévő titok megőrzése, szükséges a tárolt integrációs titkok olvasásához |
| WEBSITE_DEVICE_SECRET, MARKETING_TOKEN_ENCRYPTION_KEY | Meglévő titkok megőrzése |
| SEO_SCHEDULER_ENABLED | true csak a jóváhagyott release és kapcsolati ellenőrzések után |
| SEO_CRUX_ENABLED / SEO_PSI_ENABLED | true csak a tényleges jogosultság, kvóta és költségfeltételek ellenőrzése után |
| SEO_CRUX_API_KEY / SEO_PSI_API_KEY | Meglévő engedélyezett, korlátozott szerveroldali kulcsok; nem GitHubban |

Az env változókat MERGE módban add hozzá. Ne töröld a Stripe, Resend, Google Calendar, titkosítási, tárolási vagy más üzleti beállításokat. Ne aktiválj live fizetési vagy e-mail szolgáltatást a SEO-release miatt. Ha a host alvó állapotú, a scheduler nem garantált időben fut; ne hozz létre fizetős workert.

## 4. Külső integrációk elfogadási mátrixa

| Szolgáltató | Beállítás | Igazoló művelet |
|---|---|---|
| Google OAuth | Meglévő vállalati Cloud projekt, callback az APP_BASE_URL + /api/marketing/google/callback, olvasási scope-ok, meglévő titkosítás | Kapcsolódás és resources lekérdezés tényleges sikerrel; a hiányos/hibás válasz nem siker. |
| Search Console | sc-domain:klavierhaus.com, DNS-tulajdonjog, jogosult Google-fiók | Search Performance szinkron, pontos időszak; sitemap-lista; legalább home EN/HU URL Inspection. |
| GA4 | A klavierhaus.com megfelelő adatfolyam G- Measurement ID és numerikus property ID, Analytics Admin/Data API | Organic Search lekérés; property és domain tulajdon ellenőrzése, valódi adatok vagy valódi no-data. |
| Clarity | Meglévő projekt ID és export token | 1–3 napos rolling riport, valós adatok vagy dokumentált no-data. Követőkód csak hozzájárulás után. |
| Keyword Planner | Meglévő jogosult Google Ads ügyfélazonosító és opcionális manager ID, adwords scope, Google Ads API és szükséges account/project hozzáférés | Földrajz ellenőrzése, történeti lekérdezés, mentett provenance és valós eredmény. Csak olvasási/tervezési műveletek, nincs kampány létrehozás. |
| CrUX | Meglévő engedélyezett Chrome UX Report API és korlátozott szerverkulcs | Klavierhaus origin mobil/desktop és egy publikált URL, period/p75/no-data elkülönítése. |
| PageSpeed | Meglévő engedélyezett PageSpeed Insights API és korlátozott szerverkulcs | Valós Lighthouse labormérés mobil/desktop, exact final URL és scope. |

A jelenlegi kód külső API-válaszait tesztfixture-rel ellenőriztük, nem éles szolgáltatói hitelesítéssel. Bármely fenti feltétel hiányában az adott funkció BLOCKED_EXTERNAL_CONFIGURATION / NO_DATA / ERROR állapotát tényszerűen dokumentáld. A Keyword Planner deklarált CSV- és a competitor evidence import használható, de nem provider-hitelesített adat. Az OAuth/Google Ads fiók hozzáférési feltételei nem megkerülhetők. A cookie consent, adatkezelési tájékoztatás és marketing/analytics elkülönítés ellenőrzése kötelező.

## 5. Scheduler és megfigyelés

15 tartós feladat: HEALTH 15 perc; SITEMAP óránként; AUDIT, GSC, GA4, CLARITY, GSC_SITEMAPS naponta; GSC_INSPECT 6 órás rotáció; FIELD_PERFORMANCE óránkénti és LAB_PERFORMANCE kétóránkénti rotáció; COMPETITORS kétórás esedékességvizsgálat (7 napos megfigyelés); KEYWORD_VOLUME napi esedékességvizsgálat (30 napos frissítés); ALERT_RECONCILE 5 perc; REPORT_WEEKLY és REPORT_MONTHLY napi esedékességvizsgálat. Utóbbiak az utolsó lezárt hét/hónap, háromnapos adatlag, 6 pontos időszak-lekérés, tartós folytatás. Nem generálják visszamenőleg minden elmulasztott időszakot.

Competitor és keyword volume jobs alapértelmezésben kikapcsoltak, kifejezett Superadmin opt-in és megfelelő jogosultság kell. A master runtime gate külön kapcsoló. A scheduler aktiválása után ellenőrizd a heartbeatet, a valódi sikeres job-history rekordot, a kvótákat és a hibajelzéseket. Ne állítsd be sikerként a BLOCKED/SKIPPED/NO_DATA állapotot. Hibát csak új PASS megfigyelés zárhat le.

## 6. Mentés, migráció, visszaállítás

A teljes ERP adatbázis és az uploadok értékes üzleti adatot tartalmaznak. A release előtti teljes backupnak a meglévő tartós tárolón és elkülönített, hozzáférés-korlátozott másolatban kell rendelkezésre állnia. A backupot, manifestet és fájllistát ne töltsd GitHubra. Kulcsokat a meglévő biztonságos titokkezelésből állítsd helyre, ne chatből.

A kiadási segédprogram (Node.js 24, a repo telepített better-sqlite3 csomagjával) a **SQLite online backup** mechanizmust használja, a committed WAL-adatokkal együtt:

```bash
node scripts/seo-release-backup.js inventory "$DB_PATH" "$BACKUP_DIR"
node scripts/seo-release-backup.js create "$DB_PATH" "$BACKUP_DIR/seo-release-pre-unique"
node scripts/seo-release-backup.js verify "$BACKUP_DIR/seo-release-pre-unique"
node scripts/seo-release-backup.js restore-test "$BACKUP_DIR/seo-release-pre-unique" "$BACKUP_DIR/seo-release-rehearsal-unique"
```

A könyvtárnevek egyediek legyenek, a célkönyvtár előzetesen ne létezzen. A script nem írja felül az eredeti adatbázist, nem biztosít automatikus élő restore-t, és nem menti az UPLOAD_DIR fájljait vagy a hoszt konfigurációját. A backup SHA-256, byte méret, tábla-darabszám, integrity_check és foreign_key_check alapján ellenőrzött. Az FK-hiba esetén állítsd meg a release-t; ne töröld a hibás rekordokat automatikusan. A backup directory POSIX owner-only jogosultságát és Windows ACL-jét külön ellenőrizd.

A helyi upgrade smoke tesztje pontos régi Git-sémából készít izolált mintát, ügyfél, hangszer, munkalap, számla, user, showroom és SEO beállítás megőrzésével; az éles adatállományt nem érinti.

```powershell
node test/helpers/seo-upgrade-smoke.js e09b41c
```

Rollback: első lépés a további deploy és a scheduler leállítása; a meglévő szolgáltatások korábbi ismert jó commitjára/configjára térj vissza. Ha a séma kompatibilis és a DB sértetlen, **ne állíts vissza régi DB-t** (elveszhetnek az új ügyfélműveletek). Ha szükséges teljes adatbázis-restore: dokumentált leállás, utolsó adatvesztési ablak, aktuális DB+WAL és upload mentése, igazolt snapshot és fájlok elkülönített visszaállítása, jogosultság/titkosítás és DB integrity ellenőrzés, csak ezután a szolgáltatás újraindítása. A production visszaállítást manuális Superadmin/üzemeltetői engedély nélkül nem szabad végrehajtani.

### Adatmegőrzés

Automatikus törlést nem vezetünk be. Az audit-, riport-, keyword- és competitor-history korábbi megfigyelései megmaradnak, az exportok lekérdezései korlátosak. A teljes adatbázis-backupnak minden táblát tartalmaznia kell. A storage inventory jelzi a DB, WAL, SEO-táblák és backup-kapacitás méretét; a legalább három DB+WAL méret + 64 MiB ajánlott szabad hely figyelmeztető küszöb, nem garancia. Havi tárhelyellenőrzés és mentés-felülvizsgálat, jogilag/üzletileg jóváhagyott retention policy szükséges bármely törlés előtt. Üzleti iratokat és finanszírozási adatokat nem tisztítunk SEO-retention ürügyén.

## 7. Release gate és manuális éles átvétel

Kizárólag tiszta, lezárt lokális Klavierhaus ág. Windows Vera, Node 24, npm 10/11 és Chrome szükséges. A meglévő CI script a SHA-hoz kötött eredményt és loghash-eket rögzíti.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/run-local-ci.ps1 -Runs 5 -EvidenceDirectory "<uj-elkülönített-evidence-konyvtar>"
```

Ellenőrizd: manifests, npm ci, assets, HTTP assets, migráció, schema/syntax, 5 teljes ERP teszt, website npm ci/check/test, mindkét npm audit. Nem futtatható vagy sikertelen lépés release blocker. Az automatizált Chrome-ellenőrzés 1440/1024/768/390/320 px; a külső provider válaszok fixture-ek. npm audit eredmény nem teljes körű penetrációs audit.

Élesítés előtti kötelező ellenőrzőpontok:
- [ ] Render workspace és pontos 2 szolgáltatás, repo/branch/auto-deploy, build/start commands, plan, tartós disk, kapacitás; nincs új költség.
- [ ] Éles SQLite mentés, checksum/integritás, izolált restore, uploadok és titkosítási/config recovery ellenőrizve.
- [ ] Remote develop nem tért el a tesztelt base-től; fast-forward push, force push nélkül. Auto-deploy esetén a push maga indít deploy-t, ezért csak mentés után. Minden szolgáltatás megfelelő commitja és állapota.
- [ ] ERP és weboldal health 200; ERP privát noindex, auth 401/403; adatbázis és meglévő munkafolyamatok megőrzése.
- [ ] Weboldal https://klavierhaus.com, helyes canonical, robots.txt engedélyezett, sitemap 200/XML; minden sitemap URL 200, self canonical vagy megfelelő kizárás, reciprok hreflang, EN/HU, alias 308/301, preview/API noindex.
- [ ] Admin/Superadmin tényleges belépés; Worker/Manager tiltás; mentett global/page keyword és CMS mezők; régi adatok megmaradtak. Tesztírás csak jóváhagyott tesztrekordon, visszaállíthatóan.
- [ ] Külső adatforrások fenti elfogadási mátrixa, scheduler heartbeat és sikeres feladat; tényleges audit és performance, alert evidence, heti/havi/egyedi report/export.
- [ ] Korábbi ERP workflow, Messenger, naptár, ügyfelek, hangszerállomány, pénzügy és CMS kézi smoke; ne küldj valódi teszt e-mailt vagy terhelést ügyfélnek.
- [ ] Csak ellenőrzött Google write scope és külön megerősítés esetén sitemap submission; ne állítsd, hogy a Google már indexelte az oldalt.

## 8. Elfogadási státuszok

LOCAL_PASS: igazolt, izolált helyi implementáció és teszt.
BLOCKED_EXTERNAL_CONFIGURATION: hiányzó szolgáltatói jogosultság vagy nem ellenőrzött account/config.
PENDING_PRODUCTION: éles backup, GitHub integráció, Render deploy és élő acceptance nincs igazolva.
PRODUCTION_PASS: az éles szolgáltatásnál tényleges bizonyíték áll rendelkezésre.

A 12. kör lokális kiadási jelöltjét csak a teljes tesztelt commit evidence alapján szabad jóváhagyni. A production státusz külön ellenőrzés, a GitHub push nem önmagában elfogadás.
