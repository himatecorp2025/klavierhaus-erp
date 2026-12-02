"use strict";

const crypto=require("node:crypto");
const {createAuditNetwork}=require("./seo-audit-network");
const {siteOrigin}=require("./seo-crawler");
const id=()=>crypto.randomUUID(),iso=()=>new Date().toISOString();
const valid=["CRITICAL","HIGH","MEDIUM","LOW","INFO"];
const severityRank=s=>valid.indexOf(s);
const entityGroup=(source,code)=>source+":"+code;
function createSeoAlerts({db,notifications,origin="https://klavierhaus.com",websiteBaseUrl,network=createAuditNetwork()}){
 origin=siteOrigin(origin);
 const get=db.prepare("SELECT * FROM seo_alerts WHERE source=? AND code=? AND subject=?");
 const event=db.prepare("INSERT INTO seo_alert_events(id,alert_id,event,created_at,observation_key) VALUES(?,?,?,?,?)");
 const observe=db.transaction(({source,code,subject,severity,outcome,evidence={},observationKey})=>{
  if(!["AUDIT","MONITOR","SCHEDULER","PERFORMANCE"].includes(source)||!valid.includes(severity)||!["PASS","FAIL","UNKNOWN"].includes(outcome)||typeof observationKey!=="string"||!observationKey)throw Error("SEO_ALERT_INVALID_OBSERVATION");
  const old=get.get(source,code,subject),now=iso(),payload=JSON.stringify(evidence);
  if(old?.observation_key===observationKey)return old;
  if(outcome==="UNKNOWN")return old||null;
  if(outcome==="PASS"){
   if(old?.state==="ACTIVE"){db.prepare("UPDATE seo_alerts SET state='RESOLVED',resolved_at=?,last_checked_at=?,evidence_json=?,observation_key=? WHERE id=?").run(now,now,payload,observationKey,old.id);event.run(id(),old.id,"RESOLVED",now,observationKey);}
   return get.get(source,code,subject)||null;
  }
  if(!old){const alertId=id();db.prepare("INSERT INTO seo_alerts(id,source,code,subject,severity,state,evidence_json,first_seen_at,last_seen_at,last_checked_at,observation_key) VALUES(?,?,?,?,?,'ACTIVE',?,?,?,?,?)").run(alertId,source,code,subject,severity,payload,now,now,now,observationKey);event.run(id(),alertId,"DETECTED",now,observationKey);}
  else{
   const transition=old.state==="RESOLVED"?"REOPENED":severityRank(severity)<severityRank(old.severity)?"ESCALATED":null;
   db.prepare("UPDATE seo_alerts SET state='ACTIVE',severity=?,evidence_json=?,last_seen_at=?,last_checked_at=?,resolved_at=NULL,occurrences=occurrences+1,observation_key=? WHERE id=?").run(severity,payload,now,now,observationKey,old.id);
   if(transition)event.run(id(),old.id,transition,now,observationKey);
  }
  return get.get(source,code,subject);
 });
 function adminRecipients(){return db.prepare("SELECT u.id FROM users u LEFT JOIN notification_preferences p ON p.user_id=u.id WHERE u.status='Active' AND (u.role IN ('ADMIN','SUPERADMIN') OR COALESCE(u.is_superadmin,0)=1) AND COALESCE(p.notifications_enabled,1)=1").all().map(r=>r.id);}
 // One notification per rule/source; each URL remains individually tracked in seo_alerts.
 // A new incident is created only after the previous group is verified resolved.
 function deliver(){
  const groups=db.prepare("SELECT source,code,COUNT(*) n,MIN(CASE severity WHEN 'CRITICAL' THEN 0 WHEN 'HIGH' THEN 1 ELSE 2 END) rank FROM seo_alerts WHERE state='ACTIVE' AND severity IN ('CRITICAL','HIGH') GROUP BY source,code").all(),keys=new Set(groups.map(g=>entityGroup(g.source,g.code)));
  if(!notifications)return;
  for(const row of db.prepare("SELECT DISTINCT entity_id FROM notification_events WHERE category='SEO_ALERT' AND entity_type='SEO_ALERT_GROUP' AND resolved_at IS NULL").all())if(!keys.has(row.entity_id))notifications.resolveEntity("SEO_ALERT_GROUP",row.entity_id);
  const recipients=adminRecipients();if(!recipients.length)return; // empty recipients in legacy API broadcasts; never call it.
  for(const g of groups){
   const key=entityGroup(g.source,g.code),severity=g.rank===0?"URGENT":"WARNING",existing=db.prepare("SELECT id,severity FROM notification_events WHERE category='SEO_ALERT' AND entity_type='SEO_ALERT_GROUP' AND entity_id=? AND resolved_at IS NULL ORDER BY created_at DESC LIMIT 1").get(key);
   if(existing&&existing.severity!=="URGENT"&&severity==="URGENT")notifications.resolveEntity("SEO_ALERT_GROUP",key);
   const bodyEn=g.n+" active finding(s). Open SEO Alerts for evidence.",bodyHu=g.n+" aktív megállapítás. Bizonyítékok az SEO hibajelzésekben.";
   const notification=notifications.emitOnce({category:"SEO_ALERT",entityType:"SEO_ALERT_GROUP",entityId:key,titleEn:"SEO alert: "+g.code.replaceAll("_"," "),titleHu:"SEO-hibajelzés: "+g.code.replaceAll("_"," "),bodyEn,bodyHu,actionUrl:"/?view=seo&seo=alerts",severity,recipients});
   if(notification?.id){db.prepare("UPDATE notification_events SET body_en=?,body_hu=? WHERE id=?").run(bodyEn,bodyHu,notification.id);const insert=db.prepare("INSERT OR IGNORE INTO notification_recipients(notification_id,user_id) VALUES(?,?)");for(const userId of recipients)insert.run(notification.id,userId);}
  }
 }
 function reconcileAudit(){
  db.transaction(()=>{
   for(const issue of db.prepare("SELECT i.* FROM seo_issues i WHERE i.severity IN ('CRITICAL','HIGH') OR EXISTS(SELECT 1 FROM seo_alerts a WHERE a.source='AUDIT' AND a.code=i.code AND a.subject=i.subject)").all()){
    observe({source:"AUDIT",code:issue.code,subject:issue.subject,severity:issue.severity,outcome:issue.state==="RESOLVED"?"PASS":"FAIL",evidence:{issue_id:issue.id,run_id:issue.last_run_id,state:issue.state},observationKey:issue.last_run_id+":"+(issue.state==="RESOLVED"?"RESOLVED":"ACTIVE")+":"+issue.severity});
   }
  })();
  deliver();
 }
 async function monitor(kind){
  const n=network.session({origin}),key=id(),root=origin+"/",record=(code,outcome,severity,evidence)=>observe({source:"MONITOR",code,subject:root,severity,outcome,evidence,observationKey:key});
  if(kind==="HEALTH"){
   const health=await n.readHealth(),limited=[429,503].includes(health.status),robots=limited?{}:await n.readRobots(origin);
   const html=limited||[429,503].includes(robots.status)?{status:null,error:"SEO_AUDIT_RATE_LIMITED",html:false}:await n.inspectPage(root);
   const healthOk=health.status===200&&health.service==="klavierhaus-public-website"&&health.health_status==="ok";
   const status=html.status??null,siteDown=health.status>=500||[404,410].includes(health.status)||status>=500||[404,410].includes(status);
   record("SITE_DOWN",siteDown?"FAIL":healthOk&&html.html&&status===200?"PASS":"UNKNOWN","CRITICAL",{health_status:health.status??null,homepage_status:status,error:health.error??html.error??null});
   const tlsError=[health,robots,html].some(x=>x.error==="SEO_CRAWL_TLS_ERROR");
   record("TLS_ERROR",tlsError?"FAIL":[health,robots,html].some(x=>Number.isInteger(x.status))?"PASS":"UNKNOWN","CRITICAL",{transport:"HTTPS",error:tlsError?"TLS_ERROR":null});
   let configured=null;try{configured=siteOrigin(websiteBaseUrl||"https://klavierhaus-home.onrender.com");}catch(_){}
   const mismatch=configured!==origin||health.indexing==="disabled"||health.erp_api==="not-configured"||Boolean(health.indexing_error)||health.status===200&&health.service!=="klavierhaus-public-website";
   record("CONFIG_MISMATCH",mismatch?"FAIL":healthOk&&health.indexing==="enabled"&&health.erp_api==="configured"?"PASS":"UNKNOWN","CRITICAL",{configured_origin:configured,expected_origin:origin,indexing:health.indexing??null,erp_api:health.erp_api??null});
   record("ROBOTS_BLOCK",html.robots?.google_allowed===false?"FAIL":html.robots?.google_allowed===true?"PASS":"UNKNOWN","CRITICAL",{googlebot_allowed:html.robots?.google_allowed??null,audit_bot_allowed:html.robots?.audit_allowed??null,policy:robots.policy_status??null});
   record("NOINDEX",html.html?html.meta_noindex?"FAIL":"PASS":status===200&&html.header_noindex?"FAIL":"UNKNOWN","CRITICAL",{status,html:html.html,meta_noindex:html.meta_noindex??null});
   record("CANONICAL_WRONG",html.html?html.canonical===root&&html.canonical_count===1&&!html.canonical_has_query?"PASS":"FAIL":"UNKNOWN","HIGH",{actual:html.canonical??null,expected:root});
   record("MONITOR_UNAVAILABLE",health.error||html.error&&!["SEO_CRAWL_ROBOTS_BLOCKED","SEO_AUDIT_RATE_LIMITED"].includes(html.error)?"FAIL":healthOk&&(html.html||html.robots?.audit_allowed===false)?"PASS":"UNKNOWN","HIGH",{health_error:health.error??null,homepage_error:html.error??null});
   deliver();return {health_status:health.status??null,homepage_status:status,indexing:health.indexing??null,googlebot_allowed:html.robots?.google_allowed??null,requests:n.requests};
  }
  const sitemap=await n.readSitemap(),good=sitemap.complete&&!sitemap.invalid_entries?.length&&!sitemap.duplicate_count&&!sitemap.noindex&&sitemap.urls?.length>0;
  record("SITEMAP_FAIL",good?"PASS":sitemap.error||sitemap.status!=null?"FAIL":"UNKNOWN","HIGH",{status:sitemap.status??null,complete:sitemap.complete===true,error:sitemap.error??null,entries:sitemap.urls?.length??0});
  deliver();return {status:sitemap.status??null,complete:sitemap.complete===true,entries:sitemap.urls?.length??0,requests:n.requests};
 }
 function scheduler(job,status,errorCode,runId,detail={}){
  observe({source:"SCHEDULER",code:"JOB_"+job,subject:origin,severity:"HIGH",outcome:status==="ERROR"||status==="BLOCKED"||status==="INTERRUPTED"?"FAIL":status==="SUCCESS"?"PASS":"UNKNOWN",evidence:{status,error_code:errorCode||null,...detail},observationKey:runId});deliver();
 }
 function performance(result,send=true){
  if(result?.source!=="CRUX"||result.scope!=="URL")return;
  observe({source:"PERFORMANCE",code:"CWV_"+result.device,subject:result.target,severity:"HIGH",outcome:result.status==="SUCCESS"&&Date.now()-Date.parse(result.result.period_end)<=7*86400000?result.result.verdict:"UNKNOWN",evidence:{measurement_id:result.id,metrics:result.result?.metrics??null,period_end:result.result?.period_end??null},observationKey:result.id});if(send)deliver();
 }
 function reconcilePerformance(){
  for(const r of db.prepare("SELECT p.* FROM seo_performance_measurements p WHERE p.source='CRUX' AND p.scope='URL' AND NOT EXISTS(SELECT 1 FROM seo_performance_measurements later WHERE later.source=p.source AND later.scope=p.scope AND later.target=p.target AND later.device=p.device AND (later.started_at>p.started_at OR (later.started_at=p.started_at AND later.rowid>p.rowid)))").all())performance({...r,result:r.result_json?JSON.parse(r.result_json):null},false);
  deliver();
 }
 function overdue(auditOverview,runtime){
  const last=auditOverview.last_measurement;
  observe({source:"SCHEDULER",code:"AUDIT_OVERDUE",subject:origin,severity:"HIGH",outcome:auditOverview.overdue?"FAIL":"PASS",evidence:{last_finished_at:last?.finished_at??null},observationKey:(last?.id||"none")+":"+auditOverview.overdue});
  deliver();
 }
 function list(query={}){
  const offset=Number(query.offset||0),limit=Number(query.limit||50),conditions=["1=1"],args=[];
  if(!Number.isSafeInteger(offset)||offset<0||!Number.isInteger(limit)||limit<1||limit>200)throw Object.assign(Error("SEO_ALERT_INVALID_PAGE"),{status:400});
  if(query.state&&query.state!=="ALL"){if(!["ACTIVE","RESOLVED"].includes(query.state))throw Object.assign(Error("SEO_ALERT_INVALID_FILTER"),{status:400});conditions.push("state=?");args.push(query.state);}
  if(query.severity){if(!valid.includes(query.severity))throw Object.assign(Error("SEO_ALERT_INVALID_FILTER"),{status:400});conditions.push("severity=?");args.push(query.severity);}
  const where=conditions.join(" AND "),total=db.prepare("SELECT COUNT(*) n FROM seo_alerts WHERE "+where).get(...args).n;
  const items=db.prepare("SELECT * FROM seo_alerts WHERE "+where+" ORDER BY CASE severity WHEN 'CRITICAL' THEN 0 WHEN 'HIGH' THEN 1 WHEN 'MEDIUM' THEN 2 WHEN 'LOW' THEN 3 ELSE 4 END,last_seen_at DESC LIMIT ? OFFSET ?").all(...args,limit,offset).map(r=>{const {evidence_json,...rest}=r;return {...rest,evidence:JSON.parse(evidence_json)};});
  return {items,total,offset,limit};
 }
 function detail(alertId){const r=db.prepare("SELECT * FROM seo_alerts WHERE id=?").get(alertId);if(!r)throw Object.assign(Error("SEO_ALERT_NOT_FOUND"),{status:404});const {evidence_json,...rest}=r;return {...rest,evidence:JSON.parse(evidence_json),events:db.prepare("SELECT * FROM seo_alert_events WHERE alert_id=? ORDER BY created_at DESC,rowid DESC LIMIT 100").all(alertId)};}
 return {observe,deliver,reconcileAudit,reconcilePerformance,monitor,scheduler,performance,overdue,list,detail};
}
module.exports={createSeoAlerts};
