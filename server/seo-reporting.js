"use strict";

const crypto=require("node:crypto");
const {inventory}=require("./seo-audit-engine");
const {scopeContains}=require("./seo-measurements");
const DAY=86400000,ORIGIN="https://klavierhaus.com",PRESETS=[7,28,90,183,365],KINDS=["CUSTOM","WEEKLY","MONTHLY"];
const iso=t=>new Date(t).toISOString(),date=t=>iso(t).slice(0,10),ms=d=>Date.parse(d+"T00:00:00Z");
const parse=v=>v?JSON.parse(v):null,hash=v=>crypto.createHash("sha256").update(v).digest("hex"),id=()=>crypto.randomUUID();
const validDate=d=>typeof d==="string"&&/^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(ms(d))&&date(ms(d))===d;
function fail(code,status=400){throw Object.assign(Error(code),{seoCode:code,status});}
const numeric=v=>typeof v==="number"&&Number.isFinite(v)?v:null;
const metricsGsc=["clicks","impressions","ctr","average_position"],metricsGa=["sessions","totalUsers","engagedSessions","engagementRate"];
function period(input={},now=Date.now()){
 const cutoff=date(now-3*DAY),preset=input.days===undefined?28:Number(input.days);
 if((input.start===undefined)!==(input.end===undefined))fail("SEO_REPORT_INVALID_PERIOD");
 if(input.start===undefined&&!PRESETS.includes(preset))fail("SEO_REPORT_INVALID_PERIOD");
 const end=input.end??cutoff,start=input.start??date(ms(cutoff)-(preset-1)*DAY);
 if(!validDate(start)||!validDate(end)||start>end||end>cutoff||ms(end)-ms(start)>365*DAY||ms(start)<ms(cutoff)-1095*DAY)fail("SEO_REPORT_INVALID_PERIOD");
 const days=(ms(end)-ms(start))/DAY+1;
 return {current:{start,end},previous:{start:date(ms(start)-days*DAY),end:date(ms(start)-DAY)},days,cutoff};
}
function calendarPeriod(kind,now=Date.now()){
 const cutoff=ms(date(now-3*DAY)),d=new Date(cutoff);
 if(kind==="WEEKLY"){
  const end=cutoff-((d.getUTCDay()+7)%7)*DAY;return {start:date(end-6*DAY),end:date(end)};
 }
 if(kind==="MONTHLY"){
  const end=Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)===cutoff?cutoff:Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),0),e=new Date(end);
  return {start:date(Date.UTC(e.getUTCFullYear(),e.getUTCMonth(),1)),end:date(end)};
 }
 fail("SEO_REPORT_INVALID_KIND");
}
const requestFor=(provider,p,dimension="date")=>provider==="SEARCH_CONSOLE"?{start:p.start,end:p.end,dimension,country:"",device:"",query:"",page:""}:{start:p.start,end:p.end};
const between=(v,p)=>typeof v==="string"&&v.slice(0,10)>=p.start&&v.slice(0,10)<=p.end;
function delta(a,b,unit="number"){
 a=numeric(a);b=numeric(b);return {current:a,previous:b,absolute:a===null||b===null?null:a-b,relative_percent:a===null||b===null||b===0||unit==="ratio"||unit==="position"?null:(a-b)/b*100,unit};
}
function daySeries(p,rows,provider){
 const byDate=new Map();for(const r of rows||[]){const d=provider==="SEARCH_CONSOLE"?r.key:r.date;if(validDate(d)&&between(d,p)&&!byDate.has(d))byDate.set(d,r);}
 const keys=provider==="SEARCH_CONSOLE"?metricsGsc:metricsGa;
 return Array.from({length:(ms(p.end)-ms(p.start))/DAY+1},(_,i)=>{
  const d=date(ms(p.start)+i*DAY),r=byDate.get(d);
  return {date:d,...Object.fromEntries(keys.map(k=>[k,numeric(r?.[k])])),reference:r?.reference??null,observed_at:r?.observed_at??null};
 });
}
function csvCell(v){
 let s=v===null||v===undefined?"":typeof v==="object"?JSON.stringify(v):String(v);
 if(typeof v!=="number"&&/^[\s]*[=+\-@']|^[\t\r\n]/.test(s))s="'"+s;
 return '"'+s.replaceAll('"','""')+'"';
}
function reportCsv(report){
 const s=report.snapshot,rows=[],add=(section,scope,metric,value,status,reference,observed="",start="",end="",unit="")=>rows.push([section,scope,start,end,observed,metric,value,unit,status,reference]);
 add("REPORT",report.kind,"report_id",report.id,report.status,report.sha256,report.created_at,report.period_start,report.period_end);
 add("REPORT","period","comparison_start",s.period.previous.start,report.status,report.id);add("REPORT","period","comparison_end",s.period.previous.end,report.status,report.id);
 for(const [provider,group] of Object.entries(s.providers)){
  for(const window of ["current","previous"]){
   const v=group[window],p=s.period[window];
   for(const [k,val] of Object.entries(v.totals||{}))add(provider,window,k,val,v.status,v.reference,v.observed_at,p.start,p.end);
   if(!v.totals)add(provider,window,"totals",null,v.status,v.reference,v.observed_at,p.start,p.end);
   for(const r of v.series)for(const k of provider==="SEARCH_CONSOLE"?metricsGsc:metricsGa)add(provider,window,k,r[k],r.reference?"OBSERVED_DAY":"NO_DATA",r.reference,r.observed_at,r.date,r.date);
  }
  for(const [k,v] of Object.entries(group.comparison))add(provider,"comparison",k,v.absolute,group.comparable?"COMPARABLE":"NOT_COMPARABLE",group.current.reference||"",group.current.observed_at,s.period.current.start,s.period.current.end,v.unit);
 }
 for(const r of s.queries.items)for(const k of metricsGsc){const c=r.metrics[k];add("GSC_QUERY",r.key,k,c.current,r.previous_present?"MATCHED":s.queries.comparable?"PRIOR_NOT_RETURNED":"NOT_COMPARABLE",s.queries.current_reference,"",s.period.current.start,s.period.current.end);add("GSC_QUERY",r.key,k+"_previous",c.previous,r.previous_present?"MATCHED":s.queries.comparable?"PRIOR_NOT_RETURNED":"NOT_COMPARABLE",s.queries.previous_reference,"",s.period.previous.start,s.period.previous.end);}
 for(const r of s.audits.items)for(const k of ["score","coverage","critical_cap"])add("AUDIT",r.origin,k,r[k],r.status,r.id,r.finished_at);
 for(const r of s.performance.items){const scope=r.source+" "+r.scope+" "+r.target+" "+r.device;for(const [k,v] of Object.entries(r.metrics||{}))add("PERFORMANCE",scope,k,v,r.status,r.id,r.finished_at,r.period_start,r.period_end);add("PERFORMANCE",scope,"score",r.score,r.status,r.id,r.finished_at);add("PERFORMANCE",scope,"verdict",r.verdict??null,r.status,r.id,r.finished_at);}
 for(const r of s.keywords.history){for(const k of ["search_volume","volume_min","volume_max","ads_competition_index","average_position","impressions","clicks","ctr","trend_percent"])add("KEYWORD",r.phrase+" | "+r.language+" | "+r.country+" | "+r.region+" | "+r.source,k,r[k],r.provenance,r.id,r.observed_at,r.period_start,r.period_end);}
 for(const r of s.keywords.items)add("KEYWORD_COMPARISON",r.phrase+" | "+r.language+" | "+r.country+" | "+r.region,"previous_volume",r.previous_volume,r.comparison_status,r.previous_reference,r.observed_at,r.period_start,r.period_end);
 for(const r of s.competitors.items){for(const k of ["own_pages","competitor_pages","potential_gaps","own_title_missing_pct","competitor_title_missing_pct"])add("COMPETITOR",r.origin+" | "+r.language,k,r[k],r.status,r.id,r.finished_at);}
 for(const r of s.competitors.items)add("COMPETITOR_COMPARISON",r.origin+" | "+r.language,"previous_gaps",r.previous_gaps,r.comparison_status,r.previous_reference,r.finished_at);
 for(const r of s.competitor_external.items)add("DECLARED_COMPETITOR_"+r.kind,r.origin+" | "+r.source_name,"observation",r.value,r.provenance,r.id,r.observed_date);
 for(const r of s.clarity.items)for(const m of r.metrics)for(const [i,v] of m.values.entries())for(const [k,val] of Object.entries(v))add("CLARITY_ROLLING",m.name+" | "+(i+1),k,val,"WINDOW_"+r.window_hours+"_HOURS",r.id,r.observed_at);
 for(const r of s.indexing.items)add("INDEXING",r.url,"verdict",r.verdict,"GOOGLE_KNOWN_VERSION",r.id,r.observed_at);
 for(const r of s.current_state.performance){for(const [k,v] of Object.entries(r.metrics||{}))add("CURRENT_STATE_PERFORMANCE",r.source+" "+r.scope+" "+r.device,k,v,r.status,r.id,r.finished_at,r.period_start,r.period_end);add("CURRENT_STATE_PERFORMANCE",r.source+" "+r.scope+" "+r.device,"score",r.score,r.status,r.id,r.finished_at);}
 for(const r of s.page_changes.items)add("PAGE_SEO_CHANGE",r.page_key+" | "+r.language,"change_record",r.id,"SAVED_EDIT",r.id,r.created_at);
 for(const [key,val] of Object.entries(s.current_state.inventory))add("CURRENT_STATE","inventory",key,val,"CURRENT_SNAPSHOT",report.id,s.generated_at);
 for(const [key,val] of Object.entries(s.current_state.alerts))add("CURRENT_STATE","alerts",key,val,"CURRENT_SNAPSHOT",report.id,s.generated_at);
 for(const [key,val] of Object.entries(s.alert_events.counts))add("ALERT_EVENTS","events",key,val,"EVENT_COUNT_NOT_UNIQUE_ISSUES",report.id,"",s.period.current.start,s.period.current.end);
 for(const r of s.current_state.providers)add("CURRENT_STATE",r.provider,"provider_status",r.status,"CURRENT_SNAPSHOT",r.resource||"",r.last_sync_at);
 for(const r of s.current_state.jobs)add("CURRENT_STATE",r.job_key,"last_status",r.last_status,"CURRENT_SNAPSHOT",report.id,r.last_finished_at);
 for(const [section,v] of Object.entries(s.coverage))add("COVERAGE",section,"status",v,"REPORT_COVERAGE",report.id);
 return "\uFEFF"+["section","scope","period_start","period_end","observed_at","metric","value","unit","status","reference"].join(",")+"\r\n"+rows.map(r=>r.map(csvCell).join(",")).join("\r\n")+"\r\n";
}
function createSeoReporting({db,measurement,clock=Date.now,origin=ORIGIN}){
 const now=()=>iso(clock());
 function sourceWindow(provider,p,dimension="date"){
  const request=requestFor(provider,p,dimension),saved=measurement.saved(provider,request),m=saved.measurement,r=m?.result;
  let syncable=true;try{measurement.report(provider,request);}catch(_){syncable=false;}
  if(provider==="SEARCH_CONSOLE"&&saved.resource&&!scopeContains(saved.resource,origin+"/"))return {provider,resource:saved.resource,status:"SCOPE_MISMATCH",reference:null,observed_at:null,timezone:null,totals:null,syncable:false,provider_status:"SCOPE_MISMATCH",last_error:"SEO_REPORT_PROPERTY_SCOPE_MISMATCH",limited:false,raw:null};
  let status=saved.status;
  if(r&&!r.totals)status=saved.historical_only?"HISTORICAL_ONLY":"NO_DATA";
  else if(r&&saved.historical_only)status="HISTORICAL_ONLY";
  else if(r&&(r.subject_to_thresholding||r.data_loss_from_other_row))status="LIMITED";
  const totals=r?.totals?Object.fromEntries((provider==="SEARCH_CONSOLE"?metricsGsc:metricsGa).map(k=>[k,numeric(r.totals[k])])):null;
  return {provider,resource:saved.resource,status,reference:m?.id??null,observed_at:m?.observed_at??null,timezone:r?.timezone??null,totals,syncable,provider_status:saved.status,last_error:saved.last_attempt?.error_code??null,limited:Boolean(r?.subject_to_thresholding||r?.data_loss_from_other_row||r?.limit_reached),raw:r??null};
 }
 function daily(provider,p,w){
  if(w.raw){
   return {series:daySeries(p,(w.raw.rows||[]).map(r=>({...r,reference:w.reference,observed_at:w.observed_at})),provider),series_source:"EXACT_PERIOD_REPORT",series_timezone:w.timezone};
  }
  // Recover daily observations from overlapping saved date reports, not overlapping totals.
  if(!w.resource||w.status==="SCOPE_MISMATCH")return {series:daySeries(p,[],provider),series_source:"NONE",series_timezone:null};
  const rows=db.prepare("SELECT id,observed_at,result_json FROM seo_provider_reports WHERE provider=? AND resource=? AND report_key LIKE 'REPORT:%' AND json_extract(request_json,'$.start')<=? AND json_extract(request_json,'$.end')>=? AND (?='GA4' OR (json_extract(request_json,'$.dimension')='date' AND COALESCE(json_extract(request_json,'$.country'),'')='' AND COALESCE(json_extract(request_json,'$.device'),'')='' AND COALESCE(json_extract(request_json,'$.query'),'')='' AND COALESCE(json_extract(request_json,'$.page'),'')='')) ORDER BY observed_at DESC,rowid DESC LIMIT 200").all(provider,w.resource,p.end,p.start,provider);
  const collected=[],seen=new Set();let timezone=null,first=true;
  for(const row of rows){
   const r=parse(row.result_json);if(!r||provider==="SEARCH_CONSOLE"&&(r.source!=="GOOGLE_SEARCH_CONSOLE"||r.data_state!=="FINAL")||provider==="GA4"&&(r.source!=="GOOGLE_ANALYTICS_4"||r.channel!=="Organic Search"||r.subject_to_thresholding||r.data_loss_from_other_row))continue;
   if(first){timezone=r.timezone??null;first=false;}if((r.timezone??null)!==timezone)continue;
   for(const x of r.rows||[]){const d=provider==="SEARCH_CONSOLE"?x.key:x.date;if(!validDate(d)||!between(d,p)||seen.has(d))continue;seen.add(d);collected.push({...x,reference:row.id,observed_at:row.observed_at});}
  }
  return {series:daySeries(p,collected,provider),series_source:collected.length?"DEDUPLICATED_SAVED_DAYS":"NONE",series_timezone:timezone};
 }
 function providerGroup(provider,p){
  const cur=sourceWindow(provider,p.current),prev=sourceWindow(provider,p.previous);
  const comparable=cur.status==="MEASURED"&&prev.status==="MEASURED"&&Boolean(cur.totals&&prev.totals&&cur.resource===prev.resource&&cur.timezone&&cur.timezone===prev.timezone);
  const fields=provider==="SEARCH_CONSOLE"?metricsGsc:metricsGa;
  const comparison=Object.fromEntries(fields.map(k=>[k,delta(cur.totals?.[k],comparable?prev.totals?.[k]:null,["ctr","engagementRate"].includes(k)?"ratio":k==="average_position"?"position":"number")]));
  const finalize=(w,range)=>{const {raw,...rest}=w,series=daily(provider,range,w);return {...rest,...series,days_observed:series.series.filter(r=>r.reference).length};};
  return {current:finalize(cur,p.current),previous:finalize(prev,p.previous),comparable,comparison};
 }
 function queries(p){
  const a=sourceWindow("SEARCH_CONSOLE",p.current,"query"),b=sourceWindow("SEARCH_CONSOLE",p.previous,"query"),map=new Map((b.raw?.rows||[]).map(r=>[r.key,r]));
  const comparable=a.status==="MEASURED"&&b.status==="MEASURED"&&a.resource===b.resource&&a.timezone&&a.timezone===b.timezone;
  const all=(a.raw?.rows||[]).filter(r=>typeof r.key==="string").sort((x,y)=>(y.clicks??0)-(x.clicks??0)||(y.impressions??0)-(x.impressions??0)||x.key.localeCompare(y.key));
  return {current_status:a.status,previous_status:b.status,current_reference:a.reference,previous_reference:b.reference,resource:a.resource,comparable:Boolean(comparable),coverage:"PROVIDER_TOP_ROWS_NOT_EXHAUSTIVE",total_returned:all.length,truncated:all.length>50||a.limited,items:all.slice(0,50).map(r=>{const prev=comparable?map.get(r.key):null;return {key:r.key,previous_present:Boolean(prev),metrics:Object.fromEntries(metricsGsc.map(k=>[k,delta(r[k],prev?.[k],k==="ctr"?"ratio":k==="average_position"?"position":"number")]))};})};
 }
 function audits(p){
  const select=db.prepare("SELECT id,origin,status,request_json,summary_json,finished_at FROM seo_audit_runs WHERE status IN ('COMPLETE','PARTIAL') AND finished_at>=? AND finished_at<? ORDER BY finished_at DESC,rowid DESC LIMIT 101");
  const read=r=>{const s=parse(r.summary_json)||{},q=parse(r.request_json)||{};return {id:r.id,origin:r.origin,status:r.status,finished_at:r.finished_at,score:numeric(s.score),score_status:s.score_status??null,coverage:numeric(s.coverage),critical_cap:s.critical_cap??null,inventory_hash:q.inventory_hash??null,method:q.method??null};};
  const list=range=>select.all(range.start+"T00:00:00",date(ms(range.end)+DAY)+"T00:00:00").map(read),items=list(p.current),before=list(p.previous),a=items[0],b=before[0];
  const comparable=Boolean(a&&b&&a.origin===b.origin&&a.inventory_hash&&a.inventory_hash===b.inventory_hash&&a.method===b.method&&a.score_status==="COMPLETE"&&b.score_status==="COMPLETE");
  return {items:items.slice(0,100),previous_latest:b??null,truncated:items.length>100,comparable,score_change:delta(a?.score,comparable?b?.score:null)};
 }
 function performance(p){
  const read=r=>{const x=parse(r.result_json);return {id:r.id,source:r.source,scope:r.scope,target:r.target,device:r.device,status:r.status,finished_at:r.finished_at,period_start:x?.period_start??null,period_end:x?.period_end??null,metrics:x?.metrics??null,score:numeric(x?.score),verdict:x?.verdict??null,error_code:r.error_code??null};};
  const rows=db.prepare("SELECT * FROM seo_performance_measurements WHERE finished_at>=? AND finished_at<? ORDER BY finished_at DESC,rowid DESC LIMIT 501").all(p.current.start+"T00:00:00",date(ms(p.current.end)+DAY)+"T00:00:00").map(read);
  // Keep history per source/device/scope. Never average multiple overlapping field windows.
  const key=r=>[r.source,r.scope,r.target,r.device].join("|"),latest=new Map();
  for(const r of rows)if(!latest.has(key(r)))latest.set(key(r),r);
  const core=rows.filter(r=>r.target===origin||r.target===origin+"/");
  return {items:rows.slice(0,500),latest:Array.from(latest.values()).slice(0,100),core_history:core.slice(0,100),truncated:rows.length>500||latest.size>100,scope:"OBSERVATIONS_FINISHED_DURING_PERIOD"};
 }
 function keywords(p){
  const read=r=>{const x=parse(r.observation_json)||{};return {id:r.id,keyword_id:r.keyword_id,phrase:r.phrase,language:r.language,country:r.country,region:r.region,keyword_status:r.keyword_status,source:r.source,observed_at:r.observed_at,period_start:r.period_start,period_end:r.period_end,search_volume:r.search_volume,volume_min:x.volume_min??null,volume_max:x.volume_max??null,ads_competition_index:r.ads_competition_index,average_position:r.average_position,impressions:r.impressions,clicks:r.clicks,ctr:r.ctr,trend_percent:r.trend_percent,geo_target:x.geo_target??null,network:x.network??null,provenance:x.provenance??"STORED_CATALOGUE_OBSERVATION"};};
  const sql="SELECT m.*,k.phrase,k.language,k.country,k.region,k.status keyword_status,(SELECT observation_json FROM seo_keyword_research_links l WHERE l.metric_id=m.id ORDER BY l.run_id LIMIT 1) observation_json FROM seo_keyword_metrics m JOIN seo_keywords k ON k.id=m.keyword_id WHERE m.observed_at>=? AND m.observed_at<? ORDER BY m.observed_at DESC,m.rowid DESC LIMIT 1001";
  const load=range=>db.prepare(sql).all(range.start+"T00:00:00",date(ms(range.end)+DAY)+"T00:00:00").map(read);
  const a=load(p.current),b=load(p.previous),scope=r=>[r.keyword_id,r.source,r.geo_target,r.network].join("|"),latest=new Map(),before=new Map();
  for(const r of a)if(!latest.has(scope(r)))latest.set(scope(r),r);
  for(const r of b)if(!before.has(scope(r)))before.set(scope(r),r);
  const items=Array.from(latest.values()).slice(0,100).map(r=>{const prev=before.get(scope(r));const len=x=>validDate(x.period_start)&&validDate(x.period_end)?(ms(x.period_end)-ms(x.period_start))/DAY+1:null;const months=x=>validDate(x.period_start)&&validDate(x.period_end)?(Number(x.period_end.slice(0,4))-Number(x.period_start.slice(0,4)))*12+Number(x.period_end.slice(5,7))-Number(x.period_start.slice(5,7))+1:null;const comparable=Boolean(prev&&r.geo_target&&r.network&&r.source==="GOOGLE_ADS_KEYWORD_PLANNER"&&len(r)&&len(prev)&&months(r)===months(prev));return {...r,previous_volume:comparable?prev.search_volume:null,previous_reference:comparable?prev.id:null,volume_change:delta(r.search_volume,comparable?prev.search_volume:null),comparison_status:comparable?"SAME_SOURCE_GEO_MONTH_COUNT":"NOT_COMPARABLE"};});
  return {items,history:a.slice(0,500),truncated:a.length>500||b.length>1000||latest.size>100,scope:"CURRENT_CATALOGUE_IDENTITIES_OBSERVED_DURING_PERIOD",history_note:"Keyword Planner estimates and overlapping monthly windows are not additive."};
 }
 function competitors(p){
  const sql="SELECT s.*,c.origin,c.name,c.status competitor_status FROM seo_competitor_snapshots s JOIN seo_competitors c ON c.id=s.competitor_id WHERE s.finished_at>=? AND s.finished_at<? ORDER BY s.finished_at DESC,s.rowid DESC LIMIT 301";
  const read=r=>{const q=parse(r.request_json)||{},x=parse(r.result_json)||{},t=x.comparison?.technical?.find(v=>v.metric==="missing_title");return {id:r.id,competitor_id:r.competitor_id,name:r.name,origin:x.competitor?.origin??r.origin,competitor_status:r.competitor_status,own_origin:q.own_origin??null,language:q.language??null,page_limit:q.page_limit??null,method:q.method??null,keyword_scope:hash(JSON.stringify((q.keywords||[]).map(k=>[k.id,k.phrase,k.language,k.country,k.region]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))))),status:r.status,finished_at:r.finished_at,own_pages:x.own?.summary?.html_pages??null,competitor_pages:x.competitor?.summary?.html_pages??null,potential_gaps:x.comparison?.potential_gaps??null,own_title_missing_pct:t?.own??null,competitor_title_missing_pct:t?.competitor??null};};
  const load=range=>db.prepare(sql).all(range.start+"T00:00:00",date(ms(range.end)+DAY)+"T00:00:00").map(read),a=load(p.current),b=load(p.previous),scope=r=>[r.competitor_id,r.origin,r.own_origin,r.language,r.page_limit,r.method,r.keyword_scope].join("|"),prior=new Map();
  for(const r of b)if(!prior.has(scope(r)))prior.set(scope(r),r);
  return {items:a.slice(0,100).map(r=>{const prev=prior.get(scope(r));const comparable=r.status==="SUCCESS"&&prev?.status==="SUCCESS";return {...r,previous_reference:comparable?prev.id:null,previous_gaps:comparable?prev.potential_gaps:null,gap_change:delta(r.potential_gaps,comparable?prev.potential_gaps:null),comparison_status:comparable?"SAME_SAMPLE_METHOD_NOT_IDENTICAL_PAGES":"NOT_COMPARABLE"};}),truncated:a.length>100||b.length>300,scope:"PUBLIC_HTML_SAMPLES_NOT_RANK_OR_TRAFFIC"};
 }
 function externalEvidence(p){
  const rows=db.prepare("SELECT r.id,r.competitor_id,c.name,c.origin,r.kind,r.source_name,r.source_reference,r.observed_date,r.result_json FROM seo_competitor_external_reports r JOIN seo_competitors c ON c.id=r.competitor_id WHERE r.observed_date>=? AND r.observed_date<=? ORDER BY r.observed_date DESC,r.created_at DESC,r.rowid DESC LIMIT 101").all(p.current.start,p.current.end);
  const items=[];let truncated=rows.length>100;
  for(const r of rows.slice(0,100)){
   const x=parse(r.result_json),{result_json,...meta}=r;
   const values=x?.rows||[];
   if(items.length+values.length>500)truncated=true;
   for(const v of values.slice(0,500-items.length))items.push({...meta,provenance:x?.provenance??"ADMIN_DECLARED_NOT_PROVIDER_VERIFIED",value:v});
   if(items.length>=500)break;
  }
  return {items,truncated,scope:"DECLARED_EXTERNAL_EVIDENCE_NOT_PROVIDER_VERIFIED"};
 }
 function clarity(p){
  const provider=measurement.status().find(x=>x.provider==="CLARITY"),resource=provider?.resource;
  const rows=resource?db.prepare("SELECT id,observed_at,result_json FROM seo_provider_reports WHERE provider='CLARITY' AND resource=? AND report_key LIKE 'REPORT:%' AND observed_at>=? AND observed_at<? ORDER BY observed_at DESC,rowid DESC LIMIT 31").all(resource,p.current.start+"T00:00:00",date(ms(p.current.end)+DAY)+"T00:00:00"):[];
  let budget=5000,truncated=rows.length>30;const items=[];
  for(const r of rows.slice(0,30)){if(budget<=0){truncated=true;break;}const x=parse(r.result_json)||{},metrics=[];for(const m of x.metrics||[]){const values=(m.values||[]).slice(0,budget);if(values.length<(m.values||[]).length)truncated=true;budget-=values.length;metrics.push({name:m.name,values});if(budget<=0)break;}items.push({id:r.id,observed_at:r.observed_at,window_hours:x.window_hours??null,metrics,timezone:x.timezone??null});}
  return {resource:resource??null,status:provider?.status??"NOT_MEASURED",items,truncated,scope:"OVERLAPPING_ROLLING_SNAPSHOTS_NOT_ADDITIVE"};
 }
 function indexSample(p,registry){
  const status=measurement.status().find(x=>x.provider==="SEARCH_CONSOLE"),resource=status?.resource,allowed=new Set(registry.rows.filter(x=>x.kind==="PUBLISHED").map(x=>x.url));
  const scopeOk=Boolean(resource&&scopeContains(resource,origin+"/"));
  const rows=scopeOk?db.prepare("SELECT id,observed_at,request_json,result_json FROM seo_provider_reports WHERE provider='SEARCH_CONSOLE' AND resource=? AND report_key LIKE 'INSPECT:%' AND observed_at>=? AND observed_at<? ORDER BY observed_at DESC,rowid DESC LIMIT 5001").all(resource,p.start+"T00:00:00",date(ms(p.end)+DAY)+"T00:00:00"):[];
  const latest=new Map();for(const r of rows){const q=parse(r.request_json),v=parse(r.result_json);if(allowed.has(q?.url)&&!latest.has(q.url))latest.set(q.url,{id:r.id,url:q.url,observed_at:r.observed_at,verdict:v?.verdict??null,coverageState:v?.coverageState??null});}
  const items=Array.from(latest.values());
  return {resource:resource??null,status:resource&&!scopeOk?"SCOPE_MISMATCH":status?.status??"NOT_MEASURED",checked:items.length,pass:items.length?items.filter(x=>x.verdict==="PASS").length:null,registry_urls:allowed.size,items:items.slice(0,1500),truncated:rows.length>5000||items.length>1500,scope:"CURRENT_PUBLISHED_REGISTRY_GOOGLE_KNOWN_SAMPLE_INSPECTED_DURING_PERIOD"};
 }
 function currentState(registry){
  const count=(table,where="1=1")=>db.prepare("SELECT COUNT(*) n FROM "+table+" WHERE "+where).get().n;
  const idx=measurement.indexing(),gscScopeOk=Boolean(idx.property&&scopeContains(idx.property,origin+"/")),published=new Set(registry.rows.filter(x=>x.kind==="PUBLISHED").map(x=>x.url)),checked=gscScopeOk?idx.items.filter(x=>published.has(x.url)&&x.observation):[],bySeverity=Object.fromEntries(["CRITICAL","HIGH","MEDIUM","LOW","INFO"].map(s=>[s,db.prepare("SELECT COUNT(*) n FROM seo_alerts WHERE state='ACTIVE' AND severity=?").get(s).n]));
  const audit=db.prepare("SELECT id,status,finished_at,summary_json,request_json FROM seo_audit_runs ORDER BY started_at DESC,rowid DESC LIMIT 1").get(),summary=parse(audit?.summary_json),scopeMatch=Boolean(audit&&parse(audit.request_json)?.inventory_hash===registry.hash),fresh=Boolean(scopeMatch&&audit?.finished_at&&clock()-Date.parse(audit.finished_at)<=48*3600000&&["COMPLETE","PARTIAL"].includes(audit.status));
  const runtime=db.prepare("SELECT heartbeat_at FROM seo_runtime_state WHERE singleton=1").get();
  const perf=db.prepare("SELECT * FROM seo_performance_measurements WHERE source=? AND scope=? AND target=? AND device=? ORDER BY started_at DESC,rowid DESC LIMIT 1");
  const currentPerformance=[["CRUX","ORIGIN",origin],["LIGHTHOUSE","URL",origin+"/"]].flatMap(([source,scope,target])=>["MOBILE","DESKTOP"].map(device=>{const r=perf.get(source,scope,target,device),x=parse(r?.result_json);return {source,scope,target,device,id:r?.id??null,status:r?.status??"NOT_MEASURED",finished_at:r?.finished_at??null,period_start:x?.period_start??null,period_end:x?.period_end??null,metrics:x?.metrics??null,score:numeric(x?.score),verdict:x?.verdict??null,fresh:Boolean(r?.status==="SUCCESS"&&clock()-Date.parse(source==="CRUX"?x?.period_end:r.finished_at)<=7*DAY)};}));
  return {inventory:{published_urls:registry.rows.filter(x=>x.kind==="PUBLISHED").length,canonical_candidates:registry.rows.filter(x=>x.kind==="PUBLISHED"&&x.expected.indexable).length,active_keywords:count("seo_keywords","status='ACTIVE'"),archived_keywords:count("seo_keywords","status='ARCHIVED'"),active_competitors:count("seo_competitors","status='ACTIVE'"),active_audit_issues:count("seo_issues","state<>'RESOLVED'"),redirects:registry.rows.filter(x=>x.kind==="REDIRECT").length},alerts:bySeverity,latest_audit:{id:audit?.id??null,status:audit?.status??"NOT_MEASURED",finished_at:audit?.finished_at??null,score:fresh?summary?.score??null:null,coverage:fresh?summary?.coverage??null:null,fresh,scope_match:scopeMatch},indexing:{status:idx.property&&!gscScopeOk?"SCOPE_MISMATCH":idx.status,checked:checked.length,pass:checked.length?checked.filter(x=>x.observation.verdict==="PASS").length:null,total:published.size},providers:measurement.status().map(r=>({provider:r.provider,resource:r.resource,status:r.status,last_sync_at:r.last_sync_at,last_error:r.last_attempt?.error_code??null})),heartbeat_at:runtime?.heartbeat_at??null,performance:currentPerformance,jobs:db.prepare("SELECT job_key,enabled,next_run_at,last_status,last_error,last_finished_at FROM seo_scheduled_jobs ORDER BY job_key").all()};
 }
 function dashboard(input={}){
  const p=period(input,clock()),registry=inventory(db,origin),providers={SEARCH_CONSOLE:providerGroup("SEARCH_CONSOLE",p),GA4:providerGroup("GA4",p)},q=queries(p),a=audits(p),perf=performance(p),kw=keywords(p),comp=competitors(p),idx=indexSample(p.current,registry),state=currentState(registry),external=externalEvidence(p),clar=clarity(p);
  const counts=Object.fromEntries(["DETECTED","REOPENED","RESOLVED","ESCALATED"].map(k=>[k,0]));
  const pageChanges=db.prepare("SELECT id,page_key,language,created_at FROM seo_page_history WHERE substr(created_at,1,10)>=? AND substr(created_at,1,10)<=? ORDER BY created_at DESC,rowid DESC LIMIT 501").all(p.current.start,p.current.end);
  for(const r of db.prepare("SELECT event,COUNT(*) n FROM seo_alert_events WHERE created_at>=? AND created_at<? GROUP BY event").all(p.current.start+"T00:00:00",date(ms(p.current.end)+DAY)+"T00:00:00"))counts[r.event]=r.n;
  const groupCoverage=g=>g.comparable?"MEASURED":g.current.status==="MEASURED"?"COMPARISON_UNAVAILABLE":g.current.status;
  const coverage={search:groupCoverage(providers.SEARCH_CONSOLE),analytics:groupCoverage(providers.GA4),query_comparison:q.comparable?"MEASURED":q.current_status==="MEASURED"?"COMPARISON_UNAVAILABLE":q.current_status,audit:a.items.length?"OBSERVED":"NOT_MEASURED",performance:perf.items.some(r=>r.status==="SUCCESS")?"OBSERVED":"NOT_MEASURED",keyword_metrics:kw.items.length?"OBSERVED":"NOT_MEASURED",competitors:comp.items.some(r=>r.status==="SUCCESS"||r.status==="PARTIAL")?"OBSERVED":"NOT_MEASURED",indexing:idx.checked?"SAMPLE":"NOT_MEASURED",clarity:clar.items.length?"OBSERVED":"NOT_MEASURED",declared_competitor_evidence:external.items.length?"DECLARED":"NOT_MEASURED"};
  // COMPLETE refers only to the report's required exact period provider comparison,
  // never to Google indexing coverage or complete site audit coverage.
  return {schema_version:1,generated_at:now(),period:p,providers,queries:q,audits:a,performance:perf,keywords:kw,competitors:comp,competitor_external:external,clarity:clar,indexing:idx,current_state:state,page_changes:{items:pageChanges.slice(0,500),truncated:pageChanges.length>500},alert_events:{counts},coverage,report_status:providers.SEARCH_CONSOLE.comparable&&providers.GA4.comparable&&q.comparable?"COMPLETE":"PARTIAL"};
 }
 const serialize=(r,full=false)=>{if(!r)return null;const {snapshot_json,...rest}=r;return full?{...rest,snapshot:parse(snapshot_json)}:rest;};
 function get(reportId){const r=db.prepare("SELECT * FROM seo_reports WHERE id=?").get(reportId);if(!r)fail("SEO_REPORT_NOT_FOUND",404);if(hash(r.snapshot_json)!==r.sha256)fail("SEO_REPORT_INTEGRITY_ERROR",500);return serialize(r,true);}
 const save=db.transaction((kind,trigger,range,actor)=>{
  if(!KINDS.includes(kind)||!["MANUAL","SCHEDULED"].includes(trigger))fail("SEO_REPORT_INVALID_KIND");
  if(trigger==="SCHEDULED"&&kind==="CUSTOM")fail("SEO_REPORT_INVALID_KIND");
  const p=period(range,clock());
  if(trigger==="SCHEDULED"){const old=db.prepare("SELECT id FROM seo_reports WHERE kind=? AND period_start=? AND period_end=? AND trigger='SCHEDULED'").get(kind,p.current.start,p.current.end);if(old)return {report:get(old.id),cached:true};}
  if(trigger==="MANUAL"&&db.prepare("SELECT COUNT(*) n FROM seo_reports WHERE trigger='MANUAL' AND created_at>=?").get(iso(clock()-DAY)).n>=20)fail("SEO_REPORT_LOCAL_QUOTA",429);
  const s=dashboard(range),payload=JSON.stringify(s),reportId=id();
  if(Buffer.byteLength(payload)>12*1024*1024)fail("SEO_REPORT_SIZE_LIMIT",409);
  db.prepare("INSERT INTO seo_reports(id,kind,trigger,period_start,period_end,status,snapshot_json,sha256,created_at,created_by) VALUES(?,?,?,?,?,?,?,?,?,?)").run(reportId,kind,trigger,s.period.current.start,s.period.current.end,s.report_status,payload,hash(payload),s.generated_at,actor);
  return {report:get(reportId),cached:false};
 });
 function generate(input,actor){
  if(input.confirm!==true)fail("SEO_REPORT_CONFIRMATION_REQUIRED");
  const kind=input.kind||"CUSTOM";if(!KINDS.includes(kind))fail("SEO_REPORT_INVALID_KIND");
  if(kind!=="CUSTOM"&&(input.start!==undefined||input.end!==undefined||input.days!==undefined))fail("SEO_REPORT_INVALID_PERIOD");
  return save.immediate(kind,"MANUAL",kind==="CUSTOM"?input:calendarPeriod(kind,clock()),actor);
 }
 function list(q={}){
  const offset=Number(q.offset??0),limit=Number(q.limit??25);if(!Number.isSafeInteger(offset)||offset<0||!Number.isInteger(limit)||limit<1||limit>100||q.kind&&!KINDS.includes(q.kind))fail("SEO_REPORT_INVALID_FILTER");
  const where=q.kind?"WHERE kind=?":"",args=q.kind?[q.kind]:[];
  return {items:db.prepare("SELECT id,kind,trigger,period_start,period_end,status,sha256,created_at,created_by FROM seo_reports "+where+" ORDER BY created_at DESC,rowid DESC LIMIT ? OFFSET ?").all(...args,limit,offset),total:db.prepare("SELECT COUNT(*) n FROM seo_reports "+where).get(...args).n,offset,limit};
 }
 async function sync(input){
  if(input.confirm!==true)fail("SEO_REPORT_CONFIRMATION_REQUIRED");
  if(!["SEARCH_CONSOLE","GA4"].includes(input.provider)||!["current","previous"].includes(input.window)||!["date","query"].includes(input.dimension??"date")||input.provider==="GA4"&&input.dimension==="query")fail("SEO_REPORT_INVALID_SYNC");
  const p=period(input,clock()),request=requestFor(input.provider,p[input.window],input.dimension??"date");
  const resource=measurement.status().find(x=>x.provider===input.provider)?.resource;
  if(input.provider==="SEARCH_CONSOLE"&&resource&&!scopeContains(resource,origin+"/"))fail("SEO_REPORT_PROPERTY_SCOPE_MISMATCH",409);
  return measurement.sync(input.provider,measurement.report(input.provider,request));
 }
 async function scheduled(kind,{cursor={}}={}){
  const range=calendarPeriod(kind,clock()),p=period(range,clock()),scope=range.start+"|"+range.end;
  if(db.prepare("SELECT 1 FROM seo_reports WHERE kind=? AND period_start=? AND period_end=? AND trigger='SCHEDULED'").get(kind,range.start,range.end))return {status:"SKIPPED",detail:{reason:"PERIOD_ALREADY_REPORTED",period:range},cursor:{}};
  const plan=["current","previous"].flatMap(window=>[{provider:"SEARCH_CONSOLE",window,dimension:"date"},{provider:"GA4",window,dimension:"date"},{provider:"SEARCH_CONSOLE",window,dimension:"query"}]);
  let index=cursor.scope===scope&&Number.isInteger(cursor.index)?cursor.index:0;
  if(index<0||index>plan.length)index=0;
  let attempts=cursor.scope===scope&&Array.isArray(cursor.attempts)?cursor.attempts.slice(0,6):[];
  // A bounded provider request per scheduler claim. Exact saved measurements need no new request.
  while(index<plan.length){
   const q=plan[index++],w=sourceWindow(q.provider,p[q.window],q.dimension);
   if(w.status==="MEASURED"||w.status==="NO_DATA"||w.status==="LIMITED")continue;
   const state=measurement.status().find(x=>x.provider===q.provider)?.status;
   if(!w.syncable||!state||["DISABLED","BLOCKED_EXTERNAL_CONFIGURATION"].includes(state)){attempts.push({...q,status:"SKIPPED",reason:w.status==="SCOPE_MISMATCH"?"SEO_REPORT_PROPERTY_SCOPE_MISMATCH":!w.syncable?"PROVIDER_RETENTION_LIMIT":state??"NOT_CONFIGURED"});continue;}
   try{const r=await measurement.sync(q.provider,requestFor(q.provider,p[q.window],q.dimension));attempts.push({...q,status:r.status,reference:r.measurement?.id??null});}
   catch(e){const code=/^(SEO_|GOOGLE_OAUTH_)[A-Z0-9_]{1,100}$/.test(e.seoCode||e.message||"")?(e.seoCode||e.message):"SEO_REPORT_PROVIDER_FAILED";attempts.push({...q,status:"ERROR",error:code});}
   return {status:"CONTINUE",detail:{kind,period:range,completed:index,total:plan.length},cursor:{scope,index,attempts}};
  }
  const r=save.immediate(kind,"SCHEDULED",range,"SEO_SCHEDULER");
  return {status:r.report.status==="COMPLETE"?"SUCCESS":"PARTIAL",detail:{report_id:r.report.id,period:range,provider_attempts:attempts},cursor:{}};
 }
 return {dashboard,generate,get,list,sync,scheduled};
}
function registerSeoReportingRoutes({app,db,auth,admin,noStore,audit,measurement}){
 const service=createSeoReporting({db,measurement});
 const wrap=fn=>async(req,res)=>{try{return res.json(await fn(req));}catch(e){if(!e.status)throw e;res.status(e.status).json({error:e.seoCode||e.message});}};
 app.get("/api/seo/dashboard",auth,admin,noStore,wrap(req=>service.dashboard(req.query)));
 app.post("/api/seo/dashboard/sync",auth,admin,noStore,wrap(async req=>{const r=await service.sync(req.body||{});audit(req,"SYNC","marketing_seo",req.body.provider,null,{report_id:r.measurement?.id??null},1,"Exact-period dashboard sync");return r;}));
 app.get("/api/seo/reports",auth,admin,noStore,wrap(req=>service.list(req.query)));
 app.post("/api/seo/reports",auth,admin,noStore,wrap(req=>{const r=service.generate(req.body||{},req.user.id);audit(req,"CREATE","marketing_seo",r.report.id,null,{kind:r.report.kind,status:r.report.status,sha256:r.report.sha256},1,"Immutable SEO management report");return r;}));
 app.get("/api/seo/reports/:id",auth,admin,noStore,wrap(req=>service.get(req.params.id)));
 app.get("/api/seo/reports/:id/export",auth,admin,noStore,(req,res)=>{try{const r=service.get(req.params.id),format=req.query.format||"csv";if(!["csv","json"].includes(format))fail("SEO_REPORT_INVALID_FORMAT");res.setHeader("Content-Disposition","attachment; filename=\"klavierhaus-seo-"+r.period_start+"-"+r.period_end+"-"+r.id.slice(0,8)+"."+format+"\"");if(format==="csv")return res.type("text/csv; charset=utf-8").send(reportCsv(r));return res.json(r);}catch(e){if(!e.status)throw e;res.status(e.status).json({error:e.seoCode||e.message});}});
 return service;
}
module.exports={period,calendarPeriod,delta,daySeries,reportCsv,createSeoReporting,registerSeoReportingRoutes};
