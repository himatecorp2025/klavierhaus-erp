"use strict";

const crypto=require("node:crypto");
const {createCrawler,siteOrigin}=require("./seo-crawler");
const {registerCompetitorEvidenceRoutes}=require("./seo-competitor-evidence");
const uuid=()=>crypto.randomUUID(),iso=()=>new Date().toISOString();
const DAY=86400000;
function fail(code,status=400){throw Object.assign(new Error(code),{status,seoCode:code});}
function clean(v,max,required=false){
 if(v==null)v="";
 if(typeof v!=="string"||v.length>max||/[\u0000-\u001f\u007f]/u.test(v))fail("SEO_COMPETITOR_INVALID_FIELD");
 const out=v.trim().replace(/\s+/gu," ");if(required&&!out)fail("SEO_COMPETITOR_INVALID_FIELD");return out;
}
const parse=s=>s?JSON.parse(s):null;
const hostKey=origin=>new URL(origin).hostname.replace(/^www\./,"");
function normalizeOrigin(value){try{return siteOrigin(value);}catch(e){fail(e.seoCode||"SEO_CRAWL_INVALID_URL");}}
const rate=(value,denom)=>denom?Math.round(value/denom*1000)/10:null;
function compareSamples(own,competitor,keywords){
 const a=own?.summary,b=competitor?.summary;
 const technical=[
  ["missing_title","html_pages"],["missing_description","html_pages"],["duplicate_titles","html_pages"],["duplicate_descriptions","html_pages"],
  ["h1_issues","html_pages"],["heading_jumps","html_pages"],["noindex","html_pages"],["missing_canonical","html_pages"],["multiple_canonical","html_pages"],
  ["viewport_missing","html_pages"],["og_missing","html_pages"],["schema_error_pages","html_pages"],["missing_alt","images"]
 ].map(([metric,denominator])=>{
  const ownRate=rate(a?.[metric],a?.[denominator]),competitorRate=rate(b?.[metric],b?.[denominator]);
  return {metric,unit:"PERCENT_OF_SAMPLE",own:ownRate,competitor:competitorRate,difference:ownRate===null||competitorRate===null?null:Math.round((ownRate-competitorRate)*10)/10};
 });
 const available=Boolean(a?.language_pages&&b?.language_pages);
 const coverage=keywords.map(k=>{
  const x=a?.keyword_coverage?.find(r=>r.id===k.id),y=b?.keyword_coverage?.find(r=>r.id===k.id);
  const ownCount=x?.pages_with_phrase??0,otherCount=y?.pages_with_phrase??0;
  let classification="NOT_COMPARABLE";
  if(available)classification=otherCount&&!ownCount?"POTENTIAL_SAMPLE_GAP":ownCount&&!otherCount?"OWN_SAMPLE_ONLY":ownCount&&otherCount?"BOTH_SAMPLES":"NEITHER_SAMPLE";
  return {...k,own_pages:a?.language_pages?ownCount:null,competitor_pages:b?.language_pages?otherCount:null,own_sample_size:a?.language_pages||0,competitor_sample_size:b?.language_pages||0,
   own_coverage:a?.language_pages?rate(ownCount,a.language_pages):null,competitor_coverage:b?.language_pages?rate(otherCount,b.language_pages):null,classification};
 });
 return {status:available?"COMPARABLE_SAMPLES":"NO_COMPARABLE_LANGUAGE_SAMPLE",technical,keyword_coverage:coverage,
  potential_gaps:available?coverage.filter(x=>x.classification==="POTENTIAL_SAMPLE_GAP").length:null,
  note:"Observed public HTML samples, not exhaustive site inventory, keyword rank, search demand, backlinks, traffic or Core Web Vitals."};
}
function createCompetitorService({db,store,websiteBaseUrl,env=process.env,crawl=createCrawler()}){
 const ownUrl=()=>normalizeOrigin(websiteBaseUrl||env.WEBSITE_BASE_URL||"https://klavierhaus.com");
 const ownKeys=new Set(["klavierhaus.com","klavierhaus-home.onrender.com","klavierhaus-erp.onrender.com"]);
 try{ownKeys.add(hostKey(ownUrl()));}catch(_){}
 const row=id=>{const r=db.prepare("SELECT * FROM seo_competitors WHERE id=?").get(id);if(!r)fail("SEO_COMPETITOR_NOT_FOUND",404);return r;};
 function snapshot(r,details=true){
  return {id:r.id,competitor_id:r.competitor_id,request:parse(r.request_json),status:r.status,error_code:r.error_code,started_at:r.started_at,finished_at:r.finished_at,...(details?{result:parse(r.result_json)}:{})};
 }
 function latest(id,measured=false){
  const r=db.prepare("SELECT id,competitor_id,request_json,status,error_code,started_at,finished_at FROM seo_competitor_snapshots WHERE competitor_id=?"+(measured?" AND status IN ('SUCCESS','PARTIAL')":"")+" ORDER BY started_at DESC,rowid DESC LIMIT 1").get(id);
  return r?snapshot(r,false):null;
 }
 function list(){return {items:db.prepare("SELECT * FROM seo_competitors ORDER BY CASE status WHEN 'ACTIVE' THEN 0 ELSE 1 END,name COLLATE NOCASE").all().map(r=>({...r,last_attempt:latest(r.id),last_measurement:latest(r.id,true)}))};}
 function clearInterrupted(){
  db.prepare("UPDATE seo_competitor_snapshots SET status='ERROR',error_code='SEO_COMPETITOR_INTERRUPTED',finished_at=? WHERE status='RUNNING' AND started_at<?").run(iso(),new Date(Date.now()-120000).toISOString());
 }
 const create=db.transaction((input,actor)=>{
  if(input.permission_reviewed!==true)fail("SEO_COMPETITOR_PERMISSION_REQUIRED");
  const origin=normalizeOrigin(input.origin),key=hostKey(origin),name=clean(input.name,120,true),notes=clean(input.notes,500);
  if(ownKeys.has(key))fail("SEO_COMPETITOR_OWN_DOMAIN");
  if(db.prepare("SELECT 1 FROM seo_competitors WHERE host_key=?").get(key))fail("SEO_COMPETITOR_DUPLICATE",409);
  if(db.prepare("SELECT COUNT(*) n FROM seo_competitors").get().n>=100)fail("SEO_COMPETITOR_REGISTRY_LIMIT",409);
  const id=uuid();db.prepare("INSERT INTO seo_competitors(id,name,origin,host_key,notes,status,permission_reviewed_at,permission_reviewed_by,revision) VALUES(?,?,?,?,?,'ACTIVE',?,?,?)").run(id,name,origin,key,notes,iso(),actor,uuid());
  return row(id);
 });
 const update=db.transaction((id,input,actor)=>{
  clearInterrupted();const old=row(id);
  if(old.revision!==input.revision)fail("SEO_COMPETITOR_REVISION_CONFLICT",409);
  if(db.prepare("SELECT 1 FROM seo_competitor_snapshots WHERE competitor_id=? AND status='RUNNING'").get(id))fail("SEO_COMPETITOR_RUNNING",409);
  if(input.origin!==undefined&&normalizeOrigin(input.origin)!==old.origin)fail("SEO_COMPETITOR_ORIGIN_IMMUTABLE");
  const status=input.status||old.status;if(!["ACTIVE","ARCHIVED"].includes(status))fail("SEO_COMPETITOR_INVALID_FIELD");
  if(status==="ACTIVE"&&old.status!=="ACTIVE"&&input.permission_reviewed!==true)fail("SEO_COMPETITOR_PERMISSION_REQUIRED");
  db.prepare("UPDATE seo_competitors SET name=?,notes=?,status=?,permission_reviewed_at=?,permission_reviewed_by=?,revision=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").run(
   clean(input.name??old.name,120,true),clean(input.notes??old.notes,500),status,input.permission_reviewed===true?iso():old.permission_reviewed_at,input.permission_reviewed===true?actor:old.permission_reviewed_by,uuid(),id);
  return {before:old,after:row(id)};
 });
 function keywordOptions(query={}){
  store.sync();const lang=query.language||"en";if(!["en","hu"].includes(lang))fail("SEO_COMPETITOR_INVALID_LANGUAGE");
  const q=clean(query.q,120).normalize("NFKC").toLocaleLowerCase("en-US");
  const params=[lang,q],filter="WHERE language=? AND status='ACTIVE' AND instr(phrase_key,?)>0";
  const total=db.prepare("SELECT COUNT(*) n FROM seo_keywords "+filter).get(...params).n;
  const items=db.prepare("SELECT id,phrase,language,country,region,priority FROM seo_keywords "+filter+" ORDER BY CASE priority WHEN 'CRITICAL' THEN 0 WHEN 'HIGH' THEN 1 WHEN 'NORMAL' THEN 2 ELSE 3 END,phrase_key,id LIMIT 100").all(...params);
  return {items,total,limit:100};
 }
 function requestData(input){
  if(input.confirm!==true)fail("SEO_COMPETITOR_CONFIRMATION_REQUIRED");
  const language=input.language||"en",limit=input.page_limit===undefined?8:input.page_limit;
  if(!["en","hu"].includes(language)||!Number.isInteger(limit)||limit<1||limit>12)fail("SEO_COMPETITOR_INVALID_SAMPLE");
  if(!Array.isArray(input.keyword_ids)||input.keyword_ids.length>100||new Set(input.keyword_ids).size!==input.keyword_ids.length||input.keyword_ids.some(x=>typeof x!=="string"||x.length>100))fail("SEO_COMPETITOR_INVALID_KEYWORDS");
  store.sync();const seen=new Set(),keywords=[];
  for(const id of input.keyword_ids){
   const k=db.prepare("SELECT id,phrase,phrase_key,language,country,region FROM seo_keywords WHERE id=? AND language=? AND status='ACTIVE'").get(id,language);
   if(!k)fail("SEO_COMPETITOR_INVALID_KEYWORDS");
   if(seen.has(k.phrase_key))continue;seen.add(k.phrase_key);
   keywords.push({id:k.id,phrase:k.phrase,language:k.language,country:k.country,region:k.region});
  }
  let own;try{own=ownUrl();}catch(_){fail("SEO_COMPETITOR_OWN_CONFIGURATION_REQUIRED",409);}
  return {language,page_limit:limit,keywords,own_origin:own,method:"PUBLIC_HTML_SAMPLE_V1"};
 }
 const reserve=db.transaction((id,req,actor)=>{
  clearInterrupted();const current=row(id);
  if(current.status!=="ACTIVE")fail("SEO_COMPETITOR_ARCHIVED",409);
  if(Date.now()-Date.parse(current.permission_reviewed_at)>180*DAY)fail("SEO_COMPETITOR_PERMISSION_REVIEW_EXPIRED",409);
  if(ownKeys.has(current.host_key)||hostKey(req.own_origin)===current.host_key)fail("SEO_COMPETITOR_OWN_DOMAIN");
  if(db.prepare("SELECT 1 FROM seo_competitor_snapshots WHERE status='RUNNING'").get())fail("SEO_COMPETITOR_RUNNING",409);
  const last=db.prepare("SELECT started_at FROM seo_competitor_snapshots WHERE competitor_id=? ORDER BY started_at DESC LIMIT 1").get(id);
  if(last&&Date.now()-Date.parse(last.started_at)<60000)fail("SEO_COMPETITOR_COOLDOWN",429);
  const cutoff=new Date(Date.now()-DAY).toISOString();
  if(db.prepare("SELECT COUNT(*) n FROM seo_competitor_snapshots WHERE competitor_id=? AND started_at>=?").get(id,cutoff).n>=3||
     db.prepare("SELECT COUNT(*) n FROM seo_competitor_snapshots WHERE started_at>=?").get(cutoff).n>=12)fail("SEO_COMPETITOR_LOCAL_QUOTA",429);
  const runId=uuid();db.prepare("INSERT INTO seo_competitor_snapshots(id,competitor_id,request_json,status,started_at,created_by) VALUES(?,?,?,'RUNNING',?,?)").run(runId,id,JSON.stringify({...req,competitor_origin:current.origin}),iso(),actor);
  return {runId,origin:current.origin};
 });
 function get(id,snapshotId){
  row(id);const r=db.prepare("SELECT * FROM seo_competitor_snapshots WHERE id=? AND competitor_id=?").get(snapshotId,id);
  if(!r)fail("SEO_COMPETITOR_SNAPSHOT_NOT_FOUND",404);return snapshot(r);
 }
 async function analyze(id,input,actor){
  const req=requestData(input),{runId,origin}=reserve.immediate(id,req,actor);
  try{
   const deadline=Date.now()+70000,opts={limit:req.page_limit,language:req.language,keywords:req.keywords,deadline};
   const observations=await Promise.allSettled([crawl({...opts,origin:req.own_origin}),crawl({...opts,origin})]);
   const safe=(r,origin)=>r.status==="fulfilled"?r.value:{origin,status:"NO_HTML",error:r.reason?.seoCode||"SEO_CRAWL_ERROR",pages:[],summary:null};
   const own=safe(observations[0],req.own_origin),competitor=safe(observations[1],origin),comparison=compareSamples(own,competitor,req.keywords);
   const result={own,competitor,comparison,source:"PUBLIC_WEB_HTML",observed_at:iso()};
   const measured=Boolean(own.summary?.html_pages||competitor.summary?.html_pages),status=!measured?"ERROR":own.status==="COMPLETE_SAMPLE"&&competitor.status==="COMPLETE_SAMPLE"&&comparison.status==="COMPARABLE_SAMPLES"?"SUCCESS":"PARTIAL";
   db.prepare("UPDATE seo_competitor_snapshots SET result_json=?,status=?,error_code=?,finished_at=? WHERE id=? AND status='RUNNING'").run(JSON.stringify(result),status,measured?null:"SEO_COMPETITOR_NO_HTML",iso(),runId);
   return get(id,runId);
  }catch(e){
   db.prepare("UPDATE seo_competitor_snapshots SET status='ERROR',error_code='SEO_COMPETITOR_ANALYSIS_FAILED',finished_at=? WHERE id=? AND status='RUNNING'").run(iso(),runId);
   fail("SEO_COMPETITOR_ANALYSIS_FAILED",502);
  }
 }
 function history(id){row(id);clearInterrupted();return {items:db.prepare("SELECT id,competitor_id,request_json,status,error_code,started_at,finished_at FROM seo_competitor_snapshots WHERE competitor_id=? ORDER BY started_at DESC,rowid DESC LIMIT 30").all(id).map(r=>snapshot(r,false))};}
 return {list,create,update,keywordOptions,analyze,get,history};
}
function registerCompetitorRoutes({app,db,store,auth,admin,noStore,audit,websiteBaseUrl,env,crawl}){
 const service=createCompetitorService({db,store,websiteBaseUrl,env,crawl}),actor=req=>req.user.name||req.user.id;
 registerCompetitorEvidenceRoutes({app,db,auth,admin,noStore,audit});
 const wrap=fn=>async(req,res)=>{try{return res.json(await fn(req));}catch(e){if(!e.status)throw e;return res.status(e.status).json({error:e.message});}};
 app.get("/api/seo/competitors",auth,admin,noStore,wrap(()=>service.list()));
 app.get("/api/seo/competitors/keywords",auth,admin,noStore,wrap(req=>service.keywordOptions(req.query)));
 app.post("/api/seo/competitors",auth,admin,noStore,wrap(req=>{const result=service.create(req.body||{},actor(req));audit(req,"CREATE","marketing_seo",result.id,null,result,1,"SEO competitor added after permission review");return result;}));
 app.put("/api/seo/competitors/:id",auth,admin,noStore,wrap(req=>{const result=service.update(req.params.id,req.body||{},actor(req));audit(req,"UPDATE","marketing_seo",req.params.id,result.before,result.after,1,"SEO competitor updated");return result.after;}));
 app.delete("/api/seo/competitors/:id",auth,admin,noStore,wrap(req=>{const result=service.update(req.params.id,{revision:req.body?.revision,status:"ARCHIVED"},actor(req));audit(req,"ARCHIVE","marketing_seo",req.params.id,result.before,result.after,1,"SEO competitor archived");return result.after;}));
 app.post("/api/seo/competitors/:id/analyze",auth,admin,noStore,wrap(async req=>{const result=await service.analyze(req.params.id,req.body||{},actor(req));audit(req,"ANALYZE","marketing_seo",req.params.id,null,{snapshot_id:result.id,status:result.status},1,"Bounded public competitor SEO analysis");return result;}));
 app.get("/api/seo/competitors/:id/history",auth,admin,noStore,wrap(req=>service.history(req.params.id)));
 app.get("/api/seo/competitors/:id/history/:snapshotId",auth,admin,noStore,wrap(req=>service.get(req.params.id,req.params.snapshotId)));
 return service;
}
module.exports={createCompetitorService,registerCompetitorRoutes,compareSamples};
