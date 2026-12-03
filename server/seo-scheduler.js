"use strict";

const crypto=require("node:crypto");
const {inventory}=require("./seo-audit-engine");
const id=()=>crypto.randomUUID(),iso=t=>new Date(t).toISOString();
const HOUR=3600000,DAY=24*HOUR,ORIGIN="https://klavierhaus.com";
const DEFINITIONS={
 HEALTH:{interval:900,enabled:true},SITEMAP:{interval:3600,enabled:true},AUDIT:{interval:86400,enabled:true},
 GSC:{interval:86400,enabled:true},GA4:{interval:86400,enabled:true},CLARITY:{interval:86400,enabled:true},GSC_SITEMAPS:{interval:86400,enabled:true},GSC_INSPECT:{interval:21600,enabled:true},
 FIELD_PERFORMANCE:{interval:3600,enabled:true},LAB_PERFORMANCE:{interval:7200,enabled:true},
 COMPETITORS:{interval:7200,enabled:false},KEYWORD_VOLUME:{interval:86400,enabled:false},ALERT_RECONCILE:{interval:300,enabled:true},REPORT_WEEKLY:{interval:86400,enabled:true},REPORT_MONTHLY:{interval:86400,enabled:true}
};
const safeError=e=>/^(?:SEO_|GOOGLE_OAUTH_)[A-Z0-9_]{1,100}$/.test(e?.seoCode||e?.message||"")?(e.seoCode||e.message):"SEO_SCHEDULER_OPERATION_FAILED";
const fail=(code,status=400)=>{throw Object.assign(Error(code),{seoCode:code,status});};
function createScheduler({db,handlers,env=process.env,clock=Date.now,isSuspended=()=>false,onResult=()=>{},definitions=DEFINITIONS,intervalMs=15000,logger=console}){
 let timer=null,working=false,stopped=true;
 const instance=id(),enabled=()=>env.SEO_SCHEDULER_ENABLED==="true";
 const now=()=>iso(clock());
 db.transaction(()=>{
  const insert=db.prepare("INSERT OR IGNORE INTO seo_scheduled_jobs(job_key,enabled,interval_seconds,next_run_at,revision) VALUES(?,?,?,?,?)");
  for(const [key,d] of Object.entries(definitions))insert.run(key,d.enabled?1:0,d.interval,now(),id());
  db.prepare("INSERT OR IGNORE INTO seo_runtime_state(singleton) VALUES(1)").run();
 })();
 function row(key){
  if(!Object.hasOwn(definitions,key))fail("SEO_SCHEDULER_UNKNOWN_JOB",404);
  const r=db.prepare("SELECT * FROM seo_scheduled_jobs WHERE job_key=?").get(key);if(!r)fail("SEO_SCHEDULER_UNKNOWN_JOB",404);return r;
 }
 const serialize=r=>{const {lease_token,cursor_json,...rest}=r;return {...rest,enabled:Boolean(r.enabled),lease_active:Date.parse(r.lease_until||"")>clock(),cursor:JSON.parse(cursor_json)};};
 function overview(){
  const state=db.prepare("SELECT heartbeat_at,instance_id FROM seo_runtime_state WHERE singleton=1").get(),live=state.heartbeat_at&&clock()-Date.parse(state.heartbeat_at)<5*60*1000;
  return {runtime_enabled:enabled(),process_running:Boolean(timer),heartbeat_at:state.heartbeat_at||null,heartbeat_fresh:Boolean(live),suspended:Boolean(isSuspended()),status:!enabled()?"DISABLED":isSuspended()?"SUSPENDED":live?"RUNNING":"NOT_OBSERVED",jobs:Object.keys(definitions).map(k=>serialize(row(k)))};
 }
 function history(query={}){
  const limit=Number(query.limit||50),offset=Number(query.offset||0);
  if(!Number.isInteger(limit)||limit<1||limit>200||!Number.isSafeInteger(offset)||offset<0)fail("SEO_SCHEDULER_INVALID_PAGE");
  const args=[],where=query.job_key?(row(query.job_key),args.push(query.job_key),"WHERE job_key=?"):"";
  const total=db.prepare("SELECT COUNT(*) n FROM seo_job_runs "+where).get(...args).n;
  const items=db.prepare("SELECT * FROM seo_job_runs "+where+" ORDER BY started_at DESC,rowid DESC LIMIT ? OFFSET ?").all(...args,limit,offset).map(r=>{const {result_json,...rest}=r;return {...rest,result:result_json?JSON.parse(result_json):null};});
  return {items,total,offset,limit};
 }
 const configure=db.transaction((key,input)=>{
  const old=row(key);if(input.revision!==old.revision)fail("SEO_SCHEDULER_REVISION_CONFLICT",409);
  if(typeof input.enabled!=="boolean")fail("SEO_SCHEDULER_INVALID_FIELD");
  if(Date.parse(old.lease_until||"")>clock())fail("SEO_SCHEDULER_RUNNING",409);
  // Fixed safe cadences; user may enable/disable, not bypass quotas.
  db.prepare("UPDATE seo_scheduled_jobs SET enabled=?,next_run_at=?,revision=? WHERE job_key=?").run(input.enabled?1:0,input.enabled&&!old.enabled?now():old.next_run_at,id(),key);
  return serialize(row(key));
 });
 const queue=db.transaction((key,input)=>{
  if(input.confirm!==true)fail("SEO_SCHEDULER_CONFIRMATION_REQUIRED");
  const r=row(key);if(!enabled()||isSuspended())fail("SEO_SCHEDULER_RUNTIME_DISABLED",409);
  if(!r.enabled)fail("SEO_SCHEDULER_JOB_DISABLED",409);
  if(Date.parse(r.lease_until||"")>clock())fail("SEO_SCHEDULER_RUNNING",409);
  if(r.last_started_at&&clock()-Date.parse(r.last_started_at)<60000)fail("SEO_SCHEDULER_COOLDOWN",429);
  db.prepare("UPDATE seo_scheduled_jobs SET next_run_at=?,revision=? WHERE job_key=?").run(now(),id(),key);return serialize(row(key));
 });
 const acquire=db.transaction(()=>{
  const stamp=now(),expired=db.prepare("SELECT job_key,lease_token FROM seo_scheduled_jobs WHERE lease_token IS NOT NULL AND lease_until<=?").all(stamp);
  for(const r of expired){
   db.prepare("UPDATE seo_job_runs SET status='INTERRUPTED',error_code='SEO_SCHEDULER_LEASE_EXPIRED',finished_at=? WHERE id=? AND status='RUNNING'").run(stamp,r.lease_token);
   db.prepare("UPDATE seo_scheduled_jobs SET lease_token=NULL,lease_until=NULL,last_status='INTERRUPTED',last_error='SEO_SCHEDULER_LEASE_EXPIRED',last_finished_at=?,consecutive_failures=consecutive_failures+1,next_run_at=?,revision=? WHERE job_key=?").run(stamp,iso(clock()+60000),id(),r.job_key);
  }
  if(db.prepare("SELECT 1 FROM seo_scheduled_jobs WHERE lease_token IS NOT NULL AND lease_until>?").get(stamp))return null;
  const due=db.prepare("SELECT * FROM seo_scheduled_jobs WHERE enabled=1 AND next_run_at<=? ORDER BY next_run_at,CASE job_key WHEN 'HEALTH' THEN 0 WHEN 'SITEMAP' THEN 1 WHEN 'ALERT_RECONCILE' THEN 2 WHEN 'AUDIT' THEN 3 ELSE 4 END,job_key LIMIT 1").get(stamp);
  if(!due)return null;
  const runId=id();db.prepare("UPDATE seo_scheduled_jobs SET lease_token=?,lease_until=?,last_started_at=?,last_status='RUNNING',revision=? WHERE job_key=?").run(runId,iso(clock()+5*60000),stamp,id(),due.job_key);
  db.prepare("INSERT INTO seo_job_runs(id,job_key,status,started_at) VALUES(?,?,'RUNNING',?)").run(runId,due.job_key,stamp);
  return {job:due,runId,cursor:JSON.parse(due.cursor_json)};
 });
 const finish=db.transaction((claim,result)=>{
  const current=row(claim.job.job_key);
  if(current.lease_token!==claim.runId)return null;
  const status=result.status,errorCode=result.error_code||null,failed=["BLOCKED","ERROR"].includes(status),failures=failed?current.consecutive_failures+1:status==="CONTINUE"?current.consecutive_failures:0;
  const normal=current.interval_seconds*1000,delay=status==="CONTINUE"?Math.max(15000,Math.min(5*60000,result.delay_ms||30000)):status==="BLOCKED"?Math.max(normal,6*HOUR):status==="ERROR"?Math.max(60000,Math.min(normal,Math.min(6*HOUR,60000*2**Math.min(failures,8)))):normal;
  const stamp=now();
  db.prepare("UPDATE seo_scheduled_jobs SET lease_token=NULL,lease_until=NULL,last_status=?,last_error=?,last_finished_at=?,next_run_at=?,consecutive_failures=?,cursor_json=?,revision=? WHERE job_key=?").run(status,errorCode,stamp,iso(clock()+delay),failures,JSON.stringify(result.cursor??claim.cursor),id(),current.job_key);
  db.prepare("UPDATE seo_job_runs SET status=?,error_code=?,result_json=?,finished_at=? WHERE id=? AND status='RUNNING'").run(status,errorCode,JSON.stringify(result.detail||{}),stamp,claim.runId);
  return {job_key:current.job_key,status,error_code:errorCode,id:claim.runId,detail:result.detail||{}};
 });
 async function tick(){
  if(!enabled()||working)return null;
  db.prepare("UPDATE seo_runtime_state SET heartbeat_at=?,instance_id=? WHERE singleton=1").run(now(),instance);
  if(isSuspended())return null;
  working=true;
  let claim;
  try{
   claim=acquire.immediate();if(!claim)return null;
   let result;
   try{
    if(typeof handlers[claim.job.job_key]!=="function")fail("SEO_SCHEDULER_HANDLER_MISSING",500);
    result=await handlers[claim.job.job_key]({cursor:claim.cursor,runId:claim.runId,job:serialize(claim.job)});
    if(!result||!["SUCCESS","PARTIAL","CONTINUE","SKIPPED","BLOCKED","ERROR"].includes(result.status))fail("SEO_SCHEDULER_INVALID_RESULT",500);
   }catch(e){const code=safeError(e);result={status:/CONFIGURATION_REQUIRED|EXTERNAL_CONFIGURATION|PERMISSION_REVIEW_EXPIRED|GEO_VERIFICATION_REQUIRED|ACCESS_DENIED/.test(code)?"BLOCKED":"ERROR",error_code:code};}
   const saved=finish.immediate(claim,result);if(saved)try{await onResult(saved);}catch(e){logger.warn("[SEO-ALERTS]",safeError(e));}
   return saved;
  }finally{working=false;}
 }
 function start(){
  if(timer||!enabled())return false;
  stopped=false;const loop=()=>{if(!stopped)void tick().catch(e=>logger.warn("[SEO-SCHEDULER]",safeError(e)));};
  timer=setInterval(loop,intervalMs);timer.unref?.();loop();return true;
 }
 function stop(){stopped=true;if(timer)clearInterval(timer);timer=null;}
 return {overview,history,configure:(key,input)=>configure.immediate(key,input),queue:(key,input)=>queue.immediate(key,input),tick,start,stop};
}
function createSeoJobs({db,performance,alerts,audit,measurement,competitors,research,store,reporting,origin=ORIGIN}){
 const result=(status,detail={},extras={})=>({status,detail,...extras});
 const skip=reason=>result("SKIPPED",{reason});
 const blocked=code=>result("BLOCKED",{reason:code},{error_code:code});
 function providerReady(provider){
  const s=measurement.status().find(x=>x.provider===provider)?.status;
  return s==="DISABLED"?skip("PROVIDER_DISABLED"):s==="BLOCKED_EXTERNAL_CONFIGURATION"||!s?blocked("SEO_EXTERNAL_CONFIGURATION_REQUIRED"):null;
 }
 const sync=provider=>async()=>{const guard=providerReady(provider);if(guard)return guard;const r=await measurement.sync(provider,{});return result("SUCCESS",{provider,observed_at:r.measurement?.observed_at??null});};
 const measure=source=>async()=>{
  const ready=performance.status({source});if(ready==="DISABLED")return skip("PROVIDER_DISABLED");if(ready!=="READY")return blocked("SEO_PERFORMANCE_CONFIGURATION_REQUIRED");
  const t=performance.nextTarget(source);if(!t)return skip("NO_PUBLISHED_TARGET");
  const r=await performance.measure({...t,confirm:true},"SEO_SCHEDULER");alerts.performance(r);
  return result(r.status==="SUCCESS"?"SUCCESS":r.status==="NO_DATA"?"PARTIAL":"ERROR",{measurement_id:r.id,source,target:t.target,device:t.device,observation_status:r.status},{error_code:r.error_code});
 };
 return {
  HEALTH:async()=>{const r=await alerts.monitor("HEALTH");return result("SUCCESS",r);},
  SITEMAP:async()=>{const r=await alerts.monitor("SITEMAP");return result("SUCCESS",r);},
  AUDIT:async({cursor})=>{
   const active=audit.overview().active;
   let run;
   if(cursor.run_id){
    run=audit.read(cursor.run_id);
    if(run.status==="CANCELLED")return result("SKIPPED",{run_id:run.id,reason:"OPERATOR_CANCELLED"},{cursor:{}});
    if(["COMPLETE","PARTIAL","ERROR"].includes(run.status)){alerts.reconcileAudit();return result(run.status==="COMPLETE"?"SUCCESS":run.status,{run_id:run.id,summary:run.summary},{cursor:{},error_code:run.error_code});}
   }else{
    if(active){const owner=db.prepare("SELECT created_by FROM seo_audit_runs WHERE id=?").get(active.id)?.created_by;if(owner==="SEO_SCHEDULER")return result("CONTINUE",{run_id:active.id,reason:"RECOVERED_SCHEDULED_AUDIT"},{cursor:{run_id:active.id}});return result("CONTINUE",{reason:"MANUAL_AUDIT_ACTIVE"},{delay_ms:5*60000,cursor:{}});}
    run=audit.start({confirm:true,external_links:false},"SEO_SCHEDULER");
    // Save the association before the first network batch. On a restart the scheduler
    // resumes only its own run, not an operator-paused manual run.
    return result("CONTINUE",{run_id:run.id,progress:run.progress},{cursor:{run_id:run.id}});
   }
   if(run.lease_active)return result("CONTINUE",{run_id:run.id,reason:"AUDIT_BATCH_BUSY"},{cursor:{run_id:run.id}});
   run=await audit.step(run.id);
   if(["PENDING","RUNNING"].includes(run.status))return result("CONTINUE",{run_id:run.id,progress:run.progress},{cursor:{run_id:run.id}});
   alerts.reconcileAudit();return result(run.status==="COMPLETE"?"SUCCESS":run.status==="CANCELLED"?"SKIPPED":run.status,{run_id:run.id,summary:run.summary},{cursor:{},error_code:run.error_code});
  },
  GSC:sync("SEARCH_CONSOLE"),GA4:sync("GA4"),CLARITY:sync("CLARITY"),
  GSC_SITEMAPS:async()=>{const guard=providerReady("SEARCH_CONSOLE");if(guard)return guard;const r=await measurement.sitemap();return result("SUCCESS",{observed_at:r.measurement?.observed_at??null});},
  GSC_INSPECT:async()=>{
   const guard=providerReady("SEARCH_CONSOLE");if(guard)return guard;const scope=measurement.indexing(),candidate=scope.items.filter(p=>p.url.startsWith(origin+"/")).sort((a,b)=>(a.observation?.observed_at||"").localeCompare(b.observation?.observed_at||"")||a.url.localeCompare(b.url))[0];
   if(!candidate)return skip("NO_CANONICAL_PROPERTY_TARGET");if(candidate.observation&&Date.now()-Date.parse(candidate.observation.observed_at)<7*DAY)return skip("ALL_TARGETS_FRESH");
   const r=await measurement.inspect({page_key:candidate.page_key,language:candidate.language});return result("SUCCESS",{url:candidate.url,observed_at:r.measurement?.observed_at??null});
  },
  FIELD_PERFORMANCE:measure("CRUX"),LAB_PERFORMANCE:measure("LIGHTHOUSE"),
  COMPETITORS:async()=>{
   const candidates=db.prepare("SELECT id,origin FROM seo_competitors WHERE status='ACTIVE' AND permission_reviewed_at>=?").all(iso(Date.now()-180*DAY)).flatMap(c=>["en","hu"].map(language=>({...c,language,last:db.prepare("SELECT MAX(started_at) last FROM seo_competitor_snapshots WHERE competitor_id=? AND json_extract(request_json,'$.language')=?").get(c.id,language).last||""}))).sort((a,b)=>a.last.localeCompare(b.last)||a.id.localeCompare(b.id));
   const c=candidates[0];if(!c)return skip("NO_REVIEWED_COMPETITORS");if(c.last&&Date.now()-Date.parse(c.last)<7*DAY)return skip("ALL_COMPETITORS_FRESH");
   const ids=competitors.keywordOptions({language:c.language}).items.slice(0,100).map(k=>k.id),r=await competitors.analyze(c.id,{confirm:true,language:c.language,page_limit:8,keyword_ids:ids},"SEO_SCHEDULER");
   return result(r.status==="SUCCESS"?"SUCCESS":r.status==="PARTIAL"?"PARTIAL":"ERROR",{competitor_id:c.id,language:c.language,snapshot_id:r.id},{error_code:r.error_code});
  },
  KEYWORD_VOLUME:async()=>{
   const cfg=research.configuration();if(cfg.status==="DISABLED")return skip("PROVIDER_DISABLED");if(cfg.status!=="READY")return blocked("SEO_RESEARCH_EXTERNAL_CONFIGURATION_REQUIRED");
   // Only previously linked, active provider-backed catalogue identities. Never create
   // new keywords or silently expand the original market scope in an automatic job.
   const rows=db.prepare("SELECT k.id,k.phrase,k.phrase_key,k.language,k.country,k.region,g.resource_name,g.name,g.verified_at,MAX(m.observed_at) last FROM seo_keywords k JOIN seo_keyword_metrics m ON m.keyword_id=k.id JOIN seo_keyword_research_links l ON l.metric_id=m.id JOIN seo_keyword_research_runs r ON r.id=l.run_id JOIN seo_keyword_geo_targets g ON g.resource_name=json_extract(r.request_json,'$.geo_target') WHERE k.status='ACTIVE' AND r.source='GOOGLE_ADS_KEYWORD_PLANNER' AND r.resource=? AND r.status='SUCCESS' AND k.language=json_extract(r.request_json,'$.language') AND k.country=json_extract(r.request_json,'$.country') AND k.region=json_extract(r.request_json,'$.region') GROUP BY k.id,g.resource_name ORDER BY last,k.id").all(cfg.customer_id);
   const due=rows.filter(r=>Date.now()-Date.parse(r.last)>=30*DAY),first=due[0];if(!first)return skip(rows.length?"ALL_LINKED_KEYWORDS_FRESH":"NO_PREVIOUSLY_APPROVED_LINKED_KEYWORDS");
   if(Date.now()-Date.parse(first.verified_at)>=30*DAY){
    const g=await research.geo({country:first.country,name:first.name,force:true},"SEO_SCHEDULER");
    if(!g.items.some(x=>x.resource_name===first.resource_name))return blocked("SEO_RESEARCH_GEO_VERIFICATION_REQUIRED");
   }
   const batch=due.filter(r=>r.language===first.language&&r.country===first.country&&r.region===first.region&&r.resource_name===first.resource_name&&r.phrase.length<=80&&r.phrase.split(/\s+/).length<=10).slice(0,100);
   if(!batch.length)return blocked("SEO_RESEARCH_SEED_LIMIT");
   const r=await research.research({mode:"HISTORICAL",language:first.language,country:first.country,geo_target:first.resource_name,keywords:batch.map(x=>x.phrase)},"SEO_SCHEDULER");
   const normalized=s=>String(s).normalize("NFKC").trim().replace(/\s+/gu," ").toLocaleLowerCase("en-US"),wanted=new Set(batch.map(x=>normalized(x.phrase)));
   if(r.request.language!==first.language||r.request.country!==first.country||r.request.region!==first.region||r.request.geo_target!==first.resource_name)return blocked("SEO_RESEARCH_CONFIGURATION_CHANGED");
   const {keys,applied}=db.transaction(()=>{const active=new Set(db.prepare("SELECT phrase_key FROM seo_keywords WHERE status='ACTIVE' AND language=? AND country=? AND region=?").all(first.language,first.country,first.region).map(k=>k.phrase_key));const keys=(r.result?.rows||[]).filter(x=>wanted.has(normalized(x.phrase))&&active.has(normalized(x.phrase))).map(x=>x.key);const applied=keys.length?research.apply(r.id,{confirm:true,keys},"SEO_SCHEDULER"):null;if(applied?.created)throw Error("SEO_RESEARCH_UNEXPECTED_CATALOGUE_CREATION");return {keys,applied};})();
   return result(keys.length===batch.length?"SUCCESS":"PARTIAL",{research_id:r.id,requested:batch.length,matched:keys.length,linked:applied?.linked??0,unmatched:batch.length-keys.length});
  },
  REPORT_WEEKLY:ctx=>reporting.scheduled("WEEKLY",ctx),REPORT_MONTHLY:ctx=>reporting.scheduled("MONTHLY",ctx),
  ALERT_RECONCILE:async()=>{alerts.reconcileAudit();alerts.reconcilePerformance();alerts.overdue(audit.overview());for(const r of db.prepare("SELECT j.* FROM seo_job_runs j WHERE j.job_key<>'ALERT_RECONCILE' AND j.status IN ('SUCCESS','BLOCKED','ERROR','INTERRUPTED') AND NOT EXISTS(SELECT 1 FROM seo_job_runs later WHERE later.job_key=j.job_key AND later.status IN ('SUCCESS','BLOCKED','ERROR','INTERRUPTED') AND (later.started_at>j.started_at OR (later.started_at=j.started_at AND later.rowid>j.rowid)))").all())alerts.scheduler(r.job_key,r.status,r.error_code,r.id);return result("SUCCESS");}
 };
}
function registerSeoRuntimeRoutes({app,db,auth,admin,requireSuperadmin,noStore,audit,env,notifications,websiteBaseUrl,isSuspended,performance,auditService,measurementService,competitorService,researchService,store,reporting}){
 const {createSeoAlerts}=require("./seo-alerts");
 const alerts=createSeoAlerts({db,notifications,websiteBaseUrl}),handlers=createSeoJobs({db,performance,alerts,audit:auditService,measurement:measurementService,competitors:competitorService,research:researchService,store,reporting});
 const scheduler=createScheduler({db,handlers,env,isSuspended,onResult:r=>alerts.scheduler(r.job_key,r.status,r.error_code,r.id,r.detail)});
 const wrap=fn=>async(req,res)=>{try{return res.json(await fn(req));}catch(e){if(!e.status)throw e;return res.status(e.status).json({error:e.seoCode||e.message});}};
 const superOnly=requireSuperadmin||((_req,res)=>res.status(403).json({error:"PERMISSION_DENIED"}));
 app.get("/api/seo/alerts",auth,admin,noStore,wrap(req=>alerts.list(req.query)));
 app.get("/api/seo/alerts/:id",auth,admin,noStore,wrap(req=>alerts.detail(req.params.id)));
 app.get("/api/seo/scheduler",auth,admin,noStore,wrap(()=>scheduler.overview()));
 app.get("/api/seo/scheduler/history",auth,admin,noStore,wrap(req=>scheduler.history(req.query)));
 app.put("/api/seo/scheduler/jobs/:key",auth,superOnly,noStore,wrap(req=>{const r=scheduler.configure(req.params.key,req.body||{});audit(req,"UPDATE","marketing_seo",r.job_key,null,{enabled:r.enabled},1,"SEO scheduled job configuration");return r;}));
 app.post("/api/seo/scheduler/jobs/:key/queue",auth,superOnly,noStore,wrap(req=>{const r=scheduler.queue(req.params.key,req.body||{});audit(req,"QUEUE","marketing_seo",r.job_key,null,{next_run_at:r.next_run_at},1,"SEO scheduled job queued");return r;}));
 return {scheduler,alerts};
}
module.exports={DEFINITIONS,createScheduler,createSeoJobs,registerSeoRuntimeRoutes};
