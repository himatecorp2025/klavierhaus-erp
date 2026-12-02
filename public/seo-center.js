"use strict";

/* SEO Center uses the ERP session, theme, language and API client.
 * Later release rounds register additional real modules here. */
const seoCenterTabs = [
  ["overview","Overview","Áttekintés"],
  ["keywords","Keywords","Kulcsszavak"],
  ["pages","Page SEO","Oldaloptimalizálás"],
  ["research","Keyword Research","Kulcsszókutatás"],
  ["competitors","Competitors","Versenytársak"],
  ["search","Search Performance","Keresési teljesítmény"],
  ["indexing","Indexing","Indexelés"],
  ["audit","Technical Audit","Technikai audit"],
  ["performance","Performance","Teljesítmény"],
  ["alerts","Alerts","Hibajelzések"],
  ["reports","Reports","Riportok"],
  ["integrations","Integrations","Integrációk"]
];
const seoPageLabels = {
  home:["Home","Kezdőlap"],our:["Our","Rólunk"],pianos:["Pianos","Zongorák"],steinway:["Steinway","Steinway"],
  services:["Services","Szolgáltatások"],restoration:["Restoration","Restaurálás"],tuning:["Tuning","Hangolás"],
  concert:["Concert piano","Koncertzongora"],artists:["Artists","Művészek"],mission:["Cultural mission","Kulturális küldetés"],
  contact:["Contact","Kapcsolat"],privacy:["Privacy / Legal","Adatkezelés / Jogi tartalom"]
};
const seoCenterState = { section:"overview",page:"home",owner:null,token:null,draft:null,render:0,saving:false };

function seoCanAccess() {
  const user=state.user;
  return Boolean(user && (["ADMIN","SUPERADMIN"].includes(user.role) || Number(user.is_superadmin||0)===1));
}
function seoResetSession() {
  seoCenterState.render++;
  seoPageReset();
  seoMeasurementReset();
  seoResearchReset();
  seoCompetitorReset();
  seoAuditReset();
  seoRuntimeReset();
  seoReportingReset();
  Object.assign(seoCenterState,{section:"overview",page:"home",owner:null,token:null,draft:null,saving:false});
}
function seoKeywordDraftDirty() {
  const d=seoCenterState.draft;
  return Boolean(d && JSON.stringify(d.initial)!==JSON.stringify(d.values));
}
function seoDirty(){return seoKeywordDraftDirty()||seoPageDirty();}
function seoConfirmDiscard() {
  if(seoCenterState.saving) { toast(tr("Wait for the SEO save to complete.","Várd meg a SEO-mentés végét."),"error");return false; }
  if(seoDirty()&&!window.confirm(tr("Discard unsaved SEO changes?","Elveted a nem mentett SEO-módosításokat?")))return false;
  seoCenterState.draft=null;
  seoPageClearDraft();
  return true;
}
function seoText(en,hu) { return esc(tr(en,hu)); }
function seoLabel(key) { const pair=seoPageLabels[key]||seoPageEditorState.labels[key]||[key,key];return seoText(...pair); }
function seoDate(value) {
  if(!value)return seoText("Not saved / measured","Nincs mentés / mérés");
  const parsed=new Date(String(value).replace(" ","T")+(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(value)?"Z":""));
  return esc(Number.isNaN(parsed.getTime())?value:new Intl.DateTimeFormat(state.language==="hu"?"hu-HU":"en-US",{dateStyle:"medium",timeStyle:"short",timeZone:"America/New_York"}).format(parsed));
}
function seoStatus(status) {
  const labels={CONNECTED:["Connected","Csatlakoztatva"],CONFIGURED:["Configured","Beállítva"],DISCONNECTED:["Disconnected","Nincs csatlakoztatva"],DISABLED:["Disabled","Kikapcsolva"],ERROR:["Error","Hiba"],NOT_MEASURED:["Not measured","Nincs mérési adat"]};
  return seoText(...(labels[status]||[String(status||"Unknown"),String(status||"Ismeretlen")]));
}
function seoStatusClass(status) { return ["CONNECTED","CONFIGURED"].includes(status)?"good":status==="ERROR"?"bad":"neutral"; }
function seoMetric(title,value,detail="") {
  return '<article class="seo-metric"><span>'+title+'</span><strong>'+esc(value===null||value===undefined?"—":value)+'</strong><small>'+detail+'</small></article>';
}
function seoIntegrationMarkup(items) {
  const labels={SEARCH_CONSOLE:"Google Search Console",GA4:"Google Analytics 4",CLARITY:"Microsoft Clarity",GOOGLE_OAUTH:"Google OAuth"};
  return '<div class="seo-provider-list">'+items.map(row=>'<article class="seo-provider"><div><strong>'+esc(labels[row.provider]||row.provider)+'</strong><small>'+seoText("Last test: ","Utolsó teszt: ")+seoDate(row.last_tested_at)+'</small><small>'+seoText("Last sync: ","Utolsó szinkron: ")+seoDate(row.last_sync_at)+'</small></div><span class="seo-status '+seoStatusClass(row.status)+'">'+seoStatus(row.status)+'</span>'+(row.error_present?'<small class="seo-error">'+seoText("Provider reports an error","Szolgáltatói hiba")+'</small>':"")+'</article>').join("")+'</div>';
}
function seoOverviewMarkup(data) {
  const counts=data.counts||{},metrics=data.measurements||{},config=data.config||{};
  return '<section class="seo-section"><h2>'+seoText("SEO configuration","SEO-konfiguráció")+'</h2><p class="seo-help">'+seoText("These counts come from the ERP database. They do not prove Google indexing.","A számok az ERP adatbázisából származnak. Nem igazolják a Google-indexelést.")+'</p><div class="seo-metrics">'+[
    seoMetric(seoText("Global English phrases","Globális angol kifejezések"),counts.global_keywords_en),
    seoMetric(seoText("Global Hungarian phrases","Globális magyar kifejezések"),counts.global_keywords_hu),
    seoMetric(seoText("Targeted page pairs","Célzott oldalpárok"),counts.targeted_pages),
    seoMetric(seoText("Static page pairs","Statikus oldalpárok"),counts.static_page_pairs),
    seoMetric(seoText("Published pianos","Publikált zongorák"),counts.published_pianos),
    seoMetric(seoText("Visible brands","Látható márkák"),counts.visible_brands),
    seoMetric(seoText("Visible services","Látható szolgáltatások"),counts.visible_services),
    seoMetric(seoText("Published artists","Publikált művészek"),counts.published_artists)
  ].join("")+'</div><p class="seo-help">'+seoText("Keyword publication: ","Kulcsszó-publikálás: ")+(config.enabled?seoText("Enabled","Engedélyezett"):seoText("Disabled","Kikapcsolt"))+' · '+(config.source==="SAVED"?seoText("Saved settings","Mentett beállítások"):seoText("Bundled defaults","Alapértelmezett adatok"))+' · '+seoDate(config.updated_at)+'</p></section>'+
  '<section class="seo-section"><h2>'+seoText("Search and audit measurements","Keresési és auditmérések")+'</h2><div class="seo-metrics">'+[
    seoMetric("SEO Health Score",metrics.seo_health_score,metrics.seo_health_score==null?seoStatus("NOT_MEASURED"):seoAuditScoreStatus(data.audit_observation?.last_measurement?.summary?.score_status)),
    seoMetric(seoText("Google PASS (inspected sample)","Google PASS (ellenőrzött minta)"),data.provider_observations?.indexing?.checked_urls?data.provider_observations.indexing.verdict_pass:null,seoText("Inspected URLs: ","Ellenőrzött URL-ek: ")+esc(data.provider_observations?.indexing?.checked_urls||0)),
    seoMetric(seoText("Clicks","Kattintások"),metrics.clicks,seoStatus(metrics.status)),
    seoMetric(seoText("Impressions","Megjelenések"),metrics.impressions,seoStatus(metrics.status)),
    seoMetric("CTR",metrics.ctr==null?null:seoMeasurePercent(metrics.ctr),seoStatus(metrics.status)),
    seoMetric(seoText("Average position","Átlagos pozíció"),metrics.average_position==null?null:seoMeasureNumber(metrics.average_position,2),seoStatus(metrics.status)),
    seoMetric(seoText("GA4 organic sessions","GA4 organikus munkamenetek"),data.provider_observations?.analytics?.status==="MEASURED"?data.provider_observations.analytics.measurement?.result?.totals?.sessions:null,seoMeasureStatus(data.provider_observations?.analytics?.status||"NOT_MEASURED"))
  ].join("")+'</div></section><section class="seo-section"><h2>'+seoText("Integrations","Integrációk")+'</h2>'+seoIntegrationMarkup(data.integrations||[])+'</section>';
}
function seoPendingMarkup(tab) {
  return '<section class="seo-section seo-pending"><h2>'+seoText(tab[1],tab[2])+'</h2><p>'+seoText("This module is scheduled for a later local development round. No sample values or simulated results are displayed.","Ez a modul későbbi lokális fejlesztési körben készül el. Nincsenek mintaértékek vagy szimulált eredmények.")+'</p><span class="seo-status neutral">'+seoText("Development round ","Fejlesztési kör ")+esc(String(tab[3]).padStart(2,"0"))+'/12</span></section>';
}
function seoParseList(text) {
  const seen=new Set(),result=[];
  for(const raw of String(text||"").split(/[\n,;]/)){
    const value=raw.trim().replace(/\s+/g," "),key=value.toLocaleLowerCase();
    if(!value||seen.has(key))continue;
    if(value.length>120||/[\u0000-\u001f]/.test(value))throw new Error("SEO_INVALID_KEYWORDS");
    seen.add(key);result.push(value);
  }
  if(result.length>40)throw new Error("SEO_INVALID_KEYWORDS");
  return result;
}
function seoErrorText(error) {
  if(error?.message==="SEO_REVISION_CONFLICT")return tr("Another administrator changed these settings. Reload and merge your edits before saving.","Másik adminisztrátor módosította a beállításokat. Mentés előtt töltsd újra és egyeztesd a módosításokat.");
  if(error?.message==="SEO_INVALID_KEYWORDS")return tr("Use at most 40 unique phrases per language, each at most 120 characters.","Nyelvenként legfeljebb 40 egyedi, maximum 120 karakteres kifejezés adható meg.");
  return humanError(error);
}
function seoEditorMarkup(settings,scope) {
  const pageMode=scope==="page",page=settings.pages.find(p=>p.key===seoCenterState.page)||settings.pages[0];
  seoPageRememberLabels(settings.pages);
  if(pageMode)seoCenterState.page=page.key;
  const draftKey=scope+":"+(pageMode?page.key:"global");
  let draft=seoCenterState.draft;
  if(!draft||draft.key!==draftKey){
    const values={en:(pageMode?(settings.page_keywords_en[page.keyword_key]||[]):settings.global_keywords_en).join("\n"),hu:(pageMode?(settings.page_keywords_hu[page.keyword_key]||[]):settings.global_keywords_hu).join("\n"),enabled:settings.enabled};
    draft={key:draftKey,revision:settings.revision,initial:{...values},values:{...values}};
    seoCenterState.draft=draft;
  }
  const opts=pageMode?'<label class="field"><span>'+seoText("Website page","Weboldal")+'</span><select id="seoPageSelect">'+settings.pages.map(p=>'<option value="'+esc(p.key)+'"'+(p.key===page.key?' selected':'')+'>'+seoLabel(p.key)+'</option>').join("")+'</select></label><p class="seo-help">'+esc(page.routes.en)+' · '+esc(page.routes.hu)+'</p>':'';
  return '<section class="seo-section"><h2>'+(pageMode?seoText("Page-specific keywords","Oldalspecifikus kulcsszavak"):seoText("Global keywords","Globális kulcsszavak"))+'</h2><p class="seo-help">'+seoText("One phrase per line. For page targets, the first is primary and the remaining phrases are secondary. These targets enrich structured data; they do not enable indexing or guarantee rankings.","Soronként egy kifejezés. Az oldalcéloknál az első elsődleges, a továbbiak másodlagos kulcsszavak. A célok strukturált adatokat egészítenek ki; nem kapcsolják be az indexelést és nem garantálnak helyezést.")+'</p>'+opts+
  '<form id="seoSettingsForm"><div class="seo-editor-grid"><label class="field"><span>'+seoText("English keywords","Angol kulcsszavak")+'</span><textarea name="en" rows="8" spellcheck="false">'+esc(draft.values.en)+'</textarea><small data-seo-count="en"></small></label><label class="field"><span>'+seoText("Hungarian keywords","Magyar kulcsszavak")+'</span><textarea name="hu" rows="8" spellcheck="false">'+esc(draft.values.hu)+'</textarea><small data-seo-count="hu"></small></label></div>'+
  (!pageMode?'<label class="seo-checkbox"><input type="checkbox" name="enabled"'+(draft.values.enabled?' checked':'')+'><span>'+seoText("Publish keyword targets in website structured data","Kulcsszócélok publikálása a weboldal strukturált adataiban")+'</span></label>':'')+
  '<p class="seo-help">'+seoText("Last saved (New York time): ","Utolsó mentés (New York-i idő): ")+seoDate(settings.updated_at)+'</p><div class="seo-actions"><button type="button" class="secondary-button" id="seoReload">'+seoText("Reload","Újratöltés")+'</button>'+(pageMode?'<button type="button" class="secondary-button" id="seoOpenCms">'+seoText("Open page in CMS","Oldal megnyitása a CMS-ben")+'</button>':'')+'<button type="submit" class="primary-button" id="seoSave">'+seoText("Save settings","Beállítások mentése")+'</button></div><p id="seoEditorMessage" class="seo-message" role="status" aria-live="polite"></p></form></section>';
}
function seoBindEditor(host,settings,scope,valid) {
  const form=$("#seoSettingsForm",host),draft=seoCenterState.draft;
  const sync=()=>{
    draft.values.en=form.elements.en.value;draft.values.hu=form.elements.hu.value;
    if(form.elements.enabled)draft.values.enabled=form.elements.enabled.checked;
    for(const lang of ["en","hu"]){
      const count=$('[data-seo-count="'+lang+'"]',host);
      try{count.textContent=seoParseList(draft.values[lang]).length+" / 40";count.classList.remove("seo-error");}
      catch(_error){count.textContent=tr("Invalid or too many phrases","Érvénytelen vagy túl sok kifejezés");count.classList.add("seo-error");}
    }
    $("#seoSave",host).disabled=!seoKeywordDraftDirty()||seoCenterState.saving;
  };
  form.addEventListener("input",sync);sync();
  $("#seoPageSelect",host)?.addEventListener("change",event=>{
    if(!seoConfirmDiscard()){event.target.value=seoCenterState.page;return;}
    seoCenterState.page=event.target.value;void renderSeoCenter();
  });
  $("#seoReload",host)?.addEventListener("click",()=>{if(seoConfirmDiscard())void renderSeoCenter();});
  $("#seoOpenCms",host)?.addEventListener("click",()=>{if(!seoConfirmDiscard())return;const page=settings.pages.find(p=>p.key===seoCenterState.page);state.cmsPage=page?.cms_key||({piano:"pianos",artist:"artists",service:"services"}[page?.kind])||seoCenterState.page;void navTo("cms");});
  form.addEventListener("submit",async event=>{
    event.preventDefault();if(seoCenterState.saving||!seoKeywordDraftDirty())return;
    if(seoPageDirty()){toast(tr("Save or reload page metadata first.","Először mentsd vagy töltsd újra az oldalmetaadatokat."),"error");return;}
    const message=$("#seoEditorMessage",host),button=$("#seoSave",host);
    try{
      const payload={scope,revision:draft.revision,en:seoParseList(draft.values.en),hu:seoParseList(draft.values.hu)};
      if(scope==="global")payload.enabled=draft.values.enabled;else payload.page_key=seoCenterState.page;
      seoCenterState.saving=true;button.disabled=true;form.querySelectorAll("textarea,input,select,button").forEach(el=>el.disabled=true);
      await api("/api/seo/settings",{method:"PATCH",body:JSON.stringify(payload)});
      if(!valid())return;
      seoCenterState.draft=null;
      toast(tr("SEO settings saved.","SEO-beállítások mentve."),"success");
      seoCenterState.saving=false;
      await renderSeoCenter();
    }catch(error){
      if(valid()){message.textContent=seoErrorText(error);message.classList.add("seo-error");form.querySelectorAll("textarea,input,select,button").forEach(el=>el.disabled=false);}
    }finally{
      if(valid()){seoCenterState.saving=false;if(form.isConnected)sync();}
    }
  });
}
async function renderSeoCenter() {
  const workspace=$("#workspace");
  if(!seoCanAccess()){workspace.innerHTML='<section class="panel empty-state"><strong>'+seoText("Access denied","Hozzáférés megtagadva")+'</strong><p>'+seoText("SEO Center requires administrator privileges.","A SEO Center adminisztrátori jogosultságot igényel.")+'</p><button class="secondary-button" data-nav="profile">'+seoText("Profile","Profil")+'</button></section>';return;}
  if(seoCenterState.owner!==state.user.id||seoCenterState.token!==state.token){seoResetSession();seoCenterState.owner=state.user.id;seoCenterState.token=state.token;}
  if(state.pendingSeoSection){if(seoCenterTabs.some(t=>t[0]===state.pendingSeoSection))seoCenterState.section=state.pendingSeoSection;state.pendingSeoSection=null;}
  const generation=++seoCenterState.render,session=state.token;
  const tab=seoCenterTabs.find(item=>item[0]===seoCenterState.section)||seoCenterTabs[0];
  workspace.innerHTML=pageHead("SEO Management Center",tr("Search visibility and website quality","Keresési láthatóság és weboldalminőség"))+
    '<div class="seo-layout"><nav class="seo-tabs" aria-label="'+seoText("SEO modules","SEO-modulok")+'">'+seoCenterTabs.map(item=>'<button type="button" class="seo-tab'+(item===tab?' active':'')+'" data-seo-tab="'+esc(item[0])+'"'+(item===tab?' aria-current="page"':'')+'><span>'+seoText(item[1],item[2])+'</span>'+(item[3]?'<small>'+esc(String(item[3]).padStart(2,"0"))+'/12</small>':'')+'</button>').join("")+'</nav><div id="seoContent" class="seo-content" aria-live="polite">'+loading()+'</div></div>';
  const host=$("#seoContent",workspace);
  const valid=()=>state.view==="seo"&&state.token===session&&seoCenterState.render===generation&&host.isConnected;
  $$("[data-seo-tab]",workspace).forEach(button=>button.addEventListener("click",()=>{
    if(button.dataset.seoTab===seoCenterState.section)return;
    if(!seoConfirmDiscard())return;
    seoCenterState.section=button.dataset.seoTab;void renderSeoCenter();
  }));
  try{
    if(tab[3]){host.innerHTML=seoPendingMarkup(tab);return;}
    if(tab[0]==="reports"){await seoRenderManagementReports(host,valid);return;}
    if(tab[0]==="overview"){await seoRenderDashboard(host,valid);return;}
    if(tab[0]==="performance"){await seoRenderPerformance(host,valid);return;}
    if(tab[0]==="alerts"){await seoRenderAlerts(host,valid);return;}
    if(tab[0]==="audit"){await seoRenderAudit(host,valid);return;}
    if(tab[0]==="competitors"){await seoRenderCompetitors(host,valid);return;}
    if(tab[0]==="research"){await seoRenderResearch(host,valid);return;}
    if(tab[0]==="search"){await seoRenderSearch(host,valid);return;}
    if(tab[0]==="indexing"){await seoRenderIndexing(host,valid);return;}
    if(tab[0]==="integrations"){await seoRenderIntegrations(host,valid);return;}
    if(tab[0]==="overview"){
      const data=await api("/api/seo/overview",{memoryCacheMs:0});if(!valid())return;
      host.innerHTML=tab[0]==="overview"?seoOverviewMarkup(data):'<section class="seo-section"><h2>'+seoText("Integration status","Integrációs állapot")+'</h2><p class="seo-help">'+seoText("Stored configuration and connection status. Live Google measurement synchronization is a separate development round.","Tárolt konfigurációs és csatlakozási állapot. Az élő Google-mérési adatszinkron külön fejlesztési kör.")+'</p>'+seoIntegrationMarkup(data.integrations||[])+'<div class="seo-actions"><button class="secondary-button" data-nav="system_integrations">'+seoText("Open system integrations","Rendszerintegrációk megnyitása")+'</button></div></section>';
    }else{
      const data=await api("/api/seo/settings",{memoryCacheMs:0});if(!valid())return;
      const scope=tab[0]==="pages"?"page":"global";
      host.innerHTML=seoEditorMarkup(data,scope)+(scope==="global"?seoKwCatalogMarkup():"");seoBindEditor(host,data,scope,valid);
      if(scope==="global")seoBindKeywordCatalog(host,valid);
      else await seoLoadPageMetadata(host,valid);
    }
  }catch(error){
    if(!valid())return;
    host.innerHTML='<section class="seo-section"><h2>'+seoText("SEO data unavailable","SEO-adatok nem elérhetők")+'</h2><p role="alert">'+esc(seoErrorText(error))+'</p><button class="secondary-button" id="seoRetry">'+seoText("Retry","Újrapróbálás")+'</button></section>';
    $("#seoRetry",host)?.addEventListener("click",()=>void renderSeoCenter());
  }
}
