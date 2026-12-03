"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const Database=require("better-sqlite3");
const {createSeoPerformance,normalizeCrux,normalizeLighthouse,verdict}=require("../server/seo-performance");
const {createSeoAlerts}=require("../server/seo-alerts");
const {createScheduler,createSeoJobs}=require("../server/seo-scheduler");
const {createNotificationCenter}=require("../server/notification-center");
const ORIGIN="https://klavierhaus.com",ROOT=ORIGIN+"/",DAY=86400000;
function setup(t){const db=new Database(":memory:");db.exec(fs.readFileSync(path.join(__dirname,"../server/schema.sql"),"utf8"));t.after(()=>db.close());return db;}
const dateObj=d=>({year:d.getUTCFullYear(),month:d.getUTCMonth()+1,day:d.getUTCDate()});
function crux(target=ROOT,device="MOBILE",scope="URL",metrics={lcp:2100,inp:170,cls:"0.08"}){
 const end=new Date(Date.now()-2*DAY),start=new Date(end-27*DAY),p75=value=>({percentiles:{p75:value}});
 return {record:{key:{[scope==="ORIGIN"?"origin":"url"]:target,formFactor:device==="MOBILE"?"PHONE":"DESKTOP"},collectionPeriod:{firstDate:dateObj(start),lastDate:dateObj(end)},metrics:{largest_contentful_paint:p75(metrics.lcp),interaction_to_next_paint:p75(metrics.inp),cumulative_layout_shift:p75(metrics.cls),first_contentful_paint:p75(1300),experimental_time_to_first_byte:p75(450)}}};
}
function lab(target=ROOT,device="DESKTOP"){
 return {lighthouseResult:{requestedUrl:target,finalDisplayedUrl:target,fetchTime:new Date().toISOString(),lighthouseVersion:"13.0.0",configSettings:{formFactor:device.toLowerCase()},categories:{performance:{score:0.91}},audits:{"largest-contentful-paint":{numericValue:1700},"cumulative-layout-shift":{numericValue:0.03},"total-blocking-time":{numericValue:120},"first-contentful-paint":{numericValue:1000},"speed-index":{numericValue:1500},op:{id:"unused-javascript",title:"Reduce unused JavaScript",details:{type:"opportunity",overallSavingsMs:250}}}}};
}
const response=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json"}});
test("CrUX p75 and Lighthouse lab validation distinguishes exact scope, device, nulls and thresholds",()=>{
 const a=normalizeCrux(crux(),{scope:"URL",target:ROOT,device:"MOBILE"});assert.equal(a.verdict,"PASS");assert.equal(a.metrics.cls,0.08);assert.equal(a.measurement,"FIELD_P75");assert.equal(Date.parse(a.period_end)-Date.parse(a.period_start),27*DAY);
 const bad=normalizeCrux(crux(ROOT,"DESKTOP","URL",{lcp:4100,inp:220,cls:0.11}),{scope:"URL",target:ROOT,device:"DESKTOP"});assert.equal(bad.verdict,"FAIL");assert.equal(bad.ratings.lcp_ms,"POOR");assert.equal(bad.ratings.inp_ms,"NEEDS_IMPROVEMENT");
 assert.equal(verdict({lcp_ms:2500,inp_ms:200,cls:0.1}).verdict,"PASS");assert.equal(verdict({lcp_ms:1000,inp_ms:null,cls:0.1}).verdict,"UNKNOWN");assert.equal(verdict({lcp_ms:null,inp_ms:501,cls:null}).verdict,"FAIL");
 assert.throws(()=>normalizeCrux(crux(ORIGIN,"MOBILE","ORIGIN"),{scope:"URL",target:ROOT,device:"MOBILE"}),{seoCode:"SEO_PERFORMANCE_SCOPE_MISMATCH"});
 assert.throws(()=>normalizeCrux(crux(ROOT,"DESKTOP"),{scope:"URL",target:ROOT,device:"MOBILE"}),{seoCode:"SEO_PERFORMANCE_SCOPE_MISMATCH"});
 const l=normalizeLighthouse(lab(),{target:ROOT,device:"DESKTOP"});assert.equal(l.score,91);assert.equal(l.metrics.tbt_ms,120);assert.equal(l.metrics.inp_ms,undefined);assert.equal(l.verdict,undefined);assert.equal(l.opportunities[0].estimated_savings_ms,250);
 assert.throws(()=>normalizeLighthouse(lab(ROOT,"MOBILE"),{target:ROOT,device:"DESKTOP"}),{seoCode:"SEO_PERFORMANCE_SCOPE_MISMATCH"});
 const redirect=lab();redirect.lighthouseResult.finalDisplayedUrl=ORIGIN+"/other";assert.throws(()=>normalizeLighthouse(redirect,{target:ROOT,device:"DESKTOP"}),{seoCode:"SEO_PERFORMANCE_SCOPE_MISMATCH"});
});

test("performance service persists source-specific measurements, no-data and errors, never substitutes origin data",async t=>{
 const db=setup(t),env={SEO_CRUX_ENABLED:"true",SEO_CRUX_API_KEY:"fixture-secret",SEO_PSI_ENABLED:"true",SEO_PSI_API_KEY:"fixture-lab-secret"};
 let calls=[],mode="good",preflight=true;
 const network={session:()=>({inspectPage:async target=>({html:preflight,status:preflight?200:null,url:target,meta_noindex:false,robots:{google_allowed:preflight}})})};
 const service=createSeoPerformance({db,env,network,fetchImpl:async(url,opts)=>{
  const u=new URL(url);calls.push({host:u.hostname,method:opts.method,body:opts.body});
  assert.equal(opts.redirect,"error");
  if(u.hostname==="chromeuxreport.googleapis.com"){
   assert.equal(u.searchParams.get("key"),"fixture-secret");const q=JSON.parse(opts.body);
   if(mode==="no_data")return response({error:{status:"NOT_FOUND"}},404);
   if(mode==="quota")return response({error:{message:"fixture-secret"}},429);
   return response(crux(q.origin||q.url,q.formFactor==="PHONE"?"MOBILE":"DESKTOP",q.origin?"ORIGIN":"URL"));
  }
  assert.equal(u.hostname,"www.googleapis.com");assert.equal(u.searchParams.get("key"),"fixture-lab-secret");assert.equal(u.searchParams.get("url"),ROOT);
  return response(lab(ROOT,u.searchParams.get("strategy").toUpperCase()));
 }});
 const measure=(source,scope,device,target)=>service.measure({source,scope,device,target,confirm:true},"fixture");
 await assert.rejects(measure("CRUX","URL","MOBILE","https://evil.example.com/"),{seoCode:"SEO_PERFORMANCE_TARGET_NOT_PUBLISHED"});
 await assert.rejects(service.measure({source:"CRUX",scope:"URL",device:"MOBILE",target:ROOT},"fixture"),{seoCode:"SEO_PERFORMANCE_CONFIRMATION_REQUIRED"});
 assert.equal(calls.length,0);
 const origin=await measure("CRUX","ORIGIN","MOBILE",ORIGIN);assert.equal(origin.status,"SUCCESS");assert.equal(service.fieldForAudit(ROOT).outcome,"UNKNOWN");
 const mobile=await measure("CRUX","URL","MOBILE",ROOT);assert.equal(mobile.status,"SUCCESS");assert.equal(service.fieldForAudit(ROOT).outcome,"UNKNOWN");
 const cached=await measure("CRUX","URL","MOBILE",ROOT);assert.equal(cached.id,mobile.id);assert.equal(cached.cached,true);
 const desktop=await measure("CRUX","URL","DESKTOP",ROOT);assert.equal(desktop.status,"SUCCESS");assert.equal(service.fieldForAudit(ROOT).outcome,"PASS");
 const lh=await measure("LIGHTHOUSE","URL","DESKTOP",ROOT);assert.equal(lh.result.score,91);assert.equal(service.fieldForAudit(ROOT).outcome,"PASS");
 db.prepare("UPDATE seo_performance_measurements SET started_at='2025-01-01T00:00:00.000Z' WHERE id=?").run(mobile.id);
 mode="no_data";const noData=await measure("CRUX","URL","MOBILE",ROOT);assert.equal(noData.status,"NO_DATA");assert.equal(noData.result,null);assert.equal(service.fieldForAudit(ROOT).outcome,"UNKNOWN");
 db.prepare("UPDATE seo_performance_measurements SET started_at='2025-01-01T00:00:00.000Z' WHERE id=?").run(desktop.id);
 mode="quota";const error=await measure("CRUX","URL","DESKTOP",ROOT);assert.equal(error.status,"ERROR");assert.equal(error.error_code,"SEO_PERFORMANCE_PROVIDER_QUOTA");assert.ok(!JSON.stringify(error).includes("fixture-secret"));
 preflight=false;const before=calls.length,blocked=await measure("LIGHTHOUSE","URL","MOBILE",ROOT);assert.equal(blocked.error_code,"SEO_PERFORMANCE_PAGE_NOT_READY");assert.equal(calls.length,before);
 env.SEO_CRUX_ENABLED="false";await assert.rejects(measure("CRUX","ORIGIN","DESKTOP",ORIGIN),{seoCode:"SEO_PERFORMANCE_DISABLED"});
 assert.equal(service.history({source:"CRUX",scope:"URL",target:ROOT,device:"MOBILE"}).items.length,2);
 assert.equal(service.nextTarget("CRUX").source,"CRUX");assert.deepEqual(db.pragma("foreign_key_check"),[]);
});

test("scheduler persists leases and cursor, recovers expired work, respects disable/suspension and backoff",async t=>{
 const db=setup(t),env={SEO_SCHEDULER_ENABLED:"true"},definitions={AUDIT:{interval:86400,enabled:true},HEALTH:{interval:900,enabled:false}};
 let time=Date.now(),suspended=false,release,calls=0;
 const handlers={AUDIT:async({cursor})=>{calls++;if(calls===1){await new Promise(r=>release=r);return {status:"CONTINUE",cursor:{run_id:"owned-run"},delay_ms:15000};}assert.equal(cursor.run_id,"owned-run");return {status:"SUCCESS",cursor:{},detail:{run_id:cursor.run_id}};},HEALTH:async()=>({status:"ERROR",error_code:"SEO_TEST_PROVIDER_ERROR"})};
 const create=()=>createScheduler({db,env,definitions,handlers,clock:()=>time,isSuspended:()=>suspended});
 const a=create(),b=create(),first=a.tick();await new Promise(r=>setImmediate(r));assert.equal(calls,1);assert.equal(await b.tick(),null);assert.ok(a.overview().jobs.find(x=>x.job_key==="AUDIT").lease_active);
 release();assert.equal((await first).status,"CONTINUE");assert.equal(b.overview().jobs.find(x=>x.job_key==="AUDIT").cursor.run_id,"owned-run");
 time+=16000;const resumed=await b.tick();assert.equal(resumed.status,"SUCCESS");assert.equal(calls,2);assert.equal(a.history().total,2);
 const health=a.overview().jobs.find(x=>x.job_key==="HEALTH");
 assert.throws(()=>a.configure("HEALTH",{revision:"bad",enabled:true}),{seoCode:"SEO_SCHEDULER_REVISION_CONFLICT"});a.configure("HEALTH",{revision:health.revision,enabled:true});
 suspended=true;assert.equal(await a.tick(),null);assert.equal(a.overview().status,"SUSPENDED");suspended=false;
 const failed=await a.tick();assert.equal(failed.status,"ERROR");const retry=a.overview().jobs.find(j=>j.job_key==="HEALTH");assert.equal(retry.consecutive_failures,1);assert.ok(Date.parse(retry.next_run_at)>time);
 assert.throws(()=>a.queue("HEALTH",{confirm:true}),{seoCode:"SEO_SCHEDULER_COOLDOWN"});
 const staleId="interrupted-run",stamp=new Date(time-600000).toISOString();
 db.prepare("INSERT INTO seo_job_runs(id,job_key,status,started_at) VALUES(?,'HEALTH','RUNNING',?)").run(staleId,stamp);
 db.prepare("UPDATE seo_scheduled_jobs SET lease_token=?,lease_until=?,next_run_at=? WHERE job_key='HEALTH'").run(staleId,stamp,stamp);
 assert.equal(await b.tick(),null);assert.equal(db.prepare("SELECT status FROM seo_job_runs WHERE id=?").get(staleId).status,"INTERRUPTED");
 env.SEO_SCHEDULER_ENABLED="false";assert.equal(await a.tick(),null);assert.equal(a.overview().status,"DISABLED");assert.throws(()=>a.queue("HEALTH",{confirm:true}),{seoCode:"SEO_SCHEDULER_RUNTIME_DISABLED"});assert.deepEqual(db.pragma("foreign_key_check"),[]);
});

test("actual server timer starts and runs without a browser, stops after shutdown",async t=>{
 const db=setup(t),env={SEO_SCHEDULER_ENABLED:"true"},definitions={HEALTH:{interval:900,enabled:true}};
 let count=0;const runtime=createScheduler({db,env,definitions,intervalMs:10,handlers:{HEALTH:async()=>{count++;return {status:"SUCCESS"};}}});
 t.after(()=>runtime.stop());assert.equal(runtime.start(),true);assert.equal(runtime.start(),false);
 for(let i=0;i<50&&!runtime.history().items.some(r=>r.status==="SUCCESS");i++)await new Promise(r=>setTimeout(r,10));
 assert.equal(count,1);assert.equal(runtime.history().items[0].status,"SUCCESS");assert.equal(runtime.overview().heartbeat_fresh,true);runtime.stop();assert.equal(runtime.overview().process_running,false);
});

test("alerts deduplicate rule and URL, group admin notifications, verify resolution and reopen",t=>{
 const db=setup(t),insert=db.prepare("INSERT INTO users(id,name,email,password_hash,role,status,is_superadmin) VALUES(?,?,?,?,?,'Active',?)");
 for(const [id,role,superflag] of [["a","ADMIN",0],["s","ADMIN",1],["w","WORKER",0],["m","MANAGER",0],["disabled","ADMIN",0]])insert.run(id,id,id+"@example.test","fixture",role,superflag);
 db.prepare("INSERT INTO notification_preferences(user_id,notifications_enabled,sound_enabled) VALUES('disabled',0,1)").run();
 const notifications=createNotificationCenter({db,env:{}}),alerts=createSeoAlerts({db,notifications,websiteBaseUrl:ORIGIN});
 const observe=(subject,outcome,key,severity="HIGH")=>alerts.observe({source:"MONITOR",code:"CANONICAL_WRONG",subject,severity,outcome,observationKey:key,evidence:{fixture:true}});
 observe(ROOT,"FAIL","first");observe(ROOT,"FAIL","first");observe(ORIGIN+"/pianos","FAIL","second");alerts.deliver();alerts.deliver();
 assert.equal(alerts.list({state:"ACTIVE"}).total,2);assert.equal(alerts.list().items.find(x=>x.subject===ROOT).occurrences,1);
 const event=db.prepare("SELECT * FROM notification_events WHERE category='SEO_ALERT' AND resolved_at IS NULL").get();assert.ok(event);assert.equal(event.severity,"WARNING");
 assert.deepEqual(db.prepare("SELECT user_id FROM notification_recipients WHERE notification_id=? ORDER BY user_id").all(event.id).map(x=>x.user_id),["a","s"]);
 observe(ROOT,"UNKNOWN","unknown");observe(ROOT,"PASS","fixed");alerts.deliver();assert.equal(alerts.list({state:"ACTIVE"}).total,1);
 assert.equal(db.prepare("SELECT resolved_at FROM notification_events WHERE id=?").get(event.id).resolved_at,null);
 observe(ORIGIN+"/pianos","PASS","fixed2");alerts.deliver();assert.equal(alerts.list({state:"ACTIVE"}).total,0);assert.ok(db.prepare("SELECT resolved_at FROM notification_events WHERE id=?").get(event.id).resolved_at);
 observe(ROOT,"FAIL","again","CRITICAL");alerts.deliver();const alert=alerts.list({state:"ACTIVE"}).items[0];assert.equal(alert.occurrences,2);assert.ok(alerts.detail(alert.id).events.some(e=>e.event==="REOPENED"));
 const urgent=db.prepare("SELECT * FROM notification_events WHERE category='SEO_ALERT' AND resolved_at IS NULL").get();assert.equal(urgent.severity,"URGENT");assert.notEqual(urgent.id,event.id);
 db.prepare("UPDATE users SET role='WORKER' WHERE id='a'").run();assert.throws(()=>notifications.markRead("a",urgent.id),{status:404});
 db.prepare("UPDATE users SET status='Inactive' WHERE id='s'").run();observe(ORIGIN+"/other","FAIL","third","CRITICAL");alerts.deliver();assert.equal(db.prepare("SELECT COUNT(*) n FROM notification_recipients WHERE notification_id=? AND user_id IN ('w','m','disabled')").get(urgent.id).n,0);
 assert.deepEqual(db.pragma("foreign_key_check"),[]);
});

test("monitor obeys blocked robots and differentiates availability from configuration and sitemap faults",async t=>{
 const db=setup(t);let mode="bad";
 const network={session:()=>({requests:3,readHealth:async()=>({status:200,service:"klavierhaus-public-website",health_status:"ok",indexing:mode==="bad"?"disabled":"enabled",erp_api:"configured"}),readRobots:async()=>({status:200,policy_status:"AVAILABLE"}),inspectPage:async()=>mode==="bad"?{html:false,status:null,error:"SEO_CRAWL_ROBOTS_BLOCKED",robots:{google_allowed:false,audit_allowed:false}}:{html:true,status:200,canonical:ROOT,canonical_count:1,meta_noindex:false,robots:{google_allowed:true,audit_allowed:true}},readSitemap:async()=>mode==="bad"?{status:404,error:"SEO_AUDIT_SITEMAP_HTTP_404",complete:false,urls:[]}:{status:200,complete:true,urls:[ROOT]}})};
 const alerts=createSeoAlerts({db,network,websiteBaseUrl:ORIGIN});
 await alerts.monitor("HEALTH");await alerts.monitor("SITEMAP");
 assert.deepEqual(alerts.list({state:"ACTIVE"}).items.map(x=>x.code).sort(),["CONFIG_MISMATCH","ROBOTS_BLOCK","SITEMAP_FAIL"]);
 mode="good";await alerts.monitor("HEALTH");await alerts.monitor("SITEMAP");
 assert.equal(alerts.list({state:"ACTIVE"}).total,0);assert.equal(alerts.list({state:"RESOLVED"}).total,3);
});

test("job handlers resume owned audit, respect manual pause, skip disabled providers and rotate measurement targets",async t=>{
 const db=setup(t),calls=[];
 let active=null,phase="PENDING";
 const audit={overview:()=>({active,overdue:false}),start:()=>{calls.push("start");active={id:"owned",status:"PENDING",progress:{done:0,total:2}};return active;},read:()=>({id:"owned",status:phase,progress:{done:1,total:2}}),step:async()=>{calls.push("step");phase="COMPLETE";return {id:"owned",status:phase,summary:{score:80}};}};
 const alerts={monitor:async kind=>({kind}),reconcileAudit:()=>calls.push("alert"),performance:r=>calls.push(r.id),overdue:()=>{},reconcilePerformance:()=>{},scheduler:()=>{}};
 const measurement={status:()=>[{provider:"SEARCH_CONSOLE",status:"READY"},{provider:"GA4",status:"DISABLED"},{provider:"CLARITY",status:"BLOCKED_EXTERNAL_CONFIGURATION"}],sync:async provider=>({measurement:{observed_at:provider}}),sitemap:async()=>({measurement:{observed_at:"sitemap"}}),indexing:()=>({items:[]})};
 const performance={status:()=> "READY",nextTarget:source=>({source,scope:"URL",target:ROOT,device:"DESKTOP"}),measure:async req=>({id:"perf-"+req.source,status:"SUCCESS"})};
 const jobs=createSeoJobs({db,alerts,audit,measurement,performance,competitors:{},research:{configuration:()=>({status:"DISABLED"})}});
 active={id:"manual",status:"PENDING"};assert.equal((await jobs.AUDIT({cursor:{}})).detail.reason,"MANUAL_AUDIT_ACTIVE");assert.equal(calls.length,0);active=null;
 const start=await jobs.AUDIT({cursor:{}});assert.equal(start.cursor.run_id,"owned");assert.deepEqual(calls,["start"]);
 const end=await jobs.AUDIT({cursor:start.cursor});assert.equal(end.status,"SUCCESS");assert.deepEqual(calls,["start","step","alert"]);
 assert.equal((await jobs.GSC()).status,"SUCCESS");assert.equal((await jobs.GA4()).status,"SKIPPED");assert.equal((await jobs.CLARITY()).status,"BLOCKED");
 assert.equal((await jobs.GSC_SITEMAPS()).status,"SUCCESS");assert.equal((await jobs.GSC_INSPECT()).status,"SKIPPED");
 assert.equal((await jobs.FIELD_PERFORMANCE()).status,"SUCCESS");assert.equal((await jobs.LAB_PERFORMANCE()).status,"SUCCESS");
 assert.equal((await jobs.COMPETITORS()).status,"SKIPPED");assert.equal((await jobs.KEYWORD_VOLUME()).status,"SKIPPED");
});


test("scheduled competitor rotation and linked keyword refresh retain approved scope without new catalogue entries",async t=>{
 const db=setup(t),now=new Date(),old=new Date(Date.now()-40*DAY).toISOString(),fresh=new Date(Date.now()-DAY).toISOString(),calls=[];
 db.prepare("INSERT INTO seo_competitors(id,name,origin,host_key,status,permission_reviewed_at,revision) VALUES('approved','Approved','https://piano.example.com','piano.example.com','ACTIVE',?,'r')").run(fresh);
 db.prepare("INSERT INTO seo_competitors(id,name,origin,host_key,status,permission_reviewed_at,revision) VALUES('expired','Expired','https://expired.example.com','expired.example.com','ACTIVE',?,'r')").run(new Date(Date.now()-181*DAY).toISOString());
 const insertKeyword=db.prepare("INSERT INTO seo_keywords(id,phrase,phrase_key,language,country,region,source,revision,status) VALUES(?,?,?,'en','US','','MANUAL','r',?)");
 insertKeyword.run("linked","Piano tuning","piano tuning","ACTIVE");insertKeyword.run("unlinked","Unlinked piano","unlinked piano","ACTIVE");insertKeyword.run("archived","Piano repair","piano repair","ARCHIVED");
 db.prepare("INSERT INTO seo_keyword_geo_targets(resource_name,country,name,canonical_name,target_type,verified_at) VALUES('geoTargetConstants/2840','US','United States','United States','Country',?)").run(fresh);
 const req={mode:"HISTORICAL",language:"en",country:"US",region:"",geo_target:"geoTargetConstants/2840",keywords:["Piano tuning"]};
 db.prepare("INSERT INTO seo_keyword_research_runs(id,source,resource,request_json,request_hash,status,started_at,observed_at) VALUES('old-research','GOOGLE_ADS_KEYWORD_PLANNER','1234567890',?,'hash','SUCCESS',?,?)").run(JSON.stringify(req),old,old);
 const metric=db.prepare("INSERT INTO seo_keyword_metrics(id,keyword_id,source,observed_at,search_volume) VALUES(?,?,'GOOGLE_ADS_KEYWORD_PLANNER',?,100)");
 for(const k of ["linked","archived"]){metric.run("metric-"+k,k,old);db.prepare("INSERT INTO seo_keyword_research_links(run_id,result_key,keyword_id,metric_id) VALUES('old-research',?,?,?)").run("key-"+k,k,"metric-"+k);}
 const competitors={keywordOptions:({language})=>({items:[{id:"linked"}]}),analyze:async(id,input)=>{calls.push({kind:"competitor",id,input});db.prepare("INSERT INTO seo_competitor_snapshots(id,competitor_id,request_json,status,started_at) VALUES(?,?,?,'SUCCESS',?)").run("snapshot-"+input.language,id,JSON.stringify(input),fresh);return {id:"snapshot-"+input.language,status:"SUCCESS"};}};
 const research={configuration:()=>({status:"READY",customer_id:"1234567890"}),research:async(input)=>{calls.push({kind:"research",input});return {id:"new-research",request:req,result:{rows:[{key:"same",phrase:"Piano tuning"},{key:"variant",phrase:"Unlinked piano"}]}};},apply:(id,input)=>{calls.push({kind:"apply",id,input});return {linked:1,created:0};}};
 const jobs=createSeoJobs({db,competitors,research,alerts:{},audit:{},measurement:{},performance:{}});
 assert.equal((await jobs.COMPETITORS()).status,"SUCCESS");assert.equal((await jobs.COMPETITORS()).status,"SUCCESS");assert.equal((await jobs.COMPETITORS()).status,"SKIPPED");
 assert.ok(calls.filter(c=>c.kind==="competitor").every(c=>c.id==="approved"));assert.deepEqual(new Set(calls.filter(c=>c.kind==="competitor").map(c=>c.input.language)),new Set(["en","hu"]));
 const v=await jobs.KEYWORD_VOLUME();assert.equal(v.status,"SUCCESS");assert.deepEqual(calls.find(c=>c.kind==="research").input.keywords,["Piano tuning"]);assert.deepEqual(calls.find(c=>c.kind==="apply").input.keys,["same"]);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM seo_keywords").get().n,3);
});
