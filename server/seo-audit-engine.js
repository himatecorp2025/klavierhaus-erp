"use strict";

const crypto=require("node:crypto");
const {pageEntries,publicRegistry,fromKeywordKey,safePath}=require("./seo-page-registry");
const {allowedHosts,allowedUrl,siteOrigin}=require("./seo-crawler");
const {createAuditNetwork}=require("./seo-audit-network");
const {evaluateAudit,RULES}=require("./seo-audit-rules");
const id=()=>crypto.randomUUID(),iso=()=>new Date().toISOString(),json=JSON.stringify,parse=v=>v?JSON.parse(v):null;
const sha=v=>crypto.createHash("sha256").update(json(v)).digest("hex");
const DAY=86400000,MAX_PUBLISHED=1500,MAX_TOTAL=2500,MAX_EXTERNAL=50;
const TERMINAL=["COMPLETE","PARTIAL","ERROR","CANCELLED"];
function fail(code,status=400){throw Object.assign(new Error(code),{seoCode:code,status});}
const plain=(v,max)=>{if(typeof v!=="string"||v.length>max||/[\u0000-\u001f\u007f]/u.test(v))fail("SEO_AUDIT_INVALID_FIELD");return v.trim();};
function inventory(db,origin){
 const registry=publicRegistry(db),entries=pageEntries(db),hosts=allowedHosts(origin),conflicts=[...registry.conflicts],rows=[],seen=new Set(),terms=new Map();
 for(const r of db.prepare("SELECT k.phrase,k.language,a.page_key FROM seo_page_keywords a JOIN seo_keywords k ON k.id=a.keyword_id WHERE k.status='ACTIVE' AND a.page_key<>'global' ORDER BY a.page_key,k.language,a.sort_order,k.id").all()){
  const key=fromKeywordKey(r.page_key)+"|"+r.language,arr=terms.get(key)||[];
  if(!arr.includes(r.phrase)&&arr.length<40)arr.push(r.phrase);terms.set(key,arr);
 }
 for(const p of entries)for(const language of ["en","hu"]){
  const path=p.routes[language],url=safePath(path)?allowedUrl(origin+path,hosts):null;
  if(!url){conflicts.push({path:String(path||"").slice(0,200),pages:[p.key],reason:"UNSAFE_PUBLISHED_ROUTE"});continue;}
  if(seen.has(url))continue;seen.add(url);
  const override=registry.canonical[p.key],target=override?.routes?.[language]||path;
  const href=override?[]:[{language:"en-US",url:origin+p.routes.en},{language:"hu-HU",url:origin+p.routes.hu},{language:"x-default",url:origin+p.routes.en}];
  rows.push({url,kind:"PUBLISHED",expected:{page_key:p.key,kind:p.kind,language,indexable:!override,canonical:origin+target,hreflang:href,primary_terms:terms.get(p.key+"|"+language)||[]}});
 }
 if(rows.length>MAX_PUBLISHED)fail("SEO_AUDIT_PUBLISHED_LIMIT",409);
 for(const [oldPath,destination] of Object.entries(registry.redirects)){
  const url=allowedUrl(origin+oldPath,hosts),target=allowedUrl(origin+destination,hosts);
  if(!url||!target||seen.has(url))continue;
  if(rows.length>=MAX_TOTAL)fail("SEO_AUDIT_REGISTRY_LIMIT",409);
  seen.add(url);rows.push({url,kind:"REDIRECT",expected:{destination:target}});
 }
 rows.sort((a,b)=>a.kind===b.kind?a.url.localeCompare(b.url):a.kind==="PUBLISHED"?-1:1);
 return {rows,conflicts,hash:sha({rows,conflicts})};
}
function createAuditService({db,store,websiteBaseUrl,env=process.env,origin="https://klavierhaus.com",network=createAuditNetwork(),measurementService=null,performance=null}){
 // Only the company's actual public origin is used in production; never a URL supplied by an API caller.
 origin=siteOrigin(origin);
 let observer=()=>{};
 const configured=()=>{try{return siteOrigin(websiteBaseUrl||env.WEBSITE_BASE_URL||"https://klavierhaus-home.onrender.com");}catch(_){return null;}};
 const getRow=runId=>{const r=db.prepare("SELECT * FROM seo_audit_runs WHERE id=?").get(runId);if(!r)fail("SEO_AUDIT_NOT_FOUND",404);return r;};
 function progress(runId){
  const a=db.prepare("SELECT COUNT(*) total,SUM(CASE WHEN status='DONE' THEN 1 ELSE 0 END) done,SUM(CASE WHEN kind='PUBLISHED' THEN 1 ELSE 0 END) published,SUM(CASE WHEN kind='PUBLISHED' AND status='DONE' THEN 1 ELSE 0 END) published_done FROM seo_audit_pages WHERE run_id=?").get(runId);
  return Object.fromEntries(Object.entries(a).map(([k,v])=>[k,v||0]));
 }
 function sanitizeSite(value){if(!value)return null;const robots=value.robots?Object.fromEntries(Object.entries(value.robots).filter(([k])=>k!=="text")):null;return {...value,robots};}
 function summaryRow(r,detail=false){
  if(!r)return null;
  const request=parse(r.request_json),site=detail?sanitizeSite(parse(r.site_json)):undefined;
  return {id:r.id,origin:r.origin,status:r.status,request,summary:parse(r.summary_json),error_code:r.error_code,started_at:r.started_at,updated_at:r.updated_at,finished_at:r.finished_at,progress:progress(r.id),lease_active:r.status==="RUNNING"&&Date.parse(r.lease_until||"")>Date.now(),...(detail?{site}: {})};
 }
 function read(runId){return summaryRow(getRow(runId),true);}
 function expireIdle(){
  db.prepare("UPDATE seo_audit_runs SET status='ERROR',error_code='SEO_AUDIT_IDLE_EXPIRED',finished_at=?,updated_at=?,lease_token=NULL,lease_until=NULL WHERE status IN ('PENDING','RUNNING') AND updated_at<? AND (lease_until IS NULL OR lease_until<?)").run(iso(),iso(),new Date(Date.now()-DAY).toISOString(),iso());
 }
 const start=db.transaction((input,actor)=>{
  if(input.confirm!==true)fail("SEO_AUDIT_CONFIRMATION_REQUIRED");
  if(input.external_links!==undefined&&typeof input.external_links!=="boolean")fail("SEO_AUDIT_INVALID_FIELD");
  expireIdle();
  if(db.prepare("SELECT 1 FROM seo_audit_runs WHERE status IN ('PENDING','RUNNING')").get())fail("SEO_AUDIT_IN_PROGRESS",409);
  const last=db.prepare("SELECT started_at FROM seo_audit_runs ORDER BY started_at DESC,rowid DESC LIMIT 1").get();
  if(last&&Date.now()-Date.parse(last.started_at)<30000)fail("SEO_AUDIT_COOLDOWN",429);
  if(db.prepare("SELECT COUNT(*) n FROM seo_audit_runs WHERE started_at>=?").get(new Date(Date.now()-DAY).toISOString()).n>=6)fail("SEO_AUDIT_LOCAL_QUOTA",429);
  store.sync();const scope=inventory(db,origin),now=iso(),runId=id();
  const externalOrigins=input.external_links?db.prepare("SELECT origin FROM seo_competitors WHERE status='ACTIVE' AND permission_reviewed_at>=? ORDER BY origin LIMIT 30").all(new Date(Date.now()-180*DAY).toISOString()).map(r=>r.origin):[];
  const request={origin,configured_origin:configured(),inventory_hash:scope.hash,registry_conflicts:scope.conflicts,external_links:input.external_links===true,external_origins:externalOrigins,started_at:now,method:"OWN_PUBLIC_AUDIT_V1",published_limit:MAX_PUBLISHED,total_limit:MAX_TOTAL,external_limit:MAX_EXTERNAL};
  db.prepare("INSERT INTO seo_audit_runs(id,origin,status,request_json,created_by,started_at,updated_at) VALUES(?,?,'PENDING',?,?,?,?)").run(runId,origin,json(request),actor,now,now);
  const insert=db.prepare("INSERT INTO seo_audit_pages(run_id,url,kind,expected_json,status) VALUES(?,?,?,?,'PENDING')");
  for(const p of scope.rows)insert.run(runId,p.url,p.kind,json(p.expected));
  return read(runId);
 });
 function history(){expireIdle();return {items:db.prepare("SELECT * FROM seo_audit_runs ORDER BY started_at DESC,rowid DESC LIMIT 30").all().map(r=>summaryRow(r))};}
 function overview(){
  expireIdle();const latest=db.prepare("SELECT * FROM seo_audit_runs ORDER BY started_at DESC,rowid DESC LIMIT 1").get(),last=db.prepare("SELECT * FROM seo_audit_runs WHERE status IN ('COMPLETE','PARTIAL') ORDER BY finished_at DESC,rowid DESC LIMIT 1").get();
  const active=db.prepare("SELECT * FROM seo_audit_runs WHERE status IN ('PENDING','RUNNING') ORDER BY started_at DESC LIMIT 1").get();
  const counts=Object.fromEntries(["CRITICAL","HIGH","MEDIUM","LOW","INFO"].map(s=>[s,db.prepare("SELECT COUNT(*) n FROM seo_issues WHERE severity=? AND state<>'RESOLVED'").get(s).n]));
  return {latest_attempt:summaryRow(latest),last_measurement:summaryRow(last),active:summaryRow(active),active_issues:counts,external_approved_domains:db.prepare("SELECT COUNT(*) n FROM seo_competitors WHERE status='ACTIVE' AND permission_reviewed_at>=?").get(new Date(Date.now()-180*DAY).toISOString()).n,overdue:!last||Date.now()-Date.parse(last.finished_at)>48*3600000,overdue_threshold_hours:48};
 }
 const acquire=db.transaction(runId=>{
  expireIdle();const row=getRow(runId);if(TERMINAL.includes(row.status))return {finished:true};
  if(row.origin!==origin)fail("SEO_AUDIT_CONFIGURATION_CHANGED",409);
  if(row.status==="RUNNING"&&Date.parse(row.lease_until||"")>Date.now())fail("SEO_AUDIT_BATCH_RUNNING",409);
  const token=id();db.prepare("UPDATE seo_audit_runs SET status='RUNNING',lease_token=?,lease_until=?,updated_at=? WHERE id=?").run(token,new Date(Date.now()+90000).toISOString(),iso(),runId);
  return {token,request:parse(row.request_json),site:parse(row.site_json)||{requests:0,discovery_limit:false}};
 });
 function owns(runId,token){const row=getRow(runId);if(row.status!=="RUNNING"||row.lease_token!==token)fail("SEO_AUDIT_LEASE_LOST",409);}
 const persist=db.transaction((runId,token,site)=>{owns(runId,token);db.prepare("UPDATE seo_audit_runs SET site_json=?,updated_at=? WHERE id=?").run(json(site),iso(),runId);});
 function enqueue(runId,token,url,kind,site,externalOrigins=[]){
  owns(runId,token);
  const hosts=kind==="EXTERNAL"?new Set(externalOrigins.flatMap(o=>[...allowedHosts(o)])):allowedHosts(origin),safe=allowedUrl(url,hosts);
  if(!safe||safe!==url)return;
  if(db.prepare("SELECT 1 FROM seo_audit_pages WHERE run_id=? AND url=?").get(runId,url))return;
  if(progress(runId).total>=MAX_TOTAL){site.discovery_limit=true;return;}
  if(kind==="EXTERNAL"&&db.prepare("SELECT COUNT(*) n FROM seo_audit_pages WHERE run_id=? AND kind='EXTERNAL'").get(runId).n>=MAX_EXTERNAL){site.external_limit=true;return;}
  db.prepare("INSERT OR IGNORE INTO seo_audit_pages(run_id,url,kind,expected_json,status) VALUES(?,?,?,'{}','PENDING')").run(runId,url,kind);
 }
 const savePage=db.transaction((runId,token,p,observation,site,externalOrigins)=>{
  owns(runId,token);
  const updated=db.prepare("UPDATE seo_audit_pages SET status='DONE',result_json=?,observed_at=? WHERE run_id=? AND url=? AND status='PENDING'").run(json(observation),iso(),runId,p.url);
  if(!updated.changes)fail("SEO_AUDIT_LEASE_LOST",409);
  if(p.kind!=="EXTERNAL"&&observation.html){
   for(const url of observation.all_internal_links||observation.internal_links||[])enqueue(runId,token,url,"DISCOVERED",site);
   for(const url of observation.external_links||[])enqueue(runId,token,url,"EXTERNAL",site,externalOrigins);
  }
  persist(runId,token,site);
 });
 const recordEvent=db.prepare("INSERT INTO seo_issue_events(id,issue_id,run_id,event,from_state,to_state,note,actor,created_at) VALUES(?,?,?,?,?,?,?,?,?)");
 function reconcileIssues(runId,checks,registryChanged){
  const find=db.prepare("SELECT * FROM seo_issues WHERE code=? AND subject=?"),now=iso();
  for(const c of checks){
   const old=find.get(c.code,c.subject);
   if(c.outcome==="FAIL"){
    if(!old){
     const issueId=id();db.prepare("INSERT INTO seo_issues(id,code,subject,category,severity,state,first_seen_at,last_seen_at,last_checked_at,last_run_id,detail_json,revision) VALUES(?,?,?,?,?,'OPEN',?,?,?,?,?,?)").run(issueId,c.code,c.subject,c.category,c.severity,now,now,now,runId,json(c.detail),id());
     recordEvent.run(id(),issueId,runId,"DETECTED",null,"OPEN","","AUDIT",now);
    }else{
     const state=["RESOLVED","VERIFICATION"].includes(old.state)?"OPEN":old.state;
     db.prepare("UPDATE seo_issues SET severity=?,state=?,last_seen_at=?,last_checked_at=?,last_run_id=?,occurrence_count=occurrence_count+1,detail_json=?,resolved_at=NULL,revision=? WHERE id=?").run(c.severity,state,now,now,runId,json(c.detail),id(),old.id);
     if(old.state!==state)recordEvent.run(id(),old.id,runId,"REOPENED",old.state,state,"Rule failed again","AUDIT",now);
    }
   }else if(c.outcome==="PASS"&&old&&!registryChanged){
    if(old.state!=="RESOLVED"){
     db.prepare("UPDATE seo_issues SET state='RESOLVED',resolved_at=?,last_checked_at=?,last_run_id=?,detail_json=?,revision=? WHERE id=?").run(now,now,runId,json(c.detail),id(),old.id);
     recordEvent.run(id(),old.id,runId,"VERIFIED_RESOLVED",old.state,"RESOLVED","Rule passed on a new audit","AUDIT",now);
    }else db.prepare("UPDATE seo_issues SET last_checked_at=?,last_run_id=?,detail_json=?,revision=? WHERE id=?").run(now,runId,json(c.detail),id(),old.id);
   }
  }
 }
 const finalize=db.transaction((runId,token,request,site)=>{
  owns(runId,token);if(progress(runId).done!==progress(runId).total)fail("SEO_AUDIT_PENDING_PAGES",409);
  store.sync();const registryChanged=inventory(db,origin).hash!==request.inventory_hash||configured()!==request.configured_origin||site.policy_changed===true;
  const pages=db.prepare("SELECT url,kind,expected_json,result_json FROM seo_audit_pages WHERE run_id=? ORDER BY url").all(runId).map(p=>({url:p.url,kind:p.kind,expected:parse(p.expected_json),observation:parse(p.result_json)}));
  const integrations=measurementService?measurementService.status():[],indexing=measurementService?measurementService.indexing():null;
  const previous=db.prepare("SELECT finished_at FROM seo_audit_runs WHERE id<>? AND status IN ('COMPLETE','PARTIAL') ORDER BY finished_at DESC LIMIT 1").get(runId);
  const {checks,summary}=evaluateAudit({request,site,pages,registryChanged,integrations,indexing,previous,fieldForUrl:performance?url=>performance.fieldForAudit(url):null});
  // A removed sitemap URL is a verified resolution only when the full sitemap was read.
  if(site.sitemap?.complete&&!registryChanged){
   const listed=new Set(site.sitemap.urls||[]);
   for(const issue of db.prepare("SELECT code,subject FROM seo_issues WHERE code IN ('SITEMAP_UNEXPECTED_URL','SITEMAP_NONINDEXABLE_URL') AND state<>'RESOLVED'").all()){
    if(!listed.has(issue.subject)&&!checks.some(c=>c.code===issue.code&&c.subject===issue.subject)){
     const rule=RULES[issue.code];checks.push({code:issue.code,subject:issue.subject,category:rule[0],severity:rule[1],outcome:"PASS",scored:0,detail:{listed:false,verification:"REMOVED_FROM_COMPLETE_SITEMAP"}});
    }
   }
  }
  const insert=db.prepare("INSERT INTO seo_audit_results(run_id,code,subject,category,severity,outcome,scored,detail_json) VALUES(?,?,?,?,?,?,?,?)");
  for(const c of checks)insert.run(runId,c.code,c.subject,c.category,c.severity,c.outcome,c.scored,json(c.detail));
  reconcileIssues(runId,checks,registryChanged);
  summary.checks=checks.length;summary.passed=checks.filter(c=>c.outcome==="PASS").length;
  const crawlPartial=registryChanged||site.discovery_limit||!site.sitemap?.complete||summary.html_published<summary.published_urls||pages.some(p=>p.kind!=="EXTERNAL"&&(p.observation?.error||p.observation?.link_limit));
  summary.requests=site.requests;summary.external_limit=site.external_limit===true;
  db.prepare("UPDATE seo_audit_runs SET status=?,summary_json=?,site_json=?,lease_token=NULL,lease_until=NULL,updated_at=?,finished_at=? WHERE id=?").run(crawlPartial?"PARTIAL":"COMPLETE",json(summary),json(site),iso(),iso(),runId);
  return read(runId);
 });
 async function step(runId){
  const reservation=acquire.immediate(runId);if(reservation.finished)return read(runId);
  const {token,request,site}=reservation;
  const allowedExternal=new Set(db.prepare("SELECT origin FROM seo_competitors WHERE status='ACTIVE' AND permission_reviewed_at>=?").all(new Date(Date.now()-180*DAY).toISOString()).map(r=>r.origin));
  const externalOrigins=request.external_origins.filter(o=>allowedExternal.has(o));
  const session=network.session({origin,externalOrigins,priorLastRequest:site.last_request||null});
  site.restricted_origins??=[];
  let accounted=0;
  function account(){site.requests=(site.requests||0)+session.requests-accounted;accounted=session.requests;site.last_request=session.lastRequest;}
  try{
   const restricted=o=>site.restricted_origins.includes(o);
   const restrict=o=>{if(!restricted(o))site.restricted_origins.push(o);};
   if(!site.health){site.health=await session.readHealth();if([429,503].includes(site.health.status))restrict(origin);account();persist(runId,token,site);}
   if(!site.robots||!restricted(origin)&&Date.now()-Date.parse(site.robots.checked_at||"")>300000){
    const prior=site.robots;
    const current=restricted(origin)?{status:null,error:"SEO_AUDIT_RATE_LIMITED"}:await session.readRobots(origin);
    site.robots={...current,checked_at:iso()};if(prior&&(prior.status!==current.status||prior.text!==current.text))site.policy_changed=true;
    if([429,503].includes(current.status))restrict(origin);account();persist(runId,token,site);
   }
   session.seedRobots(origin,site.robots);
   if(!site.sitemap){site.sitemap=restricted(origin)?{status:null,error:"SEO_AUDIT_RATE_LIMITED",complete:false,urls:[]}:await session.readSitemap();if([429,503].includes(site.sitemap.status)||/HTTP_(429|503)$/.test(site.sitemap.error||""))restrict(origin);account();db.transaction(()=>{for(const u of site.sitemap.urls)enqueue(runId,token,u,"DISCOVERED",site);persist(runId,token,site);})();}
   for(let i=0;i<20;i++){
    const p=db.prepare("SELECT * FROM seo_audit_pages WHERE run_id=? AND status='PENDING' ORDER BY CASE kind WHEN 'PUBLISHED' THEN 0 WHEN 'REDIRECT' THEN 1 WHEN 'DISCOVERED' THEN 2 ELSE 3 END,url LIMIT 1").get(runId);
    if(!p)break;
    const external=p.kind==="EXTERNAL",allowed=!external||allowedUrl(p.url,new Set(externalOrigins.flatMap(o=>[...allowedHosts(o)])));
    const targetOrigin=new URL(p.url).origin;
    const observation=restricted(targetOrigin)?{url:p.url,status:null,html:false,error:"SEO_AUDIT_RATE_LIMITED"}:allowed?await session.inspectPage(p.url,{external}):{url:p.url,status:null,html:false,error:"SEO_AUDIT_EXTERNAL_PERMISSION_REVOKED"};
    if([429,503].includes(observation.status)||/UNAVAILABLE_(429|503)$/.test(observation.robots?.status||"")||["SEO_CRAWL_PRIVATE_ADDRESS","SEO_CRAWL_DNS_MISMATCH"].includes(observation.error)){restrict(targetOrigin);try{restrict(new URL(observation.url).origin);}catch(_){}}
    account();savePage(runId,token,p,observation,site,externalOrigins);
   }
   if(progress(runId).done===progress(runId).total){const saved=finalize(runId,token,request,site);try{observer(saved);}catch(_){console.warn("[SEO-ALERTS] AUDIT_RECONCILIATION_REQUIRED");}return saved;}
  }catch(e){
   if(e.seoCode!=="SEO_AUDIT_BATCH_BUDGET"){
    if(e.seoCode==="SEO_AUDIT_LEASE_LOST")throw e;
    account();owns(runId,token);db.prepare("UPDATE seo_audit_runs SET status='ERROR',error_code=?,site_json=?,lease_token=NULL,lease_until=NULL,updated_at=?,finished_at=? WHERE id=?").run("SEO_AUDIT_EXECUTION_FAILED",json(site),iso(),iso(),runId);
    return read(runId);
   }
  }
  account();owns(runId,token);db.prepare("UPDATE seo_audit_runs SET status='PENDING',site_json=?,lease_token=NULL,lease_until=NULL,updated_at=? WHERE id=?").run(json(site),iso(),runId);
  return read(runId);
 }
 const cancel=db.transaction(runId=>{
  const r=getRow(runId);if(TERMINAL.includes(r.status))return read(runId);
  if(r.status==="RUNNING"&&Date.parse(r.lease_until||"")>Date.now())fail("SEO_AUDIT_BATCH_RUNNING",409);
  db.prepare("UPDATE seo_audit_runs SET status='CANCELLED',lease_token=NULL,lease_until=NULL,updated_at=?,finished_at=? WHERE id=?").run(iso(),iso(),runId);
  return read(runId);
 });
 function paging(q){const offset=Number(q.offset||0),limit=Number(q.limit||100);if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>200)fail("SEO_AUDIT_INVALID_PAGE");return {offset,limit};}
 function results(runId,q={}){
  getRow(runId);const {offset,limit}=paging(q),conditions=["run_id=?"],args=[runId];
  for(const [field,allowed] of [["outcome",["PASS","FAIL","UNKNOWN","NA"]],["severity",["CRITICAL","HIGH","MEDIUM","LOW","INFO"]],["code",Object.keys(RULES)]]){
   if(q[field]){if(!allowed.includes(q[field]))fail("SEO_AUDIT_INVALID_FILTER");conditions.push(field+"=?");args.push(q[field]);}
  }
  if(q.q){const term=plain(q.q,200);conditions.push("instr(lower(subject),lower(?))>0");args.push(term);}
  const where=conditions.join(" AND "),total=db.prepare("SELECT COUNT(*) n FROM seo_audit_results WHERE "+where).get(...args).n;
  const items=db.prepare("SELECT * FROM seo_audit_results WHERE "+where+" ORDER BY CASE severity WHEN 'CRITICAL' THEN 0 WHEN 'HIGH' THEN 1 WHEN 'MEDIUM' THEN 2 WHEN 'LOW' THEN 3 ELSE 4 END,code,subject LIMIT ? OFFSET ?").all(...args,limit,offset).map(r=>{const {detail_json,...rest}=r;return {...rest,detail:parse(detail_json)};});
  return {items,total,offset,limit};
 }
 function pages(runId,q={}){
  getRow(runId);const {offset,limit}=paging(q),args=[runId],where="run_id=?"+(q.kind?(["PUBLISHED","DISCOVERED","REDIRECT","EXTERNAL"].includes(q.kind)?(args.push(q.kind)," AND kind=?"):fail("SEO_AUDIT_INVALID_FILTER")):"");
  const total=db.prepare("SELECT COUNT(*) n FROM seo_audit_pages WHERE "+where).get(...args).n;
  const items=db.prepare("SELECT url,kind,status,expected_json,result_json,observed_at FROM seo_audit_pages WHERE "+where+" ORDER BY kind,url LIMIT ? OFFSET ?").all(...args,limit,offset).map(p=>{
   const o=parse(p.result_json);return {url:p.url,kind:p.kind,status:p.status,expected:parse(p.expected_json),observed_at:p.observed_at,observation:o?{url:o.url,status:o.status,error:o.error??null,html:o.html,robots:o.robots,canonical:o.canonical??null,meta_noindex:o.meta_noindex??null,ttfb_ms:o.ttfb_ms??null}:null};
  });return {items,total,offset,limit};
 }
 const issueRow=r=>{const {detail_json,...rest}=r;return {...rest,detail:parse(detail_json)};};
 function issues(q={}){
  const {offset,limit}=paging(q),conditions=["1=1"],args=[];
  if(q.state&&q.state!=="ALL"){if(!["OPEN","IN_PROGRESS","VERIFICATION","RESOLVED","ACTIVE"].includes(q.state))fail("SEO_AUDIT_INVALID_FILTER");if(q.state==="ACTIVE")conditions.push("state<>'RESOLVED'");else{conditions.push("state=?");args.push(q.state);}}
  if(q.severity){if(!["CRITICAL","HIGH","MEDIUM","LOW","INFO"].includes(q.severity))fail("SEO_AUDIT_INVALID_FILTER");conditions.push("severity=?");args.push(q.severity);}
  if(q.code){if(!Object.hasOwn(RULES,q.code))fail("SEO_AUDIT_INVALID_FILTER");conditions.push("code=?");args.push(q.code);}
  if(q.q){conditions.push("instr(lower(subject),lower(?))>0");args.push(plain(q.q,200));}
  const where=conditions.join(" AND "),total=db.prepare("SELECT COUNT(*) n FROM seo_issues WHERE "+where).get(...args).n;
  const items=db.prepare("SELECT * FROM seo_issues WHERE "+where+" ORDER BY CASE severity WHEN 'CRITICAL' THEN 0 WHEN 'HIGH' THEN 1 WHEN 'MEDIUM' THEN 2 WHEN 'LOW' THEN 3 ELSE 4 END,last_seen_at DESC,code,subject LIMIT ? OFFSET ?").all(...args,limit,offset).map(issueRow);
  return {items,total,offset,limit};
 }
 function issue(issueId){const row=db.prepare("SELECT * FROM seo_issues WHERE id=?").get(issueId);if(!row)fail("SEO_AUDIT_ISSUE_NOT_FOUND",404);return {...issueRow(row),events:db.prepare("SELECT * FROM seo_issue_events WHERE issue_id=? ORDER BY created_at DESC,rowid DESC LIMIT 100").all(issueId)};}
 const updateIssue=db.transaction((issueId,input,actor)=>{
  const old=issue(issueId);if(old.revision!==input.revision)fail("SEO_AUDIT_ISSUE_REVISION_CONFLICT",409);
  const state=input.state??old.state,note=input.note===undefined?old.note:plain(input.note,500);
  if(!["OPEN","IN_PROGRESS","VERIFICATION"].includes(state)||old.state==="RESOLVED")fail("SEO_AUDIT_VERIFICATION_REQUIRED",409);
  db.prepare("UPDATE seo_issues SET state=?,note=?,revision=? WHERE id=?").run(state,note,id(),issueId);
  recordEvent.run(id(),issueId,null,"MANUAL_UPDATE",old.state,state,note,actor,iso());
  return issue(issueId);
 });
 return {start:(input,actor)=>start.immediate(input,actor),step,cancel:runId=>cancel.immediate(runId),history,overview,read,results,pages,issues,issue,updateIssue,setObserver:fn=>{observer=fn;}};
}
function registerSeoAuditRoutes({app,db,store,auth,admin,noStore,audit,env,websiteBaseUrl,measurementService,performance}){
 const service=createAuditService({db,store,env,websiteBaseUrl,measurementService,performance}),actor=req=>req.user.name||req.user.id;
 const wrap=fn=>async(req,res)=>{try{return res.json(await fn(req));}catch(e){if(!e.status)throw e;return res.status(e.status).json({error:e.seoCode||e.message});}};
 app.get("/api/seo/audits",auth,admin,noStore,wrap(()=>service.overview()));
 app.get("/api/seo/audits/history",auth,admin,noStore,wrap(()=>service.history()));
 app.post("/api/seo/audits/run",auth,admin,noStore,wrap(req=>{const run=service.start(req.body||{},actor(req));audit(req,"CREATE","marketing_seo",run.id,null,{status:run.status,progress:run.progress},1,"Own website SEO audit started");return run;}));
 app.get("/api/seo/audits/history/:id",auth,admin,noStore,wrap(req=>service.read(req.params.id)));
 app.post("/api/seo/audits/:id/step",auth,admin,noStore,wrap(async req=>{const run=await service.step(req.params.id);if(TERMINAL.includes(run.status))audit(req,"AUDIT","marketing_seo",run.id,null,{status:run.status,summary:run.summary},1,"SEO audit terminal result");return run;}));
 app.post("/api/seo/audits/:id/cancel",auth,admin,noStore,wrap(req=>{const run=service.cancel(req.params.id);audit(req,"CANCEL","marketing_seo",run.id,null,{status:run.status},1,"SEO audit cancelled");return run;}));
 app.get("/api/seo/audits/history/:id/results",auth,admin,noStore,wrap(req=>service.results(req.params.id,req.query)));
 app.get("/api/seo/audits/history/:id/pages",auth,admin,noStore,wrap(req=>service.pages(req.params.id,req.query)));
 app.get("/api/seo/issues",auth,admin,noStore,wrap(req=>service.issues(req.query)));
 app.get("/api/seo/issues/:id",auth,admin,noStore,wrap(req=>service.issue(req.params.id)));
 app.patch("/api/seo/issues/:id",auth,admin,noStore,wrap(req=>{const result=service.updateIssue(req.params.id,req.body||{},actor(req));audit(req,"UPDATE","marketing_seo",result.id,null,{state:result.state,note:result.note},1,"SEO issue workflow updated; resolution requires audit pass");return result;}));
 return service;
}
module.exports={inventory,createAuditService,registerSeoAuditRoutes};
