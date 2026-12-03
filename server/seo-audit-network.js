"use strict";

const {SaxesParser}=require("saxes");
const {requestPublic,allowedHosts,allowedUrl,parseRobots,analyzeHtml}=require("./seo-crawler");
const NS="http://www.sitemaps.org/schemas/sitemap/0.9";
const MAX_XML=2*1024*1024,MAX_ENTRIES=2500;
const error=code=>Object.assign(new Error(code),{seoCode:code});
function parseSitemapXml(text){
 if(typeof text!=="string"||Buffer.byteLength(text)>MAX_XML||/<!DOCTYPE|<!ENTITY/i.test(text))throw error("SEO_AUDIT_SITEMAP_XML");
 let depth=0,root="",entry=false,location=false,locCount=0,buffer="",locations=[],invalid=false;
 const parser=new SaxesParser({xmlns:true});
 parser.on("error",()=>{invalid=true;});
 parser.on("doctype",()=>{invalid=true;});
 parser.on("opentag",tag=>{
  depth++;
  if(depth===1){if(tag.uri!==NS||!["urlset","sitemapindex"].includes(tag.local))invalid=true;root=tag.local;}
  if(depth===2){entry=tag.uri===NS&&tag.local===(root==="urlset"?"url":"sitemap");if(entry){buffer="";locCount=0;}else if(tag.uri===NS)invalid=true;}
  if(depth===3&&entry&&tag.uri===NS&&tag.local==="loc"){if(++locCount!==1)invalid=true;location=true;}
  else if(location)invalid=true;
 });
 const append=value=>{if(location){buffer+=value;if(buffer.length>2048)invalid=true;}};
 parser.on("text",append);parser.on("cdata",append);
 parser.on("closetag",()=>{
  if(depth===3&&location)location=false;
  if(depth===2&&entry){if(!buffer.trim()||locCount!==1)invalid=true;else locations.push(buffer.trim());entry=false;if(locations.length>MAX_ENTRIES)invalid=true;}
  depth--;
 });
 try{parser.write(text).close();}catch(_){invalid=true;}
 if(invalid||!root||depth!==0)throw error("SEO_AUDIT_SITEMAP_XML");
 return {type:root,locations};
}
const NOINDEX=headers=>/\b(?:noindex|none)\b/i.test(String(headers?.["x-robots-tag"]||""));
const compact=(v,max=100)=>typeof v==="string"?v.slice(0,max):null;
function createAuditNetwork({transport=requestPublic,clock=Date.now,wait=ms=>new Promise(r=>setTimeout(r,ms))}={}){
 function session({origin,deadline=clock()+45000,externalOrigins=[],priorLastRequest=null}){
  const ownHosts=allowedHosts(origin),external=new Map(externalOrigins.flatMap(o=>[...allowedHosts(o)].map(h=>[h,allowedHosts(o)])));
  const last=new Map(),policies=new Map();let requests=0;
  function hostsFor(url){
   const h=new URL(url).hostname;
   if(ownHosts.has(h))return ownHosts;
   return external.get(h)||new Set();
  }
  async function hop(url,{policy=false,delay=1000,limit=1024*1024}={}){
   if(requests>=30||clock()>=deadline)throw error("SEO_AUDIT_BATCH_BUDGET");
   const u=new URL(url),hosts=hostsFor(url);
   if(!allowedUrl(url,hosts,undefined,policy))throw error("SEO_CRAWL_OUTSIDE_SCOPE");
   // The previous request may have been in another HTTP batch. Respect its timestamp.
   const lastAt=last.get(u.origin)??priorLastRequest??0,paused=Math.max(0,delay-(clock()-lastAt));
   if(clock()+paused+50>=deadline)throw error("SEO_AUDIT_BATCH_BUDGET");
   if(paused)await wait(paused);
   requests++;last.set(u.origin,clock());
   return transport(url,{limit,timeout:Math.min(8000,Math.max(1,deadline-clock()))});
  }
  async function direct(url,limit){
   // Administrative checks of the owned health/robots/sitemap endpoints are
   // intentionally distinct from content crawling. No third-party bypass.
   const u=new URL(url),hosts=hostsFor(url),seen=new Set();let current=url,redirects=[];
   for(let i=0;i<=5;i++){
    if(seen.has(current))throw error("SEO_CRAWL_REDIRECT_LOOP");seen.add(current);
    const r=await hop(current,{policy:true,limit});
    if([301,302,303,307,308].includes(r.status)){
     const next=allowedUrl(r.headers?.location,hosts,current,true);
     if(!next||new URL(next).pathname!==u.pathname)throw error("SEO_CRAWL_OUTSIDE_SCOPE");
     redirects.push({from:current,to:next,status:r.status});current=next;continue;
    }
    return {...r,url:current,redirects};
   }
   throw error("SEO_CRAWL_REDIRECT_LIMIT");
  }
  function policyFromObservation(r){
   if(r.status===404||r.status===410)return {status:"NOT_FOUND",known:true,audit:{allow:()=>true,delay_ms:1000,sitemaps:[]},google:{allow:()=>true}};
   if(r.status!==200||typeof r.text!=="string")return {status:r.error||"UNAVAILABLE_"+(r.status??"UNKNOWN"),known:false,audit:{allow:()=>false,delay_ms:1000,sitemaps:[]},google:{allow:()=>false}};
   const audit=parseRobots(r.text),google=parseRobots(r.text,"googlebot"),known=audit.status==="AVAILABLE"||audit.status==="CRAWL_DELAY_TOO_LONG";
   return {status:audit.status,known,audit,google,googleKnown:google.status==="AVAILABLE"||google.status==="CRAWL_DELAY_TOO_LONG"};
  }
  async function readRobots(o){
   let result;
   try{const r=await direct(o+"/robots.txt",512*1024),valid=r.status===200&&(!r.headers?.["content-type"]||/^text\/plain(?:;|$)/i.test(String(r.headers["content-type"])));
    result={status:r.status,text:valid?r.body:null,redirects:r.redirects,...(r.status===200&&!valid?{error:"SEO_AUDIT_ROBOTS_CONTENT_TYPE"}:{})};
   }catch(e){if(e.seoCode==="SEO_AUDIT_BATCH_BUDGET")throw e;result={status:null,error:e.seoCode||"SEO_CRAWL_ROBOTS_ERROR"};}
   const policy=policyFromObservation(result);
   policies.set(o,policy);return {...result,policy_status:policy.status};
  }
  async function getPolicy(o){if(!policies.has(o))await readRobots(o);return policies.get(o);}
  async function readHealth(){
   try{
    const r=await direct(origin+"/health",32768);let value={};
    if(r.status===200){try{value=JSON.parse(r.body);}catch(_){}}
    return {status:r.status,service:compact(value.service),health_status:compact(value.status),version:compact(value.version),commit:compact(value.commit),indexing:compact(value.indexing),indexing_error:compact(value.indexing_error),erp_api:compact(value.erp_api),redirects:r.redirects};
   }catch(e){if(e.seoCode==="SEO_AUDIT_BATCH_BUDGET")throw e;return {status:null,error:e.seoCode||"SEO_AUDIT_HEALTH_ERROR"};}
  }
  async function readSitemap(){
   const out={status:null,documents:0,urls:[],invalid_entries:[],duplicate_count:0,noindex:false,complete:false},visited=new Set(),pending=[origin+"/sitemap.xml"],urls=new Set();
   try{
    while(pending.length){
     if(out.documents>=8||urls.size>MAX_ENTRIES)throw error("SEO_AUDIT_SITEMAP_LIMIT");
     const url=pending.shift();if(visited.has(url)){out.duplicate_count++;continue;}visited.add(url);
     // No redirects to arbitrary paths, and no credentials, query or cross-domain requests.
     const r=await direct(url,MAX_XML);out.documents++;if(out.status===null)out.status=r.status;
     if(r.status!==200)throw error("SEO_AUDIT_SITEMAP_HTTP_"+r.status);
     if(!/(?:application|text)\/(?:[a-z+.-]*\+)?xml(?:;|$)/i.test(String(r.headers?.["content-type"]||"")))throw error("SEO_AUDIT_SITEMAP_CONTENT_TYPE");
     out.noindex||=NOINDEX(r.headers);
     const parsed=parseSitemapXml(r.body);
     for(const raw of parsed.locations){
      let absolute;try{absolute=new URL(raw);}catch(_){absolute=null;}
      const safe=absolute&&absolute.origin===origin&&!absolute.hash&&!absolute.search&&allowedUrl(raw,ownHosts,undefined,parsed.type==="sitemapindex");
      if(!safe){if(out.invalid_entries.length<100)out.invalid_entries.push({reason:"INVALID_OR_NONCANONICAL_URL",origin:absolute?.origin||null,path:absolute?.pathname?.slice(0,256)||null});continue;}
      if(parsed.type==="sitemapindex"){
       if(!pending.includes(safe)&&!visited.has(safe))pending.push(safe);else out.duplicate_count++;
      }else if(urls.has(safe))out.duplicate_count++;else urls.add(safe);
     }
    }
    out.complete=true;
   }catch(e){if(e.seoCode==="SEO_AUDIT_BATCH_BUDGET")out.error="SEO_AUDIT_SITEMAP_BUDGET";else out.error=e.seoCode||"SEO_AUDIT_SITEMAP_ERROR";}
   out.urls=[...urls].slice(0,MAX_ENTRIES);if(urls.size>MAX_ENTRIES){out.complete=false;out.error="SEO_AUDIT_SITEMAP_LIMIT";}
   return out;
  }
  async function inspectPage(url,{external=false}={}){
   const start=new URL(url),hosts=hostsFor(url);let current=url,robots=null,redirects=[],seen=new Set(),lastResponse=null;
   try{
    for(let i=0;i<=5;i++){
     if(seen.has(current))throw error("SEO_CRAWL_REDIRECT_LOOP");seen.add(current);
     const u=new URL(current),p=await getPolicy(u.origin);
     const auditAllowed=p.known?p.audit.allow(u.pathname):null;
     const googleAllowed=(p.googleKnown??p.known)?(p.google.status==="CRAWL_DELAY_TOO_LONG"?null:p.google.allow(u.pathname)):null;
     if(!robots)robots={status:p.status,audit_allowed:auditAllowed,google_allowed:googleAllowed};
     if(!p.known||!auditAllowed)throw error(p.known?"SEO_CRAWL_ROBOTS_BLOCKED":"SEO_CRAWL_ROBOTS_UNAVAILABLE");
     const r=await hop(current,{delay:p.audit.delay_ms,limit:external?256*1024:1024*1024});lastResponse=r;
     if([301,302,303,307,308].includes(r.status)){
      const next=allowedUrl(r.headers?.location,hosts,current);
      if(!next)throw error("SEO_CRAWL_OUTSIDE_SCOPE");redirects.push({from:current,to:next,status:r.status});current=next;continue;
     }
     const row={url:current,status:r.status,redirects,robots,html:false,header_noindex:NOINDEX(r.headers),bytes:r.bytes??null,ttfb_ms:r.ttfb_ms??null,elapsed_ms:r.elapsed_ms??null};
     if(!external&&r.status===200&&/(?:text\/html|application\/xhtml\+xml)/i.test(String(r.headers?.["content-type"]||""))){
      const html=await analyzeHtml(r.body,current,r.headers,hosts);
      // Bound persisted link fanout; an incomplete set cannot produce a full pass.
      if(html.all_internal_links.length>150||html.internal_links.length>150)html.link_limit=true;
      html.all_internal_links=html.all_internal_links.slice(0,150);html.internal_links=html.internal_links.slice(0,150);
      Object.assign(row,html,{html:true});
     }
     return row;
    }
    throw error("SEO_CRAWL_REDIRECT_LIMIT");
   }catch(e){
    if(e.seoCode==="SEO_AUDIT_BATCH_BUDGET")throw e;
    return {url:current,status:null,html:false,robots,redirects,error:e.seoCode||"SEO_CRAWL_ERROR",last_http_status:lastResponse?.status??null};
   }
  }
  return {readRobots,readHealth,readSitemap,inspectPage,seedRobots:(o,r)=>policies.set(o,policyFromObservation(r)),get requests(){return requests;},get lastRequest(){return last.size?Math.max(...last.values()):priorLastRequest;},get deadline(){return deadline;}};
 }
 return {session};
}
module.exports={parseSitemapXml,createAuditNetwork};
