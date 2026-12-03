"use strict";

const seoRuntimeState={source:"CRUX",scope:"ORIGIN",device:"MOBILE",target:"",alertState:"ACTIVE",severity:"",offset:0};
function seoRuntimeReset(){Object.assign(seoRuntimeState,{source:"CRUX",scope:"ORIGIN",device:"MOBILE",target:"",alertState:"ACTIVE",severity:"",offset:0});}
function seoRuntimeStatus(value){
 const labels={SUCCESS:["Successful","Sikeres"],PARTIAL:["Partial / limited data","Részleges / korlátozott adat"],CONTINUE:["Continuation queued","Folytatás ütemezve"],SKIPPED:["Skipped by policy","Szabály alapján kihagyva"],BLOCKED:["External configuration required","Külső konfiguráció szükséges"],ERROR:["Error","Hiba"],INTERRUPTED:["Interrupted","Megszakadt"],RUNNING:["Running","Folyamatban"],DISABLED:["Disabled","Kikapcsolva"],READY:["Configured","Beállítva"],NOT_OBSERVED:["No recent heartbeat","Nincs friss életjel"],SUSPENDED:["Service suspended","Szolgáltatás felfüggesztve"],NO_DATA:["Provider has no data","A szolgáltatónál nincs adat"],BLOCKED_EXTERNAL_CONFIGURATION:["External configuration required","Külső konfiguráció szükséges"],NOT_MEASURED:["Not measured","Nincs mérési adat"],GOOD:["Good","Jó"],NEEDS_IMPROVEMENT:["Needs improvement","Javítandó"],POOR:["Poor","Rossz"],UNKNOWN:["Unknown","Ismeretlen"],PASS:["Passed","Megfelelt"],FAIL:["Failed","Nem felelt meg"],ACTIVE:["Active","Aktív"],RESOLVED:["Verified resolved","Igazoltan megoldva"]};
 return labels[value]?seoText(...labels[value]):esc(value||"—");
}
const seoRuntimeJobs={HEALTH:["Availability and indexing","Elérhetőség és indexelés"],SITEMAP:["Sitemap verification","Sitemap ellenőrzés"],AUDIT:["Full technical audit","Teljes technikai audit"],GSC:["Search Console sync","Search Console szinkron"],GA4:["GA4 organic search sync","GA4 organikus szinkron"],CLARITY:["Clarity sync","Clarity szinkron"],GSC_SITEMAPS:["Search Console sitemaps","Search Console sitemapok"],GSC_INSPECT:["Google URL inspection rotation","Google URL-ellenőrzés rotáció"],FIELD_PERFORMANCE:["CrUX field measurement rotation","CrUX terepi mérés rotáció"],LAB_PERFORMANCE:["Lighthouse lab rotation","Lighthouse labormérés rotáció"],COMPETITORS:["Reviewed competitor rotation","Jóváhagyott versenytársak rotációja"],KEYWORD_VOLUME:["Previously linked keyword volume refresh","Korábban kapcsolt kulcsszóvolumen frissítése"],ALERT_RECONCILE:["Audit alerts and freshness","Audithibák és frissesség"],REPORT_WEEKLY:["Weekly management report","Heti vezetői riport"],REPORT_MONTHLY:["Monthly management report","Havi vezetői riport"]};
const seoRuntimeJobLabel=key=>seoRuntimeJobs[key]?seoText(...seoRuntimeJobs[key]):esc(key);
const seoRuntimeInterval=n=>n%86400===0?(n/86400)+seoText(" day"," nap"):n%3600===0?(n/3600)+seoText(" h"," óra"):(n/60)+seoText(" min"," perc");
const seoRuntimeSuper=()=>state.user?.role==="SUPERADMIN"||Number(state.user?.is_superadmin||0)===1;
function seoRuntimeMetric(v,suffix=""){return v===null||v===undefined?"—":seoMeasureNumber(v,2)+suffix;}
function seoPerformanceMarkup(r){
 if(!r)return '<p class="seo-help">'+seoText("No saved measurement for this exact scope and device.","Ehhez a pontos hatókörhöz és eszközhöz nincs mentett mérés.")+'</p>';
 const m=r.result,stale=m?.period_end&&Date.now()-Date.parse(m.period_end)>7*86400000;
 let out='<p class="seo-help">'+seoRuntimeStatus(r.status)+' · '+seoDate(r.finished_at||r.started_at)+' · '+esc(r.device)+' · '+esc(r.target)+'</p>';
 if(r.error_code)out+='<p class="seo-error">'+esc(r.error_code)+'</p>';
 if(!m)return out;
 if(r.source==="CRUX"){
  out+='<p class="seo-help">'+seoText("Chrome UX Report: rolling 28-day field observations, p75. ","Chrome UX Report: gördülő 28 napos terepi megfigyelés, p75. ")+esc(m.period_start)+" – "+esc(m.period_end)+'</p>';
  if(stale)out+='<p class="seo-error">'+seoText("Historical / stale field period; not used as current audit evidence.","Történeti / elavult terepi időszak; nem használható aktuális auditbizonyítékként.")+'</p>';
  out+='<div class="seo-metrics">'+[seoMetric("LCP",seoRuntimeMetric(m.metrics.lcp_ms," ms"),seoRuntimeStatus(m.ratings.lcp_ms)),seoMetric("INP",seoRuntimeMetric(m.metrics.inp_ms," ms"),seoRuntimeStatus(m.ratings.inp_ms)),seoMetric("CLS",seoRuntimeMetric(m.metrics.cls),seoRuntimeStatus(m.ratings.cls)),seoMetric("FCP",seoRuntimeMetric(m.metrics.fcp_ms," ms")),seoMetric("TTFB",seoRuntimeMetric(m.metrics.ttfb_ms," ms")),seoMetric(seoText("CWV verdict","CWV-minősítés"),stale?seoText("Historical","Történeti"):seoRuntimeStatus(m.verdict))].join("")+'</div>';
 }else{
  out+='<p class="seo-help">'+seoText("Lighthouse single simulated lab run; not actual field INP or a field CWV verdict. ","Lighthouse egyszeri szimulált labormérés; nem tényleges terepi INP vagy CWV-minősítés. ")+"v"+esc(m.lighthouse_version)+'</p><div class="seo-metrics">'+[seoMetric(seoText("Performance score / 100","Teljesítménypont / 100"),m.score),seoMetric("LCP",seoRuntimeMetric(m.metrics.lcp_ms," ms")),seoMetric("CLS",seoRuntimeMetric(m.metrics.cls)),seoMetric("TBT",seoRuntimeMetric(m.metrics.tbt_ms," ms")),seoMetric("FCP",seoRuntimeMetric(m.metrics.fcp_ms," ms")),seoMetric("Speed Index",seoRuntimeMetric(m.metrics.speed_index_ms," ms"))].join("")+'</div>';
  if(m.opportunities?.length)out+='<h3>'+seoText("Estimated lab optimization opportunities","Becsült laboroptimalizálási lehetőségek")+'</h3>'+seoMeasurementTable([tr("Opportunity","Lehetőség"),tr("Estimated ms","Becsült ms")],m.opportunities.map(x=>[x.title,x.estimated_savings_ms]));
 }
 return out;
}
async function seoRenderPerformance(host,valid){
 const data=await api("/api/seo/performance",{memoryCacheMs:0});if(!valid())return;
 const s=seoRuntimeState,targets=data.targets,cfg=data.configuration;
 if(!targets.some(t=>t.url===s.target))s.target=targets[0]?.url||"";
 if(s.source==="LIGHTHOUSE")s.scope="URL";
 const configLabel=x=>seoRuntimeStatus(!x.enabled?"DISABLED":!x.configured?"BLOCKED_EXTERNAL_CONFIGURATION":"READY");
 host.innerHTML='<section class="seo-section"><h2>'+seoText("Field and lab performance","Terepi és laborteljesítmény")+'</h2><p class="seo-help">'+seoText("CrUX and Lighthouse are separate sources. Origin-wide data never substitutes for page-specific measurements. Only configured, explicitly enabled APIs are called; no billing or API activation from this screen.","A CrUX és a Lighthouse külön forrás. A teljes domain adata nem helyettesíti az oldal-specifikus mérést. Csak beállított, kifejezetten engedélyezett API hívható; innen nem aktiválható számlázás vagy API.")+'</p><div class="seo-metrics">'+seoMetric("CrUX",configLabel(cfg.crux))+seoMetric("PageSpeed Insights",configLabel(cfg.lighthouse))+'</div><h3>'+seoText("Field CWV good thresholds (p75)","Terepi CWV jó küszöbértékek (p75)")+'</h3>'+seoMeasurementTable(["LCP","INP","CLS"],[["≤ 2500 ms","≤ 200 ms","≤ 0.1"]])+'</section>'+
 '<section class="seo-section"><h2>'+seoText("Exact measurement scope","Pontos mérési hatókör")+'</h2><form id="seoPerfForm"><div class="seo-kw-edit-grid"><label class="field"><span>'+seoText("Source","Forrás")+'</span><select name="source">'+seoAuditOptions([["CRUX","CrUX · Field"],["LIGHTHOUSE","PageSpeed · Lighthouse"]],s.source)+'</select></label><label class="field"><span>'+seoText("Scope","Hatókör")+'</span><select name="scope">'+seoAuditOptions([["ORIGIN",seoText("Origin","Teljes domain")],["URL",seoText("Exact published URL","Pontos publikált URL")]],s.scope)+'</select></label><label class="field"><span>'+seoText("Device","Eszköz")+'</span><select name="device">'+seoAuditOptions([["MOBILE",seoText("Mobile","Mobil")],["DESKTOP",seoText("Desktop","Asztali")]],s.device)+'</select></label><label class="field"><span>URL</span><select name="target">'+targets.map(t=>'<option value="'+esc(t.url)+'"'+(t.url===s.target?' selected':'')+'>'+esc(t.language.toUpperCase()+" · "+t.url)+'</option>').join("")+'</select></label></div><div class="seo-actions"><button type="button" class="secondary-button" id="seoPerfLoad">'+seoText("Load saved data","Mentett adatok betöltése")+'</button><button type="submit" class="primary-button" id="seoPerfRun">'+seoText("Run measurement","Mérés indítása")+'</button></div><p class="seo-message" id="seoPerfMessage" role="status"></p></form><div id="seoPerfLatest"></div></section><section class="seo-section"><h2>'+seoText("Historical observations","Történeti megfigyelések")+'</h2><div id="seoPerfHistory"></div></section>';
 const f=$("#seoPerfForm",host),message=$("#seoPerfMessage",host),run=$("#seoPerfRun",host),latest=$("#seoPerfLatest",host),history=$("#seoPerfHistory",host);
 let busy=false,seq=0;
 function sync(){
  s.source=f.elements.source.value;if(s.source==="LIGHTHOUSE")f.elements.scope.value="URL";
  s.scope=f.elements.scope.value;s.device=f.elements.device.value;s.target=f.elements.target.value;
  f.elements.scope.disabled=busy||s.source==="LIGHTHOUSE";f.elements.target.disabled=busy||s.scope==="ORIGIN";
  f.elements.source.disabled=busy;f.elements.device.disabled=busy;
  run.disabled=busy||!(s.source==="CRUX"?cfg.crux.enabled&&cfg.crux.configured:cfg.lighthouse.enabled&&cfg.lighthouse.configured)||s.scope==="URL"&&!s.target;
  $("#seoPerfLoad",host).disabled=busy||s.scope==="URL"&&!s.target;
 }
 const input=()=>({source:s.source,scope:s.scope,device:s.device,...(s.scope==="URL"?{target:s.target}:{})});
 async function load(){
  const n=++seq,params=input();latest.innerHTML=loading();history.innerHTML="";
  try{const rows=await api("/api/seo/performance/history?"+new URLSearchParams(params),{memoryCacheMs:0});if(!valid()||seq!==n)return;
   latest.innerHTML=seoPerformanceMarkup(rows.items[0]);history.innerHTML=seoMeasurementTable([tr("Observed","Megfigyelve"),tr("Status","Állapot"),"LCP ms",params.source==="CRUX"?"INP ms":"TBT ms","CLS",params.source==="CRUX"?tr("Period end","Időszak vége"):tr("Score","Pontszám")],rows.items.map(r=>[r.finished_at||r.started_at,tr(r.status,r.status),r.result?.metrics?.lcp_ms,r.result?.metrics?.[params.source==="CRUX"?"inp_ms":"tbt_ms"],r.result?.metrics?.cls,params.source==="CRUX"?r.result?.period_end:r.result?.score]));
  }catch(e){if(valid()&&seq===n)latest.innerHTML='<p class="seo-error">'+esc(seoErrorText(e))+'</p>';}
 }
 f.addEventListener("change",()=>{sync();void load();});
 $("#seoPerfLoad",host).addEventListener("click",()=>void load());
 f.addEventListener("submit",async e=>{e.preventDefault();if(busy||run.disabled||!window.confirm(tr("Request this public performance measurement?","Lekéred ezt a nyilvános teljesítménymérést?")))return;
  busy=true;sync();message.textContent=tr("Measurement requested…","Mérés lekérve…");
  try{const result=await api("/api/seo/performance/measure",{method:"POST",body:JSON.stringify({...input(),confirm:true})});if(valid()){message.textContent=result.error_code||tr("Measurement recorded.","Mérés rögzítve.");await load();}}
  catch(e){if(valid())message.textContent=seoErrorText(e);}finally{busy=false;if(valid())sync();}
 });
 sync();await load();
}
async function seoRenderAlerts(host,valid){
 const [scheduler,jobHistory]=await Promise.all([api("/api/seo/scheduler",{memoryCacheMs:0}),api("/api/seo/scheduler/history?limit=30",{memoryCacheMs:0})]);if(!valid())return;
 const s=seoRuntimeState,superadmin=seoRuntimeSuper();
 host.innerHTML='<section class="seo-section"><h2>'+seoText("Server-side scheduler","Szerveroldali ütemező")+'</h2><div class="seo-metrics">'+[seoMetric(seoText("Runtime","Futtatókörnyezet"),seoRuntimeStatus(scheduler.status)),seoMetric(seoText("Last heartbeat","Utolsó életjel"),seoDate(scheduler.heartbeat_at)),seoMetric(seoText("Enabled jobs","Engedélyezett feladatok"),scheduler.jobs.filter(j=>j.enabled).length)].join("")+'</div><p class="seo-help">'+seoText("Schedule persists in SQLite; execution requires a running ERP server with SEO_SCHEDULER_ENABLED=true. Sleeping/offline hosting cannot guarantee cadence. Missing provider configuration is shown as blocked or skipped; no synthetic measurements. Third-party crawling and linked keyword refresh are opt-in. Only Superadmin can configure or queue jobs.","Az ütemezés SQLite-ban tartós; a végrehajtáshoz futó ERP-szerver és SEO_SCHEDULER_ENABLED=true szükséges. Alvó/offline tárhely nem garantálja az időzítést. Hiányzó szolgáltatói konfiguráció blokkolt vagy kihagyott állapotot ad; nincs szintetikus mérés. A harmadik fél feltérképezése és kapcsolt kulcsszófrissítés külön engedélyezendő. Csak Superadmin állíthatja és ütemezheti a feladatokat.")+'</p><div class="seo-actions"><button class="secondary-button" id="seoSchedulerRefresh">'+seoText("Refresh status","Állapot frissítése")+'</button></div><div class="seo-runtime-jobs">'+scheduler.jobs.map(j=>'<article class="seo-runtime-job"><div><strong>'+seoRuntimeJobLabel(j.job_key)+'</strong><small>'+seoText("Cadence: ","Ütemezés: ")+seoRuntimeInterval(j.interval_seconds)+' · '+seoRuntimeStatus(j.enabled?"READY":"DISABLED")+'</small><small>'+seoText("Next due: ","Következő esedékesség: ")+seoDate(j.next_run_at)+'</small><small>'+seoText("Last result: ","Utolsó eredmény: ")+seoRuntimeStatus(j.last_status||"NOT_MEASURED")+' · '+seoDate(j.last_finished_at)+'</small>'+(j.last_error?'<small class="seo-error">'+esc(j.last_error)+'</small>':"")+'</div>'+(superadmin?'<div class="seo-actions"><button type="button" class="secondary-button" data-job-toggle="'+esc(j.job_key)+'"'+(j.lease_active?' disabled':'')+'>'+seoText(j.enabled?"Disable":"Enable",j.enabled?"Kikapcsolás":"Engedélyezés")+'</button><button type="button" class="secondary-button" data-job-queue="'+esc(j.job_key)+'"'+(!j.enabled||j.lease_active||!scheduler.runtime_enabled||scheduler.suspended?' disabled':'')+'>'+seoText("Queue now","Ütemezés most")+'</button></div>':"")+'</article>').join("")+'</div><p id="seoJobMessage" class="seo-message" role="status"></p><details><summary>'+seoText("Recent job executions","Legutóbbi feladatfuttatások")+'</summary>'+seoMeasurementTable([tr("Job","Feladat"),tr("Status","Állapot"),tr("Started","Kezdés"),tr("Error","Hiba")],jobHistory.items.map(r=>[r.job_key,r.status,r.started_at,r.error_code]))+'</details></section>'+
 '<section class="seo-section"><h2>'+seoText("SEO alerts","SEO-hibajelzések")+'</h2><p class="seo-help">'+seoText("Critical/high findings create deduplicated administrator-only ERP notifications by rule and source. Each URL keeps its own history; unknown data does not close an incident.","A kritikus/magas megállapítások szabályonként és forrásonként deduplikált, csak adminisztrátori ERP-értesítést hoznak létre. Minden URL saját előzményeket kap; az ismeretlen adat nem zárja le a hibát.")+'</p><form id="seoAlertFilter" class="seo-kw-filters"><label class="field"><span>'+seoText("State","Állapot")+'</span><select name="state">'+seoAuditOptions([["ACTIVE",seoRuntimeStatus("ACTIVE")],["RESOLVED",seoRuntimeStatus("RESOLVED")],["ALL",seoText("All","Összes")]],s.alertState)+'</select></label><label class="field"><span>'+seoText("Severity","Súlyosság")+'</span><select name="severity">'+seoAuditOptions([["",seoText("All","Összes")],...["CRITICAL","HIGH","MEDIUM","LOW","INFO"].map(v=>[v,seoAuditStatus(v)])],s.severity)+'</select></label><button type="submit" class="secondary-button">'+seoText("Filter / refresh","Szűrés / frissítés")+'</button></form><p id="seoAlertCount" class="seo-help"></p><div id="seoAlertRows"></div><div class="seo-actions"><button class="secondary-button" id="seoAlertPrev">'+seoText("Previous","Előző")+'</button><button class="secondary-button" id="seoAlertNext">'+seoText("Next","Következő")+'</button></div><div id="seoAlertDetail"></div></section>';
 let busy=false,seq=0;
 $("#seoSchedulerRefresh",host).addEventListener("click",()=>void seoRenderAlerts(host,valid));
 async function change(key,queue){
  if(busy)return;const job=scheduler.jobs.find(j=>j.job_key===key);if(!job)return;
  if(!window.confirm(tr(queue?"Queue this job for the running scheduler?":job.enabled?"Disable this scheduled job?":"Enable this scheduled job?",queue?"Ütemezed ezt a feladatot a futó szerverhez?":job.enabled?"Kikapcsolod ezt az ütemezett feladatot?":"Engedélyezed ezt az ütemezett feladatot?")))return;
  busy=true;
  const message=$("#seoJobMessage",host),controls=[...host.querySelectorAll("[data-job-toggle],[data-job-queue]")].filter(x=>!x.disabled);controls.forEach(x=>x.disabled=true);
  try{await api("/api/seo/scheduler/jobs/"+encodeURIComponent(key)+(queue?"/queue":""),{method:queue?"POST":"PUT",body:JSON.stringify(queue?{confirm:true}:{revision:job.revision,enabled:!job.enabled})});if(valid())await seoRenderAlerts(host,valid);}
  catch(e){if(valid())message.textContent=seoErrorText(e);}finally{busy=false;if(valid())controls.forEach(x=>x.disabled=false);}
 }
 host.querySelectorAll("[data-job-toggle]").forEach(b=>b.addEventListener("click",()=>void change(b.dataset.jobToggle,false)));
 host.querySelectorAll("[data-job-queue]").forEach(b=>b.addEventListener("click",()=>void change(b.dataset.jobQueue,true)));
 const filter=$("#seoAlertFilter",host);
 filter.addEventListener("submit",e=>{e.preventDefault();s.alertState=filter.elements.state.value;s.severity=filter.elements.severity.value;s.offset=0;void load();});
 $("#seoAlertPrev",host).addEventListener("click",()=>{s.offset=Math.max(0,s.offset-25);void load();});
 $("#seoAlertNext",host).addEventListener("click",()=>{s.offset+=25;void load();});
 async function detail(alertId){
  const el=$("#seoAlertDetail",host);el.innerHTML=loading();try{const r=await api("/api/seo/alerts/"+encodeURIComponent(alertId),{memoryCacheMs:0});if(!valid()||!el.isConnected)return;
   el.innerHTML='<div class="seo-audit-issue"><h3>'+seoAuditLabel(r.code)+'</h3><p>'+esc(r.subject)+' · '+esc(r.source)+' · '+seoAuditStatus(r.severity)+' · '+seoRuntimeStatus(r.state)+'</p><p>'+seoText("First observed: ","Első megfigyelés: ")+seoDate(r.first_seen_at)+' · '+seoText("Occurrences: ","Előfordulások: ")+esc(r.occurrences)+'</p>'+seoAuditEvidence(r.evidence)+seoMeasurementTable([tr("Event","Esemény"),tr("Time","Időpont")],r.events.map(e=>[e.event,e.created_at]))+'</div>';
  }catch(e){if(valid())el.innerHTML='<p class="seo-error">'+esc(seoErrorText(e))+'</p>';}
 }
 async function load(){
  const n=++seq,el=$("#seoAlertRows",host);el.innerHTML=loading();$("#seoAlertDetail",host).innerHTML="";
  try{const r=await api("/api/seo/alerts?"+new URLSearchParams({state:s.alertState,severity:s.severity,offset:s.offset,limit:25}),{memoryCacheMs:0});if(!valid()||n!==seq)return;
   $("#seoAlertCount",host).textContent=tr("Records: ","Rekordok: ")+r.total;
   $("#seoAlertPrev",host).disabled=s.offset===0;$("#seoAlertNext",host).disabled=s.offset+25>=r.total;
   el.innerHTML=r.items.length?'<div class="seo-audit-list">'+r.items.map(a=>'<article class="seo-audit-row"><div><strong>'+seoAuditLabel(a.code)+'</strong><small>'+esc(a.subject)+'</small><small>'+esc(a.source)+' · '+seoAuditStatus(a.severity)+' · '+seoRuntimeStatus(a.state)+' · '+seoDate(a.last_seen_at)+'</small></div><button class="secondary-button" data-seo-alert="'+esc(a.id)+'">'+seoText("Details","Részletek")+'</button></article>').join("")+'</div>':'<p class="seo-help">'+seoText("No matching recorded alerts; no recent measurements does not mean healthy.","Nincs megfelelő rögzített hibajelzés; friss mérések hiánya nem igazolja az egészséges állapotot.")+'</p>';
   el.querySelectorAll("[data-seo-alert]").forEach(b=>b.addEventListener("click",()=>void detail(b.dataset.seoAlert)));
  }catch(e){if(valid()&&n===seq)el.innerHTML='<p class="seo-error">'+esc(seoErrorText(e))+'</p>';}
 }
 await load();
}
