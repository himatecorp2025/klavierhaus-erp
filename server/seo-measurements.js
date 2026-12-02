"use strict";

const crypto=require("node:crypto");
const {marketingGoogleAccessToken,marketingGoogleScopes,getSeoProviderCredentials}=require("./system-integrations");
const WEBMASTERS_WRITE="https://www.googleapis.com/auth/webmasters";
const {pageEntries}=require("./seo-page-registry");
const PROVIDERS=["SEARCH_CONSOLE","GA4","CLARITY"];
const DAY=86400000;
const id=()=>crypto.randomUUID();
const iso=()=>new Date().toISOString();
const date=value=>new Date(value).toISOString().slice(0,10);
const parse=(s,fallback=null)=>{try{return JSON.parse(s);}catch(_){return fallback;}};
function fail(code,status=400){throw Object.assign(new Error(code),{status,seoCode:code});}
function number(value){if(typeof value!=="number"&&typeof value!=="string"||String(value).trim()==="")return null;const n=Number(value);return Number.isFinite(n)&&n>=0?n:null;}
function str(v,max=1000){return typeof v==="string"?v.slice(0,max):"";}
function scopeContains(property,url){
  try{
    const u=new URL(url);
    if(!/^https?:$/.test(u.protocol)||u.username||u.password)return false;
    if(property.startsWith("sc-domain:")){const d=property.slice(10).toLowerCase();return /^[a-z0-9.-]+$/.test(d)&&(u.hostname===d||u.hostname.endsWith("."+d));}
    const p=new URL(property);return /^https?:$/.test(p.protocol)&&!p.username&&!p.password&&!p.search&&!p.hash&&property.endsWith("/")&&p.origin===u.origin&&u.pathname.startsWith(p.pathname);
  }catch(_){return false;}
}
function period(input={}){
  const valid=s=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&date(s)===s;
  const end=input.end||date(Date.now()-3*DAY);
  if(!valid(end))fail("SEO_INVALID_PERIOD");
  const start=input.start||date(Date.parse(end)-27*DAY);
  if(!valid(start)||!valid(end)||start>end||end>date(Date.now()-DAY)||Date.parse(end)-Date.parse(start)>365*DAY||Date.parse(start)<Date.now()-490*DAY)fail("SEO_INVALID_PERIOD");
  return {start,end};
}
function searchParams(input){
  const p=period(input);
  const dimension=input.dimension||"date";
  if(!["date","query","page","country","device"].includes(dimension))fail("SEO_INVALID_DIMENSION");
  const country=str(input.country,4).toLowerCase(),device=str(input.device,20).toUpperCase(),query=str(input.query,200),page=str(input.page,1000);
  if(country&&!/^[a-z]{3}$/.test(country)||device&&!["DESKTOP","MOBILE","TABLET"].includes(device))fail("SEO_INVALID_FILTER");
  return {...p,dimension,country,device,query,page};
}
function normalizeGscRow(row,dimension){
  const clicks=number(row?.clicks),impressions=number(row?.impressions),ctr=number(row?.ctr),position=number(row?.position);
  if([clicks,impressions,ctr,position].some(v=>v===null)||ctr>1||clicks>impressions||impressions>0&&position<1)fail("SEO_PROVIDER_INVALID_RESPONSE",502);
  const out={clicks,impressions,ctr:impressions?ctr:null,average_position:impressions?position:null};
  if(dimension){if(!Array.isArray(row.keys)||typeof row.keys[0]!=="string")fail("SEO_PROVIDER_INVALID_RESPONSE",502);out.key=row.keys[0].slice(0,1500);}
  return out;
}
async function providerJson(fetchImpl,url,token,body,method){
  let response;
  try{response=await fetchImpl(url,{method:method||(body?"POST":"GET"),headers:{Authorization:"Bearer "+token,Accept:"application/json",...(body?{"Content-Type":"application/json"}:{})},...(body?{body:JSON.stringify(body)}:{}),redirect:"error",signal:AbortSignal.timeout(20000)});}
  catch(_){fail("SEO_PROVIDER_NETWORK_ERROR",502);}
  if(!response.ok){const status=response.status;fail(status===401?"SEO_PROVIDER_UNAUTHORIZED":status===403?"SEO_PROVIDER_FORBIDDEN":status===429?"SEO_PROVIDER_QUOTA":status===404?"SEO_PROVIDER_NOT_FOUND":"SEO_PROVIDER_HTTP_"+status,status===429?429:502);}
  if(response.status===204||method==="PUT")return {};
  try{return await response.json();}catch(_){fail("SEO_PROVIDER_INVALID_RESPONSE",502);}
}
function createSeoMeasurements({db,env=process.env,websiteBaseUrl,fetchImpl=(...args)=>fetch(...args),getToken=()=>marketingGoogleAccessToken(db,env),getCredentials=(provider)=>getSeoProviderCredentials(db,provider,env)}){
  const base=new URL(websiteBaseUrl||env.WEBSITE_BASE_URL||"https://klavierhaus.com").origin;
  const running=new Set();
  const canSubmit=()=>marketingGoogleScopes(db,env).includes(WEBMASTERS_WRITE);
  function config(provider,requireReady=true){
    if(!PROVIDERS.includes(provider))fail("SEO_INVALID_PROVIDER");
    const c=getCredentials(provider),resource=provider==="SEARCH_CONSOLE"?c.config.property_url:provider==="GA4"?c.config.property_id:c.config.project_id;
    const valid=provider==="SEARCH_CONSOLE"?scopeContains(resource||"",base+"/"):provider==="GA4"?/^[1-9]\d{0,19}$/.test(resource||""):/^[A-Za-z0-9_-]{4,80}$/.test(resource||"");
    const oauth=db.prepare("SELECT status FROM website_integration_settings WHERE provider='GOOGLE_OAUTH'").get()?.status==="CONNECTED";
    const reason=!c.enabled?"DISABLED":!valid?"BLOCKED_EXTERNAL_CONFIGURATION":provider==="CLARITY"&&!c.has_export_token?"BLOCKED_EXTERNAL_CONFIGURATION":provider!=="CLARITY"&&!oauth?"BLOCKED_EXTERNAL_CONFIGURATION":null;
    if(requireReady&&reason)fail(reason==="DISABLED"?"SEO_PROVIDER_DISABLED":"SEO_EXTERNAL_CONFIGURATION_REQUIRED",409);
    return {resource:valid?resource:null,reason,credentials:c};
  }
  function report(provider,request={}){
    if(provider==="SEARCH_CONSOLE")return searchParams(request);
    if(provider==="GA4")return period(request);
    const days=Number(request.days||3);if(![1,2,3].includes(days))fail("SEO_INVALID_PERIOD");return {days};
  }
  const keyOf=(operation,request)=>operation+":"+crypto.createHash("sha256").update(JSON.stringify(request)).digest("hex");
  function latest(provider,resource,key){
    const row=db.prepare("SELECT id,provider,resource,request_json,result_json,observed_at FROM seo_provider_reports WHERE provider=? AND resource=? AND report_key=? ORDER BY observed_at DESC,rowid DESC LIMIT 1").get(provider,resource,key);
    return row?{id:row.id,provider:row.provider,resource:row.resource,request:parse(row.request_json),result:parse(row.result_json),observed_at:row.observed_at}:null;
  }
  function syncStatus(provider,resource,key){
    return db.prepare("SELECT status,started_at,finished_at,error_code FROM seo_sync_history WHERE provider=? AND resource=? AND report_key=? ORDER BY started_at DESC,rowid DESC LIMIT 1").get(provider,resource,key)||null;
  }
  function saved(provider,request,operation="REPORT"){
    const cfg=config(provider,false),key=keyOf(operation,request);
    const measurement=cfg.resource?latest(provider,cfg.resource,key):null,last=cfg.resource?syncStatus(provider,cfg.resource,key):null;
    return {provider,resource:cfg.resource,request,status:cfg.reason|| (last?.status==="ERROR"?"ERROR":measurement?"MEASURED":"NOT_MEASURED"),measurement,last_attempt:last,historical_only:Boolean(measurement&&(cfg.reason||last?.status==="ERROR"))};
  }
  async function run(provider,operation,request,fn){
    const cfg=config(provider),resource=cfg.resource,key=keyOf(operation,request),lock=provider;
    if(running.has(lock))fail("SEO_SYNC_IN_PROGRESS",409);
    const now=Date.now(),attempt=id();
    const recent=syncStatus(provider,resource,key);
    if(recent&&now-Date.parse(recent.started_at)<30000)fail("SEO_SYNC_COOLDOWN",429);
    // Persistent conservative quota counts requests even if the provider fails.
    const dailyCap=provider==="CLARITY"?10:provider==="SEARCH_CONSOLE"&&operation==="INSPECT"?50:100;
    const count=db.prepare("SELECT COUNT(*) n FROM seo_sync_history WHERE provider=? AND resource=? AND started_at>=?"+(provider==="SEARCH_CONSOLE"?" AND operation=?":"")).get(...[provider,resource,new Date(now-DAY).toISOString(),...(provider==="SEARCH_CONSOLE"?[operation]:[])]).n;
    if(count>=dailyCap)fail("SEO_LOCAL_QUOTA",429);
    running.add(lock);
    try{
      db.prepare("INSERT INTO seo_sync_history(id,provider,resource,operation,report_key,started_at,status) VALUES(?,?,?,?,?,?,'RUNNING')").run(attempt,provider,resource,operation,key,iso());
      const result=await fn(cfg),observedAt=iso(),reportId=id();
      // A settings change during an in-flight call must not attach old data to a new property.
      const current=config(provider,false);if(current.resource!==resource||current.reason)fail("SEO_PROVIDER_CONFIGURATION_CHANGED",409);
      db.transaction(()=>{
        db.prepare("INSERT INTO seo_provider_reports(id,provider,resource,report_key,request_json,result_json,observed_at) VALUES(?,?,?,?,?,?,?)").run(reportId,provider,resource,key,JSON.stringify(request),JSON.stringify(result),observedAt);
        if(operation==="INSPECT")db.prepare("INSERT INTO seo_indexing_status(property_url,inspection_url,page_key,language,result_json,observed_at) VALUES(?,?,?,?,?,?) ON CONFLICT(property_url,inspection_url) DO UPDATE SET page_key=excluded.page_key,language=excluded.language,result_json=excluded.result_json,observed_at=excluded.observed_at").run(resource,request.url,request.page_key,request.language,JSON.stringify(result),observedAt);
        db.prepare("UPDATE seo_sync_history SET status='SUCCESS',finished_at=?,report_id=? WHERE id=?").run(observedAt,reportId,attempt);
      })();
      return saved(provider,request,operation);
    }catch(error){
      const code=error.seoCode||(/^GOOGLE_OAUTH_[A-Z_]+$/.test(error.message||"")?error.message:"SEO_PROVIDER_OPERATION_FAILED");
      db.prepare("UPDATE seo_sync_history SET status='ERROR',finished_at=?,error_code=? WHERE id=?").run(iso(),code,attempt);
      if(!error.seoCode)fail(code,502);
      throw error;
    }finally{running.delete(lock);}
  }
  async function sync(provider,input){
    const req=report(provider,input);
    return run(provider,"REPORT",req,async cfg=>{
      if(provider==="SEARCH_CONSOLE"){
        if(req.page&&!scopeContains(cfg.resource,req.page))fail("SEO_PAGE_OUTSIDE_PROPERTY");
        const token=await getToken(),url="https://www.googleapis.com/webmasters/v3/sites/"+encodeURIComponent(cfg.resource)+"/searchAnalytics/query";
        const filters=[["country",req.country],["device",req.device],["query",req.query],["page",req.page]].filter(([,value])=>value).map(([dimension,expression])=>({dimension,operator:"equals",expression}));
        const body={startDate:req.start,endDate:req.end,type:"web",dataState:"final",...(filters.length?{dimensionFilterGroups:[{groupType:"and",filters}]}:{})};
        const total=await providerJson(fetchImpl,url,token,{...body,rowLimit:1});
        const detail=await providerJson(fetchImpl,url,token,{...body,dimensions:[req.dimension],rowLimit:5000,startRow:0});
        for(const v of [total,detail])if(!v||typeof v!=="object"||Array.isArray(v)||v.rows!==undefined&&!Array.isArray(v.rows))fail("SEO_PROVIDER_INVALID_RESPONSE",502);
        const rows=(detail.rows||[]).map(r=>normalizeGscRow(r,req.dimension));
        return {source:"GOOGLE_SEARCH_CONSOLE",data_state:"FINAL",timezone:"America/Los_Angeles",aggregation_type:total.responseAggregationType||null,detail_aggregation_type:detail.responseAggregationType||null,
          totals:total.rows?.length?normalizeGscRow(total.rows[0]):null,rows,row_limit:5000,limit_reached:rows.length>=5000,coverage:"PROVIDER_TOP_ROWS_NOT_EXHAUSTIVE",note:"Impressions are property search appearances, not market search volume."};
      }
      if(provider==="GA4"){
        const token=await getToken(),url="https://analyticsdata.googleapis.com/v1beta/properties/"+cfg.resource+":runReport";
        const metrics=["sessions","totalUsers","engagedSessions","engagementRate"];
        const common={dateRanges:[{startDate:req.start,endDate:req.end}],metrics:metrics.map(name=>({name})),dimensionFilter:{filter:{fieldName:"sessionDefaultChannelGroup",stringFilter:{matchType:"EXACT",value:"Organic Search",caseSensitive:true}}},keepEmptyRows:false};
        const [total,detail]=await Promise.all([providerJson(fetchImpl,url,token,{...common,limit:"1"}),providerJson(fetchImpl,url,token,{...common,dimensions:[{name:"date"}],limit:"366",orderBys:[{dimension:{dimensionName:"date"}}]})]);
        const normalize=(v,dimension)=>{
          if(!v||typeof v!=="object"||!Array.isArray(v.metricHeaders)||metrics.some((m,i)=>v.metricHeaders[i]?.name!==m)||v.rows!==undefined&&!Array.isArray(v.rows))fail("SEO_PROVIDER_INVALID_RESPONSE",502);
          return (v.rows||[]).map(row=>{
            const values=Object.fromEntries(metrics.map((m,i)=>[m,number(row.metricValues?.[i]?.value)]));
            if(Object.values(values).some(x=>x===null)||values.engagementRate>1)fail("SEO_PROVIDER_INVALID_RESPONSE",502);
            if(dimension){const d=row.dimensionValues?.[0]?.value;if(!/^\d{8}$/.test(d||""))fail("SEO_PROVIDER_INVALID_RESPONSE",502);values.date=d.slice(0,4)+"-"+d.slice(4,6)+"-"+d.slice(6);}
            return values;
          });
        };
        const totals=normalize(total,false)[0]||null,rows=normalize(detail,true);
        return {source:"GOOGLE_ANALYTICS_4",channel:"Organic Search",timezone:total.metadata?.timeZone||null,totals,rows,subject_to_thresholding:Boolean(total.metadata?.subjectToThresholding||detail.metadata?.subjectToThresholding),data_loss_from_other_row:Boolean(total.metadata?.dataLossFromOtherRow||detail.metadata?.dataLossFromOtherRow),note:"Users are period-distinct; daily counts must not be summed."};
      }
      const payload=await providerJson(fetchImpl,"https://www.clarity.ms/export-data/api/v1/project-live-insights?numOfDays="+req.days,cfg.credentials.export_token);
      if(!Array.isArray(payload)||payload.length>100)fail("SEO_PROVIDER_INVALID_RESPONSE",502);
      // Aggregate numeric fields only; no referrer URLs, session identifiers or recordings.
      const fields=new Set(["totalSessionCount","totalBotSessionCount","distantUserCount","PagesPerSessionPercentage","sessionsCount","sessionsWithMetricPercentage","sessionsWithoutMetricPercentage","pagesViews","subTotal","total","averageScrollDepth","activeTime","totalTime"]);
      const metrics=payload.map(item=>{
        if(typeof item?.metricName!=="string"||!Array.isArray(item.information)||item.information.length>1000)fail("SEO_PROVIDER_INVALID_RESPONSE",502);
        return {name:item.metricName.slice(0,100),values:item.information.slice(0,1000).map(row=>Object.fromEntries(Object.entries(row||{}).filter(([k,v])=>fields.has(k)&&number(v)!==null).map(([k,v])=>[k,number(v)]))).filter(row=>Object.keys(row).length)};
      });
      return {source:"MICROSOFT_CLARITY",window_hours:req.days*24,timezone:"UTC",metrics,coverage:"ROLLING_WINDOW_AGGREGATE",note:"Snapshot windows overlap; do not sum overlapping observations."};
    });
  }
  async function sitemap(){
    return run("SEARCH_CONSOLE","SITEMAPS",{},async cfg=>{
      const token=await getToken(),payload=await providerJson(fetchImpl,"https://www.googleapis.com/webmasters/v3/sites/"+encodeURIComponent(cfg.resource)+"/sitemaps",token);
      if(!payload||typeof payload!=="object"||Array.isArray(payload)||payload.sitemap!==undefined&&!Array.isArray(payload.sitemap))fail("SEO_PROVIDER_INVALID_RESPONSE",502);
      return {source:"GOOGLE_SEARCH_CONSOLE",items:(payload.sitemap||[]).map(r=>({path:str(r.path),lastSubmitted:str(r.lastSubmitted,50)||null,lastDownloaded:str(r.lastDownloaded,50)||null,isPending:r.isPending===true,isSitemapsIndex:r.isSitemapsIndex===true,errors:number(r.errors),warnings:number(r.warnings),contents:Array.isArray(r.contents)?r.contents.map(c=>({type:str(c.type,50),submitted:number(c.submitted)})):[]}))};
    });
  }
  async function submitSitemap(input){
    if(input.confirm!==true)fail("SEO_SITEMAP_CONFIRMATION_REQUIRED");
    const url=base+"/sitemap.xml",cfg=config("SEARCH_CONSOLE");
    if(!base.startsWith("https://")||!scopeContains(cfg.resource,url))fail("SEO_PAGE_OUTSIDE_PROPERTY");
    if(!canSubmit())fail("SEO_SITEMAP_WRITE_SCOPE_REQUIRED",403);
    return run("SEARCH_CONSOLE","SUBMIT_SITEMAP",{url},async current=>{
      const token=await getToken();if(!canSubmit())fail("SEO_SITEMAP_WRITE_SCOPE_REQUIRED",403);
      // Submit only our configured, publicly available XML sitemap, not an arbitrary supplied URL.
      let response;try{response=await fetchImpl(url,{headers:{Accept:"application/xml,text/xml"},redirect:"error",signal:AbortSignal.timeout(15000)});}catch(_){fail("SEO_SITEMAP_NOT_READY",409);}
      if(!response.ok||/noindex/i.test(response.headers.get("x-robots-tag")||"")||!/(?:application|text)\/(?:[a-z+.-]*\+)?xml/i.test(response.headers.get("content-type")||"")||Number(response.headers.get("content-length")||0)>2000000)fail("SEO_SITEMAP_NOT_READY",409);
      const xml=await response.text();if(xml.length>2000000||!/<(?:urlset|sitemapindex)(?:\s|>)/i.test(xml))fail("SEO_SITEMAP_NOT_READY",409);
      await providerJson(fetchImpl,"https://www.googleapis.com/webmasters/v3/sites/"+encodeURIComponent(current.resource)+"/sitemaps/"+encodeURIComponent(url),token,null,"PUT");
      return {source:"GOOGLE_SEARCH_CONSOLE",submitted_url:url,status:"SUBMITTED",note:"Submission does not prove indexing."};
    });
  }
  async function inspect(input){
    const language=input.language,page=pageEntries(db).find(p=>p.key===input.page_key);
    if(!page||!["en","hu"].includes(language))fail("SEO_PAGE_NOT_FOUND",404);
    const req={page_key:page.key,language,url:base+page.routes[language]};
    return run("SEARCH_CONSOLE","INSPECT",req,async cfg=>{
      if(!scopeContains(cfg.resource,req.url))fail("SEO_PAGE_OUTSIDE_PROPERTY");
      const token=await getToken(),payload=await providerJson(fetchImpl,"https://searchconsole.googleapis.com/v1/urlInspection/index:inspect",token,{inspectionUrl:req.url,siteUrl:cfg.resource,languageCode:language==="hu"?"hu-HU":"en-US"});
      const result=payload?.inspectionResult,index=result?.indexStatusResult;
      if(!index||typeof index.verdict!=="string")fail("SEO_PROVIDER_INVALID_RESPONSE",502);
      const values=Object.fromEntries(["verdict","coverageState","robotsTxtState","indexingState","lastCrawlTime","pageFetchState","googleCanonical","userCanonical","crawledAs"].map(k=>[k,str(index[k])||null]));
      return {source:"GOOGLE_URL_INSPECTION",scope:"GOOGLE_KNOWN_VERSION_NOT_LIVE_TEST",...values};
    });
  }
  function indexing(){
    const cfg=config("SEARCH_CONSOLE",false),pages=pageEntries(db).flatMap(p=>["en","hu"].map(language=>({page_key:p.key,language,label:p.label,url:base+p.routes[language]})));
    const existing=cfg.resource?db.prepare("SELECT inspection_url,result_json,observed_at FROM seo_indexing_status WHERE property_url=?").all(cfg.resource):[];
    const byUrl=new Map(existing.map(r=>[r.inspection_url,r]));
    const items=pages.map(p=>{const r=byUrl.get(p.url);return {...p,observation:r?{...parse(r.result_json),observed_at:r.observed_at}:null};});
    return {property:cfg.resource,status:cfg.reason||(items.some(i=>i.observation)?"MEASURED":"READY"),items,checked_urls:items.filter(i=>i.observation).length,verdict_pass:items.filter(i=>i.observation?.verdict==="PASS").length,sitemaps:saved("SEARCH_CONSOLE",{},"SITEMAPS"),sitemap_submission:saved("SEARCH_CONSOLE",{url:base+"/sitemap.xml"},"SUBMIT_SITEMAP"),sitemap_submit_allowed:!cfg.reason&&canSubmit()};
  }
  function status(){
    return PROVIDERS.map(provider=>{
      const cfg=config(provider,false),last=cfg.resource?db.prepare("SELECT status,operation,started_at,finished_at,error_code FROM seo_sync_history WHERE provider=? AND resource=? ORDER BY started_at DESC,rowid DESC LIMIT 1").get(provider,cfg.resource):null;
      const success=cfg.resource?db.prepare("SELECT MAX(observed_at) last_sync_at FROM seo_provider_reports WHERE provider=? AND resource=?").get(provider,cfg.resource)?.last_sync_at:null;
      return {provider,resource:cfg.resource,status:cfg.reason||(last?.status==="ERROR"?"ERROR":success?"MEASURED":"READY"),last_attempt:last||null,last_sync_at:success||null,has_export_token:provider==="CLARITY"?cfg.credentials.has_export_token:undefined};
    });
  }
  function overview(){
    const p=period({}),gsc=saved("SEARCH_CONSOLE",searchParams(p)),ga=saved("GA4",p),idx=indexing();
    return {search:gsc,analytics:ga,indexing:{checked_urls:idx.checked_urls,total_urls:idx.items.length,verdict_pass:idx.verdict_pass,status:idx.status}};
  }
  return {report,saved,sync,sitemap,submitSitemap,inspect,indexing,status,overview};
}

function registerSeoMeasurementRoutes({app,db,auth,admin,requireSuperadmin,noStore,audit,env,websiteBaseUrl}){
  const service=createSeoMeasurements({db,env,websiteBaseUrl});
  const handle=fn=>async(req,res)=>{try{res.json(await fn(req));}catch(error){if(!error.seoCode)throw error;res.status(error.status||400).json({error:error.seoCode});}};
  const provider=value=>{if(!PROVIDERS.includes(value))fail("SEO_INVALID_PROVIDER");return value;};
  app.get("/api/seo/integrations",auth,admin,noStore,handle(()=>({items:service.status()})));
  app.get("/api/seo/search-performance",auth,admin,noStore,handle(req=>{const p=provider(String(req.query.provider||"SEARCH_CONSOLE"));return service.saved(p,service.report(p,req.query));}));
  app.post("/api/seo/integrations/sync",auth,admin,noStore,handle(async req=>{
    const p=provider(req.body?.provider),result=await service.sync(p,req.body||{});
    audit(req,"SYNC","marketing_seo",p,null,{source:p,observed_at:result.measurement?.observed_at},1,"SEO provider data synchronized");
    return result;
  }));
  app.get("/api/seo/indexing",auth,admin,noStore,handle(()=>service.indexing()));
  app.post("/api/seo/indexing/inspect",auth,admin,noStore,handle(async req=>{const result=await service.inspect(req.body||{});audit(req,"INSPECT","marketing_seo",req.body.page_key,null,{language:req.body.language,observed_at:result.measurement?.observed_at},1,"Google-known URL inspection synchronized");return result;}));
  app.post("/api/seo/indexing/sitemaps/sync",auth,admin,noStore,handle(()=>service.sitemap()));
  const superOnly=requireSuperadmin||((_req,res)=>res.status(403).json({error:"PERMISSION_DENIED"}));
  app.post("/api/seo/indexing/sitemaps/submit",auth,superOnly,noStore,handle(async req=>{const result=await service.submitSitemap(req.body||{});audit(req,"SUBMIT","marketing_seo","sitemap",null,{url:result.measurement?.result?.submitted_url},1,"Confirmed Search Console sitemap submission");return result;}));
  return service;
}
module.exports={createSeoMeasurements,registerSeoMeasurementRoutes,scopeContains,period,searchParams,normalizeGscRow,providerJson};
