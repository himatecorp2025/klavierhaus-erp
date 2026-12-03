"use strict";

const seoMeasurementState={provider:"SEARCH_CONSOLE",start:"",end:"",dimension:"date",country:"",device:"",query:"",page:"",days:3};
function seoMeasurementReset(){Object.assign(seoMeasurementState,{provider:"SEARCH_CONSOLE",start:"",end:"",dimension:"date",country:"",device:"",query:"",page:"",days:3});}
function seoProviderName(value){return ({SEARCH_CONSOLE:"Google Search Console",GA4:"Google Analytics 4",CLARITY:"Microsoft Clarity",GOOGLE_OAUTH:"Google OAuth"})[value]||value;}
function seoMeasureStatus(value){
 const labels={READY:["Ready; not measured","Készen áll; nincs mérés"],MEASURED:["Measured","Mérve"],NOT_MEASURED:["Not measured","Nincs mérési adat"],BLOCKED_EXTERNAL_CONFIGURATION:["External configuration required","Külső beállítás szükséges"],DISABLED:["Disabled","Kikapcsolva"],ERROR:["Sync failed","Szinkronhiba"]};
 return labels[value]?seoText(...labels[value]):seoStatus(value);
}
function seoMeasureNumber(value,digits=0){return value===null||value===undefined?"—":new Intl.NumberFormat(state.language==="hu"?"hu-HU":"en-US",{maximumFractionDigits:digits}).format(value);}
function seoMeasurePercent(value){return value===null||value===undefined?"—":seoMeasureNumber(value*100,2)+"%";}
function seoMeasureError(error){const labels={SEO_EXTERNAL_CONFIGURATION_REQUIRED:["Configure the provider and Google connection first.","Először állítsd be a szolgáltatót és a Google-kapcsolatot."],SEO_PROVIDER_DISABLED:["The integration is disabled.","Az integráció ki van kapcsolva."],SEO_INVALID_PERIOD:["Choose a valid date range (up to 366 days, within available history).","Érvényes dátumtartományt válassz (maximum 366 nap, az elérhető előzményeken belül)."],SEO_PROVIDER_FORBIDDEN:["The provider denied access. Check property permissions and OAuth scopes.","A szolgáltató megtagadta a hozzáférést. Ellenőrizd a tulajdonjogosultságot és az OAuth-hatóköröket."],SEO_PROVIDER_UNAUTHORIZED:["The provider rejected the credentials.","A szolgáltató elutasította a hitelesítést."],SEO_SYNC_COOLDOWN:["Wait at least 30 seconds between identical requests.","Azonos lekérdezések között legalább 30 másodperc szükséges."],SEO_LOCAL_QUOTA:["The local request budget was reached.","A helyi lekérdezési keret elfogyott."],SEO_PROVIDER_QUOTA:["Provider quota exceeded.","A szolgáltatói kvóta elfogyott."]};return labels[error?.message]?tr(...labels[error.message]):seoErrorText(error);}
function seoMeasurementTable(headers,rows){
 if(!rows.length)return '<p class="seo-help">'+seoText("No rows returned for this request.","Ehhez a lekérdezéshez nem érkezett adatsor.")+'</p>';
 const groups=[];for(let i=0;i<rows.length;i+=100)groups.push(rows.slice(i,i+100));
 const table=rows=>'<div class="seo-kw-table-wrap"><table class="seo-measure-table"><thead><tr>'+headers.map(h=>'<th scope="col">'+esc(h)+'</th>').join("")+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r.map(v=>'<td>'+esc(v??"—")+'</td>').join("")+'</tr>').join("")+'</tbody></table></div>';
 return table(groups[0])+groups.slice(1).map((part,i)=>'<details><summary>'+seoText("Rows ","Sorok ")+((i+1)*100+1)+'–'+Math.min((i+2)*100,rows.length)+'</summary>'+table(part)+'</details>').join("");
}
function seoReportMarkup(data){
 const m=data.measurement,r=m?.result;
 let out='<p class="seo-help">'+seoMeasureStatus(data.status)+' · '+esc(data.resource||"—")+' · '+seoDate(m?.observed_at)+'</p>';
 if(data.historical_only)out+='<p class="seo-error">'+seoText("Historical measurement only; latest sync or configuration is not valid.","Csak történeti mérés; az aktuális szinkron vagy konfiguráció nem érvényes.")+'</p>';
 if(data.last_attempt?.error_code)out+='<p class="seo-error">'+esc(data.last_attempt.error_code)+'</p>';
 if(!r)return out+'<p class="seo-help">'+seoText("No saved measurement. Run a real provider sync after configuration.","Nincs mentett mérés. A beállítás után futtass tényleges szolgáltatói szinkront.")+'</p>';
 if(data.provider==="SEARCH_CONSOLE"){
   const t=r.totals||{};
   out+='<div class="seo-metrics">'+[seoMetric(seoText("Clicks","Kattintások"),seoMeasureNumber(t.clicks)),seoMetric(seoText("Impressions","Megjelenések"),seoMeasureNumber(t.impressions)),seoMetric("CTR",seoMeasurePercent(t.ctr)),seoMetric(seoText("Average position","Átlagos pozíció"),seoMeasureNumber(t.average_position,2))].join("")+'</div><p class="seo-help">'+seoText("Finalized Google data, Pacific Time. Totals are a separate provider query; detailed rows are not exhaustive. Impressions are not market search volume.","Véglegesített Google-adatok, csendes-óceáni idő. Az összesítés külön szolgáltatói lekérdezés; a részletes sorok nem teljes körűek. A megjelenés nem piaci keresési volumen.")+'</p>';
   if(r.limit_reached)out+='<p class="seo-error">'+seoText("5,000-row local limit reached. Narrow filters.","Az 5000 soros helyi korlát elérve. Szűkítsd a szűrőket.")+'</p>';
   return out+seoMeasurementTable([data.request.dimension,tr("Clicks","Kattintások"),tr("Impressions","Megjelenések"),"CTR",tr("Position","Pozíció")],r.rows.map(row=>[row.key,seoMeasureNumber(row.clicks),seoMeasureNumber(row.impressions),seoMeasurePercent(row.ctr),seoMeasureNumber(row.average_position,2)]));
 }
 if(data.provider==="GA4"){
   const t=r.totals||{};
   out+='<div class="seo-metrics">'+[seoMetric(seoText("Organic sessions","Organikus munkamenetek"),seoMeasureNumber(t.sessions)),seoMetric(seoText("Users","Felhasználók"),seoMeasureNumber(t.totalUsers)),seoMetric(seoText("Engaged sessions","Aktív munkamenetek"),seoMeasureNumber(t.engagedSessions)),seoMetric(seoText("Engagement rate","Elköteleződési arány"),seoMeasurePercent(t.engagementRate))].join("")+'</div><p class="seo-help">'+seoText("Organic Search channel only; unique users are not summed across days. Timezone: ","Csak Organic Search csatorna; az egyedi felhasználók száma nem összegezhető napok szerint. Időzóna: ")+esc(r.timezone||"—")+'</p>';
   if(r.subject_to_thresholding||r.data_loss_from_other_row)out+='<p class="seo-error">'+seoText("Google reports thresholding or aggregated-row data loss.","A Google küszöbérték miatti korlátozást vagy összevont sorból eredő adatveszteséget jelez.")+'</p>';
   return out+seoMeasurementTable([tr("Date","Dátum"),tr("Sessions","Munkamenetek"),tr("Users","Felhasználók"),tr("Engaged","Aktív"),tr("Rate","Arány")],r.rows.map(row=>[row.date,seoMeasureNumber(row.sessions),seoMeasureNumber(row.totalUsers),seoMeasureNumber(row.engagedSessions),seoMeasurePercent(row.engagementRate)]));
 }
 return out+'<p class="seo-help">'+seoText("Rolling hours: ","Gördülő órák: ")+esc(r.window_hours)+'. '+seoText("Overlapping windows cannot be summed. Only aggregate numeric values are stored.","Az átfedő időablakok nem összegezhetők. Csak összesített numerikus értékeket tárolunk.")+'</p>'+r.metrics.map(metric=>'<details><summary>'+esc(metric.name)+'</summary>'+seoMeasurementTable([tr("Metric","Mutató"),tr("Value","Érték")],metric.values.flatMap((row,i)=>Object.entries(row).map(([k,v])=>[(i+1)+". "+k,seoMeasureNumber(v,3)])))+'</details>').join("");
}
function seoSearchForm(){
 const s=seoMeasurementState,clarity=s.provider==="CLARITY",gsc=s.provider==="SEARCH_CONSOLE";
 const field=(name,en,hu,control)=>seoKwField(name,seoText(en,hu),control);
 const option=(value,label,current)=>'<option value="'+esc(value)+'"'+(String(value)===String(current)?' selected':'')+'>'+esc(label)+'</option>';
 return '<section class="seo-section"><h2>'+seoText("Search and analytics performance","Keresési és analitikai teljesítmény")+'</h2><form id="seoMeasureForm" class="seo-kw-filters">'+
 field("provider","Provider","Szolgáltató",'<select name="provider">'+["SEARCH_CONSOLE","GA4","CLARITY"].map(p=>option(p,seoProviderName(p),s.provider)).join("")+'</select>')+
 (clarity?field("days","Rolling window (days)","Gördülő időablak (nap)",'<select name="days">'+[1,2,3].map(d=>option(d,d,s.days)).join("")+'</select>'):
 field("start","Start date","Kezdődátum",'<input type="date" name="start" value="'+esc(s.start)+'" required>')+field("end","End date","Záródátum",'<input type="date" name="end" value="'+esc(s.end)+'" required>')+
 (gsc?field("dimension","Breakdown","Bontás",'<select name="dimension">'+[["date","Date","Dátum"],["query","Query","Keresőkifejezés"],["page","Page","Oldal"],["country","Country","Ország"],["device","Device","Eszköz"]].map(([key,en,hu])=>option(key,tr(en,hu),s.dimension)).join("")+'</select>')+
 field("country","Country (3-letter code)","Ország (3 betűs kód)",'<input name="country" maxlength="3" value="'+esc(s.country)+'" placeholder="usa">')+
 field("device","Device","Eszköz",'<select name="device">'+option("",tr("All","Összes"),s.device)+["DESKTOP","MOBILE","TABLET"].map(d=>option(d,d,s.device)).join("")+'</select>')+
 field("query","Exact query","Pontos keresőkifejezés",'<input name="query" maxlength="200" value="'+esc(s.query)+'">')+field("page","Exact page URL","Pontos oldal URL",'<input name="page" maxlength="1000" type="url" value="'+esc(s.page)+'">'):""))+
 '<div class="seo-actions"><button type="submit" class="secondary-button">'+seoText("Load saved","Mentett adat betöltése")+'</button><button type="button" class="primary-button" id="seoMeasureSync">'+seoText("Sync from provider","Szinkron a szolgáltatótól")+'</button></div></form>'+(clarity?"":'<div class="seo-actions" id="seoMeasurePresets">'+[7,28,90,183,365].map(d=>'<button type="button" class="secondary-button" data-measure-days="'+d+'">'+d+' '+seoText("days","nap")+'</button>').join("")+'</div>')+'</section><section class="seo-section" id="seoMeasureResults" aria-live="polite">'+loading()+'</section>';
}
function seoMeasurementDates(days=28){const end=Date.now()-3*86400000;seoMeasurementState.end=new Date(end).toISOString().slice(0,10);seoMeasurementState.start=new Date(end-(days-1)*86400000).toISOString().slice(0,10);}
async function seoRenderSearch(host,valid){
 if(!seoMeasurementState.start)seoMeasurementDates();
 host.innerHTML=seoSearchForm();
 const form=$("#seoMeasureForm",host),results=$("#seoMeasureResults",host);let generation=0,busy=false;
 const readForm=()=>{Object.assign(seoMeasurementState,Object.fromEntries(new FormData(form)));const s=seoMeasurementState;return s.provider==="CLARITY"?{provider:s.provider,days:Number(s.days)}:s.provider==="GA4"?{provider:s.provider,start:s.start,end:s.end}:{provider:s.provider,start:s.start,end:s.end,dimension:s.dimension,country:s.country,device:s.device,query:s.query,page:s.page};};
 const load=async sync=>{
   if(busy||!form.reportValidity())return;
   const values=readForm(),seq=++generation;busy=true;
   const controls=[...form.querySelectorAll("input,select,button")];controls.forEach(c=>c.disabled=true);
   results.innerHTML=loading();
   try{
     const data=await api(sync?"/api/seo/integrations/sync":"/api/seo/search-performance?"+new URLSearchParams(values).toString(),sync?{method:"POST",body:JSON.stringify(values)}:{memoryCacheMs:0});
     if(valid()&&seq===generation)results.innerHTML=seoReportMarkup(data);
   }catch(error){
     if(valid()&&seq===generation){
       const msg='<p class="seo-error" role="alert">'+esc(seoMeasureError(error))+'</p>';
       results.innerHTML=msg;
       if(sync)try{const old=await api("/api/seo/search-performance?"+new URLSearchParams(values).toString(),{memoryCacheMs:0});if(valid()&&seq===generation)results.innerHTML=msg+seoReportMarkup(old);}catch(_){}
     }
   }finally{busy=false;if(valid())controls.forEach(c=>c.disabled=false);}
 };
 form.addEventListener("submit",e=>{e.preventDefault();void load(false);});
 form.elements.provider.addEventListener("change",()=>{readForm();void seoRenderSearch(host,valid);});
 $("#seoMeasureSync",host).addEventListener("click",()=>void load(true));
 $$("[data-measure-days]",host).forEach(b=>b.addEventListener("click",()=>{if(busy)return;readForm();seoMeasurementDates(Number(b.dataset.measureDays));void seoRenderSearch(host,valid);}));
 await load(false);
}
async function seoRenderIndexing(host,valid){
 const data=await api("/api/seo/indexing",{memoryCacheMs:0});if(!valid())return;
 const choices=data.items.map(i=>'<option value="'+esc(i.page_key+"|"+i.language)+'">'+esc(i.language.toUpperCase()+" · "+i.label+" · "+i.url)+'</option>').join("");
 const rows=data.items.map(i=>[i.url,i.observation?.verdict||tr("Not measured","Nincs mérés"),i.observation?.coverageState,i.observation?.indexingState,i.observation?.googleCanonical,i.observation?.lastCrawlTime,i.observation?.observed_at]);
 const sitemaps=data.sitemaps.measurement?.result?.items,superadmin=state.user.role==="SUPERADMIN"||Number(state.user.is_superadmin||0)===1;
 host.innerHTML='<section class="seo-section"><h2>'+seoText("Google index inspection","Google-indexellenőrzés")+'</h2><p class="seo-help">'+seoText("This is Google's known version, not a live indexability test or a count of the complete Google index.","Ez a Google által ismert verzió, nem élő indexelhetőségi teszt vagy a teljes Google-index darabszáma.")+'</p><p>'+seoMeasureStatus(data.status)+' · '+esc(data.property||"—")+'</p><div class="seo-metrics">'+[seoMetric(seoText("Published URL candidates","Publikált URL-jelöltek"),data.items.length),seoMetric(seoText("Inspected URLs","Ellenőrzött URL-ek"),data.checked_urls),seoMetric(seoText("Google verdict PASS (sample)","Google PASS (minta)"),data.checked_urls?data.verdict_pass:null)].join("")+'</div><label class="field"><span>'+seoText("Select URL","URL kiválasztása")+'</span><select id="seoInspectUrl">'+choices+'</select></label><div class="seo-actions"><button class="primary-button" id="seoInspectRun"'+(!choices?' disabled':'')+'>'+seoText("Inspect selected URL","Kiválasztott URL ellenőrzése")+'</button></div><p class="seo-message" id="seoIndexMessage" role="status"></p>'+seoMeasurementTable(["URL","Verdict",tr("Coverage","Lefedettség"),tr("Indexing","Indexelés"),"Google canonical",tr("Last crawl","Utolsó feltérképezés"),tr("Observed","Mérés")],rows)+'</section>'+
 '<section class="seo-section"><h2>Sitemap</h2><p class="seo-help">'+seoMeasureStatus(data.sitemaps.status)+' · '+seoDate(data.sitemaps.measurement?.observed_at)+'</p><div class="seo-actions"><button class="primary-button" id="seoSitemapSync">'+seoText("Sync submitted sitemaps","Beküldött sitemapek szinkronja")+'</button>'+(superadmin?'<button class="secondary-button" id="seoSitemapSubmit"'+(!data.sitemap_submit_allowed?' disabled':'')+'>'+seoText("Submit sitemap","Sitemap beküldése")+'</button>':"")+'</div>'+(superadmin&&!data.sitemap_submit_allowed?'<p class="seo-help">'+seoText("Submission requires explicit Google write permission.","A beküldéshez kifejezett Google írási engedély szükséges.")+'</p>':"")+(data.sitemap_submission?.measurement?'<p class="seo-help">'+seoText("Last submission: ","Utolsó beküldés: ")+seoDate(data.sitemap_submission.measurement.observed_at)+'</p>':"")+(sitemaps?seoMeasurementTable(["URL",tr("Submitted","Beküldve"),tr("Downloaded","Letöltve"),tr("Errors","Hibák"),tr("Warnings","Figyelmeztetések")],sitemaps.map(s=>[s.path,s.lastSubmitted,s.lastDownloaded,s.errors,s.warnings])):'<p class="seo-help">'+seoText("No saved sitemap report.","Nincs mentett sitemap-riport.")+'</p>')+'</section>';
 const run=async(url,body)=>{
   const controls=[...host.querySelectorAll("button,select")].filter(b=>!b.disabled);controls.forEach(b=>b.disabled=true);
   const msg=$("#seoIndexMessage",host);msg.textContent=tr("Synchronizing…","Szinkronizálás…");
   try{await api(url,{method:"POST",body:JSON.stringify(body)});if(valid())await seoRenderIndexing(host,valid);}catch(error){if(valid()){msg.textContent=seoMeasureError(error);msg.classList.add("seo-error");controls.forEach(b=>b.disabled=false);}}
 };
 $("#seoInspectRun",host).addEventListener("click",()=>{const [page_key,language]=$("#seoInspectUrl",host).value.split("|");void run("/api/seo/indexing/inspect",{page_key,language});});
 $("#seoSitemapSync",host).addEventListener("click",()=>void run("/api/seo/indexing/sitemaps/sync",{}));
 $("#seoSitemapSubmit",host)?.addEventListener("click",()=>{if(window.confirm(tr("Submit the configured public sitemap to Google Search Console?","Beküldöd a beállított nyilvános sitemapet a Google Search Console-ba?")))void run("/api/seo/indexing/sitemaps/submit",{confirm:true});});
}
async function seoRenderIntegrations(host,valid){
 const [status,config]=await Promise.all([api("/api/seo/integrations",{memoryCacheMs:0}),api("/api/marketing/integrations",{memoryCacheMs:0})]);
 if(!valid())return;
 const oauth=config.find(r=>r.provider==="GOOGLE_OAUTH")||{},superadmin=state.user.role==="SUPERADMIN"||Number(state.user.is_superadmin||0)===1;
 host.innerHTML='<section class="seo-section"><h2>'+seoText("Measurement connections","Mérési kapcsolatok")+'</h2><p class="seo-help">'+seoText("Tracking-tag delivery is separate from reporting access. Configure GA4 numeric Property ID, Search Console property, and Clarity project plus export token in System Integrations.","A mérőkód kiszolgálása különbözik a riporthozzáféréstől. A rendszerintegrációkban a GA4 numerikus Property ID-t, a Search Console tulajdont, valamint a Clarity projektet és exporttokent kell megadni.")+'</p><div class="seo-provider-list">'+status.items.map(r=>'<article class="seo-provider"><div><strong>'+esc(seoProviderName(r.provider))+'</strong><small>'+esc(r.resource||"—")+' · '+seoDate(r.last_sync_at)+'</small>'+(r.last_attempt?.error_code?'<small class="seo-error">'+esc(r.last_attempt.error_code)+'</small>':"")+'</div><span class="seo-status">'+seoMeasureStatus(r.status)+'</span></article>').join("")+'</div><div class="seo-actions"><button class="secondary-button" type="button" id="seoOpenIntegrations">'+seoText("Open system integrations","Rendszerintegrációk megnyitása")+'</button></div></section>'+
 '<section class="seo-section"><h2>Google OAuth</h2><p>'+seoStatus(oauth.status)+' · '+seoDate(oauth.last_sync_at)+'</p>'+(oauth.last_error?'<p class="seo-error">'+esc(oauth.last_error)+'</p>':"")+
 (superadmin?'<form id="seoOAuthForm"><div class="seo-kw-edit-grid"><label class="field"><span>OAuth Client ID</span><input name="client_id" required maxlength="300" value="'+esc(oauth.config?.client_id||"")+'"></label><label class="field"><span>OAuth Client Secret</span><input name="secret" type="password" maxlength="10000" autocomplete="new-password" placeholder="'+(oauth.has_secret?seoText("Stored; leave blank to keep","Tárolva; üresen hagyva megmarad"):"")+'"></label></div><div class="seo-actions"><button type="submit" class="secondary-button">'+seoText("Save credentials","Hitelesítési adatok mentése")+'</button><button type="button" class="primary-button" id="seoOAuthConnect">'+seoText("Connect / reconnect Google","Google csatlakoztatása / újracsatlakoztatása")+'</button></div><label class="seo-checkbox"><input type="checkbox" name="sitemap_write"><span>'+seoText("Request sitemap submission write scope (optional)","Sitemap-beküldési írási hatókör kérése (opcionális)")+'</span></label><label class="seo-checkbox"><input type="checkbox" name="keyword_planning"><span>'+seoText("Request Google Ads permission for keyword research (optional; Google grants broader Ads access, but this application only uses planning reads)","Google Ads-jogosultság kérése kulcsszókutatáshoz (opcionális; a Google szélesebb Ads-hozzáférést ad, de az alkalmazás csak tervezési lekérdezéseket használ)")+'</span></label></form>':'<p class="seo-help">'+seoText("OAuth credential changes require Superadmin.","Az OAuth hitelesítési adatok módosításához Superadmin szükséges.")+'</p>')+
 '<div class="seo-actions"><button type="button" class="secondary-button" id="seoGoogleResources">'+seoText("Discover authorized Google resources","Engedélyezett Google-erőforrások lekérése")+'</button></div><p id="seoOAuthMessage" class="seo-message" role="status"></p><div id="seoGoogleResourceResults"></div></section>';
 $("#seoOpenIntegrations",host).addEventListener("click",()=>void navTo("system_integrations"));
 const form=$("#seoOAuthForm",host),msg=$("#seoOAuthMessage",host);
 const execute=async(fn)=>{const controls=[...host.querySelectorAll("input,button")];controls.forEach(c=>c.disabled=true);msg.textContent="";try{await fn();}catch(e){if(valid()){msg.textContent=seoMeasureError(e);msg.classList.add("seo-error");}}finally{if(valid())controls.forEach(c=>c.disabled=false);}};
 if(form){
   form.addEventListener("submit",e=>{e.preventDefault();const values=Object.fromEntries(new FormData(form));void execute(async()=>{await api("/api/marketing/integrations/GOOGLE_OAUTH",{method:"PUT",body:JSON.stringify({config:{client_id:values.client_id},...(values.secret?{secret:values.secret}:{})})});if(valid())await seoRenderIntegrations(host,valid);});});
   $("#seoOAuthConnect",host).addEventListener("click",()=>void execute(async()=>{const data=await api("/api/marketing/google/connect",{method:"POST",body:JSON.stringify({sitemap_write:form.elements.sitemap_write.checked,keyword_planning:form.elements.keyword_planning.checked})});if(valid()){const u=new URL(data.authorization_url);if(u.origin!=="https://accounts.google.com")throw new Error("GOOGLE_OAUTH_INVALID_URL");window.location.assign(u.href);}}));
 }
 $("#seoGoogleResources",host).addEventListener("click",()=>void execute(async()=>{
   const data=await api("/api/marketing/google/resources",{memoryCacheMs:0});if(!valid())return;
   $("#seoGoogleResourceResults",host).innerHTML='<h3>Search Console</h3>'+seoMeasurementTable([tr("Property","Tulajdon"),tr("Permission","Jogosultság")],data.search_console_sites.map(s=>[s.siteUrl,s.permissionLevel]))+'<h3>GA4</h3>'+seoMeasurementTable([tr("Account","Fiók"),tr("Property","Tulajdon"),"Property ID"],data.analytics_accounts.flatMap(a=>(a.propertySummaries||[]).map(p=>[a.displayName,p.displayName,String(p.property||"").replace(/^properties\//,"")])));}));
}
