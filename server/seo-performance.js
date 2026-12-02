"use strict";

const crypto=require("node:crypto");
const {inventory}=require("./seo-audit-engine");
const {createAuditNetwork}=require("./seo-audit-network");
const {siteOrigin}=require("./seo-crawler");
const DAY=86400000,ORIGIN="https://klavierhaus.com",DEVICES=["MOBILE","DESKTOP"];
const FIELDS={lcp_ms:"largest_contentful_paint",inp_ms:"interaction_to_next_paint",cls:"cumulative_layout_shift",fcp_ms:"first_contentful_paint",ttfb_ms:"experimental_time_to_first_byte"};
const THRESHOLDS={lcp_ms:[2500,4000],inp_ms:[200,500],cls:[0.1,0.25]};
const id=()=>crypto.randomUUID(),iso=()=>new Date().toISOString();
function fail(code,status=400){throw Object.assign(new Error(code),{seoCode:code,status});}
function number(v,max=600000){
 if(v===null||v===undefined)return null;
 if(typeof v!=="number"&&typeof v!=="string"||typeof v==="string"&&!/^\d+(?:\.\d+)?$/.test(v))fail("SEO_PERFORMANCE_INVALID_RESPONSE",502);
 const n=Number(v);if(!Number.isFinite(n)||n<0||n>max)fail("SEO_PERFORMANCE_INVALID_RESPONSE",502);return n;
}
function date(v){
 if(!v||!Number.isInteger(v.year)||!Number.isInteger(v.month)||!Number.isInteger(v.day))fail("SEO_PERFORMANCE_INVALID_RESPONSE",502);
 const s=String(v.year).padStart(4,"0")+"-"+String(v.month).padStart(2,"0")+"-"+String(v.day).padStart(2,"0");
 if(!Number.isFinite(Date.parse(s))||new Date(s).toISOString().slice(0,10)!==s)fail("SEO_PERFORMANCE_INVALID_RESPONSE",502);return s;
}
function rating(key,value){if(value===null||value===undefined)return "UNKNOWN";const [good,poor]=THRESHOLDS[key];return value<=good?"GOOD":value>poor?"POOR":"NEEDS_IMPROVEMENT";}
function verdict(metrics){
 const states=Object.fromEntries(Object.keys(THRESHOLDS).map(key=>[key,rating(key,metrics[key])]));
 return {ratings:states,verdict:Object.values(states).some(v=>v==="POOR"||v==="NEEDS_IMPROVEMENT")?"FAIL":Object.values(states).every(v=>v==="GOOD")?"PASS":"UNKNOWN"};
}
function normalizeCrux(payload,{scope,target,device}){
 const r=payload?.record,key=r?.key,form=device==="MOBILE"?"PHONE":"DESKTOP";
 if(!r||key?.formFactor!==form||key?.[scope==="ORIGIN"?"origin":"url"]!==target||!r.metrics||typeof r.metrics!=="object")fail("SEO_PERFORMANCE_SCOPE_MISMATCH",502);
 const start=date(r.collectionPeriod?.firstDate),end=date(r.collectionPeriod?.lastDate);
 if(Date.parse(end)-Date.parse(start)!==27*DAY||end>iso().slice(0,10))fail("SEO_PERFORMANCE_INVALID_RESPONSE",502);
 const metrics=Object.fromEntries(Object.entries(FIELDS).map(([k,v])=>[k,number(r.metrics[v]?.percentiles?.p75,k==="cls"?100:600000)]));
 if(Object.values(metrics).every(v=>v===null))return null;
 return {source:"CHROME_UX_REPORT",measurement:"FIELD_P75",scope,target,device,period_start:start,period_end:end,metrics,...verdict(metrics)};
}
function normalizeLighthouse(payload,{target,device}){
 const r=payload?.lighthouseResult;
 const requested=r?.requestedUrl,final=r?.finalDisplayedUrl||r?.finalUrl,form=r?.configSettings?.formFactor||r?.configSettings?.emulatedFormFactor;
 if(!r||requested!==target||final!==target||form!==device.toLowerCase())fail("SEO_PERFORMANCE_SCOPE_MISMATCH",502);
 if(r.runtimeError?.code&&r.runtimeError.code!=="NO_ERROR")fail("SEO_PERFORMANCE_LAB_RUNTIME_ERROR",502);
 const observed=Date.parse(r.fetchTime);
 if(!Number.isFinite(observed)||observed>Date.now()+300000||observed<Date.now()-DAY)fail("SEO_PERFORMANCE_INVALID_RESPONSE",502);
 const score=number(r.categories?.performance?.score,1);
 const fields={lcp_ms:"largest-contentful-paint",cls:"cumulative-layout-shift",fcp_ms:"first-contentful-paint",tbt_ms:"total-blocking-time",speed_index_ms:"speed-index"};
 const metrics=Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,number(r.audits?.[v]?.numericValue,k==="cls"?100:600000)]));
 if(score===null||metrics.lcp_ms===null||metrics.cls===null)fail("SEO_PERFORMANCE_INVALID_RESPONSE",502);
 const opportunities=Object.values(r.audits||{}).filter(a=>a?.details?.type==="opportunity"&&typeof a.id==="string").map(a=>({id:a.id.slice(0,100),title:String(a.title||"").slice(0,160),estimated_savings_ms:typeof a.details.overallSavingsMs==="number"&&Number.isFinite(a.details.overallSavingsMs)&&a.details.overallSavingsMs>=0?a.details.overallSavingsMs:null})).filter(a=>a.estimated_savings_ms!==null).sort((a,b)=>b.estimated_savings_ms-a.estimated_savings_ms).slice(0,10);
 return {source:"PAGESPEED_INSIGHTS_LIGHTHOUSE",measurement:"LAB_SINGLE_RUN",scope:"URL",target,device,observed_at:new Date(observed).toISOString(),lighthouse_version:String(r.lighthouseVersion||"").slice(0,40),score:Math.round(score*100),metrics,opportunities};
}
async function providerJson(fetchImpl,url,options){
 let response;
 try{response=await fetchImpl(url,{...options,redirect:"error",signal:AbortSignal.timeout(90000)});}catch(_){fail("SEO_PERFORMANCE_NETWORK_ERROR",502);}
 if(response.status===404&&options.method==="POST"){let missing;try{missing=await response.json();}catch(_){}if(missing?.error?.status==="NOT_FOUND")return null;fail("SEO_PERFORMANCE_HTTP_404",502);}
 if(!response.ok)fail(response.status===429?"SEO_PERFORMANCE_PROVIDER_QUOTA":response.status===401||response.status===403?"SEO_PERFORMANCE_ACCESS_DENIED":"SEO_PERFORMANCE_HTTP_"+response.status,response.status===429?429:502);
 try{
  const reader=response.body?.getReader();if(!reader)fail("SEO_PERFORMANCE_INVALID_RESPONSE",502);
  const chunks=[];let total=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.length;if(total>8*1024*1024){await reader.cancel();fail("SEO_PERFORMANCE_RESPONSE_LIMIT",502);}chunks.push(Buffer.from(value));}}finally{reader.releaseLock();}
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
 }catch(e){if(e.seoCode)throw e;fail("SEO_PERFORMANCE_INVALID_RESPONSE",502);}
}
function createSeoPerformance({db,env=process.env,origin=ORIGIN,fetchImpl=(...a)=>fetch(...a),network=createAuditNetwork()}){
 origin=siteOrigin(origin);
 let observer=()=>{};
 const config=()=>{const enabled=db.prepare("SELECT setting_value FROM app_settings WHERE setting_key='system_integrations_enabled'").get()?.setting_value!=="0";return {crux:{enabled:enabled&&env.SEO_CRUX_ENABLED==="true",configured:Boolean(env.SEO_CRUX_API_KEY)},lighthouse:{enabled:enabled&&env.SEO_PSI_ENABLED==="true",configured:Boolean(env.SEO_PSI_API_KEY)},scope:origin};};
 const targets=()=>inventory(db,origin).rows.filter(r=>r.kind==="PUBLISHED"&&r.expected.indexable).map(r=>({url:r.url,page_key:r.expected.page_key,language:r.expected.language}));
 const row=r=>{if(!r)return null;const {result_json,created_by,...rest}=r;return {...rest,result:result_json?JSON.parse(result_json):null};};
 const latest=(source,scope,target,device)=>row(db.prepare("SELECT * FROM seo_performance_measurements WHERE source=? AND scope=? AND target=? AND device=? ORDER BY started_at DESC,rowid DESC LIMIT 1").get(source,scope,target,device));
 function status(input){
  const cfg=config()[input.source==="CRUX"?"crux":"lighthouse"];
  return !cfg.enabled?"DISABLED":!cfg.configured?"BLOCKED_EXTERNAL_CONFIGURATION":"READY";
 }
 function validated(input){
  if(!["CRUX","LIGHTHOUSE"].includes(input.source)||!["ORIGIN","URL"].includes(input.scope)||!DEVICES.includes(input.device)||input.source==="LIGHTHOUSE"&&input.scope!=="URL")fail("SEO_PERFORMANCE_INVALID_SCOPE");
  const target=input.scope==="ORIGIN"?origin:input.target;
  if(input.scope==="URL"&&!targets().some(t=>t.url===target))fail("SEO_PERFORMANCE_TARGET_NOT_PUBLISHED");
  if(input.scope==="ORIGIN"&&input.target!==undefined&&input.target!==origin)fail("SEO_PERFORMANCE_TARGET_NOT_PUBLISHED");
  return {source:input.source,scope:input.scope,target,device:input.device};
 }
 const reserve=db.transaction((req,actor)=>{
  db.prepare("UPDATE seo_performance_measurements SET status='ERROR',error_code='SEO_PERFORMANCE_INTERRUPTED',finished_at=? WHERE status='RUNNING' AND started_at<?").run(iso(),new Date(Date.now()-180000).toISOString());
  if(db.prepare("SELECT 1 FROM seo_performance_measurements WHERE status='RUNNING'").get())fail("SEO_PERFORMANCE_RUNNING",409);
  const last=latest(req.source,req.scope,req.target,req.device);
  if(last&&Date.now()-Date.parse(last.started_at)<300000)return {cached:last};
  const count=db.prepare("SELECT COUNT(*) n FROM seo_performance_measurements WHERE source=? AND started_at>=?").get(req.source,new Date(Date.now()-DAY).toISOString()).n;
  if(count>=24)fail("SEO_PERFORMANCE_LOCAL_QUOTA",429);
  const runId=id();db.prepare("INSERT INTO seo_performance_measurements(id,source,scope,target,device,status,started_at,created_by) VALUES(?,?,?,?,?,'RUNNING',?,?)").run(runId,req.source,req.scope,req.target,req.device,iso(),actor);return {runId};
 });
 async function measure(input,actor){
  if(input.confirm!==true)fail("SEO_PERFORMANCE_CONFIRMATION_REQUIRED");
  const req=validated(input),ready=status(req);
  if(ready!=="READY")fail(ready==="DISABLED"?"SEO_PERFORMANCE_DISABLED":"SEO_PERFORMANCE_CONFIGURATION_REQUIRED",409);
  const reservation=reserve.immediate(req,actor);if(reservation.cached)return {...reservation.cached,cached:true};
  const runId=reservation.runId;
  try{
   let result;
   if(req.source==="CRUX"){
    const url=new URL("https://chromeuxreport.googleapis.com/v1/records:queryRecord");url.searchParams.set("key",env.SEO_CRUX_API_KEY);
    const payload=await providerJson(fetchImpl,url.href,{method:"POST",headers:{"Content-Type":"application/json",Accept:"application/json"},body:JSON.stringify({[req.scope==="ORIGIN"?"origin":"url"]:req.target,formFactor:req.device==="MOBILE"?"PHONE":"DESKTOP",metrics:Object.values(FIELDS)})});
    result=payload?normalizeCrux(payload,req):null;
   }else{
    // Never ask the lab provider to fetch a page our own public audit cannot verify.
    const n=network.session({origin}),observed=await n.inspectPage(req.target);
    if(!observed.html||observed.status!==200||observed.url!==req.target||observed.meta_noindex||observed.robots?.google_allowed!==true)fail("SEO_PERFORMANCE_PAGE_NOT_READY",409);
    const url=new URL("https://www.googleapis.com/pagespeedonline/v5/runPagespeed");url.search=new URLSearchParams({url:req.target,key:env.SEO_PSI_API_KEY,strategy:req.device.toLowerCase(),category:"performance"});
    result=normalizeLighthouse(await providerJson(fetchImpl,url.href,{method:"GET",headers:{Accept:"application/json"}}),req);
   }
   validated(req);if(status(req)!=="READY")fail("SEO_PERFORMANCE_CONFIGURATION_CHANGED",409);
   db.prepare("UPDATE seo_performance_measurements SET status=?,result_json=?,finished_at=? WHERE id=? AND status='RUNNING'").run(result?"SUCCESS":"NO_DATA",result?JSON.stringify(result):null,iso(),runId);
  }catch(e){
   const code=e.seoCode||"SEO_PERFORMANCE_OPERATION_FAILED";
   db.prepare("UPDATE seo_performance_measurements SET status='ERROR',error_code=?,finished_at=? WHERE id=? AND status='RUNNING'").run(code,iso(),runId);
  }
  const saved={...row(db.prepare("SELECT * FROM seo_performance_measurements WHERE id=?").get(runId)),cached:false};try{observer(saved);}catch(_){console.warn("[SEO-ALERTS] PERFORMANCE_RECONCILIATION_REQUIRED");}return saved;
 }
 function history(input){
  const req=validated(input),limit=input.limit===undefined?30:Number(input.limit);
  if(!Number.isInteger(limit)||limit<1||limit>100)fail("SEO_PERFORMANCE_INVALID_LIMIT");
  return {items:db.prepare("SELECT * FROM seo_performance_measurements WHERE source=? AND scope=? AND target=? AND device=? ORDER BY started_at DESC,rowid DESC LIMIT ?").all(req.source,req.scope,req.target,req.device,limit).map(row),status:status(req)};
 }
 function fieldForAudit(url){
  const observations=DEVICES.map(device=>{
   const r=latest("CRUX","URL",url,device),valid=r?.status==="SUCCESS"&&r.result?.period_end&&Date.now()-Date.parse(r.result.period_end)<=7*DAY;
   return {device,status:r?.status||"NOT_MEASURED",observed_at:r?.finished_at??null,period_end:r?.result?.period_end??null,metrics:valid?r.result.metrics:null,verdict:valid?r.result.verdict:"UNKNOWN"};
  });
  return {outcome:observations.some(x=>x.verdict==="FAIL")?"FAIL":observations.every(x=>x.verdict==="PASS")?"PASS":"UNKNOWN",observations};
 }
 function nextTarget(source){
  const rows=targets().flatMap(t=>DEVICES.map(device=>({source,scope:"URL",target:t.url,device})));
  if(source==="CRUX")for(const device of DEVICES)rows.push({source,scope:"ORIGIN",target:origin,device});
  return rows.map(t=>({...t,last:latest(t.source,t.scope,t.target,t.device)?.started_at||""})).sort((a,b)=>a.last.localeCompare(b.last)||a.target.localeCompare(b.target)||a.device.localeCompare(b.device))[0]||null;
 }
 function overview(){
  return {configuration:config(),targets:targets(),origin_fields:DEVICES.map(device=>latest("CRUX","ORIGIN",origin,device)),thresholds:THRESHOLDS,latest_attempts:db.prepare("SELECT * FROM seo_performance_measurements ORDER BY started_at DESC,rowid DESC LIMIT 20").all().map(row)};
 }
 return {config,targets,latest,measure,history,fieldForAudit,nextTarget,overview,status,setObserver:fn=>{observer=fn;}};
}
function registerPerformanceRoutes({app,db,auth,admin,noStore,audit,env}){
 const service=createSeoPerformance({db,env});
 const wrap=fn=>async(req,res)=>{try{return res.json(await fn(req));}catch(e){if(!e.status)throw e;return res.status(e.status).json({error:e.seoCode||e.message});}};
 app.get("/api/seo/performance",auth,admin,noStore,wrap(()=>service.overview()));
 app.get("/api/seo/performance/history",auth,admin,noStore,wrap(req=>service.history(req.query)));
 app.post("/api/seo/performance/measure",auth,admin,noStore,wrap(async req=>{const r=await service.measure(req.body||{},req.user.id);audit(req,"MEASURE","marketing_seo",r.id,null,{source:r.source,scope:r.scope,target:r.target,device:r.device,status:r.status},1,"SEO performance observation");return r;}));
 return service;
}
module.exports={createSeoPerformance,registerPerformanceRoutes,normalizeCrux,normalizeLighthouse,verdict,THRESHOLDS};
