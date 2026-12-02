"use strict";

const seoAuditState={runId:null,view:"issues",outcome:"FAIL",severity:"",issueState:"ACTIVE",query:"",offset:0};
function seoAuditReset(){Object.assign(seoAuditState,{runId:null,view:"issues",outcome:"FAIL",severity:"",issueState:"ACTIVE",query:"",offset:0});}
const seoAuditLabels={
 SITE_DOWN:["Site unavailable","Webhely nem elérhető"],TLS_ERROR:["TLS certificate error","TLS-tanúsítványhiba"],HTTP_404:["Published URL returns 404/410","Publikált URL 404/410"],HTTP_5XX:["Server error","Szerverhiba"],HTTP_UNEXPECTED:["Unexpected response","Váratlan válasz"],REDIRECT_LOOP:["Redirect loop / limit","Átirányítási hurok / korlát"],UNEXPECTED_REDIRECT:["Unexpected redirect","Váratlan átirányítás"],REGISTRY_CONFLICT:["Route registry conflict","Útvonal-nyilvántartási ütközés"],CONFIG_MISMATCH:["Production configuration mismatch","Éles konfigurációs eltérés"],AUDIT_SCOPE_CHANGED:["Registry changed during audit","Az URL-jegyzék megváltozott audit közben"],CRAWL_UNAVAILABLE:["Crawl unavailable","Feltérképezés nem elérhető"],
 ROBOTS_BLOCK:["Googlebot robots block","Googlebot robots-tiltás"],SITEMAP_FAIL:["Sitemap invalid or unavailable","Sitemap hibás vagy nem elérhető"],NOINDEX:["Unexpected noindex","Váratlan noindex"],CANONICAL_WRONG:["Wrong canonical","Hibás canonical"],SITEMAP_MISSING_URL:["Published URL missing from sitemap","Publikált URL hiányzik a sitemapből"],SITEMAP_UNEXPECTED_URL:["Unexpected sitemap URL","Nem várt sitemap-URL"],SITEMAP_NONINDEXABLE_URL:["Non-indexable sitemap URL","Nem indexelhető sitemap-URL"],HREFLANG_ERROR:["Incorrect hreflang declarations","Hibás hreflang deklaráció"],HREFLANG_RECIPROCAL:["Hreflang reciprocity","Hreflang kölcsönösség"],GOOGLE_INDEX_STATUS:["Google-known index verdict","Google által ismert indexállapot"],NOFOLLOW:["Unexpected nofollow","Váratlan nofollow"],
 TITLE_MISSING:["Missing title","Hiányzó cím"],DESCRIPTION_MISSING:["Missing description","Hiányzó leírás"],DUPLICATE_TITLE:["Duplicate title","Duplikált cím"],DUPLICATE_DESCRIPTION:["Duplicate description","Duplikált leírás"],H1_COUNT:["H1 count not one","H1 darabszám nem egy"],HEADING_HIERARCHY:["Heading level jump","Címsorszint-ugrás"],ALT_MISSING:["Missing ALT attribute","Hiányzó ALT-attribútum"],LANGUAGE_MISMATCH:["HTML language mismatch","HTML-nyelvi eltérés"],TITLE_LENGTH:["Title length advisory","Címhossz ajánlás"],DESCRIPTION_LENGTH:["Description length advisory","Leíráshossz ajánlás"],OG_MISSING:["Open Graph title missing","Hiányzó Open Graph-cím"],CANNIBALIZATION_SUSPECTED:["Shared keyword targets (suspected)","Azonos kulcsszócélok (gyanú)"],
 SLOW_RESPONSE:["Slow measured response","Lassú mért válasz"],MOBILE_VIEWPORT:["Device-width viewport missing","Hiányzó device-width viewport"],CWV_FIELD:["Field Core Web Vitals","Terepi Core Web Vitals"],SCHEMA_MISSING:["JSON-LD types missing","Hiányzó JSON-LD-típusok"],SCHEMA_INVALID:["Invalid JSON-LD syntax","Hibás JSON-LD-szintaxis"],BROKEN_INTERNAL_LINK:["Broken internal link","Hibás belső link"],ORPHAN_CANDIDATE:["Possible orphan page","Lehetséges árva oldal"],BROKEN_EXTERNAL_LINK:["Broken external link","Hibás külső link"],EXTERNAL_LINK_UNCHECKED:["External reachability not verified","Külső elérhetőség nincs ellenőrizve"],GOOGLE_DISCONNECTED:["Search Console not connected","Search Console nincs csatlakoztatva"],STALE_PROVIDER_DATA:["Stale provider data","Elavult szolgáltatói adat"],AUDIT_OVERDUE:["Audit interval exceeded","Auditintervallum túllépve"]
};
function seoAuditLabel(code){return seoAuditLabels[code]?seoText(...seoAuditLabels[code]):esc(code||"—");}
function seoAuditStatus(value){
 const labels={PENDING:["Ready / paused","Készen áll / szünetel"],RUNNING:["Batch running","Köteg fut"],COMPLETE:["Crawl completed","Feltérképezés befejezve"],PARTIAL:["Partial crawl","Részleges feltérképezés"],ERROR:["Execution error","Végrehajtási hiba"],CANCELLED:["Cancelled","Megszakítva"],PASS:["Passed","Megfelelt"],FAIL:["Failed","Hibás"],UNKNOWN:["Not verified","Nincs igazolva"],NA:["Not applicable","Nem alkalmazható"],CRITICAL:["Critical","Kritikus"],HIGH:["High","Magas"],MEDIUM:["Medium","Közepes"],LOW:["Low","Alacsony"],INFO:["Info","Információ"],OPEN:["Open","Nyitott"],IN_PROGRESS:["In progress","Folyamatban"],VERIFICATION:["Awaiting verification","Ellenőrzésre vár"],RESOLVED:["Verified resolved","Igazoltan megoldva"],TECHNICAL:["Technical","Technikai"],INDEXABILITY:["Indexability","Indexelhetőség"],CONTENT:["Content","Tartalom"],PERFORMANCE:["Performance","Teljesítmény"],SCHEMA:["Structured data","Strukturált adatok"],LINKS:["Internal links","Belső linkek"]};
 return labels[value]?seoText(...labels[value]):esc(value||"—");
}
function seoAuditScoreStatus(value){return value==="PROVISIONAL_LOWER_BOUND"?seoText("Provisional lower-bound score","Ideiglenes alsó becslés"):value==="COMPLETE"?seoText("All scored checks measured","Minden pontozott ellenőrzés mérve"):seoStatus("NOT_MEASURED");}
function seoAuditError(error){
 const labels={SEO_AUDIT_CONFIRMATION_REQUIRED:["Confirm the audit before starting.","Erősítsd meg az audit indítását."],SEO_AUDIT_IN_PROGRESS:["An audit already exists. Resume or cancel it.","Már van aktív audit. Folytasd vagy szakítsd meg."],SEO_AUDIT_BATCH_RUNNING:["A batch is running. Refresh its status.","Egy köteg fut. Frissítsd az állapotot."],SEO_AUDIT_COOLDOWN:["Wait 30 seconds between new runs.","Két új futtatás között 30 másodperc szükséges."],SEO_AUDIT_LOCAL_QUOTA:["The daily audit budget was reached.","A napi auditkeret elfogyott."],SEO_AUDIT_VERIFICATION_REQUIRED:["Only a successful new audit can resolve an issue.","Hibát csak sikeres új audit zárhat le."],SEO_AUDIT_ISSUE_REVISION_CONFLICT:["The issue changed. Reload it before saving.","A hiba megváltozott. Mentés előtt töltsd újra."],SEO_AUDIT_PUBLISHED_LIMIT:["The published registry exceeds the configured safe limit.","A publikált URL-jegyzék meghaladja a beállított biztonságos korlátot."]};
 return labels[error?.message]?tr(...labels[error.message]):seoErrorText(error);
}
function seoAuditProgressMarkup(run){
 if(!run)return '<p class="seo-help">'+seoText("No active audit.","Nincs aktív audit.")+'</p>';
 const p=run.progress,percentage=p.total?Math.round(p.done/p.total*100):0;
 return '<p class="seo-help">'+seoAuditStatus(run.status)+' · '+seoDate(run.started_at)+'</p><div class="seo-audit-progress" role="progressbar" aria-valuenow="'+percentage+'" aria-valuemin="0" aria-valuemax="100"><span style="width:'+percentage+'%"></span></div><p>'+esc(p.done)+' / '+esc(p.total)+' '+seoText("URL tasks","URL-feladat")+' · '+esc(p.published_done)+' / '+esc(p.published)+' '+seoText("published","publikált")+'</p>'+(run.error_code?'<p class="seo-error">'+esc(run.error_code)+'</p>':"");
}
function seoAuditRunSummary(run){
 if(!run)return '<h2>'+seoText("Audit results","Audit eredmények")+'</h2><p class="seo-help">'+seoText("No saved audit selected.","Nincs kiválasztott mentett audit.")+'</p>';
 const s=run.summary,site=run.site;
 let out='<h2>'+seoText("Audit results","Audit eredmények")+'</h2><p class="seo-help">'+esc(run.origin)+' · '+seoAuditStatus(run.status)+' · '+seoDate(run.finished_at||run.updated_at)+'</p>'+seoAuditProgressMarkup(run);
 if(!s)return out+'<p class="seo-help">'+seoText("Scores and issue verification are published only after the crawl reaches a terminal evaluation.","Pontszám és hibahitelesítés csak a feltérképezés végső kiértékelése után készül.")+'</p>';
 out+='<div class="seo-metrics">'+[seoMetric(seoText("SEO health / 100","SEO-állapot / 100"),s.score===null?null:seoMeasureNumber(s.score,2),seoAuditScoreStatus(s.score_status)),seoMetric(seoText("Weighted coverage","Súlyozott lefedettség"),seoMeasureNumber(s.coverage,2)+"%"),seoMetric(seoText("Failed checks","Hibás ellenőrzések"),s.failed),seoMetric(seoText("Unknown checks","Nem igazolt ellenőrzések"),s.unknown),seoMetric(seoText("HTML observed / published","Megfigyelt HTML / publikált"),s.html_published+" / "+s.published_urls),seoMetric(seoText("Critical findings","Kritikus megállapítások"),s.severity.CRITICAL)].join("")+'</div>';
 if(s.critical_cap)out+='<p class="seo-error">'+seoText("Critical finding: the score is capped at 49.","Kritikus megállapítás: a pontszám legfeljebb 49.")+'</p>';
 if(s.discovery_limited)out+='<p class="seo-error">'+seoText("Discovery limit or registry changes: coverage is incomplete.","Feltárási korlát vagy URL-jegyzékváltozás: hiányos lefedettség.")+'</p>';
 out+='<p class="seo-help">'+seoText("This is an internal weighted score, not a Google ranking score. Unknown checks earn no points; field CWV uses fresh URL-specific CrUX device data only. Advisory checks are excluded from the score. A finished crawl is not necessarily a complete measurement.","Ez belső súlyozott pontszám, nem Google-rangsorolási pont. A nem igazolt ellenőrzések nem kapnak pontot; a terepi CWV kizárólag friss, URL- és eszközspecifikus CrUX-adatból számítódik. A tájékoztató ellenőrzések nem számítanak bele. A befejezett feltérképezés nem feltétlenül teljes mérés.")+'</p><div class="seo-audit-categories">'+Object.entries(s.groups).map(([name,g])=>'<div class="seo-audit-category"><div><strong>'+seoAuditStatus(name)+'</strong><span>'+seoMeasureNumber(g.points,2)+' / '+g.weight+'</span></div><div class="seo-audit-progress"><span style="width:'+Math.min(100,g.points/g.weight*100)+'%"></span></div><small>'+seoText("Coverage: ","Lefedettség: ")+seoMeasureNumber(g.coverage,2)+'%</small></div>').join("")+'</div>';
 if(site){
  out+='<details><summary>'+seoText("Site diagnostics","Webhelydiagnosztika")+'</summary>'+seoMeasurementTable([tr("Check","Ellenőrzés"),tr("Observed","Megfigyelt")],[["Health HTTP",site.health?.status??site.health?.error],["Indexing configuration",site.health?.indexing],["ERP API",site.health?.erp_api],["robots.txt",site.robots?.status??site.robots?.error],["Sitemap HTTP",site.sitemap?.status??site.sitemap?.error],["Sitemap URLs",site.sitemap?.urls?.length],["Sitemap documents",site.sitemap?.documents],["Requests",s.requests]])+'</details>';
 }
 return out;
}
function seoAuditOptions(items,selected){return items.map(([value,label])=>'<option value="'+esc(value)+'"'+(selected===value?' selected':'')+'>'+label+'</option>').join("");}
function seoAuditFilterMarkup(){
 const s=seoAuditState;
 return '<section class="seo-section"><h2>'+seoText("Findings and verification","Hibák és újraellenőrzés")+'</h2><div class="seo-actions">'+[["issues","Active issue registry","Aktív hibanyilvántartás"],["checks","Audit checks","Auditellenőrzések"],["pages","URL inventory","URL-jegyzék"]].map(([value,en,hu])=>'<button type="button" class="secondary-button" data-audit-view="'+value+'"'+(s.view===value?' aria-pressed="true"':' aria-pressed="false"')+'>'+seoText(en,hu)+'</button>').join("")+'</div><form id="seoAuditFilters" class="seo-kw-filters">'+
 (s.view==="issues"?'<label class="field"><span>'+seoText("Issue state","Hibaállapot")+'</span><select name="issue_state">'+seoAuditOptions([["ACTIVE",seoText("Unresolved","Nem megoldott")],["ALL",seoText("All","Összes")],...["OPEN","IN_PROGRESS","VERIFICATION","RESOLVED"].map(v=>[v,seoAuditStatus(v)])],s.issueState)+'</select></label>':s.view==="checks"?'<label class="field"><span>'+seoText("Outcome","Eredmény")+'</span><select name="outcome">'+seoAuditOptions([["",seoText("All","Összes")],...["FAIL","UNKNOWN","PASS","NA"].map(v=>[v,seoAuditStatus(v)])],s.outcome)+'</select></label>':"")+
 (s.view!=="pages"?'<label class="field"><span>'+seoText("Severity","Súlyosság")+'</span><select name="severity">'+seoAuditOptions([["",seoText("All","Összes")],...["CRITICAL","HIGH","MEDIUM","LOW","INFO"].map(v=>[v,seoAuditStatus(v)])],s.severity)+'</select></label><label class="field"><span>URL</span><input name="q" maxlength="200" value="'+esc(s.query)+'"></label>':"")+
 '<button type="submit" class="secondary-button">'+seoText("Filter / refresh","Szűrés / frissítés")+'</button></form><p id="seoAuditListCount" class="seo-help"></p><div id="seoAuditRows"></div><div class="seo-actions"><button type="button" class="secondary-button" id="seoAuditPrev">'+seoText("Previous","Előző")+'</button><button type="button" class="secondary-button" id="seoAuditNext">'+seoText("Next","Következő")+'</button></div><div id="seoAuditIssueDetail"></div></section>';
}
function seoAuditEvidence(detail){return '<details><summary>'+seoText("Evidence","Bizonyíték")+'</summary><pre class="seo-audit-evidence">'+esc(JSON.stringify(detail||{},null,2))+'</pre></details>';}
async function seoRenderAudit(host,valid){
 const [overview,history]=await Promise.all([api("/api/seo/audits",{memoryCacheMs:0}),api("/api/seo/audits/history",{memoryCacheMs:0})]);if(!valid())return;
 const s=seoAuditState;
 let runId=s.runId||overview.active?.id||overview.last_measurement?.id||overview.latest_attempt?.id||null;
 let run=runId?await api("/api/seo/audits/history/"+encodeURIComponent(runId),{memoryCacheMs:0}):null;if(!valid())return;s.runId=runId;
 host.innerHTML='<section class="seo-section"><h2>'+seoText("Own website technical audit","Saját webhely technikai auditja")+'</h2><p class="seo-help">'+seoText("All published registry URLs plus bounded sitemap and internal discoveries. Public HTTPS only. No private ERP routes, JavaScript rendering or unauthorized external requests. A batch can be resumed from saved progress; closing this view stops requesting further batches. Scheduled audits run independently when the server scheduler is enabled.","Minden publikált nyilvántartott URL, valamint korlátozott sitemap- és belső feltárás. Csak nyilvános HTTPS. Nincs privát ERP-útvonal, JavaScript-renderelés vagy engedély nélküli külső kérés. A köteg mentett állapotból folytatható; a nézet bezárása leállítja a további kötegkéréseket. Az időzített auditok az engedélyezett szerveroldali ütemezővel önállóan futnak.")+'</p><div class="seo-metrics">'+Object.entries(overview.active_issues).filter(([k])=>k!=="INFO").map(([k,v])=>seoMetric(seoAuditStatus(k),v,seoText("Unresolved","Nem megoldott"))).join("")+'</div>'+
 (overview.overdue?'<p class="seo-help">'+seoText("No completed audit in the last 48 hours.","Az elmúlt 48 órában nem fejeződött be audit.")+'</p>':"")+
 '<div id="seoAuditProgress">'+seoAuditProgressMarkup(overview.active)+'</div><label class="seo-checkbox"><input type="checkbox" id="seoAuditExternal"><span>'+seoText("Also check permitted external links to reviewed competitor domains (optional, max 50 targets; reviewed domains: ","Engedélyezett külső linkek ellenőrzése felülvizsgált versenytársdomaineken (opcionális, max. 50 cél; felülvizsgált domainek: ")+esc(overview.external_approved_domains)+')</span></label><div class="seo-actions"><button id="seoAuditStart" class="primary-button"'+(overview.active?' disabled':'')+'>'+seoText("Start audit","Audit indítása")+'</button><button id="seoAuditContinue" class="secondary-button"'+(!overview.active||overview.active.lease_active?' disabled':'')+'>'+seoText("Continue audit","Audit folytatása")+'</button><button id="seoAuditPause" class="secondary-button" disabled>'+seoText("Pause after batch","Szünet a köteg után")+'</button><button id="seoAuditCancel" class="secondary-button"'+(!overview.active||overview.active.lease_active?' disabled':'')+'>'+seoText("Cancel audit","Audit megszakítása")+'</button><button id="seoAuditRefresh" class="secondary-button">'+seoText("Refresh status","Állapot frissítése")+'</button></div><p id="seoAuditMessage" class="seo-message" role="status"></p></section>'+
 '<section class="seo-section"><h2>'+seoText("Saved audit history","Mentett auditelőzmények")+'</h2><label class="field"><span>'+seoText("Select run","Futtatás kiválasztása")+'</span><select id="seoAuditHistory"><option value="">'+seoText("Select","Válassz")+'</option>'+history.items.map(r=>'<option value="'+esc(r.id)+'"'+(r.id===runId?' selected':'')+'>'+seoAuditStatus(r.status)+' · '+esc(r.started_at)+'</option>').join("")+'</select></label><button class="secondary-button" id="seoAuditLoad">'+seoText("Load run","Futtatás betöltése")+'</button></section><section id="seoAuditSummary" class="seo-section">'+seoAuditRunSummary(run)+'</section><div id="seoAuditFindings">'+seoAuditFilterMarkup()+'</div>';
 let busy=false,pause=false,active=overview.active,listGeneration=0;
 const msg=$("#seoAuditMessage",host),start=$("#seoAuditStart",host),cont=$("#seoAuditContinue",host),stop=$("#seoAuditPause",host),cancel=$("#seoAuditCancel",host),refresh=$("#seoAuditRefresh",host);
 function controls(){start.disabled=busy||Boolean(active);cont.disabled=busy||!active||active.lease_active;cancel.disabled=busy||!active||active.lease_active;stop.disabled=!busy;refresh.disabled=busy;$("#seoAuditExternal",host).disabled=busy;}
 const isTerminal=r=>["COMPLETE","PARTIAL","ERROR","CANCELLED"].includes(r.status);
 async function process(initial){
  busy=true;pause=false;active=initial;controls();msg.textContent=tr("Running bounded audit batches…","Korlátozott auditkötegek futnak…");
  try{
   let current=initial;
   while(valid()&&!pause&&!isTerminal(current)){
    current=await api("/api/seo/audits/"+encodeURIComponent(current.id)+"/step",{method:"POST",body:"{}"});
    if(!valid())return;
    run=current;s.runId=current.id;active=isTerminal(current)?null:current;
    $("#seoAuditProgress",host).innerHTML=seoAuditProgressMarkup(current);
    $("#seoAuditSummary",host).innerHTML=seoAuditRunSummary(current);
   }
   if(valid()){busy=false;await seoRenderAudit(host,valid);}
  }catch(e){if(valid()){msg.textContent=seoAuditError(e);msg.classList.add("seo-error");}}
  finally{busy=false;if(valid()&&start.isConnected)controls();}
 }
 start.addEventListener("click",async()=>{
  if(busy||active||!window.confirm(tr("Start a read-only audit of the published website?","Elindítod a publikált webhely olvasási auditját?")))return;
  busy=true;controls();try{
   const external_links=$("#seoAuditExternal",host).checked;
   const fresh=await api("/api/seo/audits/run",{method:"POST",body:JSON.stringify({confirm:true,external_links})});
   if(valid()){active=fresh;s.runId=fresh.id;await process(fresh);}
  }catch(e){if(valid()){msg.textContent=seoAuditError(e);msg.classList.add("seo-error");}}finally{busy=false;if(valid()&&start.isConnected)controls();}
 });
 cont.addEventListener("click",()=>{if(!busy&&active)void process(active);});
 stop.addEventListener("click",()=>{pause=true;stop.disabled=true;msg.textContent=tr("Pausing after the current batch.","Szüneteltetés az aktuális köteg után.");});
 cancel.addEventListener("click",async()=>{if(busy||!active||!window.confirm(tr("Cancel this unfinished audit?","Megszakítod a befejezetlen auditot?")))return;busy=true;controls();try{await api("/api/seo/audits/"+encodeURIComponent(active.id)+"/cancel",{method:"POST",body:"{}"});if(valid())await seoRenderAudit(host,valid);}catch(e){if(valid())msg.textContent=seoAuditError(e);}finally{busy=false;if(valid()&&start.isConnected)controls();}});
 refresh.addEventListener("click",()=>void seoRenderAudit(host,valid));
 $("#seoAuditLoad",host).addEventListener("click",async()=>{const value=$("#seoAuditHistory",host).value;if(!value||busy)return;try{const selected=await api("/api/seo/audits/history/"+encodeURIComponent(value),{memoryCacheMs:0});if(valid()){run=selected;s.runId=selected.id;s.offset=0;$("#seoAuditSummary",host).innerHTML=seoAuditRunSummary(run);await loadRows();}}catch(e){if(valid())msg.textContent=seoAuditError(e);}});
 const findings=$("#seoAuditFindings",host);
 async function loadIssue(issueId){
  const detail=$("#seoAuditIssueDetail",findings);detail.innerHTML=loading();
  try{
   const issue=await api("/api/seo/issues/"+encodeURIComponent(issueId),{memoryCacheMs:0});if(!valid()||!detail.isConnected)return;
   detail.innerHTML='<div class="seo-audit-issue"><h3>'+seoAuditLabel(issue.code)+'</h3><p>'+esc(issue.subject)+'</p><p>'+seoAuditStatus(issue.severity)+' · '+seoAuditStatus(issue.state)+' · '+seoText("Occurrences: ","Előfordulások: ")+issue.occurrence_count+'</p>'+seoAuditEvidence(issue.detail)+
    (issue.state==="RESOLVED"?'<p class="seo-help">'+seoText("Resolved by a successful audit: ","Sikeres audit igazolta a megoldást: ")+seoDate(issue.resolved_at)+'</p>':'<form id="seoAuditIssueForm"><label class="field"><span>'+seoText("Workflow state","Munkafolyamat-állapot")+'</span><select name="state">'+seoAuditOptions(["OPEN","IN_PROGRESS","VERIFICATION"].map(v=>[v,seoAuditStatus(v)]),issue.state)+'</select></label><label class="field"><span>'+seoText("Note","Megjegyzés")+'</span><textarea name="note" maxlength="500" rows="2">'+esc(issue.note)+'</textarea></label><button class="primary-button" type="submit">'+seoText("Save workflow","Munkafolyamat mentése")+'</button><p class="seo-help">'+seoText("Only a new PASS for the same rule and URL resolves an issue.","Csak az azonos szabályra és URL-re vonatkozó új PASS zárja le a hibát.")+'</p><p id="seoAuditIssueMessage" role="status"></p></form>')+
    '<h4>'+seoText("Issue history","Hibaelőzmények")+'</h4>'+seoMeasurementTable([tr("Event","Esemény"),tr("State","Állapot"),tr("Time","Időpont"),tr("Note","Megjegyzés")],issue.events.map(e=>[e.event,tr(e.to_state,e.to_state),e.created_at,e.note]))+'</div>';
   const form=$("#seoAuditIssueForm",detail);
   form?.addEventListener("submit",async e=>{e.preventDefault();const values=Object.fromEntries(new FormData(form)),button=form.querySelector("button");button.disabled=true;try{await api("/api/seo/issues/"+encodeURIComponent(issueId),{method:"PATCH",body:JSON.stringify({...values,revision:issue.revision})});if(valid()){await loadRows();await loadIssue(issueId);}}catch(e){if(valid())$("#seoAuditIssueMessage",detail).textContent=seoAuditError(e);}finally{button.disabled=false;}});
  }catch(e){if(valid())detail.innerHTML='<p class="seo-error">'+esc(seoAuditError(e))+'</p>';}
 }
 function bindFilters(){
  findings.innerHTML=seoAuditFilterMarkup();const form=$("#seoAuditFilters",findings);
  form.addEventListener("submit",e=>{e.preventDefault();const v=Object.fromEntries(new FormData(form));if(v.issue_state!==undefined)s.issueState=v.issue_state;if(v.outcome!==undefined)s.outcome=v.outcome;if(v.severity!==undefined)s.severity=v.severity;if(v.q!==undefined)s.query=v.q;s.offset=0;void loadRows();});
  findings.querySelectorAll("[data-audit-view]").forEach(b=>b.addEventListener("click",()=>{s.view=b.dataset.auditView;s.offset=0;bindFilters();void loadRows();}));
  $("#seoAuditPrev",findings).addEventListener("click",()=>{s.offset=Math.max(0,s.offset-25);void loadRows();});
  $("#seoAuditNext",findings).addEventListener("click",()=>{s.offset+=25;void loadRows();});
 }
 async function loadRows(){
  const target=$("#seoAuditRows",findings),count=$("#seoAuditListCount",findings),seq=++listGeneration;
  target.innerHTML=loading();$("#seoAuditIssueDetail",findings).innerHTML="";
  const filters={offset:s.offset,limit:25};
  if(s.view!=="pages"){if(s.severity)filters.severity=s.severity;if(s.query)filters.q=s.query;}
  let endpoint;
  if(s.view==="issues"){endpoint="/api/seo/issues";filters.state=s.issueState;}
  else if(run){endpoint="/api/seo/audits/history/"+encodeURIComponent(run.id)+(s.view==="checks"?"/results":"/pages");if(s.view==="checks"&&s.outcome)filters.outcome=s.outcome;}
  if(!endpoint){target.innerHTML='<p class="seo-help">'+seoText("Choose a saved audit.","Válassz mentett auditot.")+'</p>';return;}
  try{
   const result=await api(endpoint+"?"+new URLSearchParams(filters),{memoryCacheMs:0});if(!valid()||seq!==listGeneration||!target.isConnected)return;
   count.textContent=tr("Records: ","Rekordok: ")+result.total+" · "+tr("Offset: ","Kezdet: ")+result.offset;
   $("#seoAuditPrev",findings).disabled=s.offset===0;$("#seoAuditNext",findings).disabled=s.offset+25>=result.total;
   if(s.view==="issues"){
    target.innerHTML=result.items.length?'<div class="seo-audit-list">'+result.items.map(i=>'<article class="seo-audit-row"><div><strong>'+seoAuditLabel(i.code)+'</strong><small>'+esc(i.subject)+'</small><small>'+seoAuditStatus(i.severity)+' · '+seoAuditStatus(i.state)+' · '+seoDate(i.last_seen_at)+'</small></div><button class="secondary-button" type="button" data-audit-issue="'+esc(i.id)+'">'+seoText("Details","Részletek")+'</button></article>').join("")+'</div>':'<p class="seo-help">'+seoText("No matching recorded issues. This does not prove a clean audit.","Nincs megfelelő rögzített hiba. Ez nem igazolja a hibamentes auditot.")+'</p>';
    target.querySelectorAll("[data-audit-issue]").forEach(b=>b.addEventListener("click",()=>void loadIssue(b.dataset.auditIssue)));
   }else if(s.view==="checks"){
    target.innerHTML=result.items.length?'<div class="seo-audit-list">'+result.items.map(r=>'<article class="seo-audit-row"><div><strong>'+seoAuditLabel(r.code)+'</strong><small>'+esc(r.subject)+'</small><small>'+seoAuditStatus(r.severity)+' · '+seoAuditStatus(r.outcome)+(r.scored?"":" · "+seoText("Advisory","Tájékoztató"))+'</small>'+seoAuditEvidence(r.detail)+'</div></article>').join("")+'</div>':'<p class="seo-help">'+seoText("No matching checks.","Nincs megfelelő ellenőrzés.")+'</p>';
   }else{
    target.innerHTML=seoMeasurementTable(["URL",tr("Scope","Kör"),tr("Status","Állapot"),"HTTP",tr("Error","Hiba"),"Canonical"],result.items.map(p=>[p.url,p.kind,p.status,p.observation?.status,p.observation?.error,p.observation?.canonical]));
   }
  }catch(e){if(valid()&&seq===listGeneration)target.innerHTML='<p class="seo-error">'+esc(seoAuditError(e))+'</p>';}
 }
 bindFilters();controls();await loadRows();
}
