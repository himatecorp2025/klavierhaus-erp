"use strict";

const assert=require("node:assert/strict");
const test=require("node:test");
const {EventEmitter}=require("node:events");
const {Readable}=require("node:stream");
const {publicIP,siteOrigin,allowedHosts,allowedUrl,resolvePublic,requestPublic,parseRobots,ruleMatches,analyzeHtml,sitemapLinks,createCrawler}=require("../server/seo-crawler");
const {compareSamples}=require("../server/seo-competitors");
const origin="https://piano-competitor.example.com",hosts=allowedHosts(origin);
const keywords=[{id:"gap",phrase:"antique piano restoration"},{id:"tune",phrase:"piano tuning"},{id:"hidden",phrase:"hidden secret phrase"}];
const response=(body="",status=200,headers={})=>({status,body,headers:{"content-type":"text/html; charset=utf-8",...headers},bytes:Buffer.byteLength(body),ttfb_ms:30,elapsed_ms:45});

test("crawler rejects reserved IPv4/IPv6, mixed DNS answers, malformed origins and sensitive URLs",async()=>{
 for(const address of ["0.0.0.0","10.1.2.3","100.64.1.1","127.0.0.1","169.254.169.254","172.16.0.1","192.0.2.1","192.168.1.1","198.18.0.1","198.51.100.1","203.0.113.1","224.0.0.1","255.255.255.255","::","::1","::ffff:8.8.8.8","::ffff:127.0.0.1","fe80::1","fc00::1","2001:db8::1","2002:7f00:1::","3fff::1"])assert.equal(publicIP(address),false,address);
 for(const ip of ["8.8.8.8","1.1.1.1","2606:4700::1111","2001:4860:4860::8888"])assert.equal(publicIP(ip),true,ip);
 for(const value of ["http://example.com","https://127.1","https://2130706433","https://0x7f000001","https://[::1]","https://localhost","https://foo.internal","https://user:pass@example.com","https://example.com:8443","https://example.com/admin","https://example.com/?q=x","https://example.com/#x","https://example.com\\@evil.com"])assert.throws(()=>siteOrigin(value),/SEO_CRAWL_INVALID/);
 assert.equal(siteOrigin("Piano-Competitor.example.com"),origin);
 assert.equal(allowedUrl("https://www.piano-competitor.example.com/repairs",hosts), "https://www.piano-competitor.example.com/repairs");
 for(const v of ["https://evil.example.com/","http://piano-competitor.example.com/","https://127.0.0.1/","//169.254.169.254/","/api/customers","/wp-login.php","/cart","/checkout","/account","/private/","/%61dmin","/a%2fb","/a%252fb","/foo?token=x","/logo.png","/document.pdf","/uploads/website/file"])assert.equal(allowedUrl(v,hosts,origin+"/"),null,v);
 assert.equal(allowedUrl("/repair#section",hosts,origin+"/"),origin+"/repair");
 await assert.rejects(resolvePublic("piano-competitor.example.com",{lookup:async()=>[{address:"8.8.8.8",family:4},{address:"127.0.0.1",family:4}]}),{seoCode:"SEO_CRAWL_PRIVATE_ADDRESS"});
 await assert.rejects(resolvePublic("piano-competitor.example.com",{lookup:async()=>[{address:"8.8.8.8",family:6}]}),{seoCode:"SEO_CRAWL_PRIVATE_ADDRESS"});
});

test("HTTPS transport pins approved address, rejects DNS rebind and size limits without external network",async()=>{
 let resolutions=0,connections=0;
 const lookup=async()=>{resolutions++;return [{address:"8.8.8.8",family:4}];};
 function mock(remote="8.8.8.8",body="hello",headers={}){
  return (options,callback)=>{
   connections++;const req=new EventEmitter();req.destroy=()=>{};
   req.end=()=>queueMicrotask(()=>{
    assert.equal(options.agent,false);assert.equal(options.rejectUnauthorized,true);assert.equal(options.port,443);assert.equal(options.method,"GET");assert.equal(options.servername,"piano-competitor.example.com");
    assert.equal(options.headers.Cookie,undefined);assert.equal(options.headers.Authorization,undefined);assert.equal(options.headers["Accept-Encoding"],"identity");
    options.lookup(options.hostname,{all:true},(error,items)=>{assert.ifError(error);assert.deepEqual(items,[{address:"8.8.8.8",family:4}]);});
    const socket=new EventEmitter();socket.remoteAddress=remote;req.emit("socket",socket);socket.emit("secureConnect");
    const res=Readable.from([Buffer.from(body)]);res.statusCode=200;res.headers={"content-type":"text/plain",...headers};callback(res);
   });return req;
  };
 }
 const ok=await requestPublic(origin+"/",{lookup,request:mock()});assert.equal(ok.body,"hello");assert.equal(resolutions,1);assert.equal(connections,1);
 await assert.rejects(requestPublic(origin+"/",{lookup,request:mock("127.0.0.1")}),{seoCode:"SEO_CRAWL_DNS_MISMATCH"});
 await assert.rejects(requestPublic(origin+"/",{lookup,request:mock("8.8.8.8","123456789"),limit:4}),{seoCode:"SEO_CRAWL_RESPONSE_LIMIT"});
 await assert.rejects(requestPublic(origin+"/",{lookup,request:mock("8.8.8.8","small",{"content-encoding":"gzip"})}),{seoCode:"SEO_CRAWL_RESPONSE_LIMIT"});
 const before=connections;
 await assert.rejects(requestPublic(origin+"/",{lookup:async()=>[{address:"169.254.169.254",family:4}],request:mock()}),{seoCode:"SEO_CRAWL_PRIVATE_ADDRESS"});
 assert.equal(connections,before);
});

test("robots rules merge matching groups, apply longest match, percent normalization, wildcard and crawl delay",()=>{
 const robots=parseRobots("User-agent: *\nDisallow: /\nUser-agent: KlavierhausSEO\nDisallow: /products\nAllow: /products/public\nDisallow: /file*secret$\nCrawl-delay: 2\nSitemap: https://piano-competitor.example.com/sitemap.xml\nUser-agent: klavierhausseo\nDisallow: /%70rivate\nDisallow: /equal\nAllow: /equal");
 assert.equal(robots.status,"AVAILABLE");assert.equal(robots.delay_ms,2000);assert.equal(robots.allow("/"),true);
 assert.equal(robots.allow("/products"),false);assert.equal(robots.allow("/products/public/item"),true);
 assert.equal(robots.allow("/private"),false);assert.equal(robots.allow("/%70rivate"),false);
 assert.equal(robots.allow("/file123secret"),false);assert.equal(robots.allow("/file123secret/x"),true);assert.equal(robots.allow("/equal"),true);
 assert.equal(robots.sitemaps.length,1);assert.equal(parseRobots("User-agent: *\nCrawl-delay: 100").allow("/"),false);
 assert.equal(parseRobots("<html>soft 404</html>").allow("/"),false);
 assert.equal(ruleMatches("/a*b*c$", "/a1b2c"),true);assert.equal(ruleMatches("/a*b*c$", "/a1b2cc"),true);assert.equal(ruleMatches("/a*b*c$", "/a1b2cd"),false);
});

test("HTML5 parser measures page metadata, schema, visible phrases, links and ALT without executing HTML",async()=>{
 const html='<!doctype html><html lang="en-US"><head><title>Piano tuning &amp; repairs</title><meta name="description" content="Antique piano restoration"><link rel="canonical" href="/repairs"><link rel="alternate" hreflang="hu" href="/hu"><meta name="viewport" content="width=device-width, initial-scale=1"><meta property="og:title" content="Example"><script type="application/ld+json">{"@graph":[{"@type":"Product"},{"@type":"Organization"}]}</script><script type="application/ld+json">{bad}</script></head><body><nav>hidden secret phrase</nav><main><h1>Piano tuning</h1><h3>Our antique piano restoration</h3><div hidden>hidden secret phrase</div><script>hidden secret phrase</script><img src="a.png"><img alt="" src="b.png"><img alt="Piano" src="c.png"><a href="/repair">Link</a><a href="/blocked" rel="nofollow">No follow</a><a href="/admin">Private</a><a href="https://third-party.example.com/page?email=private">External</a></main></body></html>';
 const info=await analyzeHtml(html,origin+"/repairs",{"x-robots-tag":"noindex"},hosts,keywords);
 assert.equal(info.language,"en");assert.equal(info.title,"Piano tuning & repairs");assert.equal(info.description,"Antique piano restoration");assert.equal(info.h1_count,1);assert.deepEqual(info.heading_levels,[1,3]);
 assert.equal(info.canonical,origin+"/repairs");assert.equal(info.meta_noindex,true);assert.equal(info.viewport,true);assert.equal(info.open_graph,true);assert.equal(info.hreflang.length,1);
 assert.equal(info.schema_parse_errors,1);assert.ok(info.schema_types.includes("Product"));assert.ok(info.schema_types.includes("Organization"));
 assert.equal(info.images,3);assert.equal(info.missing_alt,1);assert.equal(info.empty_alt,1);assert.deepEqual(info.internal_links,[origin+"/repair"]);assert.equal(info.external_domain_count,1);
 assert.equal(info.keyword_hits.find(k=>k.id==="gap").body,1);assert.equal(info.keyword_hits.find(k=>k.id==="tune").title,1);assert.equal(info.keyword_hits.find(k=>k.id==="hidden").body,0);
 assert.ok(!JSON.stringify(info).includes("email=private"));assert.ok(!JSON.stringify(info).includes("hidden secret phrase"));
 assert.deepEqual(sitemapLinks('<!DOCTYPE urlset [<!ENTITY x SYSTEM "file:///etc/passwd">]><urlset/>',origin,hosts),{valid:false,index:false,urls:[]});
 assert.deepEqual(sitemapLinks('<urlset><url><loc>'+origin+'/repair</loc></url><url><loc>https://evil.example.com/</loc></url></urlset>',origin,hosts).urls,[origin+"/repair"]);
});

test("bounded crawler honors robots before each hop, blocks external redirect, and preserves partial results",async()=>{
 let now=Date.now();const calls=[];
 const transport=async(url)=>{calls.push(url);const u=new URL(url);
  if(u.pathname==="/robots.txt")return response("User-agent: *\nDisallow: /blocked\nDisallow: /private\nCrawl-delay: 2\n",200,{"content-type":"text/plain"});
  if(u.pathname==="/sitemap.xml")return response('<urlset><url><loc>'+origin+'/repair</loc></url><url><loc>'+origin+'/blocked</loc></url><url><loc>'+origin+'/redirect</loc></url></urlset>',200,{"content-type":"application/xml"});
  if(u.pathname==="/")return response('<html lang="en"><title>Home</title><body><main><h1>Piano tuning</h1><a href="/repair">repair</a><a href="/blocked">blocked</a><a href="/redirect">redirect</a><a href="/admin">admin</a><a href="/private">private</a><a href="/repair?q=1">query</a><a href="https://third-party.example.com/">external</a></main></body></html>');
  if(u.pathname==="/repair")return response('<html lang="en"><title>Repairs</title><body><main><h1>Antique piano restoration</h1></main></body></html>');
  if(u.pathname==="/redirect")return response("",302,{location:"https://169.254.169.254/latest/meta-data"});
  throw Error("Unexpected request "+url);
 };
 const crawl=createCrawler({transport,clock:()=>now,wait:async ms=>{now+=ms;}});
 const result=await crawl({origin,limit:8,language:"en",keywords,deadline:now+70000});
 assert.equal(result.status,"PARTIAL");assert.equal(result.summary.html_pages,2);assert.equal(result.summary.language_pages,2);
 assert.equal(result.summary.keyword_coverage.find(k=>k.id==="gap").pages_with_phrase,1);
 assert.equal(result.pages.find(p=>p.requested_url.endsWith("/blocked")).error,"SEO_CRAWL_ROBOTS_BLOCKED");
 assert.equal(result.pages.find(p=>p.requested_url.endsWith("/redirect")).error,"SEO_CRAWL_OUTSIDE_SCOPE");
 assert.ok(!calls.some(u=>/blocked|private|admin|169\.254|third-party|\?/.test(u)));
 assert.equal(result.robots[0].delay_ms,2000);assert.equal(result.sitemaps[0].valid,true);assert.ok(result.requests<=40);
 const denied=createCrawler({transport:async url=>{assert.ok(url.endsWith("/robots.txt"));return response("",503);},wait:async()=>{}});
 const none=await denied({origin,keywords});assert.equal(none.status,"NO_HTML");assert.equal(none.requests,1);
 const compare=compareSamples(none,result,keywords);
 assert.equal(compare.status,"NO_COMPARABLE_LANGUAGE_SAMPLE");assert.equal(compare.potential_gaps,null);assert.ok(compare.keyword_coverage.every(x=>x.own_pages===null&&x.classification==="NOT_COMPARABLE"));
 assert.ok(compare.technical.every(x=>x.own===null&&x.difference===null));
});

test("same-host redirect rechecks robots on www origin and never follows forbidden destination",async()=>{
 let now=Date.now();const calls=[],www="https://www.piano-competitor.example.com";
 const crawl=createCrawler({clock:()=>now,wait:async ms=>{now+=ms;},transport:async url=>{
  calls.push(url);
  if(url===origin+"/robots.txt")return response("User-agent: *\nAllow: /",200,{"content-type":"text/plain"});
  if(url===origin+"/sitemap.xml")return response("",404);
  if(url===origin+"/")return response("",308,{location:www+"/restricted"});
  if(url===www+"/robots.txt")return response("User-agent: *\nDisallow: /restricted",200,{"content-type":"text/plain"});
  throw Error("Unexpected request "+url);
 }});
 const result=await crawl({origin,keywords,deadline:now+70000});
 assert.equal(result.status,"NO_HTML");assert.equal(result.pages[0].error,"SEO_CRAWL_ROBOTS_BLOCKED");
 assert.ok(calls.includes(www+"/robots.txt"));assert.ok(!calls.includes(www+"/restricted"));
});
