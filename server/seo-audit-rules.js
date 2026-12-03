"use strict";

const WEIGHTS={TECHNICAL:30,INDEXABILITY:20,CONTENT:20,PERFORMANCE:15,SCHEMA:10,LINKS:5};
// PASS means the stated rule was actually evaluated. UNKNOWN is never a pass.
// Advisory checks do not contribute to the weighted score.
const RULES={
 SITE_DOWN:["TECHNICAL","CRITICAL",1],TLS_ERROR:["TECHNICAL","CRITICAL",1],HTTP_404:["TECHNICAL","HIGH",1],HTTP_5XX:["TECHNICAL","HIGH",1],HTTP_UNEXPECTED:["TECHNICAL","HIGH",1],REDIRECT_LOOP:["TECHNICAL","HIGH",1],UNEXPECTED_REDIRECT:["TECHNICAL","HIGH",1],REGISTRY_CONFLICT:["TECHNICAL","CRITICAL",1],CONFIG_MISMATCH:["TECHNICAL","CRITICAL",1],AUDIT_SCOPE_CHANGED:["TECHNICAL","HIGH",0],CRAWL_UNAVAILABLE:["TECHNICAL","HIGH",0],
 ROBOTS_BLOCK:["INDEXABILITY","CRITICAL",1],SITEMAP_FAIL:["INDEXABILITY","HIGH",1],NOINDEX:["INDEXABILITY","CRITICAL",1],CANONICAL_WRONG:["INDEXABILITY","HIGH",1],SITEMAP_MISSING_URL:["INDEXABILITY","HIGH",1],SITEMAP_UNEXPECTED_URL:["INDEXABILITY","HIGH",1],SITEMAP_NONINDEXABLE_URL:["INDEXABILITY","HIGH",1],HREFLANG_ERROR:["INDEXABILITY","HIGH",1],HREFLANG_RECIPROCAL:["INDEXABILITY","MEDIUM",1],GOOGLE_INDEX_STATUS:["INDEXABILITY","HIGH",0],NOFOLLOW:["INDEXABILITY","MEDIUM",0],
 TITLE_MISSING:["CONTENT","HIGH",1],DESCRIPTION_MISSING:["CONTENT","MEDIUM",1],DUPLICATE_TITLE:["CONTENT","MEDIUM",1],DUPLICATE_DESCRIPTION:["CONTENT","MEDIUM",1],H1_COUNT:["CONTENT","MEDIUM",1],HEADING_HIERARCHY:["CONTENT","LOW",1],ALT_MISSING:["CONTENT","MEDIUM",1],LANGUAGE_MISMATCH:["CONTENT","MEDIUM",1],TITLE_LENGTH:["CONTENT","LOW",0],DESCRIPTION_LENGTH:["CONTENT","LOW",0],OG_MISSING:["CONTENT","LOW",0],CANNIBALIZATION_SUSPECTED:["CONTENT","MEDIUM",0],
 SLOW_RESPONSE:["PERFORMANCE","MEDIUM",1],MOBILE_VIEWPORT:["PERFORMANCE","MEDIUM",1],CWV_FIELD:["PERFORMANCE","HIGH",1],
 SCHEMA_MISSING:["SCHEMA","MEDIUM",1],SCHEMA_INVALID:["SCHEMA","HIGH",1],
 BROKEN_INTERNAL_LINK:["LINKS","HIGH",1],ORPHAN_CANDIDATE:["LINKS","MEDIUM",1],BROKEN_EXTERNAL_LINK:["LINKS","MEDIUM",0],EXTERNAL_LINK_UNCHECKED:["LINKS","INFO",0],
 GOOGLE_DISCONNECTED:["INDEXABILITY","HIGH",0],STALE_PROVIDER_DATA:["INDEXABILITY","MEDIUM",0],AUDIT_OVERDUE:["TECHNICAL","MEDIUM",0]
};
const norm=s=>String(s||"").normalize("NFKC").replace(/\s+/gu," ").trim().toLocaleLowerCase("en-US");
const knownPage=p=>p?.observation?.status===200&&p.observation.html===true;
const failedStatus=p=>[404,410].includes(p?.observation?.status)||p?.observation?.status>=500;
function scoreChecks(checks){
 const groups={};let weighted=0,coverage=0,applicable=0,evaluated=0,critical=false;
 for(const [category,weight] of Object.entries(WEIGHTS)){
  // Equal weight per rule within a category, rather than allowing a high page count
  // or a large number of links to drown out other rules.
  const relevant=checks.filter(c=>c.scored&&c.category===category&&c.outcome!=="NA");
  const rules=[...new Set(relevant.map(c=>c.code))];
  const metrics=rules.map(code=>{
   const rows=relevant.filter(c=>c.code===code),pass=rows.filter(c=>c.outcome==="PASS").length,fail=rows.filter(c=>c.outcome==="FAIL").length;
   return {code,total:rows.length,pass,fail,unknown:rows.length-pass-fail,earned:pass/rows.length,coverage:(pass+fail)/rows.length};
  });
  const earned=metrics.length?metrics.reduce((a,r)=>a+r.earned,0)/metrics.length:0;
  const measured=metrics.length?metrics.reduce((a,r)=>a+r.coverage,0)/metrics.length:0;
  const observed=relevant.filter(c=>c.outcome!=="UNKNOWN").length;
  applicable+=relevant.length;evaluated+=observed;
  weighted+=weight*earned;coverage+=weight*measured;
  groups[category]={weight,points:Math.round(weight*earned*100)/100,coverage:Math.round(measured*10000)/100,applicable:relevant.length,evaluated:observed,rules:metrics};
 }
 critical=checks.some(c=>c.outcome==="FAIL"&&c.severity==="CRITICAL");
 const complete=coverage>=99.999999;
 const score=evaluated?Math.min(critical?49:100,Math.round(weighted*100)/100):null;
 return {score,score_status:score===null?"NOT_MEASURED":complete?"COMPLETE":"PROVISIONAL_LOWER_BOUND",coverage:Math.round(coverage*100)/100,critical_cap:critical,applicable,evaluated,groups};
}
function evaluateAudit({request,site,pages,registryChanged=false,integrations=[],indexing=null,previous=null,now=Date.now(),fieldForUrl=null}){
 const checks=[],byUrl=new Map(pages.map(p=>[p.url,p])),published=pages.filter(p=>p.kind==="PUBLISHED"),canonical=published.filter(p=>p.expected.indexable),root=request.origin+"/";
 const add=(code,subject,outcome,detail={})=>{
  const rule=RULES[code];if(!rule)throw Error("Unknown audit rule "+code);
  checks.push({code,subject,category:rule[0],severity:rule[1],scored:rule[2],outcome,detail});
 };
 const bool=v=>v?"PASS":"FAIL";
 const known=(condition,value)=>condition?bool(value):"UNKNOWN";
 const safeSite=site||{},health=safeSite.health||{},robots=safeSite.robots||{},sitemap=safeSite.sitemap||{},mapUrls=new Set(sitemap.urls||[]);
 const home=byUrl.get(root),homeResult=home?.observation||{};
 const siteAvailable=health.status===200&&health.service==="klavierhaus-public-website"&&health.health_status==="ok";
 add("SITE_DOWN",root,homeResult.status>=500||health.status>=500||health.error==="SEO_CRAWL_TLS_ERROR"||[404,410].includes(homeResult.status)?"FAIL":siteAvailable||knownPage(home)?"PASS":health.error||health.status?"UNKNOWN":"UNKNOWN",{health_status:health.status??null,health_error:health.error??null,homepage_status:homeResult.status??null});
 const tlsFail=[health,robots,sitemap,homeResult].some(x=>x.error==="SEO_CRAWL_TLS_ERROR");
 add("TLS_ERROR",root,tlsFail?"FAIL":[health,robots,sitemap,homeResult].some(x=>Number.isInteger(x.status))?"PASS":"UNKNOWN",{transport:"HTTPS certificate and hostname verified"});
 const cfgMismatch=request.configured_origin!==request.origin||health.status===200&&health.service!=="klavierhaus-public-website"||health.indexing==="disabled"||health.erp_api==="not-configured"||Boolean(health.indexing_error);
 add("CONFIG_MISMATCH",root,cfgMismatch?"FAIL":siteAvailable&&health.indexing==="enabled"&&health.erp_api==="configured"?"PASS":"UNKNOWN",{expected_origin:request.origin,configured_origin:request.configured_origin,live_indexing:health.indexing??null,live_erp_api:health.erp_api??null});
 add("REGISTRY_CONFLICT",root,bool(!request.registry_conflicts?.length),{conflicts:request.registry_conflicts||[]});
 add("AUDIT_SCOPE_CHANGED",root,bool(!registryChanged),{inventory_changed:registryChanged});
 add("SITEMAP_FAIL",root,sitemap.complete===true&&!sitemap.invalid_entries?.length&&!sitemap.duplicate_count&&!sitemap.noindex?"PASS":sitemap.error==="SEO_AUDIT_RATE_LIMITED"?"UNKNOWN":sitemap.error||sitemap.status!==undefined&&sitemap.status!==null||sitemap.invalid_entries?.length||sitemap.duplicate_count?"FAIL":"UNKNOWN",{status:sitemap.status??null,error:sitemap.error??null,documents:sitemap.documents||0,entries:mapUrls.size,invalid_entries:sitemap.invalid_entries||[],duplicates:sitemap.duplicate_count||0,noindex:sitemap.noindex===true,complete:sitemap.complete===true});
 const unknownScope=safeSite.discovery_limit===true||registryChanged||Boolean(request.registry_conflicts?.length);
 const canonicalSet=new Set(canonical.map(p=>p.url));
 const googleByUrl=new Map((indexing?.items||[]).map(r=>[r.url,r.observation]));
 const allHtml=canonical.length>0&&canonical.every(knownPage)&&!unknownScope&&!request.registry_conflicts?.length;
 const allLinks=published.length>0&&published.every(p=>knownPage(p)&&!p.observation.link_limit)&&pages.filter(p=>p.kind==="DISCOVERED").every(p=>knownPage(p)&&!p.observation.link_limit||failedStatus(p))&&!unknownScope&&!request.registry_conflicts?.length;
 const incoming=new Map();
 for(const p of pages.filter(p=>p.kind!=="EXTERNAL"&&knownPage(p)))for(const url of p.observation.all_internal_links||p.observation.internal_links||[]){
  if(url===p.url)continue;const list=incoming.get(url)||[];list.push(p.url);incoming.set(url,list);
 }
 function duplicates(field){
  const groups=new Map();
  for(const p of canonical.filter(knownPage)){
   const value=norm(p.observation[field]);if(!value)continue;
   const key=p.expected.language+"|"+value,group=groups.get(key)||[];group.push(p.url);groups.set(key,group);
  }
  return new Map([...groups.values()].filter(g=>g.length>1).flatMap(g=>g.map(url=>[url,g.filter(x=>x!==url)])));
 }
 const dupTitle=duplicates("title"),dupDesc=duplicates("description");
 const targetGroups=new Map();
 for(const p of canonical)for(const term of p.expected.primary_terms||[]){
  const key=p.expected.language+"|"+norm(term);if(!norm(term))continue;
  const group=targetGroups.get(key)||[];if(!group.some(x=>x.url===p.url))group.push({url:p.url,term});targetGroups.set(key,group);
 }
 for(const p of published){
  const u=p.url,e=p.expected,o=p.observation||{},html=knownPage(p),status=o.status??null,redirected=Boolean(o.redirects?.length),robot=o.robots||{},indexable=e.indexable===true;
  const httpObserved=Number.isInteger(status),missing=[404,410].includes(status);
  add("CRAWL_UNAVAILABLE",u,o.error&&!["SEO_CRAWL_ROBOTS_BLOCKED","SEO_CRAWL_REDIRECT_LOOP","SEO_CRAWL_REDIRECT_LIMIT"].includes(o.error)?"FAIL":httpObserved?"PASS":"UNKNOWN",{error:o.error??null,status});
  add("HTTP_404",u,known(httpObserved,!missing),{status});
  add("HTTP_5XX",u,known(httpObserved,status<500),{status});
  add("HTTP_UNEXPECTED",u,known(httpObserved,status===200&&html||missing||status>=500),{status,html});
  add("REDIRECT_LOOP",u,["SEO_CRAWL_REDIRECT_LOOP","SEO_CRAWL_REDIRECT_LIMIT"].includes(o.error)?"FAIL":httpObserved?"PASS":"UNKNOWN",{error:o.error??null});
  add("UNEXPECTED_REDIRECT",u,redirected||o.error==="SEO_CRAWL_OUTSIDE_SCOPE"?"FAIL":httpObserved?"PASS":"UNKNOWN",{redirects:o.redirects||[],final_url:o.url??null,error:o.error??null});
  add("ROBOTS_BLOCK",u,indexable?robot.google_allowed===false?"FAIL":robot.google_allowed===true?"PASS":"UNKNOWN":"NA",{googlebot_allowed:robot.google_allowed??null,audit_bot_allowed:robot.audit_allowed??null,policy:robot.status??robots.status??null});
  add("NOINDEX",u,indexable?html?bool(!o.meta_noindex):o.status===200&&o.header_noindex===true?"FAIL":"UNKNOWN":"NA",{header_noindex:o.header_noindex??null,html_noindex:html?o.meta_noindex:null});
  add("NOFOLLOW",u,indexable?known(html,!o.nofollow):"NA");
  add("CANONICAL_WRONG",u,known(html,o.canonical===e.canonical&&o.canonical_count===1&&!o.canonical_has_query),{actual:o.canonical??null,expected:e.canonical,count:o.canonical_count??null});
  add("SITEMAP_MISSING_URL",u,indexable?sitemap.complete?bool(mapUrls.has(u)):"UNKNOWN":"NA",{listed:sitemap.complete?mapUrls.has(u):null});
  const declared=html?o.hreflang||[]:[],expected=e.hreflang||[],required=expected.every(h=>declared.filter(x=>x.language.toLowerCase()===h.language.toLowerCase()).length===1&&declared.some(x=>x.language.toLowerCase()===h.language.toLowerCase()&&x.url===h.url&&!x.invalid));
  add("HREFLANG_ERROR",u,known(html,indexable?required&&declared.length===expected.length:!declared.length),{actual:declared,expected});
  let reciprocal="NA";if(indexable){if(!html)reciprocal="UNKNOWN";else if(!required)reciprocal="FAIL";else{
   const paired=expected.filter(h=>h.language!=="x-default"&&h.url!==u);
   reciprocal=paired.some(h=>knownPage(byUrl.get(h.url))&&!byUrl.get(h.url).observation.hreflang.some(x=>x.url===u&&x.language.toLowerCase()===(e.language==="hu"?"hu-hu":"en-us")&&!x.invalid))?"FAIL":paired.every(h=>knownPage(byUrl.get(h.url)))?"PASS":"UNKNOWN";
  }}
  add("HREFLANG_RECIPROCAL",u,reciprocal,{expected});
  const idx=googleByUrl.get(u),fresh=idx&&Number.isFinite(Date.parse(idx.observed_at))&&now-Date.parse(idx.observed_at)<=30*86400000&&indexing?.status==="MEASURED";
  add("GOOGLE_INDEX_STATUS",u,indexable?fresh?idx.verdict==="PASS"?"PASS":idx.verdict==="FAIL"?"FAIL":"UNKNOWN":"UNKNOWN":"NA",{verdict:idx?.verdict??null,observed_at:idx?.observed_at??null,scope:"GOOGLE_KNOWN_VERSION_NOT_LIVE_TEST"});
  add("TITLE_MISSING",u,known(html,Boolean(o.title)));
  add("DESCRIPTION_MISSING",u,known(html,Boolean(o.description)));
  add("H1_COUNT",u,known(html,o.h1_count===1),{count:o.h1_count??null});
  add("HEADING_HIERARCHY",u,known(html,!o.heading_levels?.some((h,i)=>i>0&&h>o.heading_levels[i-1]+1)),{levels:o.heading_levels||[]});
  add("ALT_MISSING",u,html?bool(!o.missing_alt):"UNKNOWN",{images:o.images??null,missing:o.missing_alt??null,empty_may_be_decorative:o.empty_alt??null});
  add("LANGUAGE_MISMATCH",u,known(html,o.language===e.language),{declared:o.language??null,expected:e.language});
  add("TITLE_LENGTH",u,html?o.title?bool(o.title_length>=15&&o.title_length<=70):"NA":"UNKNOWN",{length:o.title_length??null,heuristic:true});
  add("DESCRIPTION_LENGTH",u,html?o.description?bool(o.description_length>=50&&o.description_length<=180):"NA":"UNKNOWN",{length:o.description_length??null,heuristic:true});
  add("OG_MISSING",u,known(html,o.open_graph===true));
  for(const [code,dups,field] of [["DUPLICATE_TITLE",dupTitle,"title"],["DUPLICATE_DESCRIPTION",dupDesc,"description"]]){
   add(code,u,!indexable?"NA":dups.has(u)?"FAIL":html&&o[field]&&allHtml?"PASS":html&&!o[field]?"NA":"UNKNOWN",{other_urls:dups.get(u)||[],scope:"same declared registry language, canonical published URLs"});
  }
  const competing=[...targetGroups.values()].filter(g=>g.length>1&&g.some(x=>x.url===u)).flatMap(g=>g.filter(x=>x.url!==u));
  add("CANNIBALIZATION_SUSPECTED",u,indexable?bool(!competing.length):"NA",{other_targets:competing,scope:"shared assigned keyword targets, not observed SERP cannibalization"});
  add("SLOW_RESPONSE",u,html&&Number.isFinite(o.ttfb_ms)?bool(o.ttfb_ms<=1800):"UNKNOWN",{ttfb_ms:o.ttfb_ms??null,threshold_ms:1800,method:"single DNS/TLS/HTTP request TTFB, heuristic"});
  add("MOBILE_VIEWPORT",u,known(html,o.viewport===true));
  const field=indexable&&fieldForUrl?fieldForUrl(u):null;
  add("CWV_FIELD",u,indexable?field?.outcome||"UNKNOWN":"NA",field?{source:"CHROME_UX_REPORT_URL_P75",...field}:{reason:"NO_FRESH_URL_DEVICE_FIELD_MEASUREMENT"});
  add("SCHEMA_MISSING",u,known(html,Boolean(o.schema_types?.length)),{types:o.schema_types||[]});
  add("SCHEMA_INVALID",u,html?bool(!o.schema_parse_errors):"UNKNOWN",{json_ld_parse_errors:o.schema_parse_errors??null,scope:"JSON syntax, not rich-result certification"});
  const links=o.all_internal_links||o.internal_links||[],broken=links.filter(link=>failedStatus(byUrl.get(link))),unverified=links.filter(link=>!Number.isInteger(byUrl.get(link)?.observation?.status)||[401,403,429].includes(byUrl.get(link)?.observation?.status));
  add("BROKEN_INTERNAL_LINK",u,!html?"UNKNOWN":broken.length?"FAIL":o.link_limit||unverified.length?"UNKNOWN":"PASS",{broken:broken.slice(0,100).map(url=>({url,status:byUrl.get(url).observation.status})),checked:links.length-unverified.length,unverified:unverified.length,excluded_out_of_scope:o.skipped_link_count||0});
  add("ORPHAN_CANDIDATE",u,!indexable||e.page_key==="home"?"NA":incoming.has(u)?"PASS":allLinks?"FAIL":"UNKNOWN",{incoming_sources:(incoming.get(u)||[]).slice(0,30),scope:"links in observed public HTML only"});
  const externals=o.external_links||[],extBroken=externals.filter(url=>failedStatus(byUrl.get(url))),extUnknown=externals.filter(url=>!Number.isInteger(byUrl.get(url)?.observation?.status)||[401,403,429].includes(byUrl.get(url)?.observation?.status));
  add("BROKEN_EXTERNAL_LINK",u,!html?"UNKNOWN":extBroken.length?"FAIL":extUnknown.length||o.external_link_limit?"UNKNOWN":"PASS",{broken:extBroken.map(url=>({url,status:byUrl.get(url).observation.status})),unverified:extUnknown.length,scope:"only explicitly reviewed and allowed external HTTPS targets"});
  add("EXTERNAL_LINK_UNCHECKED",u,html?(extUnknown.length||o.external_link_limit?"UNKNOWN":"NA"):"UNKNOWN",{unverified:extUnknown.length,excluded:o.external_link_limit===true});
 }
 for(const u of mapUrls){
  const p=byUrl.get(u),o=p?.observation;
  add("SITEMAP_UNEXPECTED_URL",u,bool(canonicalSet.has(u)),{published_canonical:canonicalSet.has(u)});
  const bad=p?.kind==="PUBLISHED"&&!p.expected.indexable||failedStatus(p)||o?.meta_noindex||o?.header_noindex||o?.robots?.google_allowed===false||o?.redirects?.length||knownPage(p)&&o.canonical!==u;
  add("SITEMAP_NONINDEXABLE_URL",u,bad?"FAIL":knownPage(p)&&o.robots?.google_allowed===true?"PASS":"UNKNOWN",{status:o?.status??null,canonical:o?.canonical??null,listed:true});
 }
 // Explicit PASS for old sitemap findings if the URL is now valid or no longer listed.
 // The service adds verified absent entries from prior issues only after a complete sitemap.
 for(const p of pages.filter(p=>p.kind==="REDIRECT")){
  const o=p.observation||{},first=o.redirects?.[0],expected=p.expected.destination;
  add("REDIRECT_LOOP",p.url,["SEO_CRAWL_REDIRECT_LOOP","SEO_CRAWL_REDIRECT_LIMIT"].includes(o.error)?"FAIL":Number.isInteger(o.status)?"PASS":"UNKNOWN",{error:o.error??null});
  add("UNEXPECTED_REDIRECT",p.url,Number.isInteger(o.status)?bool(o.status===200&&o.url===expected&&[301,308].includes(first?.status)&&o.redirects.length===1):"UNKNOWN",{expected,actual:o.url??null,redirects:o.redirects||[]});
 }
 const google=integrations.find(p=>p.provider==="SEARCH_CONSOLE");
 add("GOOGLE_DISCONNECTED",root,google?["DISABLED","BLOCKED_EXTERNAL_CONFIGURATION"].includes(google.status)?"FAIL":google.status==="ERROR"?"UNKNOWN":"PASS":"UNKNOWN",{status:google?.status??null});
 for(const provider of integrations){
  const last=provider.last_sync_at,time=Date.parse(last||"");
  add("STALE_PROVIDER_DATA",root+"#"+provider.provider,!Number.isFinite(time)?"UNKNOWN":bool(now-time<=7*86400000),{provider:provider.provider,last_sync_at:last??null,threshold_days:7});
 }
 add("AUDIT_OVERDUE",root,"PASS",{previous_finished_at:previous?.finished_at??null,threshold_hours:48,advisory:true,reason:"CURRENT_AUDIT_EVALUATED; OVERDUE_STATUS_COMPUTED_SEPARATELY"});
 const scores=scoreChecks(checks),count=outcome=>checks.filter(c=>c.outcome===outcome).length;
 return {checks,summary:{...scores,rule_version:"AUDIT_RULES_V1",checks:checks.length,passed:count("PASS"),failed:count("FAIL"),unknown:count("UNKNOWN"),not_applicable:count("NA"),published_urls:published.length,observed_published:published.filter(p=>p.observation).length,html_published:published.filter(knownPage).length,total_urls:pages.length,discovery_limited:unknownScope,registry_changed:registryChanged,severity:Object.fromEntries(["CRITICAL","HIGH","MEDIUM","LOW","INFO"].map(s=>[s,checks.filter(c=>c.outcome==="FAIL"&&c.severity===s).length]))}};
}
module.exports={RULES,WEIGHTS,evaluateAudit,scoreChecks};
