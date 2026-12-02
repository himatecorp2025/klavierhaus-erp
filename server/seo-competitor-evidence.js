"use strict";

const crypto=require("node:crypto");
const {parseCsvRows}=require("./seo-keywords");
const {allowedHosts}=require("./seo-crawler");
const KINDS={
 SERP:["phrase","language","country","region","device","rank","checked_depth","url"],
 BACKLINKS:["scope_url","backlinks","referring_domains"],
 LAB_PERFORMANCE:["url","device","performance_score","lcp_ms","cls","tbt_ms"]
};
const digest=v=>crypto.createHash("sha256").update(typeof v==="string"?v:JSON.stringify(v)).digest("hex");
function fail(code,status=400,details=null){throw Object.assign(new Error(code),{status,seoCode:code,details});}
function text(value,max,required=false){
 if(value==null)value="";
 if(typeof value!=="string"||value.length>max||/[\u0000-\u001f\u007f]/u.test(value))fail("SEO_COMPETITOR_EVIDENCE_FIELD");
 const v=value.trim();if(required&&!v)fail("SEO_COMPETITOR_EVIDENCE_FIELD");return v;
}
function numeric(value,min,max,integer=true){
 if(value==="")return null;
 if(!/^\d+(?:\.\d+)?$/.test(value))fail("SEO_COMPETITOR_EVIDENCE_METRIC");
 const v=Number(value);if(!Number.isFinite(v)||v<min||v>max||integer&&!Number.isSafeInteger(v))fail("SEO_COMPETITOR_EVIDENCE_METRIC");return v;
}
function targetUrl(value,origin,required=false){
 if(!value&&!required)return null;
 let u;try{u=new URL(text(value,1024,true));}catch(_){fail("SEO_COMPETITOR_EVIDENCE_URL");}
 if(!["https:","http:"].includes(u.protocol)||u.username||u.password||u.port||u.search||u.hash||!allowedHosts(origin).has(u.hostname))fail("SEO_COMPETITOR_EVIDENCE_URL");
 return u.href;
}
function device(value){if(!["MOBILE","DESKTOP"].includes(value))fail("SEO_COMPETITOR_EVIDENCE_FIELD");return value;}
function validateEvidence(input,origin){
 const kind=input.kind;if(!Object.hasOwn(KINDS,kind))fail("SEO_COMPETITOR_EVIDENCE_FIELD");
 const source_name=text(input.source_name,120,true),source_reference=text(input.source_reference,300,true),observed_date=text(input.observed_date,10,true);
 if(!/^\d{4}-\d\d-\d\d$/.test(observed_date)||!Number.isFinite(Date.parse(observed_date))||new Date(observed_date).toISOString().slice(0,10)!==observed_date||observed_date>new Date().toISOString().slice(0,10))fail("SEO_COMPETITOR_EVIDENCE_DATE");
 let matrix;try{matrix=parseCsvRows(input.csv);}catch(e){fail(e.message,e.status||400,e.details);}
 const header=matrix.shift().map(x=>x.trim().toLowerCase()),fields=KINDS[kind];
 if(header.length!==fields.length||new Set(header).size!==header.length||!fields.every(f=>header.includes(f))||!matrix.length)fail("SEO_COMPETITOR_EVIDENCE_HEADER");
 const seen=new Set(),rows=matrix.map((values,i)=>{
  try{
   if(values.length!==header.length)fail("SEO_COMPETITOR_EVIDENCE_FIELD");
   const v=Object.fromEntries(header.map((h,j)=>[h,values[j].trim()]));let row,key;
   if(kind==="SERP"){
    const phrase=text(v.phrase,120,true),language=v.language,country=v.country.toUpperCase(),region=text(v.region,100);
    if(!/^[a-z]{2}(?:-[a-zA-Z]{2})?$/.test(language)||!/^[A-Z]{2}$/.test(country))fail("SEO_COMPETITOR_EVIDENCE_FIELD");
    const rank=numeric(v.rank,1,1000),checked_depth=numeric(v.checked_depth,1,1000);
    if(checked_depth===null||rank!==null&&rank>checked_depth||rank===null&&v.url)fail("SEO_COMPETITOR_EVIDENCE_METRIC");
    row={phrase,language,country,region,device:device(v.device),rank,checked_depth,url:targetUrl(v.url,origin,rank!==null),status:rank===null?"NOT_FOUND_WITHIN_DEPTH":"FOUND"};
    key=JSON.stringify([phrase.normalize("NFKC").toLowerCase(),language,country,region.normalize("NFKC").toLowerCase(),row.device]);
   }else if(kind==="BACKLINKS"){
    const backlinks=numeric(v.backlinks,0,Number.MAX_SAFE_INTEGER),referring_domains=numeric(v.referring_domains,0,Number.MAX_SAFE_INTEGER);
    if(backlinks===null&&referring_domains===null||backlinks!==null&&referring_domains!==null&&referring_domains>backlinks)fail("SEO_COMPETITOR_EVIDENCE_METRIC");
    row={scope_url:targetUrl(v.scope_url,origin,true),backlinks,referring_domains};key=row.scope_url;
   }else{
    row={url:targetUrl(v.url,origin,true),device:device(v.device),performance_score:numeric(v.performance_score,0,100,false),lcp_ms:numeric(v.lcp_ms,0,600000,false),cls:numeric(v.cls,0,100,false),tbt_ms:numeric(v.tbt_ms,0,600000,false)};
    if(["performance_score","lcp_ms","cls","tbt_ms"].every(k=>row[k]===null))fail("SEO_COMPETITOR_EVIDENCE_METRIC");key=row.url+"|"+row.device;
   }
   if(seen.has(key))fail("SEO_COMPETITOR_EVIDENCE_DUPLICATE");seen.add(key);return row;
  }catch(e){fail(e.message,e.status||400,{row:i+2});}
 });
 const metadata={kind,source_name,source_reference,observed_date,file_sha256:digest(input.csv),provenance:"ADMIN_DECLARED_NOT_PROVIDER_VERIFIED"};
 return {...metadata,rows,digest:digest(metadata)};
}
function createEvidenceStore(db){
 function competitor(id){const row=db.prepare("SELECT * FROM seo_competitors WHERE id=?").get(id);if(!row)fail("SEO_COMPETITOR_NOT_FOUND",404);return row;}
 function get(id,reportId){
  competitor(id);const row=db.prepare("SELECT * FROM seo_competitor_external_reports WHERE competitor_id=? AND id=?").get(id,reportId);if(!row)fail("SEO_COMPETITOR_EVIDENCE_NOT_FOUND",404);
  const {result_json,...rest}=row;return {...rest,...JSON.parse(result_json)};
 }
 function list(id){competitor(id);return {items:db.prepare("SELECT id,kind,source_name,source_reference,observed_date,created_at FROM seo_competitor_external_reports WHERE competitor_id=? ORDER BY observed_date DESC,created_at DESC,rowid DESC LIMIT 30").all(id)};}
 function save(id,input,actor){
  const c=competitor(id),data=validateEvidence(input,c.origin);
  if(input.preview===true)return {...data,preview:true};
  if(input.attest!==true||input.digest!==data.digest)fail("SEO_COMPETITOR_EVIDENCE_CONFIRMATION",409);
  return db.transaction(()=>{
   const prior=db.prepare("SELECT id FROM seo_competitor_external_reports WHERE competitor_id=? AND digest=?").get(id,data.digest);
   if(prior)return {...get(id,prior.id),cached:true};
   const reportId=crypto.randomUUID();db.prepare("INSERT INTO seo_competitor_external_reports(id,competitor_id,kind,digest,source_name,source_reference,observed_date,result_json,created_by) VALUES(?,?,?,?,?,?,?,?,?)").run(reportId,id,data.kind,data.digest,data.source_name,data.source_reference,data.observed_date,JSON.stringify({rows:data.rows,provenance:data.provenance,file_sha256:data.file_sha256}),actor);
   return {...get(id,reportId),cached:false};
  })();
 }
 return {get,list,save};
}
function registerCompetitorEvidenceRoutes({app,db,auth,admin,noStore,audit}){
 const store=createEvidenceStore(db);
 const wrap=fn=>(req,res)=>{try{return res.json(fn(req));}catch(e){if(!e.status)throw e;return res.status(e.status).json({error:e.message,...(e.details?{details:e.details}:{})});}};
 app.get("/api/seo/competitors/:id/evidence",auth,admin,noStore,wrap(req=>store.list(req.params.id)));
 app.get("/api/seo/competitors/:id/evidence/:reportId",auth,admin,noStore,wrap(req=>store.get(req.params.id,req.params.reportId)));
 app.post("/api/seo/competitors/:id/evidence/import",auth,admin,noStore,wrap(req=>{const result=store.save(req.params.id,req.body||{},req.user.name||req.user.id);if(!result.preview&&!result.cached)audit(req,"IMPORT","marketing_seo",req.params.id,null,{report_id:result.id,kind:result.kind,rows:result.rows.length},1,"Declared competitor measurement imported");return result;}));
 return store;
}
module.exports={registerCompetitorEvidenceRoutes,createEvidenceStore,validateEvidence};
