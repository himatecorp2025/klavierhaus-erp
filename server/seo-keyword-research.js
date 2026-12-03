"use strict";

const crypto=require("node:crypto");
const {marketingGoogleAccessToken,marketingGoogleScopes}=require("./system-integrations");
const {parseCsvRows}=require("./seo-keywords");
const ADS_SCOPE="https://www.googleapis.com/auth/adwords";
const VERSION="v26";
const ROOT="https://googleads.googleapis.com/"+VERSION;
const API="GOOGLE_ADS_KEYWORD_PLANNER",CSV="KEYWORD_PLANNER_CSV_DECLARED";
const DAY=86400000;
const MONTHS=["JANUARY","FEBRUARY","MARCH","APRIL","MAY","JUNE","JULY","AUGUST","SEPTEMBER","OCTOBER","NOVEMBER","DECEMBER"];
const LANG={en:"1000",hu:"1024"};
const uuid=()=>crypto.randomUUID(),iso=()=>new Date().toISOString();
const sha=value=>crypto.createHash("sha256").update(typeof value==="string"?value:JSON.stringify(value)).digest("hex");
const keyOf=v=>String(v).normalize("NFKC").trim().replace(/\s+/gu," ").toLocaleLowerCase("en-US");
function fail(code,status=400,details=null){throw Object.assign(new Error(code),{status,seoCode:code,details});}
function clean(v,max,required=false){
 if(v==null)v="";
 if(typeof v!=="string"||v.length>max||/[\u0000-\u001f\u007f]/u.test(v))fail("SEO_RESEARCH_INVALID_FIELD");
 const out=v.trim().replace(/\s+/gu," ");if(required&&!out)fail("SEO_RESEARCH_INVALID_FIELD");return out;
}
function count(v,max=Number.MAX_SAFE_INTEGER){
 if(v===null||v===undefined||v==="")return null;
 if(typeof v!=="number"&&!(typeof v==="string"&&/^\d+$/.test(v)))fail("SEO_RESEARCH_INVALID_METRIC");
 const n=Number(v);if(!Number.isSafeInteger(n)||n<0||n>max)fail("SEO_RESEARCH_INVALID_METRIC");return n;
}
function monthNum(v){if(typeof v!=="string"||!/^\d{4}-(0[1-9]|1[0-2])$/.test(v))fail("SEO_RESEARCH_INVALID_PERIOD");const [y,m]=v.split("-").map(Number);return y*12+m-1;}
function monthString(n){return Math.floor(n/12)+"-"+String(n%12+1).padStart(2,"0");}
function monthRange(input={},now=new Date()){
 const current=now.getUTCFullYear()*12+now.getUTCMonth();
 const end=input.end_month||monthString(current-1),start=input.start_month||monthString(monthNum(end)-11);
 const a=monthNum(start),b=monthNum(end);
 if(a>b||b>=current||a<current-48||b-a>47)fail("SEO_RESEARCH_INVALID_PERIOD");
 return {start_month:start,end_month:end};
}
function monthDate(n){return new Date(Date.UTC(Math.floor(n/12),n%12+1,0)).toISOString().slice(0,10);}
function yearMonth(v){const n=monthNum(v);return {year:Math.floor(n/12),month:MONTHS[n%12]};}
function seasonal(monthly,range){
 const map=new Map(monthly.map(m=>[m.month,m.searches])),a=monthNum(range.start_month),b=monthNum(range.end_month);
 const values=[];for(let i=a;i<=b;i++)values.push({month:monthString(i),searches:map.get(monthString(i))??null});
 const known=values.filter(x=>x.searches!==null);
 const last=values.slice(-3),prior=values.slice(-6,-3);
 const complete=last.length===3&&prior.length===3&&[...last,...prior].every(x=>x.searches!==null);
 const previous=complete?prior.reduce((sum,x)=>sum+x.searches,0):null;
 const trend=complete&&previous>0?Math.round((last.reduce((sum,x)=>sum+x.searches,0)-previous)/previous*10000)/100:null;
 const byMonth=new Map();
 for(const x of known){const m=x.month.slice(5);const v=byMonth.get(m)||[];v.push(x.searches);byMonth.set(m,v);}
 return {monthly:values,known_months:known.length,total_months:values.length,trend_percent:trend,trend_method:"LAST_3_VS_PREVIOUS_3_COMPLETE_MONTHS",peak_month:known.length?known.reduce((a,b)=>a.searches>=b.searches?a:b).month:null,seasonal_months:[...byMonth].sort(([a],[b])=>a.localeCompare(b)).map(([month,counts])=>({month,average:Math.round(counts.reduce((a,b)=>a+b,0)/counts.length),samples:counts.length}))};
}
function competition(value){
 const v=value||null;
 if(v===null||["UNSPECIFIED","UNKNOWN"].includes(v))return null;
 if(!["LOW","MEDIUM","HIGH"].includes(v))fail("SEO_RESEARCH_INVALID_METRIC");return v;
}
function normalizeGoogleRow(row,req){
 const phrase=clean(row?.text,120,true),m=row.keywordMetrics||row.keywordIdeaMetrics||{};
 const variants=row.closeVariants??[];
 if(!Array.isArray(variants)||variants.length>1000)fail("SEO_RESEARCH_INVALID_METRIC");
 const monthly=[],seen=new Set();
 if(m.monthlySearchVolumes!==undefined&&!Array.isArray(m.monthlySearchVolumes))fail("SEO_RESEARCH_INVALID_METRIC");
 for(const item of m.monthlySearchVolumes||[]){
   const year=count(item.year,9999),index=MONTHS.indexOf(item.month);
   if(!year||index<0)fail("SEO_RESEARCH_INVALID_METRIC");
   const month=monthString(year*12+index),n=monthNum(month);
   if(n<monthNum(req.start_month)||n>monthNum(req.end_month)||seen.has(month))fail("SEO_RESEARCH_INVALID_METRIC");
   seen.add(month);monthly.push({month,searches:count(item.monthlySearches)});
 }
 return {key:sha(keyOf(phrase)),phrase,close_variants:[...new Set(variants.map(v=>clean(v,120,true)))].filter(v=>keyOf(v)!==keyOf(phrase)),search_volume:count(m.avgMonthlySearches),volume_min:null,volume_max:null,ads_competition_index:count(m.competitionIndex,100),competition:competition(m.competition),...seasonal(monthly,req)};
}
function csvImport(input){
 const language=input.language,country=clean(input.country,2,true).toUpperCase(),region=clean(input.region,100);
 if(!Object.hasOwn(LANG,language)||!/^[A-Z]{2}$/.test(country))fail("SEO_RESEARCH_INVALID_GEOGRAPHY");
 const range=monthRange(input),reference=clean(input.source_reference,300,true),exportDate=clean(input.export_date,10,true);
 if(!/^\d{4}-\d\d-\d\d$/.test(exportDate)||!Number.isFinite(Date.parse(exportDate))||new Date(exportDate).toISOString().slice(0,10)!==exportDate||exportDate>iso().slice(0,10)||exportDate<monthDate(monthNum(range.end_month)))fail("SEO_RESEARCH_INVALID_EXPORT_DATE");
 let matrix;try{matrix=parseCsvRows(input.csv);}catch(e){fail(e.message,e.status||400,e.details);}
 const headers=matrix.shift().map(x=>x.trim().toLowerCase());
 const columns=["phrase","avg_monthly_searches","competition","competition_index","close_variants"];
 if(!headers.includes("phrase")||!headers.includes("avg_monthly_searches")||new Set(headers).size!==headers.length||headers.some(h=>!columns.includes(h)&&!/^\d{4}-(0[1-9]|1[0-2])$/.test(h)))fail("SEO_RESEARCH_CSV_HEADER");
 if(headers.some(h=>!columns.includes(h)&&(h<range.start_month||h>range.end_month)))fail("SEO_RESEARCH_INVALID_PERIOD");
 if(!matrix.length)fail("SEO_CSV_EMPTY");
 const keys=new Set();
 const rows=matrix.map((line,i)=>{
   try{
     if(line.length!==headers.length)fail("SEO_CSV_INVALID_ROW");
     const row=Object.fromEntries(headers.map((h,j)=>[h,line[j].trim()]));
     const phrase=clean(row.phrase,120,true),key=sha(keyOf(phrase));if(keys.has(key))fail("SEO_RESEARCH_DUPLICATE_PHRASE");keys.add(key);
     const volume=row.avg_monthly_searches,interval=/^(\d+)\s*[-–]\s*(\d+)$/.exec(volume);
     const min=interval?count(interval[1]):null,max=interval?count(interval[2]):null;
     if(interval&&min>max)fail("SEO_RESEARCH_INVALID_METRIC");
     const monthly=headers.filter(h=>!columns.includes(h)).map(month=>({month,searches:count(row[month])}));
     return {key,phrase,close_variants:[...new Set((row.close_variants||"").split("|").filter(Boolean).map(v=>clean(v,120,true)))].filter(v=>keyOf(v)!==keyOf(phrase)),search_volume:interval?null:count(volume),volume_min:min,volume_max:max,ads_competition_index:count(row.competition_index,100),competition:competition((row.competition||"").toUpperCase()),...seasonal(monthly,range)};
   }catch(error){fail(error.message,error.status||400,{row:i+2});}
 });
 const request={mode:"CSV",language,country,region,...range,source_reference:reference,export_date:exportDate,file_sha256:sha(input.csv),network:"GOOGLE_SEARCH",provenance:"ADMIN_DECLARED_NOT_PROVIDER_VERIFIED"};
 return {request,rows,digest:sha(request)};
}
function createKeywordResearch({db,store,env=process.env,fetchImpl=(...args)=>fetch(...args),getToken=()=>marketingGoogleAccessToken(db,env),getScopes=()=>marketingGoogleScopes(db,env)}){
 const setting="seo_keyword_research_config";
 const readConfig=()=>{try{return JSON.parse(db.prepare("SELECT setting_value FROM app_settings WHERE setting_key=?").get(setting)?.setting_value||"{}");}catch(_){return {};}};
 const globalEnabled=()=>db.prepare("SELECT setting_value FROM app_settings WHERE setting_key='system_integrations_enabled'").get()?.setting_value!=="0";
 const configuration=()=>{
   const c=readConfig(),ready=Boolean(/^\d{10}$/.test(c.customer_id||"")&&getScopes().includes(ADS_SCOPE));
   return {customer_id:c.customer_id||"",login_customer_id:c.login_customer_id||"",enabled:c.enabled===true,api_version:VERSION,oauth_scope_granted:getScopes().includes(ADS_SCOPE),status:!globalEnabled()||c.enabled===false?"DISABLED":ready&&c.enabled===true?"READY":"BLOCKED_EXTERNAL_CONFIGURATION",last_attempt:db.prepare("SELECT status,error_code,started_at,observed_at FROM seo_keyword_research_runs WHERE source=? AND resource=? ORDER BY started_at DESC,rowid DESC LIMIT 1").get(API,c.customer_id||"")||null};
 };
 function saveConfig(input,actor){
   const customer=clean(input.customer_id,15).replaceAll("-",""),manager=clean(input.login_customer_id,15).replaceAll("-","");
   if(typeof input.enabled!=="boolean"||customer&&!/^\d{10}$/.test(customer)||manager&&!/^\d{10}$/.test(manager)||input.enabled&&!customer)fail("SEO_RESEARCH_INVALID_CUSTOMER");
   const next={customer_id:customer,login_customer_id:manager,enabled:input.enabled};
   db.prepare("INSERT INTO app_settings(setting_key,setting_value,updated_by,updated_at) VALUES(?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(setting_key) DO UPDATE SET setting_value=excluded.setting_value,updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP").run(setting,JSON.stringify(next),actor);
   return configuration();
 }
 function ready(){const c=configuration();if(c.status!=="READY")fail(c.status==="DISABLED"?"SEO_RESEARCH_DISABLED":"SEO_RESEARCH_EXTERNAL_CONFIGURATION_REQUIRED",409);return c;}
 async function call(path,body,cfg,token){
   // Strict allowlist: research-only POSTs; no mutate, campaign or billing endpoints.
   if(!/^\/(?:geoTargetConstants:suggest|customers\/\d{10}:generateKeyword(?:Ideas|HistoricalMetrics))$/.test(path))fail("SEO_RESEARCH_INVALID_ENDPOINT",500);
   let response;try{response=await fetchImpl(ROOT+path,{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json",Accept:"application/json",...(cfg.login_customer_id?{"login-customer-id":cfg.login_customer_id}:{})},body:JSON.stringify(body),redirect:"error",signal:AbortSignal.timeout(25000)});}catch(_){fail("SEO_RESEARCH_NETWORK_ERROR",502);}
   if(!response.ok){
     // Return sanitized categories only; never relay account details or tokens.
     let reason="";try{const e=await response.json();const codes=(e.error?.details||[]).flatMap(d=>(d.errors||[]).flatMap(v=>Object.values(v.errorCode||{})));reason=codes.find(x=>["CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION","DEVELOPER_TOKEN_NOT_APPROVED","DEVELOPER_TOKEN_PROHIBITED","USER_PERMISSION_DENIED","ACTION_NOT_PERMITTED","ACCESS_NOT_ENABLED","CUSTOMER_NOT_ENABLED","RESOURCE_EXHAUSTED"].includes(x))||"";}catch(_){}
     const code=response.status===429||reason==="RESOURCE_EXHAUSTED"?"SEO_RESEARCH_PROVIDER_QUOTA":response.status===401?"SEO_RESEARCH_UNAUTHORIZED":response.status===403||reason?"SEO_RESEARCH_ACCESS_DENIED":"SEO_RESEARCH_PROVIDER_HTTP_"+response.status;
     fail(code,response.status===429||reason==="RESOURCE_EXHAUSTED"?429:502);
   }
   try{const value=await response.json();if(!value||typeof value!=="object"||Array.isArray(value))fail("SEO_RESEARCH_INVALID_RESPONSE",502);return value;}catch(_){fail("SEO_RESEARCH_INVALID_RESPONSE",502);}
 }
 const serialize=row=>({id:row.id,source:row.source,resource:row.resource,request:JSON.parse(row.request_json),status:row.status,error_code:row.error_code,started_at:row.started_at,observed_at:row.observed_at,result:row.result_json?JSON.parse(row.result_json):null});
 function get(runId){const row=db.prepare("SELECT * FROM seo_keyword_research_runs WHERE id=?").get(runId);if(!row)fail("SEO_RESEARCH_NOT_FOUND",404);return serialize(row);}
 function list(){
   return db.prepare("SELECT id,source,resource,request_json,status,error_code,started_at,observed_at FROM seo_keyword_research_runs WHERE json_extract(request_json,'$.mode')<>'GEO' ORDER BY started_at DESC,rowid DESC LIMIT 30").all().map(row=>({...row,request:JSON.parse(row.request_json),request_json:undefined}));
 }
 const reserve=db.transaction((source,resource,req,actor,force)=>{
   const hash=sha(req),now=Date.now(),cutoff=new Date(now-7*DAY).toISOString();
   if(!force){const cached=db.prepare("SELECT * FROM seo_keyword_research_runs WHERE source=? AND resource=? AND request_hash=? AND status='SUCCESS' AND observed_at>=? ORDER BY observed_at DESC,rowid DESC LIMIT 1").get(source,resource,hash,cutoff);if(cached)return {cached:serialize(cached)};}
   db.prepare("UPDATE seo_keyword_research_runs SET status='ERROR',error_code='SEO_RESEARCH_INTERRUPTED' WHERE source=? AND status='RUNNING' AND started_at<?").run(API,new Date(now-180000).toISOString());
   if(db.prepare("SELECT 1 FROM seo_keyword_research_runs WHERE source=? AND resource=? AND status='RUNNING'").get(source,resource))fail("SEO_RESEARCH_IN_PROGRESS",409);
   const attempts=db.prepare("SELECT COUNT(*) n FROM seo_keyword_research_runs WHERE source=? AND resource=? AND started_at>=?").get(source,resource,new Date(now-DAY).toISOString()).n;
   if(attempts>=100)fail("SEO_RESEARCH_LOCAL_QUOTA",429);
   const last=db.prepare("SELECT started_at FROM seo_keyword_research_runs WHERE source=? AND resource=? AND request_hash=? ORDER BY started_at DESC LIMIT 1").get(source,resource,hash);
   if(last&&now-Date.parse(last.started_at)<60000)fail("SEO_RESEARCH_COOLDOWN",429);
   if(req.mode!=="GEO"&&db.prepare("SELECT 1 FROM seo_keyword_research_runs WHERE source=? AND resource=? AND json_extract(request_json,'$.mode')<>'GEO' AND started_at>=?").get(source,resource,new Date(now-3000).toISOString()))fail("SEO_RESEARCH_COOLDOWN",429);
   const runId=uuid();db.prepare("INSERT INTO seo_keyword_research_runs(id,source,resource,request_json,request_hash,status,created_by,started_at) VALUES(?,?,?,?,?,'RUNNING',?,?)").run(runId,source,resource,JSON.stringify(req),hash,actor,iso());return {runId};
 });
 async function run(req,actor,force,work){
   const cfg=ready(),reservation=reserve(API,cfg.customer_id,req,actor,force===true);
   if(reservation.cached)return {...reservation.cached,cached:true};
   const runId=reservation.runId;
   try{
     const token=await getToken(),result=await work(cfg,token);
     const current=ready();if(current.customer_id!==cfg.customer_id||current.login_customer_id!==cfg.login_customer_id)fail("SEO_RESEARCH_CONFIGURATION_CHANGED",409);
     db.prepare("UPDATE seo_keyword_research_runs SET status='SUCCESS',result_json=?,observed_at=? WHERE id=?").run(JSON.stringify(result),iso(),runId);
     return {...get(runId),cached:false};
   }catch(error){
     const code=error.seoCode||(/^GOOGLE_OAUTH_[A-Z_]+$/.test(error.message||"")?error.message:"SEO_RESEARCH_OPERATION_FAILED");
     db.prepare("UPDATE seo_keyword_research_runs SET status='ERROR',error_code=? WHERE id=?").run(code,runId);
     fail(code,error.status||502);
   }
 }
 function countryCode(value){const c=clean(value,2,true).toUpperCase();if(!/^[A-Z]{2}$/.test(c))fail("SEO_RESEARCH_INVALID_GEOGRAPHY");return c;}
 async function geo(input,actor){
   const country=countryCode(input.country),name=clean(input.name,100,true),req={mode:"GEO",country,name};
   const result=await run(req,actor,input.force,async(cfg,token)=>{
     const payload=await call("/geoTargetConstants:suggest",{locale:"en",countryCode:country,locationNames:{names:[name]}},cfg,token);
     if(payload.geoTargetConstantSuggestions!==undefined&&!Array.isArray(payload.geoTargetConstantSuggestions))fail("SEO_RESEARCH_INVALID_RESPONSE",502);
     const rows=[];for(const entry of payload.geoTargetConstantSuggestions||[]){
       const g=entry.geoTargetConstant;
       if(!g||g.countryCode!==country||g.status!=="ENABLED"||!/^geoTargetConstants\/\d{1,15}$/.test(g.resourceName||""))continue;
       const name=clean(g.name,100,true),canonical=clean(g.canonicalName||g.name,150,true),type=clean(g.targetType,40,true);
       const region=type==="Country"?"":canonical+" ["+type+"]";
       if(region.length>100)continue;
       rows.push({resource_name:g.resourceName,country,name,canonical_name:canonical,target_type:type,region});
     }
     return {items:rows.slice(0,100)};
   });
   // Reuse cached provider-verified targets; cached reads do not extend verification time.
   db.transaction(()=>{for(const r of result.result.items)db.prepare("INSERT INTO seo_keyword_geo_targets(resource_name,country,name,canonical_name,target_type,verified_at) VALUES(?,?,?,?,?,?) ON CONFLICT(resource_name) DO UPDATE SET country=excluded.country,name=excluded.name,canonical_name=excluded.canonical_name,target_type=excluded.target_type,verified_at=excluded.verified_at").run(r.resource_name,r.country,r.name,r.canonical_name,r.target_type,result.observed_at);})();
   return {items:result.result.items,observed_at:result.observed_at,cached:result.cached};
 }
 function geoTarget(resource,country){
   const row=db.prepare("SELECT * FROM seo_keyword_geo_targets WHERE resource_name=? AND country=? AND verified_at>=?").get(resource,country,new Date(Date.now()-30*DAY).toISOString());
   if(!row)fail("SEO_RESEARCH_GEO_VERIFICATION_REQUIRED",409);
   return {...row,region:row.target_type==="Country"?"":row.canonical_name+" ["+row.target_type+"]"};
 }
 async function research(input,actor){
   ready();
   const mode=input.mode||"IDEAS",language=input.language,country=countryCode(input.country);
   if(!["IDEAS","HISTORICAL"].includes(mode)||!Object.hasOwn(LANG,language))fail("SEO_RESEARCH_INVALID_FIELD");
   const target=geoTarget(clean(input.geo_target,50,true),country),range=monthRange(input);
   if(!Array.isArray(input.keywords)||!input.keywords.length||input.keywords.length>(mode==="IDEAS"?20:100))fail("SEO_RESEARCH_SEED_LIMIT");
   const terms=[...new Map(input.keywords.map(v=>{const s=clean(v,80,true);if(s.split(/\s+/).length>10)fail("SEO_RESEARCH_SEED_LIMIT");return [keyOf(s),s];})).values()];
   const req={mode,language,country,region:target.region,geo_target:target.resource_name,geo_name:target.canonical_name,network:"GOOGLE_SEARCH",...range,keywords:terms};
   return run(req,actor,input.force,async(cfg,token)=>{
     const base={language:"languageConstants/"+LANG[language],geoTargetConstants:[target.resource_name],keywordPlanNetwork:"GOOGLE_SEARCH",historicalMetricsOptions:{yearMonthRange:{start:yearMonth(req.start_month),end:yearMonth(req.end_month)}}};
     let rows=[],next="",pages=0,total=null;
     const seen=new Set(),tokens=new Set();
     do{
       if(pages>0)await new Promise(resolve=>setTimeout(resolve,1100));
       const body=mode==="IDEAS"?{...base,includeAdultKeywords:false,keywordSeed:{keywords:terms},pageSize:200,...(next?{pageToken:next}:{})}:{...base,keywords:terms};
       const data=await call("/customers/"+cfg.customer_id+(mode==="IDEAS"?":generateKeywordIdeas":":generateKeywordHistoricalMetrics"),body,cfg,token);
       if(data.results!==undefined&&!Array.isArray(data.results))fail("SEO_RESEARCH_INVALID_RESPONSE",502);
       for(const entry of data.results||[]){
         let row;try{row=normalizeGoogleRow(entry,req);}catch(_){fail("SEO_RESEARCH_INVALID_RESPONSE",502);}
         if(seen.has(row.key))continue;seen.add(row.key);if(rows.length<500)rows.push(row);
       }
       pages++;total=data.totalSize==null?total:count(data.totalSize);
       next=mode==="IDEAS"?data.nextPageToken||"":"";
       if(typeof next!=="string"||next.length>3000||next&&tokens.has(next))fail("SEO_RESEARCH_INVALID_RESPONSE",502);
       if(next)tokens.add(next);
     }while(next&&pages<3&&rows.length<500);
     const represented=new Set(rows.flatMap(r=>[r.phrase,...r.close_variants].map(keyOf)));
     return {rows,limit:500,truncated:Boolean(next)||seen.size>rows.length,total_size:total,pages,unmatched:mode==="HISTORICAL"?terms.filter(v=>!represented.has(keyOf(v))):[],coverage:"PROVIDER_APPROXIMATE_GROUPED_VARIANTS"};
   });
 }
 function importCsv(input,actor){
   const parsed=csvImport(input);
   if(input.preview===true)return {preview:true,digest:parsed.digest,request:parsed.request,result:{rows:parsed.rows},source:CSV};
   if(input.attest!==true||input.digest!==parsed.digest)fail("SEO_RESEARCH_IMPORT_CONFIRMATION_REQUIRED",409);
   return db.transaction(()=>{
     const existing=db.prepare("SELECT id FROM seo_keyword_research_runs WHERE source=? AND request_hash=? AND status='SUCCESS'").get(CSV,parsed.digest);
     if(existing)return {...get(existing.id),cached:true};
     const runId=uuid();db.prepare("INSERT INTO seo_keyword_research_runs(id,source,resource,request_json,request_hash,result_json,status,created_by,started_at,observed_at) VALUES(?,?,?,?,?,?,'SUCCESS',?,?,?)").run(runId,CSV,"ADMIN_UPLOAD",JSON.stringify(parsed.request),parsed.digest,JSON.stringify({rows:parsed.rows,coverage:"ADMIN_DECLARED_NOT_PROVIDER_VERIFIED",truncated:false}),actor,iso(),parsed.request.export_date+"T00:00:00.000Z");
     return {...get(runId),cached:false};
   })();
 }
 function apply(runId,input,actor){
   const run=get(runId);
   if(run.status!=="SUCCESS"||!run.result?.rows||run.request.mode==="GEO")fail("SEO_RESEARCH_NOT_APPLICABLE",409);
   if(input.confirm!==true||!Array.isArray(input.keys)||!input.keys.length||input.keys.length>100||new Set(input.keys).size!==input.keys.length)fail("SEO_RESEARCH_SELECTION_REQUIRED");
   const byKey=new Map(run.result.rows.map(r=>[r.key,r]));
   const selected=input.keys.map(key=>{const row=byKey.get(key);if(!row)fail("SEO_RESEARCH_RESULT_NOT_FOUND",404);return row;});
   return store.applyResearch(run,selected,actor);
 }
 return {configuration,saveConfig,list,get,geo,research,importCsv,apply};
}
function registerKeywordResearchRoutes({app,db,store,auth,admin,requireSuperadmin,noStore,audit,env}){
 const service=createKeywordResearch({db,store,env}),superOnly=requireSuperadmin||((_req,res)=>res.status(403).json({error:"PERMISSION_DENIED"}));
 const actor=req=>req.user.name||req.user.id;
 const wrap=fn=>async(req,res)=>{try{return res.json(await fn(req));}catch(e){if(!e.status)throw e;return res.status(e.status).json({error:e.message,...(e.details?{details:e.details}:{})});}};
 app.get("/api/seo/research/config",auth,admin,noStore,wrap(()=>service.configuration()));
 app.put("/api/seo/research/config",auth,superOnly,noStore,wrap(req=>{const before=service.configuration(),result=service.saveConfig(req.body||{},actor(req));audit(req,"UPDATE","marketing_seo","keyword_research_config",before,result,1,"Keyword Planner research configuration saved");return result;}));
 app.get("/api/seo/research/history",auth,admin,noStore,wrap(()=>({items:service.list()})));
 app.get("/api/seo/research/history/:id",auth,admin,noStore,wrap(req=>service.get(req.params.id)));
 app.post("/api/seo/research/geo",auth,admin,noStore,wrap(req=>service.geo(req.body||{},actor(req))));
 app.post("/api/seo/keywords/research",auth,admin,noStore,wrap(async req=>{const result=await service.research(req.body||{},actor(req));audit(req,"RESEARCH","marketing_seo",result.id,null,{source:result.source,rows:result.result.rows.length,cached:result.cached},1,"Keyword Planner research");return result;}));
 app.post("/api/seo/research/import",auth,admin,noStore,wrap(req=>{const result=service.importCsv(req.body||{},actor(req));if(!result.preview)audit(req,"IMPORT","marketing_seo",result.id,null,{source:result.source,rows:result.result.rows.length},1,"Declared Keyword Planner CSV imported");return result;}));
 app.post("/api/seo/research/history/:id/apply",auth,admin,noStore,wrap(req=>{const result=service.apply(req.params.id,req.body||{},actor(req));audit(req,"UPDATE","marketing_seo","keyword_research",null,result,1,"Selected research observations linked to catalogue");return result;}));
 return service;
}
module.exports={registerKeywordResearchRoutes,createKeywordResearch,normalizeGoogleRow,csvImport,seasonal,monthRange,ADS_SCOPE,VERSION};
