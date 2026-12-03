"use strict";

const https=require("node:https");
const dns=require("node:dns").promises;
const net=require("node:net");
const {performance}=require("node:perf_hooks");
const USER_AGENT="KlavierhausSEO/1.0 (+https://klavierhaus.com)";
const BOT="klavierhausseo";
const MAX_BYTES=1024*1024,MAX_ROBOTS=512*1024,MAX_URL=1024;
const WAIT=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function fault(code){return Object.assign(new Error(code),{seoCode:code});}
function fail(code){throw fault(code);}
const block4=new net.BlockList();
for(const [ip,bits] of [["0.0.0.0",8],["10.0.0.0",8],["100.64.0.0",10],["127.0.0.0",8],["169.254.0.0",16],["172.16.0.0",12],["192.0.0.0",24],["192.0.2.0",24],["192.88.99.0",24],["192.168.0.0",16],["198.18.0.0",15],["198.51.100.0",24],["203.0.113.0",24],["224.0.0.0",4],["240.0.0.0",4]])block4.addSubnet(ip,bits,"ipv4");
const allow6=new net.BlockList(),block6=new net.BlockList();
allow6.addSubnet("2000::",3,"ipv6");
for(const [ip,bits] of [["2001::",23],["2001:db8::",32],["2002::",16],["3fff::",20]])block6.addSubnet(ip,bits,"ipv6");
function publicIP(address){
 const kind=net.isIP(address);
 return kind===4?!block4.check(address,"ipv4"):kind===6?allow6.check(address,"ipv6")&&!block6.check(address,"ipv6"):false;
}
function hostName(host){
 if(typeof host!=="string"||host.length>253||!host.includes(".")||host.endsWith(".")||net.isIP(host)||!host.split(".").every(x=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(x))||/(?:^|\.)(?:localhost|local|internal|test|invalid|example|onion|lan|home|arpa)$/.test(host))fail("SEO_CRAWL_INVALID_HOST");
 return host;
}
function siteOrigin(raw){
 if(typeof raw!=="string"||raw.length>300||/[\s\\]/u.test(raw))fail("SEO_CRAWL_INVALID_URL");
 let u;try{u=new URL(raw.includes("://")?raw:"https://"+raw);}catch(_){fail("SEO_CRAWL_INVALID_URL");}
 if(u.protocol!=="https:"||u.port||u.username||u.password||u.search||u.hash||u.pathname!=="/")fail("SEO_CRAWL_INVALID_URL");
 hostName(u.hostname);return u.origin;
}
function allowedHosts(origin){
 const host=new URL(origin).hostname;
 return new Set([host,host.startsWith("www.")?host.slice(4):"www."+host]);
}
function allowedUrl(raw,hosts,base,policy=false){
 if(typeof raw!=="string"||raw.length>MAX_URL||/[\u0000-\u0020\\]/u.test(raw))return null;
 let u;try{u=new URL(raw,base);}catch(_){return null;}
 if(u.protocol!=="https:"||u.username||u.password||u.port||!hosts.has(u.hostname)||u.search)return null;
 u.hash="";
 // Avoid ambiguous encodings, encoded path separators and state-changing/account paths.
 if(/%(?:2f|5c|00|25|3f|23|2e)/i.test(u.pathname)||/%(?![a-f0-9]{2})/i.test(u.pathname))return null;
 let decoded;try{decoded=decodeURIComponent(u.pathname);}catch(_){return null;}
 if(/[\u0000-\u001f\u007f\\]/u.test(decoded)||/\/(?:admin(?:istrator)?|wp-admin|wp-json|wp-login(?:\.php)?|login|log-in|logout|sign-in|signin|signout|register|account|my-account|checkout|cart|basket|payment|api|graphql|oauth|auth|private|preview|reset-password|password-reset|download|uploads|cgi-bin|\.well-known)(?:[\/.;]|$)/i.test(decoded))return null;
 if(!policy&&/\.(?:xml|txt|json|pdf|zip|gz|jpg|jpeg|png|gif|webp|svg|ico|mp[34]|mov|avi|css|js|woff2?|ttf|docx?|xlsx?)$/i.test(decoded))return null;
 return u.href;
}
async function resolvePublic(host,{lookup=dns.lookup,timeout=5000}={}){
 hostName(host);let timer;
 try{
  const result=await Promise.race([lookup(host,{all:true,verbatim:true}),new Promise((_,reject)=>{timer=setTimeout(()=>reject(fault("SEO_CRAWL_DNS_TIMEOUT")),timeout);})]);
  if(!Array.isArray(result)||!result.length||result.length>32||result.some(r=>!publicIP(r.address)||net.isIP(r.address)!==r.family))fail("SEO_CRAWL_PRIVATE_ADDRESS");
  return result.find(r=>r.family===4)||result[0];
 }catch(e){if(e.seoCode)throw e;fail("SEO_CRAWL_DNS_ERROR");}finally{clearTimeout(timer);}
}
// DNS is resolved exactly once per hop, all answers must be public, and the
// approved address is pinned into the actual TLS connection lookup callback.
async function requestPublic(url,{limit=MAX_BYTES,timeout=8000,lookup,request=https.request}={}){
 const u=new URL(url);if(u.protocol!=="https:"||u.port||u.username||u.password||u.search||u.hash)fail("SEO_CRAWL_INVALID_URL");
 const start=performance.now(),pin=await resolvePublic(u.hostname,{lookup,timeout:Math.min(5000,timeout)});
 const left=Math.max(1,timeout-(performance.now()-start));
 return new Promise((resolve,reject)=>{
  let timer,req,settled=false;
  const finish=(error,value)=>{if(settled)return;settled=true;clearTimeout(timer);if(error){req?.destroy();reject(error);}else resolve(value);};
  try{
   req=request({protocol:"https:",hostname:u.hostname,port:443,path:u.pathname,method:"GET",agent:false,servername:u.hostname,rejectUnauthorized:true,autoSelectFamily:false,
    family:pin.family,lookup:(hostname,options,cb)=>{if(hostname!==u.hostname)return cb(fault("SEO_CRAWL_DNS_MISMATCH"));if(options?.all)cb(null,[pin]);else cb(null,pin.address,pin.family);},
    headers:{"User-Agent":USER_AGENT,Accept:"text/html,application/xhtml+xml,text/plain,application/xml,text/xml;q=0.9,*/*;q=0.1","Accept-Encoding":"identity",Connection:"close"}},res=>{
     const status=res.statusCode,headers=res.headers,ttfb=Math.round(performance.now()-start);
     if(!status||status<200||status>599){res.destroy();return finish(fault("SEO_CRAWL_HTTP_ERROR"));}
     if(status>=300&&status<400||status>=400){res.destroy();return finish(null,{status,headers,body:"",bytes:0,ttfb_ms:ttfb,elapsed_ms:Math.round(performance.now()-start)});}
     if(Number(headers["content-length"]||0)>limit||!["identity",""].includes(String(headers["content-encoding"]||"").toLowerCase())){res.destroy();return finish(fault("SEO_CRAWL_RESPONSE_LIMIT"));}
     const chunks=[];let bytes=0;
     res.on("data",chunk=>{bytes+=chunk.length;if(bytes>limit){res.destroy();finish(fault("SEO_CRAWL_RESPONSE_LIMIT"));}else chunks.push(chunk);});
     res.on("error",()=>finish(fault("SEO_CRAWL_NETWORK_ERROR")));
     res.on("aborted",()=>finish(fault("SEO_CRAWL_NETWORK_ERROR")));
     res.on("end",()=>{const content=Buffer.concat(chunks);let body;try{const type=String(headers["content-type"]||""),charset=/charset\s*=\s*["']?([a-z0-9_-]+)/i.exec(type)?.[1]||"utf-8";body=new TextDecoder(charset).decode(content);}catch(_){return finish(fault("SEO_CRAWL_UNSUPPORTED_ENCODING"));}finish(null,{status,headers,body,bytes,ttfb_ms:ttfb,elapsed_ms:Math.round(performance.now()-start)});});
   });
   req.on("socket",socket=>socket.once("secureConnect",()=>{
     // Reject any transport that did not use the pinned address (including mapped IPv6).
     const expected=new net.BlockList();expected.addAddress(pin.address,pin.family===4?"ipv4":"ipv6");
     const remote=socket.remoteAddress,family=net.isIP(remote);
     if(!publicIP(remote)||!expected.check(remote,family===4?"ipv4":"ipv6"))finish(fault("SEO_CRAWL_DNS_MISMATCH"));
   }));
   req.on("error",e=>finish(fault(e.seoCode||(/^(?:ERR_TLS_|CERT_|DEPTH_ZERO_|SELF_SIGNED_|UNABLE_TO_|ERR_SSL_)/.test(e.code||"")?"SEO_CRAWL_TLS_ERROR":"SEO_CRAWL_NETWORK_ERROR"))));
   timer=setTimeout(()=>finish(fault("SEO_CRAWL_TIMEOUT")),left);req.end();
  }catch(e){finish(fault(e.seoCode||"SEO_CRAWL_NETWORK_ERROR"));}
 });
}
function repNormalize(path){
 return path.replace(/%([a-f0-9]{2})/gi,(_,hex)=>{const c=String.fromCharCode(parseInt(hex,16));return /^[A-Za-z0-9._~-]$/.test(c)?c:"%"+hex.toUpperCase();}).replace(/[^\x21-\x7e]/gu,c=>encodeURIComponent(c));
}
function ruleMatches(pattern,value){
 const exact=pattern.endsWith("$");if(exact)pattern=pattern.slice(0,-1);
 // Bounded wildcard matching without compiling untrusted regular expressions.
 let p=0,v=0,star=-1,from=0;
 while(v<value.length){
  if(p===pattern.length&&!exact)return true;
  if(pattern[p]==="*"){star=p++;from=v;continue;}
  if(p<pattern.length&&pattern[p]===value[v]){p++;v++;continue;}
  if(star>=0){p=star+1;v=++from;continue;}return false;
 }
 while(pattern[p]==="*")p++;
 return p===pattern.length;
}
function parseRobots(text,bot=BOT){
 if(typeof text!=="string"||Buffer.byteLength(text)>MAX_ROBOTS||/^\s*<(?:!doctype|html)/i.test(text))return {status:"UNREADABLE",allow:()=>false,delay_ms:1000,sitemaps:[]};
 const groups=[],sitemaps=[];let group=null,hasRules=false,total=0;
 for(const raw of text.replace(/^\uFEFF/,"").split(/\r?\n/)){
   const line=raw.split("#",1)[0].trim(),m=/^([a-z-]+)\s*:\s*(.*)$/i.exec(line);if(!m)continue;
   const field=m[1].toLowerCase(),value=m[2].trim();
   if(field==="sitemap"){if(value.length<=MAX_URL&&sitemaps.length<20)sitemaps.push(value);continue;}
   if(field==="user-agent"){
     if(!group||hasRules){group={agents:[],rules:[],delay:0};groups.push(group);hasRules=false;}
     group.agents.push(value.toLowerCase());continue;
   }
   if(!group)continue;
   if(field==="allow"||field==="disallow"){
     hasRules=true;if(!value)continue;
     if(!value.startsWith("/"))continue;
     if(++total>5000||value.length>MAX_URL)return {status:"RULE_LIMIT",allow:()=>false,delay_ms:1000,sitemaps};
     const pattern=repNormalize(value),specificity=Buffer.byteLength(pattern.replace(/\*/g,"").replace(/\$$/,""));
     group.rules.push({pattern,specificity,allow:field==="allow"});
   }else if(field==="crawl-delay"){
     hasRules=true;const n=Number(value);if(!Number.isFinite(n)||n<0)continue;group.delay=Math.max(group.delay,Math.ceil(n*1000));
   }
 }
 const exact=groups.filter(g=>g.agents.includes(bot)),partial=groups.filter(g=>g.agents.some(a=>a!=="*"&&a&&bot.includes(a)));
 // Exact product-token groups take precedence; partial token handling is conservative.
 const chosen=exact.length?exact:partial.length?partial:groups.filter(g=>g.agents.includes("*"));
 const rules=chosen.flatMap(g=>g.rules),delay=Math.max(1000,...chosen.map(g=>g.delay));
 if(delay>30000)return {status:"CRAWL_DELAY_TOO_LONG",allow:()=>false,delay_ms:delay,sitemaps};
 return {status:"AVAILABLE",delay_ms:delay,sitemaps,allow:path=>{
   const value=repNormalize(path);let best=null;
   for(const r of rules)if(ruleMatches(r.pattern,value)&&(!best||r.specificity>best.specificity||r.specificity===best.specificity&&r.allow))best=r;
   return best?best.allow:true;
 }};
}
let parser;
async function htmlParser(){parser??=import("parse5");return parser;}
const compact=(v,max=500)=>String(v||"").replace(/\s+/gu," ").trim().slice(0,max);
function tokens(value){return String(value||"").normalize("NFKC").toLocaleLowerCase("en-US").match(/[\p{L}\p{N}]+/gu)||[];}
function phraseCount(haystack,phrase){
 const q=tokens(phrase);if(!q.length)return 0;let count=0;
 for(let i=0;i<=haystack.length-q.length;i++)if(q.every((t,j)=>t===haystack[i+j]))count++;
 return count;
}
function displayUrl(raw,base){
 try{const u=new URL(raw,base);if(!["http:","https:"].includes(u.protocol)||u.username||u.password)return null;u.search="";u.hash="";return u.href.slice(0,MAX_URL);}catch(_){return null;}
}
async function analyzeHtml(html,url,headers,hosts,keywords=[]){
 const {parse}=await htmlParser(),doc=parse(html),stack=[{node:doc,hidden:false,boiler:false,inBody:false}],text=[],main=[],links=new Set(),allLinks=new Set(),external=new Set(),externalLinks=new Set(),headings=[],types=new Set();
 let textLen=0,mainLen=0,wordLimit=false,lang="",title="",description="",canonical=null,canonicalCount=0,canonicalQuery=false,metaRobots=[],hreflang=[],viewport=false,og=false,images=0,missingAlt=0,emptyAlt=0,schemaErrors=0,h1=0,base=url,baseSeen=false,nodes=0,linkLimit=false,externalLinkLimit=false,skippedLinkCount=0;
 const attr=(n,k)=>n.attrs?.find(a=>a.name===k)?.value;
 const nodeText=(n,max=1000)=>{let out="",q=[n],visited=0;while(q.length&&out.length<max&&visited++<10000){const x=q.pop();if(x.nodeName==="#text")out+=" "+x.value;else for(let i=(x.childNodes||[]).length-1;i>=0;i--)q.push(x.childNodes[i]);}return compact(out,max);};
 while(stack.length){
  const item=stack.pop(),n=item.node,t=n.tagName||"";
  if(++nodes>100000)fail("SEO_CRAWL_HTML_LIMIT");
  const inBody=item.inBody||t==="body",hidden=item.hidden||["script","style","template","noscript","svg","canvas","iframe","input","button"].includes(t)||attr(n,"hidden")!==undefined||attr(n,"aria-hidden")==="true"||/(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(attr(n,"style")||"");
  const boiler=item.boiler||["nav","footer","header","aside"].includes(t);
  if(t==="html")lang=compact(attr(n,"lang"),40).toLowerCase();
  if(t==="title"&&!title)title=nodeText(n,500);
  if(t==="base"&&!baseSeen){baseSeen=true;const candidate=allowedUrl(attr(n,"href"),hosts,url,true);if(candidate)base=candidate;}
  if(t==="meta"){
    const name=String(attr(n,"name")||"").toLowerCase(),content=compact(attr(n,"content"),2000);
    if(name==="description"&&!description)description=content;
    if(name==="robots"||name==="googlebot")metaRobots.push(content.toLowerCase());
    if(name==="viewport"&&/width\s*=\s*device-width/i.test(content))viewport=true;
    if(attr(n,"property")==="og:title"&&content)og=true;
  }
  if(t==="link"){
    const rel=String(attr(n,"rel")||"").toLowerCase().split(/\s+/),href=attr(n,"href");
    if(rel.includes("canonical")){canonicalCount++;if(!canonical){canonical=displayUrl(href,base);try{const u=new URL(href,base);canonicalQuery=Boolean(u.search||u.hash||u.username||u.password);}catch(_){}}}
    if(rel.includes("alternate")&&attr(n,"hreflang")&&hreflang.length<30){const target=displayUrl(href,base);if(target){let invalid=false;try{const u=new URL(href,base);invalid=Boolean(u.search||u.hash);}catch(_){invalid=true;}hreflang.push({language:compact(attr(n,"hreflang"),35),url:target,...(invalid?{invalid:true}:{})});}}
  }
  if(t==="script"&&String(attr(n,"type")||"").toLowerCase()==="application/ld+json"){
    let data;try{const raw=(n.childNodes||[]).map(x=>x.value||"").join("");if(raw.length>150000)throw Error();data=JSON.parse(raw);const q=[data];let count=0;while(q.length&&count++<2000){const x=q.pop();if(!x||typeof x!=="object")continue;for(const type of [].concat(x["@type"]||[]))if(typeof type==="string"&&type.length<100)types.add(type);for(const v of Object.values(x))if(v&&typeof v==="object")q.push(v);}}catch(_){schemaErrors++;}
  }
  if(inBody&&!hidden){
   if(/^h[1-6]$/.test(t)){if(t==="h1")h1++;if(headings.length<50)headings.push(Number(t[1]));}
   if(t==="img"){images++;const alt=attr(n,"alt");if(alt===undefined)missingAlt++;else if(!alt.trim())emptyAlt++;}
   if(t==="a"){
     const href=attr(n,"href"),target=allowedUrl(href,hosts,base);
     if(target){if(allLinks.size<300)allLinks.add(target);else linkLimit=true;if(!String(attr(n,"rel")||"").toLowerCase().split(/\s+/).includes("nofollow")){if(links.size<300)links.add(target);else linkLimit=true;}}
     else if(typeof href==="string"){try{const u=new URL(href,base);if(["https:","http:"].includes(u.protocol)&&!hosts.has(u.hostname)){if(external.size<300)external.add(u.hostname);else externalLinkLimit=true;const candidate=allowedUrl(href,new Set([u.hostname]),base);if(candidate&&externalLinks.size<40)externalLinks.add(candidate);else externalLinkLimit=true;}else if(["https:","http:"].includes(u.protocol)&&hosts.has(u.hostname)&&href.trim()&&!href.startsWith("#"))skippedLinkCount++;}catch(_){}}
   }
   if(n.nodeName==="#text"){
     const v=compact(n.value,8000);if(String(n.value||"").length>8000)wordLimit=true;
     if(v){if(textLen+v.length<=60000){text.push(v);textLen+=v.length+1;}else wordLimit=true;if(!boiler&&mainLen+v.length<=60000){main.push(v);mainLen+=v.length+1;}}
   }
  }
  for(let i=(n.childNodes||[]).length-1;i>=0;i--)stack.push({node:n.childNodes[i],hidden,boiler,inBody});
 }
 const bodyTokens=tokens(main.join(" ")),titleTokens=tokens(title),descriptionTokens=tokens(description);
 const keyword_hits=keywords.map(k=>({id:k.id,body:phraseCount(bodyTokens,k.phrase),title:phraseCount(titleTokens,k.phrase),description:phraseCount(descriptionTokens,k.phrase)}));
 const robots=[...metaRobots,String(headers["x-robots-tag"]||"").toLowerCase()].join(", ");
 return {url,language:lang.split("-")[0]||null,title,description,title_length:title.length,description_length:description.length,h1_count:h1,heading_levels:headings,
  canonical,canonical_count:canonicalCount,canonical_has_query:canonicalQuery,meta_noindex:/\b(?:noindex|none)\b/i.test(robots),nofollow:/\b(?:nofollow|none)\b/i.test(robots),hreflang,viewport,open_graph:og,
  schema_types:[...types].slice(0,30),schema_parse_errors:schemaErrors,images,missing_alt:missingAlt,empty_alt:emptyAlt,word_count:bodyTokens.length,text_truncated:wordLimit,link_limit:linkLimit,
  internal_link_count:links.size,external_domain_count:external.size,internal_links:[...links],all_internal_links:[...allLinks],external_links:[...externalLinks],external_link_limit:externalLinkLimit,skipped_link_count:skippedLinkCount,keyword_hits};
}
function sitemapLinks(text,base,hosts){
 if(typeof text!=="string"||/<!DOCTYPE|<!ENTITY/i.test(text)||!/<(?:urlset|sitemapindex)(?:\s|>)/i.test(text))return {valid:false,index:false,urls:[]};
 const index=/<sitemapindex(?:\s|>)/i.test(text),urls=[];
 for(const m of text.matchAll(/<loc(?:\s[^>]*)?>\s*([^<]+?)\s*<\/loc\s*>/gi)){
  const decoded=m[1].replace(/&amp;/g,"&").replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/&quot;/g,'"').replace(/&apos;/g,"'");
  const u=allowedUrl(decoded,hosts,base,index);if(u&&!urls.includes(u))urls.push(u);if(urls.length>=300)break;
 }
 return {valid:true,index,urls};
}
function summarize(pages,attempted,keywords,language){
 const valid=pages.filter(p=>p.status===200&&p.html),langs=valid.filter(p=>p.language===language),unknown=valid.filter(p=>!p.language).length;
 const count=fn=>valid.filter(fn).length,median=a=>{if(!a.length)return null;const b=[...a].sort((a,b)=>a-b),mid=Math.floor(b.length/2);return b.length%2?b[mid]:Math.round((b[mid-1]+b[mid])/2);};
 const duplicate=field=>{const values=new Map();for(const p of valid)if(p[field]){const k=p[field].normalize("NFKC").toLowerCase();values.set(k,(values.get(k)||0)+1);}return [...values.values()].filter(n=>n>1).reduce((a,b)=>a+b,0);};
 const coverage=keywords.map(k=>{const hits=langs.map(p=>({p,hit:p.keyword_hits.find(h=>h.id===k.id)})).filter(x=>x.hit);return {id:k.id,phrase:k.phrase,pages_checked:langs.length,pages_with_phrase:hits.filter(({hit})=>hit.body||hit.title||hit.description).length,body_pages:hits.filter(({hit})=>hit.body).length,title_pages:hits.filter(({hit})=>hit.title).length,description_pages:hits.filter(({hit})=>hit.description).length,body_occurrences:hits.reduce((a,{hit})=>a+hit.body,0)};});
 const htmlUrls=new Set(valid.map(p=>p.url)),failUrls=new Map(pages.filter(p=>p.status===404||p.status===410||p.status>=500).map(p=>[p.requested_url,p.status])),broken=new Set(valid.flatMap(p=>p.internal_links.filter(u=>failUrls.has(u))));
 const broken_links=valid.flatMap(p=>p.internal_links.filter(u=>failUrls.has(u)).map(u=>({source:p.url,target:u,status:failUrls.get(u)}))).slice(0,100);
 return {attempted,html_pages:valid.length,language_pages:langs.length,unknown_language_pages:unknown,other_language_pages:valid.length-langs.length-unknown,
  missing_title:count(p=>!p.title),missing_description:count(p=>!p.description),duplicate_titles:duplicate("title"),duplicate_descriptions:duplicate("description"),h1_issues:count(p=>p.h1_count!==1),heading_jumps:count(p=>p.heading_levels.some((h,i)=>i>0&&h>p.heading_levels[i-1]+1)),noindex:count(p=>p.meta_noindex),
  missing_canonical:count(p=>!p.canonical),multiple_canonical:count(p=>p.canonical_count>1),nonself_canonical:count(p=>p.canonical&&p.canonical!==p.url),viewport_missing:count(p=>!p.viewport),og_missing:count(p=>!p.open_graph),hreflang_pages:count(p=>p.hreflang.length>0),schema_pages:count(p=>p.schema_types.length>0),schema_error_pages:count(p=>p.schema_parse_errors>0),
  images:valid.reduce((a,p)=>a+p.images,0),missing_alt:valid.reduce((a,p)=>a+p.missing_alt,0),empty_alt:valid.reduce((a,p)=>a+p.empty_alt,0),median_words:median(valid.map(p=>p.word_count)),median_ttfb_ms:median(valid.map(p=>p.ttfb_ms)),median_download_ms:median(valid.map(p=>p.elapsed_ms)),median_html_bytes:median(valid.map(p=>p.bytes)),
  broken_sampled_internal_links:broken.size,broken_links,known_html_urls:htmlUrls.size,http_errors:pages.filter(p=>p.status>=400).length,crawl_errors:pages.filter(p=>p.error).length,keyword_coverage:coverage};
}
function createCrawler({transport=requestPublic,wait=WAIT,clock=Date.now}={}){
 return async function crawl({origin,limit=8,language="en",keywords=[],deadline=clock()+70000}){
  const hosts=allowedHosts(origin),robots=new Map(),last=new Map(),pages=[],visited=new Set(),queue=[origin+"/"],queued=new Set(queue),sitemaps=[],errors=[];
  let requests=0,attempted=0,truncated=false,halt=false;
  async function hop(url,{policy=false,limitBytes=MAX_BYTES,delay=1000}={}){
   if(clock()>=deadline||requests>=40)fail("SEO_CRAWL_BUDGET");
   if(!allowedUrl(url,hosts,undefined,policy))fail("SEO_CRAWL_OUTSIDE_SCOPE");
   const u=new URL(url),elapsed=clock()-(last.get(u.origin)||0),pause=Math.max(0,delay-elapsed);
   if(clock()+pause>=deadline)fail("SEO_CRAWL_BUDGET");if(pause)await wait(pause);
   requests++;last.set(u.origin,clock());
   return transport(url,{limit:limitBytes,timeout:Math.min(8000,Math.max(1,deadline-clock()))});
  }
  async function fetchRobots(start){
   if(robots.has(start))return robots.get(start);
   let url=start+"/robots.txt",result=null,seen=new Set();
   try{
    for(let i=0;i<=5;i++){
     if(seen.has(url))fail("SEO_CRAWL_REDIRECT_LOOP");seen.add(url);
     const r=await hop(url,{policy:true,limitBytes:MAX_ROBOTS});
     if([301,302,303,307,308].includes(r.status)){url=allowedUrl(r.headers.location,hosts,url,true);if(!url)fail("SEO_CRAWL_OUTSIDE_SCOPE");continue;}
     if(r.status===404||r.status===410)result={status:"NOT_FOUND",allow:()=>true,delay_ms:1000,sitemaps:[]};
     else if(r.status===200&&(!r.headers["content-type"]||/^text\/plain(?:;|$)/i.test(String(r.headers["content-type"]))))result=parseRobots(r.body);
     else if(r.status===200)result={status:"UNEXPECTED_CONTENT_TYPE",allow:()=>false,delay_ms:1000,sitemaps:[]};
     else result={status:"UNAVAILABLE_"+r.status,allow:()=>false,delay_ms:1000,sitemaps:[]};
     break;
    }
   }catch(e){result={status:e.seoCode||"SEO_CRAWL_ROBOTS_ERROR",allow:()=>false,delay_ms:1000,sitemaps:[]};}
   result??={status:"REDIRECT_LIMIT",allow:()=>false,delay_ms:1000,sitemaps:[]};
   robots.set(start,result);return result;
  }
  async function get(url,policy=false){
   const seen=new Set(),redirects=[];
   for(let i=0;i<=5;i++){
    if(seen.has(url))fail("SEO_CRAWL_REDIRECT_LOOP");seen.add(url);
    const u=new URL(url),rep=await fetchRobots(u.origin);
    if(!rep.allow(u.pathname))fail("SEO_CRAWL_ROBOTS_BLOCKED");
    const r=await hop(url,{policy,delay:rep.delay_ms});
    if([301,302,303,307,308].includes(r.status)){
     const next=allowedUrl(r.headers.location,hosts,url,policy);if(!next)fail("SEO_CRAWL_OUTSIDE_SCOPE");redirects.push({from:url,to:next,status:r.status});url=next;continue;
    }
    return {...r,url,redirects};
   }
   fail("SEO_CRAWL_REDIRECT_LIMIT");
  }
  function enqueue(url){if(url&&!queued.has(url)&&queue.length<600){queued.add(url);queue.push(url);}}
  const initial=await fetchRobots(origin);
  if(initial.allow("/")){
   // One sitemap and at most one nested sitemap; only same approved host and robots-permitted URLs.
   const candidates=[...initial.sitemaps,origin+"/sitemap.xml"].map(x=>allowedUrl(x,hosts,origin+"/",true)).filter(Boolean);
   const maps=[...new Set(candidates)].slice(0,1);
   for(let i=0;i<maps.length&&i<2;i++){
    try{
     const r=await get(maps[i],true),parsed=r.status===200?sitemapLinks(r.body,r.url,hosts):{valid:false,urls:[]};
     sitemaps.push({url:r.url,status:r.status,valid:parsed.valid,discovered:parsed.urls.length});
     if(parsed.index){if(parsed.urls[0]&&maps.length<2&&!maps.includes(parsed.urls[0]))maps.push(parsed.urls[0]);}else for(const u of parsed.urls)enqueue(u);
    }catch(e){sitemaps.push({url:maps[i],status:null,valid:false,error:e.seoCode||"SEO_CRAWL_SITEMAP_ERROR"});}
   }
  }
  while(queue.length&&attempted<limit&&!halt){
   if(clock()>=deadline||requests>=40){truncated=true;break;}
   const url=queue.shift();if(visited.has(url))continue;visited.add(url);attempted++;
   try{
    const r=await get(url),type=String(r.headers["content-type"]||"").toLowerCase();
    const row={requested_url:url,url:r.url,status:r.status,redirects:r.redirects,bytes:r.bytes,ttfb_ms:r.ttfb_ms,elapsed_ms:r.elapsed_ms,html:false};
    if(r.status===200&&/(?:text\/html|application\/xhtml\+xml)/.test(type)){
     if(r.url!==url&&pages.some(p=>p.url===r.url&&p.html)){pages.push({...row,duplicate_final:true});continue;}
     const info=await analyzeHtml(r.body,r.url,r.headers,hosts,keywords);Object.assign(row,info,{html:true});visited.add(r.url);
     if(!info.nofollow){for(const link of info.internal_links)enqueue(link);}
    }
    pages.push(row);
    if([401,403,429,503].includes(r.status)){halt=true;errors.push("SEO_CRAWL_SITE_RESTRICTED_"+r.status);}
   }catch(e){
    const error=e.seoCode||"SEO_CRAWL_ERROR";pages.push({requested_url:url,url,status:null,html:false,error});
    if(["SEO_CRAWL_PRIVATE_ADDRESS","SEO_CRAWL_DNS_MISMATCH","SEO_CRAWL_BUDGET"].includes(error)){halt=true;errors.push(error);}
    if(error==="SEO_CRAWL_ROBOTS_BLOCKED"&&url===origin+"/"){halt=true;errors.push(error);}
   }
  }
  const summary=summarize(pages,attempted,keywords,language);
  return {origin,language,limit,observed_at:new Date().toISOString(),status:summary.html_pages?((queue.some(u=>!visited.has(u))||truncated||halt||summary.crawl_errors||summary.http_errors||summary.html_pages<attempted)?"PARTIAL":"COMPLETE_SAMPLE"):"NO_HTML",requests,remaining_candidates:queue.filter(u=>!visited.has(u)).length,truncated:truncated||queue.some(u=>!visited.has(u)),robots:[...robots].map(([origin,r])=>({origin,status:r.status,delay_ms:r.delay_ms,home_allowed:r.allow("/")})),sitemaps,errors,summary,pages};
 };
}
module.exports={createCrawler,requestPublic,resolvePublic,publicIP,siteOrigin,allowedHosts,allowedUrl,parseRobots,ruleMatches,analyzeHtml,sitemapLinks,summarize,USER_AGENT};
