"use strict";

const assert=require("node:assert/strict");
const test=require("node:test");
const {parseSitemapXml,createAuditNetwork}=require("../server/seo-audit-network");
const {scoreChecks,RULES,WEIGHTS,evaluateAudit}=require("../server/seo-audit-rules");
const origin="https://audit-fixture.example.com",NS="http://www.sitemaps.org/schemas/sitemap/0.9";
const response=(body="",status=200,headers={})=>({status,body,headers:{"content-type":"text/html; charset=utf-8",...headers},bytes:Buffer.byteLength(body),ttfb_ms:40,elapsed_ms:65});
test("strict namespaced sitemap parsing rejects invalid XML, duplicate loc and entity expansion",()=>{
 const valid='<urlset xmlns="'+NS+'"><url><loc>'+origin+'/</loc><lastmod>2026-01-01</lastmod></url><url><loc>'+origin+'/a&amp;b</loc></url></urlset>';
 assert.deepEqual(parseSitemapXml(valid),{type:"urlset",locations:[origin+"/",origin+"/a&b"]});
 assert.deepEqual(parseSitemapXml('<sitemapindex xmlns="'+NS+'"><sitemap><loc>'+origin+'/sitemap2.xml</loc></sitemap></sitemapindex>'),{type:"sitemapindex",locations:[origin+"/sitemap2.xml"]});
 for(const value of ['<urlset><url><loc>x</loc></url></urlset>','<urlset xmlns="'+NS+'"><url><loc>x</loc><loc>y</loc></url></urlset>','<urlset xmlns="'+NS+'"><url></url></urlset>','<urlset xmlns="'+NS+'"><url><loc>x</url></urlset>','<!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><urlset xmlns="'+NS+'"><url><loc>&e;</loc></url></urlset>','<html></html>'])assert.throws(()=>parseSitemapXml(value),{seoCode:"SEO_AUDIT_SITEMAP_XML"});
});
test("audit network checks owned diagnostics separately, respects robots for content and distinguishes Googlebot policy",async()=>{
 let time=Date.now();const calls=[];
 const external="https://approved.external.example.com";
 const network=createAuditNetwork({clock:()=>time,wait:async ms=>{time+=ms;},transport:async url=>{
  calls.push(url);const u=new URL(url);
  if(u.pathname==="/robots.txt")return response(u.origin===origin?"User-agent: *\nDisallow: /blocked\nUser-agent: Googlebot\nDisallow: /google-blocked\n":"User-agent: *\nDisallow: /private",200,{"content-type":"text/plain"});
  if(u.pathname==="/health")return response(JSON.stringify({status:"ok",service:"klavierhaus-public-website",indexing:"enabled",erp_api:"configured"}),200,{"content-type":"application/json"});
  if(u.pathname==="/sitemap.xml")return response('<sitemapindex xmlns="'+NS+'"><sitemap><loc>'+origin+'/sitemap2.xml</loc></sitemap></sitemapindex>',200,{"content-type":"application/xml"});
  if(u.pathname==="/sitemap2.xml")return response('<urlset xmlns="'+NS+'"><url><loc>'+origin+'/</loc></url><url><loc>'+origin+'/google-blocked</loc></url><url><loc>https://evil.example.com/private?token=redacted</loc></url></urlset>',200,{"content-type":"application/xml"});
  if(u.pathname==="/google-blocked")return response('<html lang="en"><title>Allowed for audit bot</title><body><h1>Hi</h1></body></html>');
  if(u.pathname==="/redirect")return response("",302,{location:"https://169.254.169.254/"});
  if(u.origin===external&&u.pathname==="/gone")return response("",404);
  throw Error("Unexpected request "+url);
 }});
 const session=network.session({origin,externalOrigins:[external],deadline:time+45000});
 assert.equal((await session.readHealth()).service,"klavierhaus-public-website");
 const robots=await session.readRobots(origin);assert.equal(robots.status,200);
 const sitemap=await session.readSitemap();assert.equal(sitemap.complete,true);assert.equal(sitemap.documents,2);assert.equal(sitemap.urls.length,2);assert.equal(sitemap.invalid_entries.length,1);assert.ok(!JSON.stringify(sitemap).includes("token=redacted"));
 const blocked=await session.inspectPage(origin+"/blocked");assert.equal(blocked.error,"SEO_CRAWL_ROBOTS_BLOCKED");assert.equal(blocked.robots.audit_allowed,false);assert.equal(blocked.robots.google_allowed,true);
 const google=await session.inspectPage(origin+"/google-blocked");assert.equal(google.html,true);assert.equal(google.robots.google_allowed,false);
 const redirect=await session.inspectPage(origin+"/redirect");assert.equal(redirect.error,"SEO_CRAWL_OUTSIDE_SCOPE");
 const ext=await session.inspectPage(external+"/gone",{external:true});assert.equal(ext.status,404);
 assert.ok(!calls.some(u=>u===origin+"/blocked"||u.includes("169.254")||u.includes("evil.example")));
});
test("weighted audit score uses six categories, no credit for unknowns and critical cap",()=>{
 const checks=Object.entries(WEIGHTS).map(([category])=>({category,code:category,outcome:"PASS",scored:1,severity:"MEDIUM"}));
 const full=scoreChecks(checks);assert.equal(full.score,100);assert.equal(full.coverage,100);assert.equal(full.score_status,"COMPLETE");
 const unknown=checks.map(c=>c.category==="PERFORMANCE"?{...c,outcome:"UNKNOWN"}:c);
 const partial=scoreChecks(unknown);assert.equal(partial.score,85);assert.equal(partial.coverage,85);assert.equal(partial.score_status,"PROVISIONAL_LOWER_BOUND");
 const critical=checks.map(c=>c.category==="INDEXABILITY"?{...c,outcome:"FAIL",severity:"CRITICAL"}:c);
 assert.equal(scoreChecks(critical).score,49);assert.equal(scoreChecks(critical).critical_cap,true);
 assert.equal(scoreChecks(checks.map(c=>({...c,outcome:"UNKNOWN"}))).score,null);
 assert.ok(Object.keys(RULES).length>=40);
});
test("rule evaluation recognizes missing pages without inventing unknown metadata or resolving missing links",()=>{
 const request={origin,configured_origin:origin,registry_conflicts:[],started_at:new Date().toISOString()};
 const expected={page_key:"home",language:"en",indexable:true,canonical:origin+"/",hreflang:[],primary_terms:[]};
 const site={health:{status:200,service:"klavierhaus-public-website",health_status:"ok",indexing:"disabled",erp_api:"configured"},robots:{status:200},sitemap:{status:404,complete:false,urls:[],error:"SEO_AUDIT_SITEMAP_HTTP_404"}};
 const pages=[{url:origin+"/",kind:"PUBLISHED",expected,observation:{status:null,html:false,error:"SEO_CRAWL_ROBOTS_BLOCKED",robots:{google_allowed:false,audit_allowed:false}}}];
 const {checks,summary}=evaluateAudit({request,site,pages});
 const find=code=>checks.find(c=>c.code===code&&c.subject===origin+"/");
 assert.equal(find("ROBOTS_BLOCK").outcome,"FAIL");assert.equal(find("CONFIG_MISMATCH").outcome,"FAIL");assert.equal(find("SITEMAP_FAIL").outcome,"FAIL");
 for(const code of ["NOINDEX","TITLE_MISSING","CANONICAL_WRONG","BROKEN_INTERNAL_LINK","DUPLICATE_TITLE","CWV_FIELD"])assert.equal(find(code).outcome,"UNKNOWN",code);
 assert.equal(summary.critical_cap,true);assert.ok(summary.score<=49);assert.ok(summary.coverage<50);
});
