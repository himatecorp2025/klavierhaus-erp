"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const crypto=require("node:crypto");
const Database=require("better-sqlite3");
const {period,calendarPeriod,delta,daySeries,reportCsv,createSeoReporting}=require("../server/seo-reporting");
const {createSeoMeasurements}=require("../server/seo-measurements");
const {createScheduler}=require("../server/seo-scheduler");
const DAY=86400000,now=Date.parse("2026-12-02T15:00:00Z");
const iso=t=>new Date(t).toISOString();
const current={start:"2026-11-23",end:"2026-11-29"},previous={start:"2026-11-16",end:"2026-11-22"};
function setup(t,clockTime=now){
 const db=new Database(":memory:");db.exec(fs.readFileSync(path.join(__dirname,"../server/schema.sql"),"utf8"));
 db.prepare("INSERT INTO website_integration_settings(provider,status,public_config_json) VALUES('GOOGLE_OAUTH','CONNECTED','{}')").run();
 t.after(()=>db.close());
 const resources={SEARCH_CONSOLE:"sc-domain:klavierhaus.com",GA4:"123456789",CLARITY:"fixture123"},enabled={SEARCH_CONSOLE:true,GA4:true,CLARITY:true};
 const creds=provider=>({enabled:enabled[provider],config:provider==="SEARCH_CONSOLE"?{property_url:resources[provider]}:provider==="GA4"?{property_id:resources[provider]}:{project_id:resources[provider]},has_export_token:true,export_token:"fixture-only"});
 let calls=0;
 const measurement=createSeoMeasurements({db,websiteBaseUrl:"https://klavierhaus.com",env:{},getCredentials:creds,getToken:async()=>"fixture-only",fetchImpl:async(url,options)=>{
  calls++;const u=new URL(url),q=JSON.parse(options.body),g=u.hostname==="www.googleapis.com";
  if(!g&&u.hostname!=="analyticsdata.googleapis.com")throw Error("unexpected provider");
  if(g){
   const key=q.dimensions?.[0]==="query"?"fixture search":q.startDate;
   return Response.json({responseAggregationType:"byProperty",rows:[{...(q.dimensions?{keys:[key]}:{}),clicks:20,impressions:200,ctr:.1,position:5}]});
  }
  return Response.json({metricHeaders:["sessions","totalUsers","engagedSessions","engagementRate"].map(name=>({name})),metadata:{timeZone:"America/New_York"},rows:[{...(q.dimensions?{dimensionValues:[{value:q.dateRanges[0].startDate.replaceAll("-","")}]}:{}),metricValues:[100,80,70,.7].map(value=>({value:String(value)}))}]});
 }});
 const reporting=createSeoReporting({db,measurement,clock:()=>clockTime});
 const key=req=>"REPORT:"+crypto.createHash("sha256").update(JSON.stringify(req)).digest("hex");
 const seed=(provider,p,result,dimension="date",overrides={})=>{
  const req=provider==="SEARCH_CONSOLE"?{start:p.start,end:p.end,dimension,country:"",device:"",query:"",page:"",...overrides}:p;
  const reportId=crypto.randomUUID(),observed=result.observed_at||"2026-12-01T10:00:00Z",{observed_at,...payload}=result;
  db.prepare("INSERT INTO seo_provider_reports(id,provider,resource,report_key,request_json,result_json,observed_at) VALUES(?,?,?,?,?,?,?)").run(reportId,provider,resources[provider],key(req),JSON.stringify(req),JSON.stringify(payload),observed);
  return reportId;
 };
 return {db,measurement,reporting,resources,enabled,seed,calls:()=>calls};
}
const gsc=(clicks,impressions,position,rows=[],extra={})=>({source:"GOOGLE_SEARCH_CONSOLE",data_state:"FINAL",timezone:"America/Los_Angeles",totals:{clicks,impressions,ctr:impressions?clicks/impressions:null,average_position:position},rows,...extra});
const gRow=(key,clicks,impressions,position)=>({key,clicks,impressions,ctr:impressions?clicks/impressions:null,average_position:position});
const ga=(sessions,users,rows=[],extra={})=>({source:"GOOGLE_ANALYTICS_4",channel:"Organic Search",timezone:"America/New_York",totals:{sessions,totalUsers:users,engagedSessions:sessions*.6,engagementRate:.6},rows,...extra});

test("periods use equal-duration preceding days, UTC cutoff, valid calendar week/month and strict date validation",()=>{
 const p=period({days:7},now);assert.deepEqual(p.current,current);assert.deepEqual(p.previous,previous);assert.equal(p.days,7);
 assert.deepEqual(calendarPeriod("WEEKLY",now),current);assert.deepEqual(calendarPeriod("MONTHLY",now),{start:"2026-10-01",end:"2026-10-31"});
 assert.deepEqual(calendarPeriod("MONTHLY",Date.parse("2026-12-03T10:00:00Z")),{start:"2026-11-01",end:"2026-11-30"});
 assert.equal(period({days:365},now).days,365);
 for(const q of [{start:"2026-11-23"},{start:"2026-02-30",end:"2026-11-29"},{start:"2026-11-23",end:"2026-11-30"},{days:9},{start:"2026-11-29",end:"2026-11-23"}])assert.throws(()=>period(q,now),{seoCode:"SEO_REPORT_INVALID_PERIOD"});
 assert.equal(delta(9,0).relative_percent,null);assert.equal(delta(null,10).absolute,null);assert.equal(delta(.2,.1,"ratio").relative_percent,null);
 assert.equal(daySeries(current,[gRow(current.start,0,0,null)],"SEARCH_CONSOLE")[0].clicks,0);
 assert.equal(daySeries(current,[],"SEARCH_CONSOLE")[0].clicks,null);
});

test("exact periods use provider totals, correct ratio/position changes and query matches; never infer missing query zero",t=>{
 const {db,reporting,seed,calls}=setup(t);
 const ref=seed("SEARCH_CONSOLE",current,gsc(200,1000,4,[gRow(current.start,4,50,5),gRow("2026-11-25",7,70,6)]));
 seed("SEARCH_CONSOLE",previous,gsc(100,800,8,[gRow(previous.start,2,20,7)]));
 seed("GA4",current,ga(300,170,[{date:current.start,sessions:30,totalUsers:28,engagedSessions:20,engagementRate:2/3}]));
 seed("GA4",previous,ga(200,120));
 seed("SEARCH_CONSOLE",current,gsc(200,1000,4,[gRow("=HYPERLINK(1)",80,200,2),gRow("unreturned previous",20,50,7)]),"query");
 seed("SEARCH_CONSOLE",previous,gsc(100,800,8,[gRow("=HYPERLINK(1)",50,200,5)]),"query");
 // A different filtered scope must not be used, even if it is newer.
 seed("SEARCH_CONSOLE",current,gsc(999,999,1,[],{observed_at:"2026-12-02T12:00:00Z"}),"date",{country:"usa"});
 const s=reporting.dashboard({days:7});
 assert.equal(s.report_status,"COMPLETE");assert.equal(s.providers.SEARCH_CONSOLE.current.reference,ref);
 assert.equal(s.providers.SEARCH_CONSOLE.current.totals.clicks,200);assert.equal(s.providers.SEARCH_CONSOLE.current.series[0].clicks,4);
 assert.equal(s.providers.SEARCH_CONSOLE.current.series[1].clicks,null);assert.equal(s.providers.SEARCH_CONSOLE.current.days_observed,2);
 assert.equal(s.providers.SEARCH_CONSOLE.comparison.clicks.relative_percent,100);assert.equal(s.providers.SEARCH_CONSOLE.comparison.average_position.absolute,-4);
 assert.ok(Math.abs(s.providers.SEARCH_CONSOLE.comparison.ctr.absolute-.075)<1e-10);
 assert.equal(s.providers.GA4.current.totals.totalUsers,170);assert.equal(s.providers.GA4.comparison.totalUsers.absolute,50);
 assert.equal(s.queries.items[0].metrics.average_position.absolute,-3);assert.equal(s.queries.items[1].previous_present,false);assert.equal(s.queries.items[1].metrics.clicks.previous,null);
 assert.equal(calls(),0);
 const report=reporting.generate({kind:"CUSTOM",days:7,confirm:true},"fixture").report,stored=JSON.stringify(report.snapshot),csv=reportCsv(report);
 assert.ok(csv.startsWith("\uFEFFsection,scope,"));assert.ok(csv.includes("\"'=HYPERLINK(1)\""));assert.ok(csv.includes("\"NO_DATA\""));assert.equal(report.sha256,crypto.createHash("sha256").update(stored).digest("hex"));
 db.prepare("DELETE FROM seo_provider_reports").run();
 assert.equal(JSON.stringify(reporting.get(report.id).snapshot),stored);assert.equal(reporting.list({kind:"CUSTOM"}).total,1);
 db.prepare("UPDATE seo_reports SET snapshot_json='{}' WHERE id=?").run(report.id);assert.throws(()=>reporting.get(report.id),{seoCode:"SEO_REPORT_INTEGRITY_ERROR"});
});

test("overlapping daily observations deduplicate by day and resource without inventing exact totals; historical and limited data are labelled",t=>{
 const {reporting,seed,enabled,resources}=setup(t);
 const old=seed("SEARCH_CONSOLE",{start:"2026-11-15",end:"2026-11-25"},gsc(200,500,5,[gRow(current.start,7,30,4),gRow("2026-11-24",8,40,5)],{observed_at:"2026-11-30T00:00:00Z"}));
 const newer=seed("SEARCH_CONSOLE",{start:"2026-11-23",end:"2026-11-28"},gsc(900,1000,2,[gRow(current.start,9,90,3)],{observed_at:"2026-12-01T00:00:00Z"}));
 seed("SEARCH_CONSOLE",{start:"2026-11-20",end:"2026-11-28"},gsc(500,500,1,[gRow(current.start,500,500,1)],{observed_at:"2026-12-02T00:00:00Z"}),"date",{device:"MOBILE"});
 seed("GA4",current,ga(100,90,[],{subject_to_thresholding:true}));seed("GA4",previous,ga(50,45));
 let s=reporting.dashboard({days:7});
 assert.equal(s.providers.SEARCH_CONSOLE.current.totals,null);assert.equal(s.providers.SEARCH_CONSOLE.current.series_source,"DEDUPLICATED_SAVED_DAYS");assert.equal(s.providers.SEARCH_CONSOLE.current.series[0].reference,newer);assert.equal(s.providers.SEARCH_CONSOLE.current.series[0].clicks,9);assert.equal(s.providers.SEARCH_CONSOLE.current.series[1].reference,old);assert.equal(s.providers.SEARCH_CONSOLE.current.series[2].clicks,null);
 assert.equal(s.providers.GA4.current.status,"LIMITED");assert.equal(s.providers.GA4.comparable,false);assert.equal(s.providers.GA4.comparison.sessions.absolute,null);assert.equal(s.report_status,"PARTIAL");
 enabled.GA4=false;s=reporting.dashboard({days:7});assert.equal(s.providers.GA4.current.status,"HISTORICAL_ONLY");
 resources.GA4="987654321";s=reporting.dashboard({days:7});assert.equal(s.providers.GA4.current.totals,null);assert.equal(s.providers.GA4.current.series.every(r=>r.sessions===null),true);
});

test("audit, performance, keyword, competitor, Google-known samples and alerts preserve independent provenance",t=>{
 const {db,reporting}=setup(t),when="2026-11-26T14:00:00Z";
 const addAudit=(id,hash,score,date)=>db.prepare("INSERT INTO seo_audit_runs(id,origin,status,request_json,summary_json,started_at,updated_at,finished_at) VALUES(?,'https://klavierhaus.com','COMPLETE',?,?,?,?,?)").run(id,JSON.stringify({inventory_hash:hash,method:"OWN_PUBLIC_AUDIT_V1"}),JSON.stringify({score,coverage:100,score_status:"COMPLETE",critical_cap:false}),date,date,date);
 addAudit("audit-1","same",75,when);addAudit("audit-2","same",70,"2026-11-19T13:00:00Z");
 db.prepare("INSERT INTO seo_performance_measurements(id,source,scope,target,device,status,result_json,started_at,finished_at) VALUES('field-1','CRUX','ORIGIN','https://klavierhaus.com','MOBILE','SUCCESS',?,?,?)").run(JSON.stringify({period_start:"2026-10-28",period_end:"2026-11-24",metrics:{lcp_ms:2200,inp_ms:150,cls:.06},verdict:"PASS"}),when,when);
 db.prepare("INSERT INTO seo_keywords(id,phrase,phrase_key,language,country,source,revision) VALUES('keyword-1','Piano tuning','piano tuning','en','US','MANUAL','r')").run();
 const km=(id,date,vol)=>db.prepare("INSERT INTO seo_keyword_metrics(id,keyword_id,source,observed_at,search_volume,period_start,period_end) VALUES(?,'keyword-1','GOOGLE_ADS_KEYWORD_PLANNER',?,?,'2025-11-01','2026-10-31')").run(id,date,vol);
 km("metric-1",when,90);km("metric-2","2026-11-19T13:00:00Z",80);
 db.prepare("INSERT INTO seo_competitors(id,name,origin,host_key,status,permission_reviewed_at,revision) VALUES('comp-1','Fixture','https://piano.example.com','piano.example.com','ACTIVE',?,'r')").run(when);
 const req={language:"en",page_limit:8,method:"PUBLIC_HTML_SAMPLE_V1",own_origin:"https://klavierhaus.com",keywords:[]},comp={own:{summary:{html_pages:8}},competitor:{origin:"https://piano.example.com",summary:{html_pages:6}},comparison:{potential_gaps:2,technical:[{metric:"missing_title",own:10,competitor:20}]}};
 db.prepare("INSERT INTO seo_competitor_snapshots(id,competitor_id,request_json,result_json,status,started_at,finished_at) VALUES('snapshot-1','comp-1',?,?,'SUCCESS',?,?)").run(JSON.stringify(req),JSON.stringify(comp),when,when);
 db.prepare("INSERT INTO seo_competitor_external_reports(id,competitor_id,kind,digest,source_name,source_reference,observed_date,result_json) VALUES('evidence-1','comp-1','SERP','digest','fixture','fixture reference','2026-11-26',?)").run(JSON.stringify({provenance:"ADMIN_DECLARED_NOT_PROVIDER_VERIFIED",rows:[{phrase:"Piano",rank:null,checked_depth:100,status:"NOT_FOUND_WITHIN_DEPTH"}]}));
 const addObs=(id,provider,resource,key,q,r)=>db.prepare("INSERT INTO seo_provider_reports(id,provider,resource,report_key,request_json,result_json,observed_at) VALUES(?,?,?,?,?,?,?)").run(id,provider,resource,key,JSON.stringify(q),JSON.stringify(r),when);
 addObs("inspect-1","SEARCH_CONSOLE","sc-domain:klavierhaus.com","INSPECT:one",{url:"https://klavierhaus.com/"},{verdict:"PASS",coverageState:"Indexed"});
 addObs("inspect-2","SEARCH_CONSOLE","sc-domain:klavierhaus.com","INSPECT:two",{url:"https://klavierhaus.com/not-published"},{verdict:"PASS"});
 addObs("clarity-1","CLARITY","fixture123","REPORT:three",{days:3},{window_hours:72,timezone:"UTC",metrics:[{name:"Traffic",values:[{totalSessionCount:35}]}]});
 db.prepare("INSERT INTO seo_alerts(id,source,code,subject,severity,state,evidence_json,first_seen_at,last_seen_at,last_checked_at,observation_key) VALUES('alert-1','MONITOR','TEST','https://klavierhaus.com/','HIGH','ACTIVE','{}',?,?,?,'k')").run(when,when,when);
 db.prepare("INSERT INTO seo_alert_events(id,alert_id,event,created_at,observation_key) VALUES('event-1','alert-1','DETECTED',?,'k')").run(when);
 const s=reporting.dashboard({days:7});
 assert.equal(s.audits.score_change.absolute,5);assert.equal(s.performance.core_history[0].metrics.lcp_ms,2200);assert.equal(s.keywords.items[0].search_volume,90);assert.equal(s.keywords.items[0].previous_volume,null);
 assert.equal(s.competitors.items[0].competitor_pages,6);assert.equal(s.competitor_external.items[0].value.rank,null);assert.equal(s.competitor_external.items[0].provenance,"ADMIN_DECLARED_NOT_PROVIDER_VERIFIED");
 assert.equal(s.indexing.checked,1);assert.equal(s.indexing.pass,1);assert.equal(s.clarity.items[0].window_hours,72);assert.equal(s.alert_events.counts.DETECTED,1);assert.equal(s.current_state.alerts.HIGH,1);
 assert.equal(s.report_status,"PARTIAL");assert.ok(reportCsv(reporting.generate({days:7,confirm:true},"fixture").report).includes("DECLARED_COMPETITOR_SERP"));
});

test("weekly/monthly reports use durable bounded sync continuation, persist once per period and skip disabled integrations",async t=>{
 const {db,reporting,enabled,calls}=setup(t,Date.now());let cursor={},r;
 for(let n=0;n<10;n++){const before=calls();r=await reporting.scheduled("WEEKLY",{cursor});assert.ok(calls()-before<=2);cursor=r.cursor||{};if(r.status!=="CONTINUE")break;}
 assert.equal(r.status,"SUCCESS",JSON.stringify(r.detail));assert.equal(reporting.list({kind:"WEEKLY"}).total,1);assert.equal(calls(),12);
 const prior=await reporting.scheduled("WEEKLY",{});assert.equal(prior.status,"SKIPPED");assert.equal(calls(),12);
 enabled.SEARCH_CONSOLE=false;enabled.GA4=false;
 const monthly=await reporting.scheduled("MONTHLY",{});assert.equal(monthly.status,"PARTIAL");assert.equal(reporting.list({kind:"MONTHLY"}).total,1);assert.equal(calls(),12);
 const manual=reporting.generate({kind:"WEEKLY",confirm:true},"fixture");assert.equal(manual.report.trigger,"MANUAL");assert.equal(reporting.list({kind:"WEEKLY"}).total,2);
 assert.throws(()=>reporting.generate({kind:"WEEKLY",days:7,confirm:true},"fixture"),{seoCode:"SEO_REPORT_INVALID_PERIOD"});
 assert.deepEqual(db.pragma("foreign_key_check"),[]);
});

test("scheduled report continuation persists through scheduler restart without additional paid resources",async t=>{
 let time=Date.now();const {db,reporting,calls}=setup(t,time),env={SEO_SCHEDULER_ENABLED:"true"};
 const definitions={REPORT_WEEKLY:{interval:86400,enabled:true}},handlers={REPORT_WEEKLY:ctx=>reporting.scheduled("WEEKLY",ctx)};
 const create=()=>createScheduler({db,env,clock:()=>time,definitions,handlers});
 let scheduler=create(),r=await scheduler.tick();assert.equal(r.status,"CONTINUE");assert.equal(calls(),2);
 for(let i=0;i<8;i++){time+=31000;scheduler=create();r=await scheduler.tick();if(r?.status!=="CONTINUE")break;}
 assert.equal(r.status,"SUCCESS",JSON.stringify(r.detail));assert.equal(reporting.list({kind:"WEEKLY"}).total,1);assert.equal(calls(),12);
 assert.equal(scheduler.overview().jobs[0].cursor.scope,undefined);
});
