"use strict";

const assert=require("node:assert/strict");
const test=require("node:test");
const fs=require("node:fs");
const path=require("node:path");
const os=require("node:os");
const {spawn,spawnSync}=require("node:child_process");
const bcrypt=require("bcryptjs");
const jwt=require("jsonwebtoken");
const Database=require("better-sqlite3");
const root=path.resolve(__dirname,"..");
const temp=fs.mkdtempSync(path.join(os.tmpdir(),"kh-seo-center-"));
const env={...process.env,DB_PATH:path.join(temp,"test.sqlite"),BACKUP_DIR:path.join(temp,"backups"),UPLOAD_DIR:path.join(temp,"uploads"),
  JWT_SECRET:"local-seo-test-secret-abcdefghijklmnopqrstuvwxyz",NODE_ENV:"test",WEBSITE_BASE_URL:"https://website.example.test",
  APP_BASE_URL:"https://erp.example.test",STRIPE_SECRET_KEY:"",STRIPE_WEBHOOK_SECRET:"",RESEND_API_KEY:"",EMAIL_FROM:"",SEO_SCHEDULER_ENABLED:"false",SEO_CRUX_ENABLED:"false",SEO_CRUX_API_KEY:"",SEO_PSI_ENABLED:"false",SEO_PSI_API_KEY:"",VAPID_PUBLIC_KEY:"",VAPID_PRIVATE_KEY:"",
  GOOGLE_CLIENT_ID:"",GOOGLE_CLIENT_SECRET:"",SYSTEM_INTEGRATION_ENCRYPTION_KEY:"local-fixture-encryption-key-1234567890"};
for(const [key,value] of Object.entries(env))process.env[key]=String(value);
let server,db,origin;
const token=id=>jwt.sign({id,session_version:0},env.JWT_SECRET,{expiresIn:"10m"});
const admin=token("SEO-ADMIN"),worker=token("SEO-WORKER"),manager=token("SEO-MANAGER"),superadmin=token("SEO-SUPER");

async function request(url,{auth=admin,method="GET",body}={}){
  const res=await fetch(origin+url,{method,headers:{...(auth?{Authorization:"Bearer "+auth}:{}),...(body?{"Content-Type":"application/json"}:{})},...(body?{body:JSON.stringify(body)}:{})});
  const data=await res.json();
  return {status:res.status,data,headers:res.headers};
}
test.before(async()=>{
  const init=spawnSync(process.execPath,[path.join(root,"server","init-db.js")],{cwd:root,env,encoding:"utf8"});
  assert.equal(init.status,0,init.stdout+"\n"+init.stderr);
  const seed=new Database(env.DB_PATH);
  const insert=seed.prepare("INSERT INTO users(id,name,email,contact_email,password_hash,role,status,hidden_user,is_superadmin,session_version,calendar_color) VALUES(?,?,?,?,?,?,'Active',?,?,0,'#1f5eff')");
  for(const [id,role,superflag] of [["SEO-ADMIN","ADMIN",0],["SEO-WORKER","WORKER",0],["SEO-MANAGER","MANAGER",0],["SEO-SUPER","ADMIN",1]]){
    insert.run(id,id,id.toLowerCase()+"@example.test",id.toLowerCase()+"@example.test",bcrypt.hashSync("LocalSeoFixture!",4),role,superflag,superflag);
  }
  seed.close();
  const app=require("../server/index.js");db=app.db;server=app.app.listen(0,"127.0.0.1");
  await new Promise(resolve=>server.once("listening",resolve));
  origin="http://127.0.0.1:"+server.address().port;
});
test.after(async()=>{
  if(server)await new Promise(resolve=>server.close(resolve));
  await require("../server/index.js").stopBackgroundTasks();
  db?.close();
  fs.rmSync(temp,{recursive:true,force:true,maxRetries:5,retryDelay:200});
});

test("SEO Center is protected by real authentication and administrator authorization",async()=>{
  for(const url of ["/api/seo/overview","/api/seo/settings"]){
    assert.equal((await request(url,{auth:null})).status,401);
    assert.equal((await request(url,{auth:worker})).status,403);
    assert.equal((await request(url,{auth:manager})).status,403);
    assert.equal((await request(url,{auth:superadmin})).status,200);
    const ok=await request(url);assert.equal(ok.status,200);assert.equal(ok.headers.get("cache-control"),"no-store");
  }
  const get=await request("/api/seo/settings");
  const body={scope:"global",revision:get.data.revision,en:["unauthorized"],hu:[],enabled:true};
  assert.equal((await request("/api/seo/settings",{auth:worker,method:"PATCH",body})).status,403);
  assert.equal((await request("/api/seo/settings",{auth:null,method:"PATCH",body})).status,401);
});
test("overview exposes actual configuration counts and null for unmeasured statistics",async()=>{
  const {status,data}=await request("/api/seo/overview");assert.equal(status,200);
  assert.equal(data.counts.static_page_pairs,12);
  assert.equal(data.integrations.length,4);
  assert.equal(data.measurements.clicks,null);assert.equal(data.measurements.indexed_urls,null);
  assert.equal(data.measurements.status,"NOT_MEASURED");
  for(const row of data.integrations){assert.equal(Object.hasOwn(row,"config"),false);assert.equal(Object.hasOwn(row,"encrypted_secret"),false);}
});
test("scoped settings save preserves other pages, deduplicates, validates, detects stale revisions and updates public API",async()=>{
  const initial=(await request("/api/seo/settings")).data;
  assert.equal(initial.pages.length,12);assert.equal(initial.pages.find(p=>p.key==="our").keyword_key,"story");
  const global={scope:"global",revision:initial.revision,enabled:true,en:["Piano tuning NYC","piano tuning nyc","Steinway restoration"],hu:["Zongorahangolás"]};
  const save=await request("/api/seo/settings",{method:"PATCH",body:global});
  assert.equal(save.status,200);assert.deepEqual(save.data.global_keywords_en,["Piano tuning NYC","Steinway restoration"]);assert.notEqual(save.data.revision,initial.revision);
  assert.equal((await request("/api/seo/settings",{method:"PATCH",body:global})).status,409);
  const bad={scope:"page",revision:save.data.revision,page_key:"our",en:Array(41).fill("a"),hu:[]};
  assert.equal((await request("/api/seo/settings",{method:"PATCH",body:bad})).status,400);
  const page=await request("/api/seo/settings",{method:"PATCH",body:{scope:"page",revision:save.data.revision,page_key:"our",en:["Private piano atelier"],hu:["Zongoraműhely"]}});
  assert.equal(page.status,200);assert.deepEqual(page.data.page_keywords_en.story,["Private piano atelier"]);
  assert.deepEqual(page.data.global_keywords_en,save.data.global_keywords_en);
  const pub=(await request("/api/public/website-seo",{auth:null})).data;
  assert.deepEqual(pub.page_keywords_en.story,["Private piano atelier"]);assert.deepEqual(pub.global_keywords_hu,["Zongorahangolás"]);
  assert.equal(Object.hasOwn(pub,"revision"),false);assert.equal(Object.hasOwn(pub,"updated_by"),false);
  assert.ok(db.prepare("SELECT COUNT(*) n FROM audit_log WHERE module='marketing_seo' AND action='UPDATE'").get().n>=2);
  assert.equal((await request("/api/seo/settings",{method:"PATCH",body:{scope:"page",revision:page.data.revision,page_key:"unknown",en:[],hu:[]}})).status,404);
});
test("SEO asset delivery and PWA shell include the same versioned module",async()=>{
  for(const asset of ["/seo-center.js","/seo-center.css","/seo-pages.js","/seo-measurements.js","/seo-research.js","/seo-competitors.js","/seo-audit.js","/seo-runtime.js","/seo-reporting.js"]){
    const res=await fetch(origin+asset);assert.equal(res.status,200);assert.match(res.headers.get("cache-control"),/no-cache/);await res.text();
  }
  const html=await(await fetch(origin+"/")).text(),sw=await(await fetch(origin+"/service-worker.js")).text();
  assert.match(html,/data-nav="seo"/);assert.match(html,/src="\/seo-center\.js"/);assert.match(html,/href="\/seo-center\.css"/);
  assert.match(sw,/"\/seo-center\.js","\/seo-center\.css"/);
});

const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function waitFor(fn,label,ms=12000){
  const start=Date.now();let error;
  while(Date.now()-start<ms){try{const result=await fn();if(result)return result;}catch(e){error=e;}await sleep(100);}
  throw Error("Timeout: "+label+(error?" ("+error.message+")":""));
}
function chromePath(){
  return [process.env.CHROME_PATH,path.join(process.env.ProgramFiles||"C:/Program Files","Google/Chrome/Application/chrome.exe"),path.join(process.env.LOCALAPPDATA||"C:/","Google/Chrome/Application/chrome.exe"),"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome","/usr/bin/google-chrome","/usr/bin/chromium","/usr/bin/chromium-browser"].find(x=>x&&fs.existsSync(x));
}
async function browserRun(fn){
  const chrome=chromePath();assert.ok(chrome,"Chrome is required for SEO browser verification");
  const dir=fs.mkdtempSync(path.join(temp,"chrome-profile-"));
  const child=spawn(chrome,["--headless=new","--disable-gpu","--no-first-run","--no-default-browser-check","--disable-background-networking","--disable-sync","--disable-component-update","--remote-debugging-port=0","--user-data-dir="+dir,"about:blank"],{stdio:"ignore",windowsHide:true});
  let ws;
  try{
    const port=await waitFor(()=>{const file=path.join(dir,"DevToolsActivePort");return fs.existsSync(file)&&fs.readFileSync(file,"utf8").split(/\r?\n/)[0];},"Chrome DevTools port");
    const page=await waitFor(async()=>{const tabs=await(await fetch("http://127.0.0.1:"+port+"/json/list")).json();return tabs.find(t=>t.type==="page");},"Chrome page");
    ws=new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve,reject)=>{ws.addEventListener("open",resolve,{once:true});ws.addEventListener("error",reject,{once:true});});
    let id=0;const pending=new Map(),errors=[];
    ws.addEventListener("message",ev=>{const message=JSON.parse(ev.data);if(message.id){const entry=pending.get(message.id);if(!entry)return;pending.delete(message.id);clearTimeout(entry.timer);message.error?entry.reject(Error(message.error.message)):entry.resolve(message.result);}else if(message.method==="Runtime.exceptionThrown")errors.push(message.params.exceptionDetails.text+" "+(message.params.exceptionDetails.exception?.description||""));});
    const send=(method,params={})=>new Promise((resolve,reject)=>{const key=++id;const timer=setTimeout(()=>{pending.delete(key);reject(Error("CDP timeout "+method));},12000);pending.set(key,{resolve,reject,timer});ws.send(JSON.stringify({id:key,method,params}));});
    const evaluate=async expression=>{const r=await send("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value;};
    const wait=(expression,label)=>waitFor(()=>evaluate(expression),label);
    await send("Runtime.enable");await send("Page.enable");
    await fn({send,evaluate,wait,errors});
    await send("Browser.close").catch(()=>{});
  }finally{ws?.close();if(child.exitCode===null)await Promise.race([new Promise(resolve=>child.once("exit",resolve)),sleep(2000)]);if(child.exitCode===null)child.kill();await sleep(200);}
}

test("actual Chrome ERP: desktop/mobile navigation, bilingual theme, saved form, and unauthorized deep link",{timeout:60000},async()=>{
  await browserRun(async({send,evaluate,wait,errors})=>{
    const seed="if(location.origin==="+JSON.stringify(origin)+"){sessionStorage.setItem('kh_token',"+JSON.stringify(admin)+");localStorage.setItem('kh_language','en');}";
    const added=await send("Page.addScriptToEvaluateOnNewDocument",{source:seed});
    await send("Emulation.setDeviceMetricsOverride",{width:1440,height:900,deviceScaleFactor:1,mobile:false});
    await send("Page.navigate",{url:origin+"/#seo"});
    await wait("!!document.querySelector('.seo-metric')","admin overview");
    assert.equal(await evaluate("document.querySelectorAll('[data-seo-tab]').length"),12);
    assert.equal(await evaluate("document.querySelector('[data-seo-admin-nav]').classList.contains('hidden')"),false);
    assert.ok(await evaluate("document.querySelector('#seoContent').innerText.includes('Not measured')"));
    await evaluate("document.querySelector('[data-seo-tab=keywords]').click()");
    await wait("!!document.querySelector('#seoSettingsForm')","keyword form");
    await evaluate("(()=>{const e=document.querySelector('[name=en]');e.value='Browser verified piano phrase';e.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('#seoSave').click();return true})()");
    await wait("!!document.querySelector('#seoSave')&&document.querySelector('#seoSave').disabled&&!seoCenterState.saving&&document.querySelector('[name=en]').value==='Browser verified piano phrase'","save and reload");
    assert.deepEqual((await request("/api/seo/settings")).data.global_keywords_en,["Browser verified piano phrase"]);
    await evaluate("document.querySelector('[data-seo-tab=pages]').click()");
    await wait("!!document.querySelector('#seoPageSelect')","page editor");
    await evaluate("(()=>{const e=document.querySelector('#seoPageSelect');e.value='our';e.dispatchEvent(new Event('change',{bubbles:true}));return true})()");
    await wait("document.querySelector('[name=en]')?.value==='Private piano atelier'","old story key restored");
    await evaluate("setLanguage('hu',{save:false})");
    await wait("document.querySelector('#seoContent')?.innerText.includes('Oldalspecifikus kulcsszavak')","Hungarian localization");
    await evaluate("v6ApplyTheme('light',{save:false})");
    assert.equal(await evaluate("document.documentElement.dataset.theme"),"light");
    for(const [width,height] of [[1440,900],[1024,768],[768,1024],[390,844],[320,720]]){
      await send("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:false});await sleep(100);
      assert.ok(await evaluate("(()=>{const e=document.querySelector('.seo-layout');return e&&e.getBoundingClientRect().width>0&&e.scrollWidth<=e.clientWidth+2})()"),"SEO layout overflow at "+width);
    }
    await send("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:1,mobile:false});
    await evaluate("document.querySelector('#mobileMoreButton').click()");
    await wait("!!document.querySelector('#mobileMoreGrid [data-nav=seo]')","mobile more SEO");
    await evaluate("document.querySelector('#mobileMoreGrid [data-nav=seo]').click()");
    assert.equal(await evaluate("state.view"),"seo");
    const evidence=process.env.SEO_BROWSER_EVIDENCE;
    if(evidence){fs.mkdirSync(evidence,{recursive:true});const snap=await send("Page.captureScreenshot",{format:"png"});fs.writeFileSync(path.join(evidence,"seo-mobile.png"),Buffer.from(snap.data,"base64"));await send("Emulation.setDeviceMetricsOverride",{width:1440,height:900,deviceScaleFactor:1,mobile:false});await evaluate("document.querySelector('[data-seo-tab=overview]').click()");await wait("!!document.querySelector('.seo-metric')","desktop screenshot");const desktop=await send("Page.captureScreenshot",{format:"png"});fs.writeFileSync(path.join(evidence,"seo-desktop.png"),Buffer.from(desktop.data,"base64"));}
    await send("Page.removeScriptToEvaluateOnNewDocument",{identifier:added.identifier});
    await send("Page.addScriptToEvaluateOnNewDocument",{source:"if(location.origin==="+JSON.stringify(origin)+"){sessionStorage.setItem('kh_token',"+JSON.stringify(worker)+");}"});
    await send("Page.navigate",{url:origin+"/?view=seo#seo"});
    await wait("state.user?.id==='SEO-WORKER'&&document.querySelector('#workspace').innerText.includes('Access denied')||state.user?.id==='SEO-WORKER'&&document.querySelector('#workspace').innerText.includes('Hozzáférés megtagadva')","worker deep link denial");
    assert.equal(await evaluate("document.querySelector('[data-seo-admin-nav]').classList.contains('hidden')"),true);
    assert.equal(await evaluate("!!document.querySelector('#seoSettingsForm')"),false);
    assert.deepEqual(errors,[]);
  });
});


test("rich keyword catalogue keeps legacy data, enforces identity and publishes deduplicated scoped targets",async()=>{
  for(const auth of [null,worker,manager]){
    const denied=await request("/api/seo/keywords",{auth});
    assert.equal(denied.status,auth?403:401);
    assert.equal((await request("/api/seo/keywords",{auth,method:"POST",body:{phrase:"Denied",language:"en",assignments:[]}})).status,auth?403:401);
  }
  const legacy=await request("/api/seo/keywords?status=ALL&q=Browser%20verified");
  assert.equal(legacy.data.items.length,1);assert.equal(legacy.data.items[0].source,"LEGACY");
  assert.deepEqual(legacy.data.items[0].assignments,["@global"]);
  const body={phrase:"Concert restoration NYC",language:"en",country:"US",region:"New York",category:"Restoration",intent:"COMMERCIAL",priority:"HIGH",business_relevance:80,assignments:["@global","our"]};
  const created=await request("/api/seo/keywords",{method:"POST",body});
  assert.equal(created.status,201,JSON.stringify(created.data));
  const row=created.data;assert.equal(row.metrics.search_volume,null);
  assert.equal(row.computed_priority.coverage,45);assert.equal(row.computed_priority.status,"PARTIAL");
  assert.equal(row.computed_priority.score,80);
  const duplicate=await request("/api/seo/keywords",{method:"POST",body:{...body,phrase:"  CONCERT   restoration NYC  ",region:"NEW YORK"}});
  assert.equal(duplicate.status,409);
  const other=await request("/api/seo/keywords",{method:"POST",body:{...body,country:"GB",region:"London"}});
  assert.equal(other.status,201);
  const publicConfig=async()=>(await request("/api/public/website-seo",{auth:null})).data;
  assert.equal((await publicConfig()).global_keywords_en.filter(x=>x===body.phrase).length,1);
  assert.equal((await publicConfig()).page_keywords_en.story.filter(x=>x===body.phrase).length,1);
  const filtered=await request("/api/seo/keywords?language=en&country=US&region=New%20York&category=Restoration&priority=HIGH&intent=COMMERCIAL&page=our&q=concert");
  assert.equal(filtered.data.total,1);assert.equal(filtered.data.items[0].id,row.id);
  const archive=await request("/api/seo/keywords/"+row.id,{method:"DELETE",body:{revision:row.revision}});
  assert.equal(archive.status,200);assert.equal(archive.data.status,"ARCHIVED");
  assert.ok((await publicConfig()).global_keywords_en.includes(body.phrase));
  const archive2=await request("/api/seo/keywords/"+other.data.id,{method:"DELETE",body:{revision:other.data.revision}});
  assert.equal(archive2.status,200);assert.ok(!(await publicConfig()).global_keywords_en.includes(body.phrase));
  assert.equal((await request("/api/seo/keywords/"+row.id,{method:"PUT",body:{...body,revision:row.revision}})).status,409);
  const revived=await request("/api/seo/keywords/"+row.id,{method:"PUT",body:{...body,revision:archive.data.revision}});
  assert.equal(revived.status,200);assert.ok((await publicConfig()).page_keywords_en.story.includes(body.phrase));
  db.prepare("INSERT INTO seo_keyword_metrics(id,keyword_id,source,observed_at,search_volume,ads_competition_index,average_position,impressions,clicks,ctr,trend_percent) VALUES(?,?,?,?,?,?,?,?,?,?,?)").run("test-metric",row.id,"TEST_FIXTURE","2026-11-30T00:00:00Z",1000,45,12,100,10,.1,20);
  const measured=(await request("/api/seo/keywords?country=US&q=concert%20restoration")).data.items[0];
  assert.equal(measured.metrics.search_volume,1000);assert.equal(measured.metric_sources.search_volume.source,"TEST_FIXTURE");assert.equal(measured.computed_priority.coverage,100);
  const sorted=(await request("/api/seo/keywords?status=ALL&sort=computed")).data.items;assert.equal(sorted[0].id,row.id);assert.equal(sorted[0].computed_priority.status,"COMPLETE");
  const hist=await request("/api/seo/keywords/"+row.id+"/history");assert.equal(hist.data.items.length,1);
  assert.equal((await request("/api/seo/keywords/"+row.id,{method:"PUT",body:{...body,phrase:"Different phrase",revision:measured.revision}})).status,409);
  const settings=(await request("/api/seo/settings")).data;
  const legacySave=await request("/api/seo/settings",{method:"PATCH",body:{scope:"global",revision:settings.revision,en:[...settings.global_keywords_en,"Legacy added phrase"],hu:settings.global_keywords_hu,enabled:true}});
  assert.equal(legacySave.status,200);
  const preserved=(await request("/api/seo/keywords?country=US&q=concert%20restoration")).data.items[0];
  assert.equal(preserved.id,row.id);assert.equal(preserved.category,"Restoration");assert.equal(preserved.metrics.search_volume,1000);
  assert.equal((await request("/api/seo/keywords/"+row.id,{method:"PUT",body:{...body,revision:measured.revision}})).status,409);
  const oldApi=(await request("/api/marketing/seo")).data;
  const put=await request("/api/marketing/seo",{method:"PUT",body:{...oldApi,global_keywords_en:[...oldApi.global_keywords_en,"Legacy API phrase"]}});
  assert.equal(put.status,200);
  const imported=(await request("/api/seo/keywords?q=Legacy%20API%20phrase")).data.items[0];
  assert.equal(imported.source,"LEGACY");assert.equal(imported.country,"");
});

test("CSV preview, transactional import, formula-safe export, bulk conflicts and rollback",async()=>{
  const csv='phrase;language;country;region;category;intent;priority;business_relevance;status;assignments\r\n"CSV, phrase";en;US;New York;Campaign;COMMERCIAL;HIGH;90;ACTIVE;contact\r\n"CSV, phrase";en;US;NEW YORK;Campaign;COMMERCIAL;HIGH;90;ACTIVE;contact\r\n"=FORMULA()";hu;;;;UNKNOWN;NORMAL;;ACTIVE;\r\n';
  const before=(await request("/api/seo/keywords?status=ALL")).data;
  const pre=await request("/api/seo/keywords/import",{method:"POST",body:{csv,preview:true}});
  assert.equal(pre.status,200,JSON.stringify(pre.data));assert.deepEqual([pre.data.total,pre.data.accepted,pre.data.duplicates],[3,2,1]);
  assert.equal((await request("/api/seo/keywords?status=ALL")).data.total,before.total);
  assert.equal((await request("/api/seo/keywords/import",{method:"POST",body:{csv,revision:"stale"}})).status,409);
  const imp=await request("/api/seo/keywords/import",{method:"POST",body:{csv,revision:pre.data.revision}});
  assert.equal(imp.status,200);assert.equal(imp.data.imported,2);
  assert.equal((await request("/api/seo/keywords/import",{method:"POST",body:{csv:'phrase,language\n"Unclosed,en',preview:true}})).status,400);
  const invalid=await request("/api/seo/keywords/import",{method:"POST",body:{csv:"phrase,language\nvalid,en\ninvalid,de",preview:true}});
  assert.equal(invalid.status,400);assert.equal(invalid.data.details.row,3);
  assert.equal((await request("/api/seo/keywords?q=valid")).data.total,0);
  const exportRes=await fetch(origin+"/api/seo/keywords/export",{headers:{Authorization:"Bearer "+admin}});
  assert.equal(exportRes.status,200);assert.match(exportRes.headers.get("content-disposition"),/klavierhaus-keywords.csv/);
  const csvOut=await exportRes.text();assert.match(csvOut,/"'=FORMULA\(\)"/);
  const parsed=require("../server/seo-keywords").parseCsv(csvOut);
  assert.ok(parsed.some(item=>item.phrase==="=FORMULA()"));
  const catalog=await request("/api/seo/keywords?status=ALL&q=CSV%2C%20phrase");
  assert.equal(catalog.data.total,1);
  const row=catalog.data.items[0];
  const bulk={ids:[row.id],revision:catalog.data.revision,changes:{priority:"CRITICAL",add_assignment:"privacy"}};
  const bad=await request("/api/seo/keywords/bulk",{method:"POST",body:{...bulk,ids:[row.id,"unknown-id"]}});
  assert.equal(bad.status,404);
  assert.equal((await request("/api/seo/keywords?q=CSV%2C%20phrase")).data.items[0].priority,"HIGH");
  const good=await request("/api/seo/keywords/bulk",{method:"POST",body:bulk});
  assert.equal(good.status,200);assert.equal(good.data.items[0].priority,"CRITICAL");
  assert.ok(good.data.items[0].assignments.includes("privacy"));
  assert.equal((await request("/api/seo/keywords/bulk",{method:"POST",body:bulk})).status,409);
  const current=(await request("/api/seo/settings")).data;
  const forty=Array.from({length:40},(_,i)=>"Capacity "+i);
  const cap=await request("/api/seo/settings",{method:"PATCH",body:{scope:"page",page_key:"home",revision:current.revision,en:forty,hu:[]}});
  assert.equal(cap.status,200);
  const exceed=await request("/api/seo/keywords",{method:"POST",body:{phrase:"Capacity 41",language:"en",assignments:["home"]}});
  assert.equal(exceed.status,409);assert.equal(exceed.data.error,"SEO_ASSIGNMENT_LIMIT");
  assert.equal((await request("/api/seo/keywords?q=Capacity%2041")).data.total,0);
  assert.equal((await request("/api/public/website-seo",{auth:null})).data.page_keywords_en.home.length,40);
});

test("website backup restores normalized keyword records, assignments and metrics",async()=>{
  const {buildSnapshot,restoreSnapshot}=require("../server/website-backup-reset");
  const snapshot=buildSnapshot(db,{scope:"all"});
  const before=(await request("/api/seo/keywords?status=ALL&q=concert%20restoration")).data.items;
  assert.ok(snapshot.tables.seo_keywords.length>0);
  const row=before.find(item=>item.country==="US");
  const updated=await request("/api/seo/keywords/"+row.id,{method:"PUT",body:{...row,category:"Temporary category",revision:row.revision}});
  assert.equal(updated.status,200);
  restoreSnapshot(db,snapshot);
  const restored=(await request("/api/seo/keywords?country=US&q=concert%20restoration")).data.items[0];
  assert.equal(restored.category,row.category);assert.equal(restored.metrics.search_volume,1000);
  assert.equal(db.pragma("integrity_check",{simple:true}),"ok");
  assert.deepEqual(db.pragma("foreign_key_check"),[]);
});

test("verified SQLite pre-migration backup retains exact legacy settings",async()=>{
  const legacyDir=path.join(temp,"legacy-migration");fs.mkdirSync(legacyDir,{recursive:true});
  const oldDb=path.join(legacyDir,"old.sqlite"),backupDir=path.join(legacyDir,"backups");
  const migrationEnv={...env,DB_PATH:oldDb,BACKUP_DIR:backupDir,UPLOAD_DIR:path.join(legacyDir,"uploads")};
  const runInit=()=>spawnSync(process.execPath,[path.join(root,"server","init-db.js")],{cwd:root,env:migrationEnv,encoding:"utf8"});
  const init=runInit();assert.equal(init.status,0,init.stdout+"\n"+init.stderr);
  const old=new Database(oldDb);
  old.exec("DROP TABLE seo_keyword_research_links; DROP TABLE seo_keyword_research_runs; DROP TABLE seo_keyword_geo_targets; DROP TABLE seo_keyword_metrics; DROP TABLE seo_page_keywords; DROP TABLE seo_keywords; DROP TABLE seo_keyword_state;");
  const original=JSON.stringify({enabled:true,global_keywords_en:["Original Legacy Keyword"],global_keywords_hu:["Eredeti kulcsszó"],page_keywords_en:{story:["Historical page keyword"]},page_keywords_hu:{}});
  old.prepare("INSERT INTO app_settings(setting_key,setting_value,updated_by) VALUES(?,?,?) ON CONFLICT(setting_key) DO UPDATE SET setting_value=excluded.setting_value").run("website_seo_settings",original,"legacy");
  old.close();
  const migrate=runInit();assert.equal(migrate.status,0,migrate.stdout+"\n"+migrate.stderr);
  const names=fs.readdirSync(backupDir).filter(x=>x.startsWith("seo-keywords-pre-migration-"));
  assert.equal(names.length,1);
  const backup=new Database(path.join(backupDir,names[0]),{readonly:true});
  assert.equal(backup.pragma("integrity_check",{simple:true}),"ok");
  assert.equal(backup.prepare("SELECT setting_value FROM app_settings WHERE setting_key='website_seo_settings'").get().setting_value,original);
  backup.close();
  const migrated=new Database(oldDb);assert.equal(migrated.prepare("SELECT setting_value FROM app_settings WHERE setting_key='website_seo_settings'").get().setting_value,original);
  assert.equal(migrated.prepare("SELECT COUNT(*) n FROM seo_keywords").get().n,0);
  // Registering the actual routes performs the idempotent data migration.
  const express=require("express"),app=express();app.use(express.json());
  const {registerWebsitePlatformRoutes}=require("../server/website-platform");
  const auth=(req,_res,next)=>{req.user={id:"test",name:"test",role:"ADMIN"};next();};
  const opts={app,db:migrated,auth,permit:()=>auth,requireSuperadmin:auth,audit:()=>{},websiteImageUpload:{single:()=>auth},websiteImageDir:legacyDir,env:migrationEnv};
  registerWebsitePlatformRoutes(opts);
  assert.equal(migrated.prepare("SELECT COUNT(*) n FROM seo_keywords").get().n,3);
  const ids=migrated.prepare("SELECT id FROM seo_keywords ORDER BY id").all();
  registerWebsitePlatformRoutes({...opts,app:express()});
  assert.deepEqual(migrated.prepare("SELECT id FROM seo_keywords ORDER BY id").all(),ids);
  assert.equal(migrated.prepare("SELECT setting_value FROM app_settings WHERE setting_key='website_seo_settings'").get().setting_value,original);
  migrated.close();
});

test("actual Chrome keyword catalog edit, filter, bulk archive and responsive table",{timeout:60000},async()=>{
  await browserRun(async({send,evaluate,wait,errors})=>{
    await send("Page.addScriptToEvaluateOnNewDocument",{source:"if(location.origin==="+JSON.stringify(origin)+"){sessionStorage.setItem('kh_token',"+JSON.stringify(admin)+");localStorage.setItem('kh_language','en');}"});
    await send("Emulation.setDeviceMetricsOverride",{width:1440,height:900,deviceScaleFactor:1,mobile:false});
    await send("Page.navigate",{url:origin+"/#seo"});await wait("!!document.querySelector('.seo-metric')","overview");
    await evaluate("document.querySelector('[data-seo-tab=keywords]').click()");
    await wait("!!document.querySelector('.seo-kw-table')","keyword catalogue");
    await evaluate("document.querySelector('#seoKwAdd').click()");
    await wait("!!document.querySelector('.seo-kw-dialog[open]')","create dialog");
    await evaluate("(()=>{const f=document.querySelector('.seo-kw-dialog form');f.elements.phrase.value='Chrome catalog test';f.elements.category.value='Browser';f.elements.business_relevance.value='77';f.querySelector('[name=assignments][value=contact]').checked=true;f.querySelector('[data-kw-submit]').click();return true})()");
    await wait("!document.querySelector('.seo-kw-dialog[open]')&&!!document.querySelector('.seo-kw-table')","created record");
    await evaluate("(()=>{const f=document.querySelector('#seoKwFilters');f.elements.q.value='Chrome catalog test';f.requestSubmit();return true})()");
    await wait("document.querySelector('#seoKwTable')?.innerText.includes('Chrome catalog test')","filtered row");
    assert.equal(await evaluate("document.querySelectorAll('.seo-kw-table tbody tr').length"),1);
    await evaluate("document.querySelector('[data-kw-edit]').click()");
    await wait("!!document.querySelector('.seo-kw-dialog[open]')","edit dialog");
    await evaluate("(()=>{const f=document.querySelector('.seo-kw-dialog form');f.elements.priority.value='CRITICAL';f.querySelector('[data-kw-submit]').click();return true})()");
    await wait("!document.querySelector('.seo-kw-dialog[open]')&&!!document.querySelector('.seo-kw-table')","updated record");
    await evaluate("(()=>{const f=document.querySelector('#seoKwFilters');f.elements.q.value='Chrome catalog test';f.requestSubmit();return true})()");
    await wait("document.querySelector('#seoKwTable')?.innerText.includes('Chrome catalog test')","updated filter");
    await evaluate("document.querySelector('.seo-kw-select').click();document.querySelector('#seoKwBulk').click()");
    await wait("!!document.querySelector('.seo-kw-dialog[open]')","bulk dialog");
    await evaluate("(()=>{const f=document.querySelector('.seo-kw-dialog form');f.elements.status.value='ARCHIVED';f.querySelector('[data-kw-submit]').click();return true})()");
    await wait("!document.querySelector('.seo-kw-dialog[open]')&&!!document.querySelector('.seo-kw-table')","archived record");
    const result=(await request("/api/seo/keywords?q=Chrome%20catalog%20test&status=ARCHIVED")).data.items[0];
    assert.equal(result.priority,"CRITICAL");assert.equal(result.category,"Browser");assert.equal(result.business_relevance,77);
    const evidence=process.env.SEO_BROWSER_EVIDENCE;
    for(const [width,height] of [[1440,900],[1024,768],[768,1024],[390,844],[320,720]]){
      await send("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:false});await sleep(100);
      const sizes=await evaluate("(()=>{const e=document.querySelector('.seo-layout');const w=document.querySelector('.seo-kw-table-wrap');return e&&w?{layout:e.clientWidth,scroll:e.scrollWidth,table:w.clientWidth,tableScroll:w.scrollWidth}:null})()");assert.ok(sizes&&sizes.scroll<=sizes.layout+2&&sizes.tableScroll>=sizes.table,"layout overflow "+width+" "+JSON.stringify(sizes));
      if(evidence&&(width===1440||width===390)){await evaluate("document.querySelector('#seoKeywordCatalog').scrollIntoView()");const snap=await send("Page.captureScreenshot",{format:"png"});fs.writeFileSync(path.join(evidence,"keyword-catalog-"+width+".png"),Buffer.from(snap.data,"base64"));}
    }
    assert.deepEqual(errors,[]);
  });
});


const seoPageFields=(data,changes={})=>{
  const fields={...structuredClone(data.fields)};
  for(const key of ["og_title","og_description","og_image","og_image_alt","twitter_title","twitter_description","twitter_image","twitter_image_alt"])fields[key]=data.metadata[key]||"";
  return {...fields,...changes};
};
const getSeoPage=async(key,lang="en")=>{const r=await request("/api/seo/pages/"+encodeURIComponent(key)+"?lang="+lang);assert.equal(r.status,200,JSON.stringify(r.data));return r.data;};
const putSeoPage=(page,changes={},target=page.canonical_target)=>request("/api/seo/pages/"+encodeURIComponent(page.entry.key),{method:"PUT",body:{language:page.language,revision:page.revision,fields:seoPageFields(page,changes),canonical_target:target}});
async function withPublicRenderer(fn){
  const app=require("../website/server/index").createApp({baseUrl:"https://klavierhaus.com",allowIndexing:true,enforceCanonicalHost:false,eventApiBaseUrl:origin});
  const local=app.listen(0,"127.0.0.1");await new Promise(resolve=>local.once("listening",resolve));
  const url="http://127.0.0.1:"+local.address().port;
  const get=async path=>{const r=await fetch(url+path,{redirect:"manual"});return {status:r.status,headers:r.headers,body:await r.text()};};
  try{await fn(get);}finally{await new Promise(resolve=>local.close(resolve));}
}
function jsonLd(html){return [...html.matchAll(/<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)].flatMap(match=>{const data=JSON.parse(match[1]);return Array.isArray(data)?data:[data];});}

test("Page SEO edits the native bilingual CMS, validates revisions and canonical targets, and flattens route history",async()=>{
  for(const auth of [null,worker,manager]){
    assert.equal((await request("/api/seo/pages",{auth})).status,auth?403:401);
    assert.equal((await request("/api/seo/pages/our",{auth})).status,auth?403:401);
  }
  const old=await getSeoPage("our"),hu=await getSeoPage("our","hu");
  const saved=await putSeoPage(old,{title:"SEO fixture studio title",description:"SEO fixture studio description",h1:"SEO fixture studio heading",image_alt:"SEO fixture hero alt",og_title:"SEO fixture share title",og_description:"SEO fixture share description",og_image:"https://example.test/share.webp",og_image_alt:"SEO fixture share alt",twitter_title:"SEO fixture twitter title"});
  assert.equal(saved.status,200,JSON.stringify(saved.data));assert.ok(saved.data.cms_version>old.cms_version);
  const native=(await request("/api/website-content/our?lang=en")).data;
  assert.equal(native.content.seo.title,"SEO fixture studio title");assert.equal(native.content.hero.title,"SEO fixture studio heading");
  assert.equal(native.content.hero.imageAlt,"SEO fixture hero alt");assert.equal((await getSeoPage("our","hu")).fields.title,hu.fields.title);
  assert.equal((await putSeoPage(old,{title:"Stale title"})).status,409);
  assert.equal((await putSeoPage(saved.data,{og_image:"javascript:alert(1)"})).status,400);
  const unchanged=await getSeoPage("our");assert.equal(unchanged.revision,saved.data.revision);
  const hist=(await request("/api/seo/pages/our/history?lang=en")).data;assert.ok(hist.items.length>=1);assert.ok(hist.cms_versions.some(v=>v.version===saved.data.cms_version));
  const route=async(en,hu)=>request("/api/website-content/our/routes",{method:"PUT",body:{en,hu}});
  assert.equal((await route("/studio-first","/hu/studio-elso")).status,200);
  assert.equal((await route("/studio-current","/hu/studio-aktualis")).status,200);
  assert.equal((await request("/api/website-content/contact/routes",{method:"PUT",body:{en:"/studio-first",hu:"/hu/kapcsolat"}})).status,400);
  const routes=(await request("/api/public/website-page-settings",{auth:null})).data;
  assert.equal(routes.redirects["/studio-first"],"/studio-current");assert.equal(routes.redirects["/our"],"/studio-current");
  await withPublicRenderer(async get=>{
    for(const path of ["/our","/studio-first"]){const r=await get(path+"?test=1");assert.equal(r.status,308);assert.equal(r.headers.get("location"),"/studio-current?test=1");}
    const page=await get("/studio-current");assert.equal(page.status,200);assert.match(page.body,/<title>SEO fixture studio title<\/title>/);assert.match(page.body,/content="SEO fixture share title"/);assert.match(page.body,/content="SEO fixture twitter title"/);assert.match(page.body,/content="https:\/\/example.test\/share.webp"/);assert.match(page.body,/>SEO fixture studio heading<\/h1>/);assert.match(page.body,/alt="SEO fixture hero alt"/);
    assert.match(page.body,/rel="canonical" href="https:\/\/klavierhaus.com\/studio-current"/);assert.match(page.body,/hreflang="hu-HU" href="https:\/\/klavierhaus.com\/hu\/studio-aktualis"/);
    assert.equal(jsonLd(page.body).find(x=>x["@type"]==="WebPage").name,"SEO fixture studio title");
  });
  const current=await getSeoPage("our");
  assert.equal((await putSeoPage(current,{},"not-a-real-page")).status,400);
  const override=await putSeoPage(current,{},"mission");assert.equal(override.status,200,JSON.stringify(override.data));
  const mission=await getSeoPage("mission");assert.equal((await putSeoPage(mission,{},"our")).status,400);
  await withPublicRenderer(async get=>{
    const page=await get("/studio-current"),hu=await get("/hu/studio-aktualis");
    assert.match(page.body,/rel="canonical" href="https:\/\/klavierhaus.com\/cultural-mission"/);
    assert.match(hu.body,/rel="canonical" href="https:\/\/klavierhaus.com\/hu\/kulturalis-kuldetes"/);
    assert.doesNotMatch(page.body,/<link rel="alternate" hreflang=/);assert.doesNotMatch(hu.body,/<link rel="alternate" hreflang=/);
    const sitemap=await get("/sitemap.xml");assert.equal(sitemap.status,200);assert.doesNotMatch(sitemap.body,/<loc>https:\/\/klavierhaus.com\/studio-current<\/loc>/);assert.match(sitemap.body,/<loc>https:\/\/klavierhaus.com\/cultural-mission<\/loc>/);
  });
  assert.equal((await putSeoPage(override.data,{},null)).status,200);
  assert.equal((await route("/our","/hu/rolunk")).status,200);
  const restored=(await request("/api/public/website-page-settings",{auth:null})).data;assert.equal(restored.redirects["/studio-first"],"/our");assert.equal(restored.redirects["/studio-current"],"/our");assert.equal(restored.redirects["/our"],undefined);
});

test("dynamic piano, brand, service and artist SEO uses stable identities, original CMS fields and real rendered metadata",async()=>{
  const pianoBody={brand:"SEO Fixture Brand",title_en:"SEO fixture piano",title_hu:"SEO teszt zongora",summary_en:"Original piano summary",summary_hu:"Eredeti leiras",image_url:"https://example.test/piano.webp",image_alt_en:"Old piano ALT",image_alt_hu:"Regi ALT",gallery:[{url:"https://example.test/gallery.webp",alt_en:"Old gallery",alt_hu:"Regi galeria"}],published:true};
  const piano=await request("/api/showroom-pianos",{method:"POST",body:pianoBody});assert.equal(piano.status,201,JSON.stringify(piano.data));
  const service=await request("/api/website-services",{method:"POST",body:{title_en:"SEO fixture service",title_hu:"SEO teszt szerviz",summary_en:"Native service summary",image_url:"https://example.test/service.webp",visible:true}});assert.equal(service.status,201,JSON.stringify(service.data));
  const artist=await request("/api/website-artists",{method:"POST",body:{name:"SEO Fixture Artist",biography_en:"Native artist biography",portrait_url:"https://example.test/artist.webp",published:true}});assert.equal(artist.status,201,JSON.stringify(artist.data));
  const keys=["piano--"+piano.data.id,"service--"+service.data.id,"artist--"+artist.data.id,"piano-brand--seo-fixture-brand"];
  const list=(await request("/api/seo/pages")).data.items;for(const key of keys)assert.ok(list.some(item=>item.key===key),key);
  for(const [index,key] of keys.entries()){
    const page=await getSeoPage(key);
    const changes={title:"Page SEO title "+index,description:"Page SEO description "+index,og_title:"Page share "+index,twitter_title:"Page tweet "+index,image_alt:"Page ALT "+index};
    if(index===0){changes.h1="Native piano H1";changes.gallery=page.fields.gallery.map(g=>({...g,alt:"SEO gallery alt"}));}
    const saved=await putSeoPage(page,changes);assert.equal(saved.status,200,JSON.stringify(saved.data));
    assert.equal(saved.data.fields.title,changes.title);
    assert.equal(saved.data.entry.routes.en,page.entry.routes.en);
    const phrase="Individual page phrase "+index;
    const created=await request("/api/seo/keywords",{method:"POST",body:{phrase,language:"en",assignments:[key]}});
    assert.equal(created.status,201,JSON.stringify(created.data));
    const pub=(await request("/api/public/website-seo",{auth:null})).data;assert.ok(pub.page_keywords_en[key].includes(phrase));
  }
  await withPublicRenderer(async get=>{
    for(const [index,key] of keys.entries()){
      const page=await getSeoPage(key);
      const html=await get(page.entry.routes.en);assert.equal(html.status,200,page.entry.routes.en);
      assert.ok(html.body.includes("<title>Page SEO title "+index+"</title>"),key);
      assert.ok(html.body.includes('content="Page SEO description '+index+'"'),key);
      assert.ok(html.body.includes('content="Page share '+index+'"'),key);
      assert.ok(html.body.includes('content="Page tweet '+index+'"'),key);
      assert.ok(html.body.includes('alt="Page ALT '+index+'"'),key);
      const schemas=jsonLd(html.body);assert.ok(schemas.some(x=>x["@type"]===page.schema_type),key);
      assert.equal(schemas.find(x=>x["@type"]==="WebPage").keywords[0],"Individual page phrase "+index);
      assert.ok(html.body.includes('rel="canonical" href="https://klavierhaus.com'+page.entry.routes.en+'"'),key);
    }
    const p=await get((await getSeoPage(keys[0])).entry.routes.en);assert.match(p.body,/>Native piano H1<\/h1>/);assert.match(p.body,/alt="SEO gallery alt"/);
  });
  const old=(await getSeoPage(keys[0])).entry.routes.en;
  const rename=await request("/api/showroom-pianos/"+piano.data.id,{method:"PUT",body:{title_en:"SEO fixture renamed piano"}});assert.equal(rename.status,200,JSON.stringify(rename.data));
  const newPath=(await getSeoPage(keys[0])).entry.routes.en;assert.notEqual(newPath,old);
  const second=await request("/api/showroom-pianos/"+piano.data.id,{method:"PUT",body:{title_en:"SEO fixture newest piano"}});assert.equal(second.status,200);
  const newest=await getSeoPage(keys[0]);assert.equal(newest.fields.title,"Page SEO title 0");
  assert.equal((await request("/api/public/website-seo",{auth:null})).data.page_keywords_en[keys[0]][0],"Individual page phrase 0");
  await withPublicRenderer(async get=>{for(const path of [old,newPath]){const result=await get(path);assert.equal(result.status,308);assert.equal(result.headers.get("location"),newest.entry.routes.en);}});
  const conflict=await request("/api/showroom-pianos",{method:"POST",body:{...pianoBody,title_hu:"SEO masik zongora"}});assert.equal(conflict.status,201);assert.notEqual("/pianos/"+conflict.data.slug_en,old);
  const hide=await request("/api/showroom-pianos/"+piano.data.id,{method:"PUT",body:{published:false}});assert.equal(hide.status,200);
  const config=(await request("/api/public/website-page-settings",{auth:null})).data;
  assert.equal(config.metadata[keys[0]],undefined);assert.equal(config.redirects[old],undefined);
  assert.equal((await request("/api/public/website-seo",{auth:null})).data.page_keywords_en[keys[0]],undefined);
  assert.equal((await getSeoPage(keys[0])).entry.published,false);
  assert.equal((await request("/api/seo/keywords",{method:"POST",body:{phrase:"Invalid target",language:"en",assignments:["piano--nonexistent"]}})).status,400);
  const backup=require("../server/website-backup-reset").buildSnapshot(db,{scope:"all"});assert.ok(backup.tables.seo_page_metadata.length>=4);assert.ok(backup.tables.seo_redirects.length>=2);
});

test("actual Chrome Page SEO editor publishes shared metadata and is responsive",{timeout:60000},async()=>{
  await browserRun(async({send,evaluate,wait,errors})=>{
    await send("Page.addScriptToEvaluateOnNewDocument",{source:"if(location.origin==="+JSON.stringify(origin)+"){sessionStorage.setItem('kh_token',"+JSON.stringify(admin)+");localStorage.setItem('kh_language','en');}"});
    await send("Emulation.setDeviceMetricsOverride",{width:1440,height:900,deviceScaleFactor:1,mobile:false});
    await send("Page.navigate",{url:origin+"/#seo"});await wait("!!document.querySelector('.seo-metric')","overview");
    await evaluate("document.querySelector('[data-seo-tab=pages]').click()");
    await wait("!!document.querySelector('#seoPageMetaForm')","metadata form");
    await evaluate("(()=>{const s=document.querySelector('#seoPageSelect');s.value='contact';s.dispatchEvent(new Event('change',{bubbles:true}));return true})()");
    await wait("seoCenterState.page==='contact'&&!!document.querySelector('#seoPageMetaForm')","contact metadata");
    await evaluate("(()=>{window.confirm=()=>true;const form=document.querySelector('#seoPageMetaForm');form.elements.title.value='Browser Page SEO title';form.elements.title.dispatchEvent(new Event('input',{bubbles:true}));form.querySelector('#seoPageMetaSave').click();return true})()");
    await wait("!!document.querySelector('#seoPageMetaSave')&&document.querySelector('#seoPageMetaSave').disabled&&!seoCenterState.saving&&document.querySelector('#seoPageMetaForm').elements.title.value==='Browser Page SEO title'","saved metadata");
    assert.equal((await getSeoPage("contact")).fields.title,"Browser Page SEO title");
    const evidence=process.env.SEO_BROWSER_EVIDENCE;
    for(const [width,height] of [[1440,900],[1024,768],[768,1024],[390,844],[320,720]]){
      await send("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:false});await sleep(100);
      assert.ok(await evaluate("(()=>{const e=document.querySelector('.seo-layout'),f=document.querySelector('#seoPageMetadata');return e&&f&&e.scrollWidth<=e.clientWidth+2&&f.scrollWidth<=f.clientWidth+2})()"),"Page SEO overflow "+width);
      if(evidence&&(width===1440||width===390)){await evaluate("document.querySelector('#seoPageMetadata').scrollIntoView()");const snap=await send("Page.captureScreenshot",{format:"png"});fs.writeFileSync(path.join(evidence,"page-seo-"+width+".png"),Buffer.from(snap.data,"base64"));}
    }
    assert.deepEqual(errors,[]);
  });
});


test("CMS headings and internal links use native content, removed URLs remain reserved, and new brands cannot collide",async()=>{
  const home=await getSeoPage("home");
  const heading=home.fields.headings.find(item=>item.level===3);
  assert.ok(heading,"native H3 exists");
  const savedHome=await putSeoPage(home,{headings:home.fields.headings.map(item=>item.index===heading.index?{...item,text:"Native SEO H3 proof"}:item)});
  assert.equal(savedHome.status,200,JSON.stringify(savedHome.data));
  const homeContent=(await request("/api/website-content/home?lang=en")).data.content;
  assert.equal(heading.path.reduce((value,part)=>value[part],homeContent).title,"Native SEO H3 proof");
  const source=await getSeoPage("our"),target=(await request("/api/seo/pages")).data.items.find(p=>p.kind==="service"&&p.published);
  assert.ok(target);assert.ok(source.fields.links.length);
  const oldLink=source.fields.links[0];
  const linkFields=source.fields.links.map(item=>item.index===oldLink.index?{...item,key:target.key,label:"SEO native link proof"}:item);
  const changed=await putSeoPage(source,{links:linkFields});assert.equal(changed.status,200,JSON.stringify(changed.data));
  const native=(await request("/api/website-content/our?lang=en")).data.content;
  assert.equal(oldLink.path.reduce((value,part)=>value[part],native).key,target.key);
  await withPublicRenderer(async get=>{
    const rendered=await get("/our");assert.equal(rendered.status,200);
    assert.ok(rendered.body.includes('href="'+target.routes.en+'"'));assert.ok(rendered.body.includes("SEO native link proof"));
  });
  const invalid=linkFields.map(item=>item.index===oldLink.index?{...item,key:"https://bad.example"}:item);
  assert.equal((await putSeoPage(changed.data,{links:invalid})).status,400);
  assert.equal((await getSeoPage("our")).revision,changed.data.revision);
  const removed=await request("/api/website-services/"+target.entity_id,{method:"DELETE"});assert.equal(removed.status,200);
  const replacement=await request("/api/website-services",{method:"POST",body:{title_en:target.label_en,title_hu:target.label_hu,image_url:"https://example.test/service.webp",visible:true}});
  assert.equal(replacement.status,201,JSON.stringify(replacement.data));
  const replacementPage=await getSeoPage("service--"+replacement.data.id);
  assert.notEqual(replacementPage.entry.routes.en,target.routes.en);
  await withPublicRenderer(async get=>{
    const deleted=await get(target.routes.en);assert.equal(deleted.status,404);
    assert.ok(!(await get("/our")).body.includes('href="'+target.routes.en+'"'));
  });
  const collision=await request("/api/showroom-pianos",{method:"POST",body:{brand:"SEO Collision Brand",title_en:"SEO Collision Brand",title_hu:"SEO Collision Brand",image_url:"https://example.test/piano.webp",published:true}});
  assert.equal(collision.status,201,JSON.stringify(collision.data));
  const entries=(await request("/api/seo/pages")).data.items;
  const brand=entries.find(p=>p.kind==="brand"&&p.label==="SEO Collision Brand"),piano=entries.find(p=>p.key==="piano--"+collision.data.id);
  assert.ok(brand&&piano);assert.notEqual(brand.routes.en,piano.routes.en);assert.notEqual(brand.routes.hu,piano.routes.hu);
});


test("provider reports enforce actual ERP roles, missing configuration and safe input validation",async()=>{
  for(const url of ["/api/seo/integrations","/api/seo/search-performance","/api/seo/indexing"]){
    for(const [auth,status] of [[null,401],[worker,403],[manager,403]])assert.equal((await request(url,{auth})).status,status);
    assert.equal((await request(url)).status,200);
  }
  const empty=await request("/api/seo/search-performance?provider=SEARCH_CONSOLE");
  assert.equal(empty.data.status,"BLOCKED_EXTERNAL_CONFIGURATION");assert.equal(empty.data.measurement,null);
  assert.equal((await request("/api/seo/search-performance?end=bad")).status,400);
  assert.equal((await request("/api/seo/search-performance?dimension=bad")).status,400);
  assert.equal((await request("/api/seo/search-performance?provider=CLARITY&days=4")).status,400);
  assert.equal((await request("/api/seo/integrations/sync",{method:"POST",body:{provider:"GA4"}})).status,409);
  assert.equal((await request("/api/seo/indexing/inspect",{method:"POST",body:{page_key:"unknown",language:"en"}})).status,404);
  assert.equal((await request("/api/marketing/integrations/GOOGLE_OAUTH",{auth:admin,method:"PUT",body:{config:{client_id:"fixture.apps.googleusercontent.com"},secret:"fixture-secret"}})).status,403);
});

test("real ERP endpoints with isolated external HTTP fixtures: Google reports, Clarity, resources and inspection",{timeout:30000},async()=>{
  const {createIntegrationCipher,marketingGoogleAccessToken}=require("../server/system-integrations");
  const cipher=createIntegrationCipher(env);
  const credentials={config:{client_id:"seo-fixture.apps.googleusercontent.com"},secret:"oauth-fixture-secret"};
  const oauth=await request("/api/marketing/integrations/GOOGLE_OAUTH",{auth:superadmin,method:"PUT",body:credentials});
  assert.equal(oauth.status,200,JSON.stringify(oauth.data));assert.equal(JSON.stringify(oauth.data).includes(credentials.secret),false);
  for(const [provider,body] of [["SEARCH_CONSOLE",{config:{property_url:"sc-domain:website.example.test"}}],["GA4",{config:{measurement_id:"G-FIXTURE123",property_id:"123456789"},secrets:{api_secret:"fixture-mp-secret"}}],["CLARITY",{config:{project_id:"fixture123"},secrets:{export_token:"clarity-fixture-token"}}]]){
    const res=await request("/api/marketing/integrations/"+provider,{auth:superadmin,method:"PUT",body});assert.equal(res.status,200,JSON.stringify(res.data));
    assert.equal(JSON.stringify(res.data).includes("clarity-fixture-token"),false);
  }
  assert.equal((await request("/api/system-integrations/CLARITY/secret",{auth:superadmin})).status,404);
  const clarity=db.prepare("SELECT encrypted_secret FROM system_integration_secrets WHERE provider='CLARITY'").get();
  assert.ok(clarity.encrypted_secret&&!clarity.encrypted_secret.includes("clarity-fixture-token"));
  db.prepare("UPDATE website_integration_settings SET status='CONNECTED',encrypted_secret=? WHERE provider='GOOGLE_OAUTH'").run(cipher.encrypt(JSON.stringify({client_secret:credentials.secret,tokens:{access_token:"fixture-old-access",refresh_token:"fixture-refresh",expires_at:Date.now()-1,scope:"https://www.googleapis.com/auth/webmasters.readonly https://www.googleapis.com/auth/analytics.readonly"}})));
  const realFetch=global.fetch,calls=[];let failGsc=false,failResources=false,failClarity=false,emptyGsc=false,sitemapReady=false;
  const gaNames=["sessions","totalUsers","engagedSessions","engagementRate"];
  global.fetch=async(url,init={})=>{
    const u=new URL(String(url));if(u.hostname==="127.0.0.1"||u.hostname==="localhost")return realFetch(url,init);
    const body=typeof init.body==="string"?JSON.parse(init.body):null;
    calls.push({url:u.href,body,method:init.method,headers:init.headers});
    if(u.hostname==="oauth2.googleapis.com")return Response.json({access_token:"fixture-access",expires_in:3600,token_type:"Bearer"});
    if(u.pathname.endsWith("/sites"))return Response.json({siteEntry:[{siteUrl:"sc-domain:website.example.test",permissionLevel:"siteOwner"}]});
    if(u.hostname==="analyticsadmin.googleapis.com"){
      if(failResources)return Response.json({error:{message:"secret-like rejected payload"}},{status:403});
      if(!u.searchParams.get("pageToken"))return Response.json({accountSummaries:[{displayName:"First account",propertySummaries:[{property:"properties/123456789",displayName:"Fixture"}]}],nextPageToken:"second"});
      return Response.json({accountSummaries:[{displayName:"Second account",propertySummaries:[]}]});
    }
    if(u.pathname.endsWith("/searchAnalytics/query")){
      assert.equal(init.headers.Authorization,"Bearer fixture-access");assert.equal(body.type,"web");assert.equal(body.dataState,"final");
      if(failGsc)return Response.json({error:{message:"fixture private details"}},{status:429});
      if(emptyGsc)return Response.json({});
      const totals={clicks:11,impressions:110,ctr:.1,position:5};
      return Response.json({responseAggregationType:"byProperty",rows:body.dimensions?[{keys:[body.dimensions[0]==="date"?body.startDate:"fixture query"],clicks:2,impressions:20,ctr:.1,position:6}]:[totals]});
    }
    if(u.hostname==="analyticsdata.googleapis.com"){
      assert.equal(u.pathname,"/v1beta/properties/123456789:runReport");assert.equal(body.dimensionFilter.filter.stringFilter.value,"Organic Search");
      return Response.json({metricHeaders:gaNames.map(name=>({name})),metadata:{timeZone:"America/New_York"},rows:[{...(body.dimensions?{dimensionValues:[{value:body.dateRanges[0].startDate.replaceAll("-","")}]}:{}),metricValues:["30","25","21",".7"].map(value=>({value}))}]});
    }
    if(u.hostname==="www.clarity.ms"){
      assert.equal(init.headers.Authorization,"Bearer clarity-fixture-token");assert.equal(u.searchParams.get("numOfDays"),"3");
      if(failClarity)return Response.json({}, {status:403});
      return Response.json([{metricName:"Traffic",information:[{totalSessionCount:"25",totalBotSessionCount:"2",distantUserCount:"19",PagesPerSessionPercentage:"2.5",ReferrerUrl:"https://private.example/?email=private"}]}]);
    }
    if(u.hostname==="searchconsole.googleapis.com"){
      assert.equal(body.siteUrl,"sc-domain:website.example.test");assert.equal(body.inspectionUrl,"https://website.example.test/");assert.equal(body.languageCode,"en-US");
      return Response.json({inspectionResult:{indexStatusResult:{verdict:"PASS",coverageState:"Submitted and indexed",indexingState:"INDEXING_ALLOWED",googleCanonical:body.inspectionUrl,userCanonical:body.inspectionUrl,lastCrawlTime:"2026-11-29T00:00:00Z"}}});
    }
    if(u.hostname==="website.example.test"&&u.pathname==="/sitemap.xml")return new Response(sitemapReady?'<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>':"Not available",{status:sitemapReady?200:404,headers:{"Content-Type":"application/xml"}});
    if(u.hostname==="www.googleapis.com"&&init.method==="PUT"&&u.pathname.includes("/sitemaps/"))return new Response(null,{status:204});
    if(u.pathname.endsWith("/sitemaps"))return Response.json({sitemap:[{path:"https://website.example.test/sitemap.xml",errors:0,warnings:0,lastSubmitted:"2026-11-25T00:00:00Z"}]});
    throw Error("Unexpected fixture external call "+u.origin+u.pathname);
  };
  try{
    const tokens=await Promise.all([marketingGoogleAccessToken(db,env),marketingGoogleAccessToken(db,env)]);
    assert.deepEqual(tokens,["fixture-access","fixture-access"]);assert.equal(calls.filter(c=>c.url.includes("oauth2.googleapis.com")).length,1);
    const config=(await request("/api/seo/integrations")).data;assert.ok(config.items.every(i=>i.status==="READY"));assert.ok(!JSON.stringify(config).includes("fixture-access"));assert.ok(!JSON.stringify(config).includes("clarity-fixture-token"));
    const resources=await request("/api/marketing/google/resources");assert.equal(resources.status,200);assert.equal(resources.data.analytics_accounts.length,2);
    const beforeSync=db.prepare("SELECT last_sync_at FROM website_integration_settings WHERE provider='GOOGLE_OAUTH'").get().last_sync_at;
    failResources=true;
    const badResources=await request("/api/marketing/google/resources");assert.equal(badResources.status,502);assert.equal(badResources.data.error,"SEO_PROVIDER_FORBIDDEN");
    const oauthRow=db.prepare("SELECT last_sync_at,last_error FROM website_integration_settings WHERE provider='GOOGLE_OAUTH'").get();
    assert.equal(oauthRow.last_sync_at,beforeSync);assert.equal(oauthRow.last_error,"SEO_PROVIDER_FORBIDDEN");
    const body={provider:"SEARCH_CONSOLE",dimension:"date"};
    const gsc=await request("/api/seo/integrations/sync",{method:"POST",body});
    assert.equal(gsc.status,200,JSON.stringify(gsc.data));assert.equal(gsc.data.measurement.result.totals.clicks,11);assert.equal(gsc.data.measurement.result.rows[0].clicks,2);assert.equal(gsc.data.measurement.result.coverage,"PROVIDER_TOP_ROWS_NOT_EXHAUSTIVE");
    const cached=await request("/api/seo/search-performance?provider=SEARCH_CONSOLE");assert.equal(cached.data.measurement.id,gsc.data.measurement.id);
    assert.equal((await request("/api/seo/integrations/sync",{method:"POST",body})).status,429);
    db.prepare("UPDATE seo_sync_history SET started_at='2025-01-01T00:00:00.000Z' WHERE provider='SEARCH_CONSOLE'").run();
    failGsc=true;
    const failed=await request("/api/seo/integrations/sync",{method:"POST",body});assert.equal(failed.status,429);assert.equal(failed.data.error,"SEO_PROVIDER_QUOTA");
    const stale=await request("/api/seo/search-performance?provider=SEARCH_CONSOLE");assert.equal(stale.data.status,"ERROR");assert.equal(stale.data.historical_only,true);assert.equal(stale.data.measurement.id,gsc.data.measurement.id);
    assert.equal((await request("/api/seo/overview")).data.measurements.clicks,null);
    failGsc=false;emptyGsc=true;
    const noRows=await request("/api/seo/integrations/sync",{method:"POST",body:{provider:"SEARCH_CONSOLE",dimension:"query",query:"not measured"}});
    assert.equal(noRows.status,200);assert.equal(noRows.data.measurement.result.totals,null);
    emptyGsc=false;
    const ga=await request("/api/seo/integrations/sync",{method:"POST",body:{provider:"GA4"}});assert.equal(ga.status,200,JSON.stringify(ga.data));assert.equal(ga.data.measurement.result.totals.sessions,30);assert.equal(ga.data.measurement.result.totals.engagementRate,.7);
    const cl=await request("/api/seo/integrations/sync",{method:"POST",body:{provider:"CLARITY",days:3}});
    assert.equal(cl.status,200,JSON.stringify(cl.data));assert.equal(cl.data.measurement.result.window_hours,72);assert.equal(cl.data.measurement.result.metrics[0].values[0].totalSessionCount,25);assert.ok(!JSON.stringify(cl.data).includes("private.example"));
    const ix=await request("/api/seo/indexing/inspect",{method:"POST",body:{page_key:"home",language:"en",url:"https://evil.example/"}});
    assert.equal(ix.status,200,JSON.stringify(ix.data));assert.equal(ix.data.measurement.result.scope,"GOOGLE_KNOWN_VERSION_NOT_LIVE_TEST");
    const sm=await request("/api/seo/indexing/sitemaps/sync",{method:"POST",body:{}});assert.equal(sm.status,200);assert.equal(sm.data.measurement.result.items[0].errors,0);
    const submission="/api/seo/indexing/sitemaps/submit";
    assert.equal((await request(submission,{auth:admin,method:"POST",body:{confirm:true}})).status,403);
    assert.equal((await request(submission,{auth:superadmin,method:"POST",body:{}})).status,400);
    assert.equal((await request(submission,{auth:superadmin,method:"POST",body:{confirm:true}})).data.error,"SEO_SITEMAP_WRITE_SCOPE_REQUIRED");
    const readonly=await request("/api/marketing/google/connect",{auth:superadmin,method:"POST",body:{}});assert.equal(readonly.status,200);assert.ok(new URL(readonly.data.authorization_url).searchParams.get("scope").includes("webmasters.readonly"));
    const write=await request("/api/marketing/google/connect",{auth:superadmin,method:"POST",body:{sitemap_write:true}});assert.equal(write.status,200);assert.ok(new URL(write.data.authorization_url).searchParams.get("scope").split(" ").includes("https://www.googleapis.com/auth/webmasters"));
    const oauthSaved=db.prepare("SELECT encrypted_secret FROM website_integration_settings WHERE provider='GOOGLE_OAUTH'").get();
    const upgraded=JSON.parse(cipher.decrypt(oauthSaved.encrypted_secret));upgraded.tokens.scope="https://www.googleapis.com/auth/webmasters https://www.googleapis.com/auth/analytics.readonly";
    db.prepare("UPDATE website_integration_settings SET encrypted_secret=? WHERE provider='GOOGLE_OAUTH'").run(cipher.encrypt(JSON.stringify(upgraded)));
    const notReady=await request(submission,{auth:superadmin,method:"POST",body:{confirm:true}});assert.equal(notReady.status,409);assert.equal(notReady.data.error,"SEO_SITEMAP_NOT_READY");
    db.prepare("UPDATE seo_sync_history SET started_at='2025-01-01T00:00:00.000Z' WHERE operation='SUBMIT_SITEMAP'").run();sitemapReady=true;
    const submitted=await request(submission,{auth:superadmin,method:"POST",body:{confirm:true,url:"https://evil.example/sitemap.xml"}});assert.equal(submitted.status,200,JSON.stringify(submitted.data));assert.equal(submitted.data.measurement.result.submitted_url,"https://website.example.test/sitemap.xml");
    const index=await request("/api/seo/indexing");assert.equal(index.data.checked_urls,1);assert.equal(index.data.verdict_pass,1);assert.equal(index.data.status,"MEASURED");assert.equal(index.data.items.find(i=>i.page_key==="home"&&i.language==="en").observation.verdict,"PASS");
    assert.equal((await request("/api/seo/overview")).data.measurements.indexed_urls,null);
    const attemptCount=calls.length;
    db.prepare("UPDATE system_integration_health SET enabled=0 WHERE provider='CLARITY'").run();
    assert.equal((await request("/api/seo/integrations/sync",{method:"POST",body:{provider:"CLARITY",days:3}})).status,409);
    assert.equal(calls.length,attemptCount);
    const disabled=await request("/api/seo/search-performance?provider=CLARITY&days=3");assert.equal(disabled.data.status,"DISABLED");assert.equal(disabled.data.historical_only,true);
    db.prepare("UPDATE system_integration_health SET enabled=1 WHERE provider='CLARITY'").run();
    for(let i=0;i<9;i++)db.prepare("INSERT INTO seo_sync_history(id,provider,resource,operation,report_key,started_at,status) VALUES(?, 'CLARITY','fixture123','REPORT',?,?,'ERROR')").run("quota-fixture-"+i,"fixture-"+i,new Date().toISOString());
    assert.equal((await request("/api/seo/integrations/sync",{method:"POST",body:{provider:"CLARITY",days:1}})).status,429);
    assert.ok(db.prepare("SELECT COUNT(*) n FROM seo_provider_reports").get().n>=6);
    assert.equal(db.pragma("integrity_check",{simple:true}),"ok");
    assert.ok(!JSON.stringify(db.prepare("SELECT * FROM seo_sync_history").all()).includes("fixture private details"));
    const previousClarity=(await request("/api/marketing/integrations")).data.find(r=>r.provider==="CLARITY");assert.equal(previousClarity.has_secret,true);
    const changeProject=await request("/api/marketing/integrations/CLARITY",{auth:superadmin,method:"PUT",body:{config:{project_id:"newproject123"}}});assert.equal(changeProject.status,200);assert.equal(changeProject.data.has_secret,false);
    assert.equal((await request("/api/seo/search-performance?provider=CLARITY&days=3")).data.measurement,null);
    await request("/api/marketing/integrations/CLARITY",{auth:superadmin,method:"PUT",body:{config:{project_id:"fixture123"},secrets:{export_token:"clarity-fixture-token"}}});
  }finally{global.fetch=realFetch;}
});

test("actual Chrome SEO search, indexing and integrations screens render saved measurement data",{timeout:60000},async()=>{
  await browserRun(async({send,evaluate,wait,errors})=>{
    await send("Page.addScriptToEvaluateOnNewDocument",{source:"if(location.origin==="+JSON.stringify(origin)+"){sessionStorage.setItem('kh_token',"+JSON.stringify(superadmin)+");localStorage.setItem('kh_language','en');}"});
    await send("Emulation.setDeviceMetricsOverride",{width:1440,height:900,deviceScaleFactor:1,mobile:false});
    await send("Page.navigate",{url:origin+"/#seo"});await wait("!!document.querySelector('.seo-metric')","overview");
    await evaluate("document.querySelector('[data-seo-tab=search]').click()");
    await wait("!!document.querySelector('#seoMeasureResults .seo-measure-table')","saved GSC data");
    assert.ok(await evaluate("document.querySelector('#seoMeasureResults').innerText.includes('Historical measurement only')"));
    await evaluate("(()=>{const p=document.querySelector('#seoMeasureForm [name=provider]');p.value='GA4';p.dispatchEvent(new Event('change',{bubbles:true}));return true})()");
    await wait("document.querySelector('#seoMeasureResults')?.innerText.includes('Organic sessions')","GA4 report");
    assert.ok(await evaluate("document.querySelector('#seoMeasureResults').innerText.includes('30')"));
    await evaluate("(()=>{const p=document.querySelector('#seoMeasureForm [name=provider]');p.value='CLARITY';p.dispatchEvent(new Event('change',{bubbles:true}));return true})()");
    await wait("document.querySelector('#seoMeasureResults')?.innerText.includes('Rolling hours')","Clarity report");
    await evaluate("document.querySelector('[data-seo-tab=indexing]').click()");
    await wait("!!document.querySelector('#seoInspectUrl')","indexing screen");
    assert.ok(await evaluate("document.querySelector('#seoContent').innerText.includes('Submitted and indexed')"));
    const evidence=process.env.SEO_BROWSER_EVIDENCE;
    for(const [width,height] of [[1440,900],[1024,768],[768,1024],[390,844],[320,720]]){
      await send("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:false});await sleep(100);
      assert.ok(await evaluate("(()=>{const e=document.querySelector('.seo-layout');return e&&e.scrollWidth<=e.clientWidth+2})()"),"indexing layout overflow "+width);
      if(evidence&&(width===1440||width===390)){const snap=await send("Page.captureScreenshot",{format:"png"});fs.writeFileSync(path.join(evidence,"seo-indexing-"+width+".png"),Buffer.from(snap.data,"base64"));}
    }
    await evaluate("document.querySelector('[data-seo-tab=integrations]').click()");
    await wait("!!document.querySelector('#seoOAuthForm')","OAuth management screen");
    assert.equal(await evaluate("document.querySelector('#seoOAuthForm input[name=secret]').value"),"");
    assert.ok(!await evaluate("document.querySelector('#seoContent').innerText.includes('clarity-fixture-token')"));
    assert.deepEqual(errors,[]);
  });
});


test("Keyword Planner access is explicit and research routes enforce permissions",async()=>{
  for(const url of ["/api/seo/research/config","/api/seo/research/history"]){
    for(const [auth,status] of [[null,401],[worker,403],[manager,403]])assert.equal((await request(url,{auth})).status,status);
    assert.equal((await request(url)).status,200);
  }
  assert.equal((await request("/api/seo/research/config")).data.status,"BLOCKED_EXTERNAL_CONFIGURATION");
  assert.equal((await request("/api/seo/keywords/research",{method:"POST",body:{}})).status,409);
  assert.equal((await request("/api/seo/research/config",{method:"PUT",body:{enabled:true,customer_id:"1234567890"}})).status,403);
  assert.equal((await request("/api/seo/research/config",{auth:superadmin,method:"PUT",body:{enabled:true,customer_id:"bad"}})).status,400);
  const readonly=await request("/api/marketing/google/connect",{auth:superadmin,method:"POST",body:{}});
  assert.equal(readonly.status,200);assert.ok(!new URL(readonly.data.authorization_url).searchParams.get("scope").includes("/auth/adwords"));
  const opted=await request("/api/marketing/google/connect",{auth:superadmin,method:"POST",body:{keyword_planning:true}});
  assert.equal(opted.status,200);assert.ok(new URL(opted.data.authorization_url).searchParams.get("scope").split(" ").includes("https://www.googleapis.com/auth/adwords"));
});

test("Keyword Planner REST fixtures, verified market targeting, grouped variants, cache and actual catalogue score",{timeout:30000},async()=>{
  const {createIntegrationCipher}=require("../server/system-integrations"),{monthRange,ADS_SCOPE,VERSION}=require("../server/seo-keyword-research");
  const cipher=createIntegrationCipher(env),oauth=db.prepare("SELECT encrypted_secret FROM website_integration_settings WHERE provider='GOOGLE_OAUTH'").get();
  const tokens=JSON.parse(cipher.decrypt(oauth.encrypted_secret));tokens.tokens.scope+=" "+ADS_SCOPE;
  db.prepare("UPDATE website_integration_settings SET encrypted_secret=? WHERE provider='GOOGLE_OAUTH'").run(cipher.encrypt(JSON.stringify(tokens)));
  const config=await request("/api/seo/research/config",{auth:superadmin,method:"PUT",body:{enabled:true,customer_id:"123-456-7890",login_customer_id:"9876543210"}});
  assert.equal(config.status,200);assert.equal(config.data.status,"READY");assert.equal(config.data.api_version,"v26");
  const range=monthRange({}),months=["JANUARY","FEBRUARY","MARCH","APRIL","MAY","JUNE","JULY","AUGUST","SEPTEMBER","OCTOBER","NOVEMBER","DECEMBER"];
  const [y,m]=range.end_month.split("-").map(Number),end=y*12+m-1;
  const monthly=Array.from({length:6},(_,i)=>{const n=end-5+i;return {year:String(Math.floor(n/12)),month:months[n%12],monthlySearches:i<3?"100":"200"};});
  const realFetch=global.fetch,calls=[];let reject=false;
  global.fetch=async(url,init={})=>{
    const u=new URL(String(url));if(u.hostname==="127.0.0.1"||u.hostname==="localhost")return realFetch(url,init);
    assert.equal(u.origin,"https://googleads.googleapis.com");assert.equal(init.method,"POST");assert.equal(init.headers.Authorization,"Bearer fixture-access");assert.equal(init.headers["login-customer-id"],"9876543210");assert.equal(init.headers["developer-token"],undefined);
    const body=JSON.parse(init.body);calls.push({path:u.pathname,body});
    if(reject)return Response.json({error:{message:"private account details",details:[{errors:[{errorCode:{authorizationError:"CLOUD_PROJECT_NOT_APPROVED_FOR_PRODUCTION"}}]}]}},{status:403});
    if(u.pathname==="/v26/geoTargetConstants:suggest"){
      assert.equal(body.countryCode,"US");assert.deepEqual(body.locationNames.names,["New York"]);
      return Response.json({geoTargetConstantSuggestions:[
        {geoTargetConstant:{resourceName:"geoTargetConstants/111",name:"New York",canonicalName:"New York, New York, United States",countryCode:"US",targetType:"City",status:"ENABLED"}},
        {geoTargetConstant:{resourceName:"geoTargetConstants/222",name:"New York",canonicalName:"New York, United States",countryCode:"US",targetType:"State",status:"ENABLED"}},
        {geoTargetConstant:{resourceName:"geoTargetConstants/333",name:"New York",countryCode:"US",targetType:"City",status:"REMOVAL_PLANNED"}},
        {geoTargetConstant:{resourceName:"geoTargetConstants/444",name:"Other",countryCode:"CA",targetType:"City",status:"ENABLED"}}
      ]});
    }
    assert.equal(body.keywordPlanNetwork,"GOOGLE_SEARCH");assert.deepEqual(body.geoTargetConstants,["geoTargetConstants/111"]);assert.equal(body.language,"languageConstants/1000");assert.ok(body.historicalMetricsOptions.yearMonthRange.start);
    if(u.pathname==="/v26/customers/1234567890:generateKeywordHistoricalMetrics"){
      assert.ok(body.keywords.includes("Fixture piano tuning"));return Response.json({results:[
        {text:"Fixture piano tuning",closeVariants:["Fixture piano tunings"],keywordMetrics:{avgMonthlySearches:"150",competition:"MEDIUM",competitionIndex:"42",monthlySearchVolumes:monthly}},
        {text:"Fixture zero volume",keywordMetrics:{avgMonthlySearches:"0",competitionIndex:"0"}},
        {text:"Fixture unknown volume",keywordMetrics:{}}
      ]});
    }
    if(u.pathname==="/v26/customers/1234567890:generateKeywordIdeas"){
      assert.equal(body.includeAdultKeywords,false);assert.deepEqual(body.keywordSeed.keywords,["Fixture piano"]);
      return body.pageToken?Response.json({results:[{text:"Fixture piano second idea",keywordIdeaMetrics:{avgMonthlySearches:"50"}}],totalSize:"2"}):Response.json({results:[{text:"Fixture piano first idea",keywordIdeaMetrics:{avgMonthlySearches:"80"}}],totalSize:"2",nextPageToken:"fixture-next"});
    }
    throw Error("Unexpected external endpoint "+u.pathname);
  };
  try{
    const geo=await request("/api/seo/research/geo",{method:"POST",body:{country:"US",name:"New York"}});
    assert.equal(geo.status,200,JSON.stringify(geo.data));assert.equal(geo.data.items.length,2);
    const city=geo.data.items.find(g=>g.target_type==="City");assert.equal(city.region,"New York, New York, United States [City]");
    const geoAgain=await request("/api/seo/research/geo",{method:"POST",body:{country:"US",name:"New York"}});
    assert.equal(geoAgain.data.cached,true);assert.equal(calls.length,1);
    const base={language:"en",country:"US",geo_target:city.resource_name,...range};
    assert.equal((await request("/api/seo/keywords/research",{method:"POST",body:{...base,geo_target:"geoTargetConstants/999",mode:"IDEAS",keywords:["test"]}})).status,409);
    assert.equal((await request("/api/seo/keywords/research",{method:"POST",body:{...base,mode:"IDEAS",keywords:Array(21).fill("test")}})).status,400);
    const existing=await request("/api/seo/keywords",{method:"POST",body:{phrase:"Fixture piano tuning",language:"en",country:"US",region:city.region,category:"Tuning",intent:"COMMERCIAL",priority:"HIGH",business_relevance:90,assignments:[]}});
    assert.equal(existing.status,201,JSON.stringify(existing.data));
    const input={...base,mode:"HISTORICAL",keywords:["Fixture piano tuning","Fixture piano tunings","Fixture zero volume","Fixture unknown volume","Fixture missing result"]};
    const run=await request("/api/seo/keywords/research",{method:"POST",body:input});
    assert.equal(run.status,200,JSON.stringify(run.data));assert.equal(run.data.result.rows.length,3);assert.equal(run.data.source,"GOOGLE_ADS_KEYWORD_PLANNER");
    const measured=run.data.result.rows[0];assert.equal(measured.search_volume,150);assert.equal(measured.known_months,6);assert.equal(measured.total_months,12);assert.equal(measured.trend_percent,100);assert.equal(measured.monthly[0].searches,null);
    assert.equal(run.data.result.rows[1].search_volume,0);assert.equal(run.data.result.rows[2].search_volume,null);
    assert.deepEqual(run.data.result.unmatched,["Fixture missing result"]);
    const cached=await request("/api/seo/keywords/research",{method:"POST",body:input});
    assert.equal(cached.data.id,run.data.id);assert.equal(cached.data.cached,true);
    assert.equal((await request("/api/seo/keywords/research",{method:"POST",body:{...input,force:true}})).status,429);
    const applyUrl="/api/seo/research/history/"+run.data.id+"/apply";
    assert.equal((await request(applyUrl,{method:"POST",body:{keys:[measured.key]}})).status,400);
    assert.equal((await request(applyUrl,{method:"POST",body:{confirm:true,keys:["forged"]}})).status,404);
    const applied=await request(applyUrl,{method:"POST",body:{confirm:true,keys:run.data.result.rows.map(r=>r.key)}});
    assert.equal(applied.status,200,JSON.stringify(applied.data));assert.equal(applied.data.created,2);assert.equal(applied.data.linked,3);
    const row=applied.data.items[0];assert.equal(row.id,existing.data.id);assert.equal(row.category,"Tuning");assert.equal(row.priority,"HIGH");
    assert.equal(row.metrics.search_volume,150);assert.equal(row.metrics.ads_competition_index,42);assert.equal(row.metrics.trend_percent,100);assert.equal(row.metrics.average_position,null);
    assert.equal(row.computed_priority.coverage,80);assert.equal(row.computed_priority.status,"PARTIAL");
    assert.equal(row.research_observation.close_variants[0],"Fixture piano tunings");assert.deepEqual(row.assignments,[]);
    const hist=(await request("/api/seo/keywords/"+row.id+"/history")).data.items;assert.equal(hist.length,1);assert.equal(hist[0].research[0].run_id,run.data.id);
    assert.equal((await request("/api/seo/keywords?q=Fixture%20piano%20tunings")).data.total,0);
    const repeated=await request(applyUrl,{method:"POST",body:{confirm:true,keys:[measured.key]}});assert.equal(repeated.data.already,1);assert.equal(repeated.data.linked,0);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM seo_keyword_metrics WHERE keyword_id=?").get(row.id).n,1);
    db.prepare("UPDATE seo_keyword_research_runs SET started_at='2025-01-01T00:00:00Z' WHERE source='GOOGLE_ADS_KEYWORD_PLANNER'").run();
    const ideas=await request("/api/seo/keywords/research",{method:"POST",body:{...base,mode:"IDEAS",keywords:["Fixture piano"]}});
    assert.equal(ideas.status,200,JSON.stringify(ideas.data));assert.equal(ideas.data.result.pages,2);assert.equal(ideas.data.result.rows.length,2);assert.equal(ideas.data.result.truncated,false);
    db.prepare("UPDATE seo_keyword_research_runs SET started_at='2025-01-01T00:00:00Z' WHERE source='GOOGLE_ADS_KEYWORD_PLANNER'").run();
    reject=true;
    const failed=await request("/api/seo/keywords/research",{method:"POST",body:{...input,force:true}});
    assert.equal(failed.status,502);assert.equal(failed.data.error,"SEO_RESEARCH_ACCESS_DENIED");assert.ok(!JSON.stringify(failed.data).includes("private account details"));
    const saved=await request("/api/seo/research/history/"+run.data.id);assert.equal(saved.data.result.rows[0].search_volume,150);
    assert.equal((await request("/api/seo/research/config")).data.last_attempt.error_code,"SEO_RESEARCH_ACCESS_DENIED");
    const count=calls.length;
    await request("/api/seo/research/config",{auth:superadmin,method:"PUT",body:{enabled:false,customer_id:"1234567890",login_customer_id:"9876543210"}});
    assert.equal((await request("/api/seo/keywords/research",{method:"POST",body:input})).status,409);assert.equal(calls.length,count);
    await request("/api/seo/research/config",{auth:superadmin,method:"PUT",body:{enabled:true,customer_id:"1234567890",login_customer_id:"9876543210"}});
    assert.equal(VERSION,"v26");
  }finally{global.fetch=realFetch;}
});

test("declared volume CSV preserves intervals, validation, provenance, idempotency and website snapshot",async()=>{
  const {monthRange}=require("../server/seo-keyword-research"),range=monthRange({});
  const body={language:"hu",country:"HU",region:"",...range,source_reference:"Isolated Keyword Planner fixture",export_date:new Date().toISOString().slice(0,10),csv:"phrase;avg_monthly_searches;competition;competition_index;"+range.start_month+"\r\nFixture CSV exact;120;LOW;12;10\r\nFixture CSV range;100-1000;;;\r\n"};
  const before=db.prepare("SELECT COUNT(*) n FROM seo_keyword_research_runs").get().n;
  const pre=await request("/api/seo/research/import",{method:"POST",body:{...body,preview:true}});
  assert.equal(pre.status,200,JSON.stringify(pre.data));assert.equal(pre.data.result.rows.length,2);assert.equal(pre.data.result.rows[1].search_volume,null);assert.equal(pre.data.result.rows[1].volume_min,100);assert.equal(pre.data.result.rows[1].volume_max,1000);assert.equal(pre.data.result.rows[0].trend_percent,null);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM seo_keyword_research_runs").get().n,before);
  assert.equal((await request("/api/seo/research/import",{method:"POST",body:{...body,digest:pre.data.digest}})).status,409);
  assert.equal((await request("/api/seo/research/import",{method:"POST",body:{...body,source_reference:"Changed",digest:pre.data.digest,attest:true}})).status,409);
  assert.equal((await request("/api/seo/research/import",{method:"POST",body:{...body,csv:"phrase,avg_monthly_searches\nWrong,1000-100",preview:true}})).status,400);
  assert.equal((await request("/api/seo/research/import",{method:"POST",body:{...body,csv:"phrase,avg_monthly_searches\nDuplicate,100\n duplicate ,200",preview:true}})).status,400);
  const saved=await request("/api/seo/research/import",{method:"POST",body:{...body,digest:pre.data.digest,attest:true}});
  assert.equal(saved.status,200,JSON.stringify(saved.data));assert.equal(saved.data.source,"KEYWORD_PLANNER_CSV_DECLARED");assert.equal(saved.data.request.provenance,"ADMIN_DECLARED_NOT_PROVIDER_VERIFIED");
  const duplicate=await request("/api/seo/research/import",{method:"POST",body:{...body,digest:pre.data.digest,attest:true}});assert.equal(duplicate.data.id,saved.data.id);
  const applied=await request("/api/seo/research/history/"+saved.data.id+"/apply",{method:"POST",body:{confirm:true,keys:saved.data.result.rows.map(r=>r.key)}});
  assert.equal(applied.status,200,JSON.stringify(applied.data));assert.equal(applied.data.items[0].metrics.search_volume,120);assert.equal(applied.data.items[1].metrics.search_volume,null);
  assert.equal(applied.data.items[1].research_observation.volume_max,1000);assert.equal(applied.data.items[1].computed_priority.coverage,0);assert.deepEqual(applied.data.items[0].assignments,[]);
  const conflictBody={...body,csv:"phrase,avg_monthly_searches\nFixture new rollback,200\nFixture CSV exact,999"};
  const cp=await request("/api/seo/research/import",{method:"POST",body:{...conflictBody,preview:true}});
  const conflictRun=await request("/api/seo/research/import",{method:"POST",body:{...conflictBody,digest:cp.data.digest,attest:true}});
  const conflict=await request("/api/seo/research/history/"+conflictRun.data.id+"/apply",{method:"POST",body:{confirm:true,keys:conflictRun.data.result.rows.map(r=>r.key)}});
  assert.equal(conflict.status,409);assert.equal(conflict.data.error,"SEO_RESEARCH_OBSERVATION_CONFLICT");
  assert.equal((await request("/api/seo/keywords?q=Fixture%20new%20rollback")).data.total,0);
  const {buildSnapshot,restoreSnapshot}=require("../server/website-backup-reset"),snapshot=buildSnapshot(db,{scope:"all"});
  const count=db.prepare("SELECT COUNT(*) n FROM seo_keyword_research_links").get().n;
  assert.ok(snapshot.tables.seo_keyword_research_runs.length>=3);assert.equal(snapshot.tables.seo_keyword_research_links.length,count);
  restoreSnapshot(db,snapshot);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM seo_keyword_research_links").get().n,count);
  assert.deepEqual(db.pragma("foreign_key_check"),[]);
  const restored=(await request("/api/seo/keywords?q=Fixture%20CSV%20range")).data.items[0];
  assert.equal(restored.research_observation.volume_max,1000);
  assert.equal(restored.metrics.search_volume,null);
});

test("actual Chrome research screen loads saved rows, monthly detail and imports attested CSV",{timeout:60000},async()=>{
  await browserRun(async({send,evaluate,wait,errors})=>{
    await send("Page.addScriptToEvaluateOnNewDocument",{source:"if(location.origin==="+JSON.stringify(origin)+"){sessionStorage.setItem('kh_token',"+JSON.stringify(superadmin)+");localStorage.setItem('kh_language','en');window.confirm=()=>true;}"});
    await send("Emulation.setDeviceMetricsOverride",{width:1440,height:900,deviceScaleFactor:1,mobile:false});
    await send("Page.navigate",{url:origin+"/#seo"});await wait("!!document.querySelector('.seo-metric')","overview");
    await evaluate("document.querySelector('[data-seo-tab=research]').click()");
    await wait("!!document.querySelector('#seoResearchForm')","research screen");
    const run=db.prepare("SELECT id FROM seo_keyword_research_runs WHERE source='GOOGLE_ADS_KEYWORD_PLANNER' AND status='SUCCESS' AND json_extract(request_json,'$.mode')='HISTORICAL'").get();
    await evaluate("(()=>{document.querySelector('#seoResearchHistory').value="+JSON.stringify(run.id)+";document.querySelector('#seoResearchLoad').click();return true})()");
    await wait("document.querySelector('#seoResearchResults')?.innerText.includes('Fixture piano tuning')","historical results");
    await evaluate("document.querySelector('[data-research-monthly]').click()");
    await wait("!!document.querySelector('#seoResearchMonthlyPanel .seo-research-bars')","monthly detail");
    assert.equal(await evaluate("document.querySelector('.seo-research-monthly .seo-research-bars').children.length"),12);
    const evidence=process.env.SEO_BROWSER_EVIDENCE;
    for(const [width,height] of [[1440,900],[1024,768],[768,1024],[390,844],[320,720]]){
      await send("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:false});await sleep(100);
      assert.ok(await evaluate("(()=>{const e=document.querySelector('.seo-layout');return e&&e.scrollWidth<=e.clientWidth+2})()"),"research layout overflow "+width);
      if(evidence&&(width===1440||width===390)){await evaluate("document.querySelector('#seoResearchMonthlyPanel').scrollIntoView()");const snap=await send("Page.captureScreenshot",{format:"png"});fs.writeFileSync(path.join(evidence,"seo-research-"+width+".png"),Buffer.from(snap.data,"base64"));}
    }
    await evaluate("(()=>{const f=document.querySelector('#seoResearchCsv');f.elements.source_reference.value='Browser fixture export';const dt=new DataTransfer();dt.items.add(new File(['phrase,avg_monthly_searches\\nBrowser research keyword,70'],'fixture.csv',{type:'text/csv'}));f.elements.file.files=dt.files;f.elements.file.dispatchEvent(new Event('change',{bubbles:true}));f.requestSubmit();return true})()");
    await wait("document.querySelector('#seoResearchResults')?.innerText.includes('Browser research keyword')","CSV preview");
    assert.equal(await evaluate("document.querySelector('#seoResearchImport').disabled"),true);
    await evaluate("document.querySelector('#seoResearchCsv [name=attest]').click()");
    await wait("!document.querySelector('#seoResearchImport').disabled","attested preview");
    await evaluate("document.querySelector('#seoResearchImport').click()");
    await wait("!!document.querySelector('#seoResearchResults [data-research-key]')","saved CSV");
    await evaluate("document.querySelector('[data-research-key]').click();document.querySelector('#seoResearchApply').click()");
    await wait("document.querySelector('#seoResearchApplyMessage')?.innerText.includes('Linked observations: 1')","linked CSV");
    const found=(await request("/api/seo/keywords?q=Browser%20research%20keyword")).data.items[0];
    assert.equal(found.metrics.search_volume,70);assert.deepEqual(found.assignments,[]);
    assert.deepEqual(errors,[]);
  });
});


test("round 07 migration preserves existing catalogue and verifies pre-schema backup",()=>{
  const dir=path.join(temp,"research-migration");fs.mkdirSync(dir,{recursive:true});
  const oldDb=path.join(dir,"old.sqlite"),backupDir=path.join(dir,"backups"),migrationEnv={...env,DB_PATH:oldDb,BACKUP_DIR:backupDir,UPLOAD_DIR:path.join(dir,"uploads")};
  const runInit=()=>spawnSync(process.execPath,[path.join(root,"server","init-db.js")],{cwd:root,env:migrationEnv,encoding:"utf8"});
  const init=runInit();assert.equal(init.status,0,init.stdout+"\n"+init.stderr);
  const old=new Database(oldDb);
  try{
    old.exec("DROP TABLE seo_keyword_research_links; DROP TABLE seo_keyword_research_runs; DROP TABLE seo_keyword_geo_targets;");
    old.prepare("INSERT INTO seo_keywords(id,phrase,phrase_key,language,country,source,revision) VALUES('preserved-key','Existing measured phrase','existing measured phrase','en','US','MANUAL','old-rev')").run();
    old.prepare("INSERT INTO seo_keyword_metrics(id,keyword_id,source,observed_at,search_volume) VALUES('preserved-measurement','preserved-key','PREVIOUS_MEASUREMENT','2026-01-01T00:00:00Z',42)").run();
  }finally{old.close();}
  const migrated=runInit();assert.equal(migrated.status,0,migrated.stdout+"\n"+migrated.stderr);
  const names=fs.readdirSync(backupDir).filter(x=>x.startsWith("seo-keyword-research-pre-migration-"));assert.equal(names.length,1);
  const backup=new Database(path.join(backupDir,names[0]),{readonly:true});
  try{assert.equal(backup.pragma("integrity_check",{simple:true}),"ok");assert.equal(backup.prepare("SELECT search_volume FROM seo_keyword_metrics WHERE id='preserved-measurement'").get().search_volume,42);}finally{backup.close();}
  const current=new Database(oldDb);
  try{
    assert.equal(current.prepare("SELECT revision FROM seo_keywords WHERE id='preserved-key'").get().revision,"old-rev");
    assert.equal(current.prepare("SELECT search_volume FROM seo_keyword_metrics WHERE id='preserved-measurement'").get().search_volume,42);
    assert.equal(current.prepare("SELECT COUNT(*) n FROM seo_keyword_research_runs").get().n,0);
    assert.deepEqual(current.pragma("foreign_key_check"),[]);
  }finally{current.close();}
});


test("competitor registry is authenticated, permission-reviewed, deduplicated and revision-protected",async()=>{
  for(const endpoint of ["/api/seo/competitors","/api/seo/competitors/keywords"]){
    for(const [auth,status] of [[null,401],[worker,403],[manager,403]])assert.equal((await request(endpoint,{auth})).status,status);
    const good=await request(endpoint);assert.equal(good.status,200);assert.equal(good.headers.get("cache-control"),"no-store");
  }
  const input={name:"Fixture competitor",origin:"https://piano-competitor.example.com",notes:"Isolated test only; no external requests"};
  assert.equal((await request("/api/seo/competitors",{method:"POST",body:input})).data.error,"SEO_COMPETITOR_PERMISSION_REQUIRED");
  assert.equal((await request("/api/seo/competitors",{method:"POST",auth:worker,body:{...input,permission_reviewed:true}})).status,403);
  for(const origin of ["https://127.0.0.1","https://[::1]","https://piano-competitor.example.com/checkout","https://piano-competitor.example.com/?q=test"]){
    assert.equal((await request("/api/seo/competitors",{method:"POST",body:{...input,origin,permission_reviewed:true}})).status,400);
  }
  assert.equal((await request("/api/seo/competitors",{method:"POST",body:{...input,origin:"https://www.klavierhaus.com",permission_reviewed:true}})).data.error,"SEO_COMPETITOR_OWN_DOMAIN");
  const created=await request("/api/seo/competitors",{method:"POST",body:{...input,permission_reviewed:true}});assert.equal(created.status,200,JSON.stringify(created.data));
  const row=created.data,url="/api/seo/competitors/"+row.id;
  assert.equal(row.status,"ACTIVE");assert.ok(row.permission_reviewed_at);
  assert.equal((await request("/api/seo/competitors",{method:"POST",body:{...input,origin:"https://www.piano-competitor.example.com",permission_reviewed:true}})).status,409);
  assert.equal((await request(url,{method:"PUT",body:{revision:"stale",name:"bad"}})).status,409);
  assert.equal((await request(url,{method:"PUT",body:{revision:row.revision,origin:"https://different.example.com"}})).status,400);
  assert.equal((await request(url+"/analyze",{method:"POST",body:{language:"en",keyword_ids:[]}})).data.error,"SEO_COMPETITOR_CONFIRMATION_REQUIRED");
  assert.equal((await request(url+"/analyze",{method:"POST",body:{confirm:true,language:"en",keyword_ids:[],page_limit:13}})).status,400);
  // ERP fixture's configured .test website is deliberately not a public crawl target.
  assert.equal((await request(url+"/analyze",{method:"POST",body:{confirm:true,language:"en",keyword_ids:[],page_limit:4}})).data.error,"SEO_COMPETITOR_OWN_CONFIGURATION_REQUIRED");
  const archived=await request(url,{method:"DELETE",body:{revision:row.revision}});assert.equal(archived.status,200);assert.equal(archived.data.status,"ARCHIVED");
  assert.equal((await request(url,{method:"PUT",body:{revision:archived.data.revision,status:"ACTIVE"}})).status,400);
  const restored=await request(url,{method:"PUT",body:{revision:archived.data.revision,status:"ACTIVE",permission_reviewed:true,name:"Fixture competitor"}});
  assert.equal(restored.status,200);assert.equal(restored.data.status,"ACTIVE");
});

test("competitor comparison uses real crawler over isolated HTTP fixtures, persists history, partial samples and quotas",async()=>{
  const {createCrawler}=require("../server/seo-crawler"),{createCompetitorService}=require("../server/seo-competitors");
  const competitor=db.prepare("SELECT * FROM seo_competitors WHERE host_key='piano-competitor.example.com'").get();
  const own="https://piano-own.example.com",other=competitor.origin,keywords=[];
  for(const phrase of ["Fixture piano restoration gap","Fixture piano tuning overlap","Fixture hidden nav term"]){
    const row=await request("/api/seo/keywords",{method:"POST",body:{phrase,language:"en",country:"US",region:"",priority:"HIGH",assignments:[]}});
    assert.equal(row.status,201,JSON.stringify(row.data));keywords.push(row.data);
  }
  const options=await request("/api/seo/competitors/keywords?language=en&q=Fixture%20piano");assert.ok(options.data.items.some(k=>k.id===keywords[0].id));
  const response=(body="",status=200,headers={})=>({status,body,headers:{"content-type":"text/html; charset=utf-8",...headers},bytes:Buffer.byteLength(body),ttfb_ms:30,elapsed_ms:50});
  let now=Date.now(),blockOwn=false,calls=[];
  const crawler=createCrawler({clock:()=>now,wait:async ms=>{now+=ms;},transport:async url=>{
    calls.push(url);const u=new URL(url),isOwn=u.origin===own;
    assert.ok(isOwn||u.origin===other);
    if(u.pathname==="/robots.txt")return response("User-agent: *\nDisallow: /blocked\n"+(isOwn&&blockOwn?"Disallow: /\n":""),200,{"content-type":"text/plain"});
    if(u.pathname==="/sitemap.xml")return response("<urlset><url><loc>"+u.origin+"/services</loc></url><url><loc>"+u.origin+"/hu</loc></url></urlset>",200,{"content-type":"application/xml"});
    if(u.pathname==="/")return response('<html lang="en"><head><title>'+(isOwn?'Fixture Klavierhaus':'Fixture piano restoration gap')+'</title><link rel="canonical" href="'+u.origin+'/"></head><body><nav>Fixture hidden nav term</nav><main><h1>Fixture piano tuning overlap</h1>'+(isOwn?'<img src="piano.png">':'<img alt="Piano" src="piano.png">')+'<a href="/services">Services</a><a href="/missing">Missing</a><a href="/blocked">Blocked</a><a href="https://third-party.example.com/">Third party</a></main></body></html>');
    if(u.pathname==="/services")return response('<html lang="en"><head><meta name="description" content="Services"></head><body><main><h1>'+(isOwn?"Fixture piano tuning overlap":"Fixture piano restoration gap")+'</h1></main></body></html>');
    if(u.pathname==="/hu")return response('<html lang="hu"><title>Magyar</title><body><h1>Fixture piano restoration gap</h1></body></html>');
    if(u.pathname==="/missing")return response("",404);
    throw Error("Unexpected request "+url);
  }});
  const service=createCompetitorService({db,store:{sync:()=>{}},websiteBaseUrl:own,crawl:crawler});
  const input={confirm:true,language:"en",page_limit:8,keyword_ids:keywords.map(k=>k.id)};
  await assert.rejects(service.analyze(competitor.id,{...input,keyword_ids:["not-found"]},"fixture"),{seoCode:"SEO_COMPETITOR_INVALID_KEYWORDS"});
  const result=await service.analyze(competitor.id,input,"fixture");
  assert.equal(result.status,"PARTIAL");
  assert.equal(result.result.own.summary.html_pages,3);assert.equal(result.result.competitor.summary.html_pages,3);
  assert.equal(result.result.own.summary.language_pages,2);assert.equal(result.result.own.summary.other_language_pages,1);
  assert.equal(result.result.own.summary.broken_sampled_internal_links,1);
  const gap=result.result.comparison.keyword_coverage.find(k=>k.id===keywords[0].id);
  assert.equal(gap.own_pages,0);assert.equal(gap.competitor_pages,2);assert.equal(gap.classification,"POTENTIAL_SAMPLE_GAP");
  const overlap=result.result.comparison.keyword_coverage.find(k=>k.id===keywords[1].id);assert.equal(overlap.classification,"BOTH_SAMPLES");
  assert.equal(result.result.comparison.keyword_coverage.find(k=>k.id===keywords[2].id).classification,"NEITHER_SAMPLE");
  assert.equal(result.result.comparison.potential_gaps,1);
  assert.equal(result.result.comparison.technical.find(k=>k.metric==="missing_alt").difference,100);
  assert.ok(!calls.some(u=>/third-party|\/blocked/.test(u)));
  const url="/api/seo/competitors/"+competitor.id;
  const stored=await request(url+"/history/"+result.id);assert.equal(stored.status,200);assert.deepEqual(stored.data.result,result.result);
  assert.equal((await request(url+"/history/"+result.id,{auth:manager})).status,403);
  await assert.rejects(service.analyze(competitor.id,input,"fixture"),{seoCode:"SEO_COMPETITOR_COOLDOWN"});
  db.prepare("UPDATE seo_competitor_snapshots SET started_at='2025-01-01T00:00:00Z' WHERE id=?").run(result.id);
  now=Date.now();blockOwn=true;
  const partial=await service.analyze(competitor.id,input,"fixture");
  assert.equal(partial.status,"PARTIAL");assert.equal(partial.result.own.status,"NO_HTML");assert.equal(partial.result.comparison.potential_gaps,null);
  assert.ok(partial.result.comparison.keyword_coverage.every(k=>k.classification==="NOT_COMPARABLE"));
  db.prepare("UPDATE seo_competitor_snapshots SET started_at='2025-01-02T00:00:00Z' WHERE id=?").run(partial.id);
  assert.equal((await request(url+"/history")).data.items.length,2);
  // Explicitly test the persistent single-run lock, review expiry and daily budget.
  const insert=db.prepare("INSERT INTO seo_competitor_snapshots(id,competitor_id,request_json,status,started_at) VALUES(?,?,?,?,?)");
  insert.run("fixture-running",competitor.id,JSON.stringify(result.request),"RUNNING",new Date().toISOString());
  await assert.rejects(service.analyze(competitor.id,input,"fixture"),{seoCode:"SEO_COMPETITOR_RUNNING"});
  db.prepare("DELETE FROM seo_competitor_snapshots WHERE id='fixture-running'").run();
  const review=competitor.permission_reviewed_at;db.prepare("UPDATE seo_competitors SET permission_reviewed_at='2020-01-01T00:00:00Z' WHERE id=?").run(competitor.id);
  await assert.rejects(service.analyze(competitor.id,input,"fixture"),{seoCode:"SEO_COMPETITOR_PERMISSION_REVIEW_EXPIRED"});
  db.prepare("UPDATE seo_competitors SET permission_reviewed_at=? WHERE id=?").run(review,competitor.id);
  for(let i=0;i<3;i++)insert.run("fixture-quota-"+i,competitor.id,JSON.stringify(result.request),"ERROR",new Date(Date.now()-120000-i*1000).toISOString());
  await assert.rejects(service.analyze(competitor.id,input,"fixture"),{seoCode:"SEO_COMPETITOR_LOCAL_QUOTA"});
  db.prepare("DELETE FROM seo_competitor_snapshots WHERE id LIKE 'fixture-quota-%'").run();
  assert.deepEqual(db.pragma("foreign_key_check"),[]);
});

test("actual Chrome competitor registry, saved comparison, keyword selection and responsive layout",{timeout:60000},async()=>{
  await browserRun(async({send,evaluate,wait,errors})=>{
    await send("Page.addScriptToEvaluateOnNewDocument",{source:"if(location.origin==="+JSON.stringify(origin)+"){sessionStorage.setItem('kh_token',"+JSON.stringify(admin)+");localStorage.setItem('kh_language','en');window.confirm=()=>true;}"});
    await send("Emulation.setDeviceMetricsOverride",{width:1440,height:900,deviceScaleFactor:1,mobile:false});
    await send("Page.navigate",{url:origin+"/#seo"});await wait("!!document.querySelector('.seo-metric')","overview");
    await evaluate("document.querySelector('[data-seo-tab=competitors]').click()");
    await wait("!!document.querySelector('#seoCompRegistryForm')","competitor screen");
    await evaluate("(()=>{const f=document.querySelector('#seoCompRegistryForm');f.elements.name.value='Browser competitor fixture';f.elements.origin.value='https://browser-competitor.example.com';f.elements.permission_reviewed.checked=true;f.requestSubmit();return true})()");
    await wait("document.querySelector('#seoCompRegistryForm [name=origin]')?.readOnly","registry saved");
    const browserRow=db.prepare("SELECT * FROM seo_competitors WHERE host_key='browser-competitor.example.com'").get();assert.ok(browserRow);
    await evaluate("document.querySelector('#seoCompArchive').click()");
    await wait("document.querySelector('#seoCompArchive')?.innerText.includes('Restore')","archive complete");
    assert.equal(db.prepare("SELECT status FROM seo_competitors WHERE id=?").get(browserRow.id).status,"ARCHIVED");
    const fixture=db.prepare("SELECT id FROM seo_competitors WHERE host_key='piano-competitor.example.com'").get();
    const snapshot=db.prepare("SELECT id FROM seo_competitor_snapshots WHERE competitor_id=? AND started_at='2025-01-01T00:00:00Z'").get(fixture.id);
    await evaluate("(()=>{const f=document.querySelector('#seoCompSelected');f.value="+JSON.stringify(fixture.id)+";f.dispatchEvent(new Event('change',{bubbles:true}));return true})()");
    await wait("Array.from(document.querySelector('#seoCompHistory')?.options||[]).some(x=>x.value==="+JSON.stringify(snapshot.id)+")","saved sample choice");
    await evaluate("(()=>{document.querySelector('#seoCompHistory').value="+JSON.stringify(snapshot.id)+";document.querySelector('#seoCompLoad').click();return true})()");
    await wait("document.querySelector('#seoCompResults')?.innerText.includes('Potential sample gap')","comparison");
    assert.ok(await evaluate("document.querySelector('#seoCompResults').innerText.includes('Fixture piano restoration gap')"));
    await wait("!!document.querySelector('[data-comp-key]')","active catalogue");
    await evaluate("document.querySelector('[data-comp-key]').click()");
    await wait("document.querySelector('#seoCompKeywordCount').innerText.includes('1 / 100')","selected keyword");
    const evidence=process.env.SEO_BROWSER_EVIDENCE;
    for(const [width,height] of [[1440,900],[1024,768],[768,1024],[390,844],[320,720]]){
      await send("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:false});await sleep(100);
      assert.ok(await evaluate("(()=>{const e=document.querySelector('.seo-layout');return e&&e.scrollWidth<=e.clientWidth+2})()"),"competitor layout overflow "+width);
      if(evidence&&(width===1440||width===390)){await evaluate("document.querySelector('#seoCompResults').scrollIntoView()");const snap=await send("Page.captureScreenshot",{format:"png"});fs.writeFileSync(path.join(evidence,"seo-competitors-"+width+".png"),Buffer.from(snap.data,"base64"));}
    }
    assert.deepEqual(errors,[]);
  });
});

test("round 08 migration backs up existing database before adding competitor tables",()=>{
  const dir=path.join(temp,"competitor-migration");fs.mkdirSync(dir,{recursive:true});
  const oldDb=path.join(dir,"old.sqlite"),backupDir=path.join(dir,"backups"),migrationEnv={...env,DB_PATH:oldDb,BACKUP_DIR:backupDir,UPLOAD_DIR:path.join(dir,"uploads")};
  const runInit=()=>spawnSync(process.execPath,[path.join(root,"server","init-db.js")],{cwd:root,env:migrationEnv,encoding:"utf8"});
  const init=runInit();assert.equal(init.status,0,init.stdout+"\n"+init.stderr);
  const old=new Database(oldDb);
  try{old.exec("DROP TABLE seo_competitor_external_reports; DROP TABLE seo_competitor_snapshots; DROP TABLE seo_competitors;");old.prepare("INSERT INTO seo_keywords(id,phrase,phrase_key,language,source,revision) VALUES('preserved-comp-key','Preserved phrase','preserved phrase','en','MANUAL','old')").run();}finally{old.close();}
  const migrated=runInit();assert.equal(migrated.status,0,migrated.stdout+"\n"+migrated.stderr);
  const names=fs.readdirSync(backupDir).filter(x=>x.startsWith("seo-competitors-pre-migration-"));assert.equal(names.length,1);
  const backup=new Database(path.join(backupDir,names[0]),{readonly:true});
  try{assert.equal(backup.pragma("integrity_check",{simple:true}),"ok");assert.equal(backup.prepare("SELECT phrase FROM seo_keywords WHERE id='preserved-comp-key'").get().phrase,"Preserved phrase");}finally{backup.close();}
  const current=new Database(oldDb);
  try{assert.equal(current.prepare("SELECT COUNT(*) n FROM seo_competitors").get().n,0);assert.equal(current.prepare("SELECT COUNT(*) n FROM seo_competitor_snapshots").get().n,0);assert.equal(current.prepare("SELECT revision FROM seo_keywords WHERE id='preserved-comp-key'").get().revision,"old");assert.deepEqual(current.pragma("foreign_key_check"),[]);}finally{current.close();}
});


test("external competitor evidence validates actual scope, attestation, device and metric semantics",async()=>{
 const row=db.prepare("SELECT id,origin FROM seo_competitors WHERE host_key='piano-competitor.example.com'").get();
 const base="/api/seo/competitors/"+row.id+"/evidence",common={source_name:"Authorized fixture export",source_reference:"Isolated CSV fixture",observed_date:new Date().toISOString().slice(0,10)};
 for(const auth of [worker,manager])assert.equal((await request(base,{auth})).status,403);
 assert.equal((await request(base,{auth:null})).status,401);
 const serp={...common,kind:"SERP",csv:"phrase,language,country,region,device,rank,checked_depth,url\r\nPiano tuning,en,US,New York,MOBILE,7,100,"+row.origin+"/repairs\r\nPiano restoration,en,US,New York,DESKTOP,,100,\r\n"};
 const preview=await request(base+"/import",{method:"POST",body:{...serp,preview:true}});
 assert.equal(preview.status,200,JSON.stringify(preview.data));assert.equal(preview.data.rows[0].rank,7);assert.equal(preview.data.rows[1].rank,null);assert.equal(preview.data.rows[1].status,"NOT_FOUND_WITHIN_DEPTH");
 assert.equal((await request(base)).data.items.length,0);
 assert.equal((await request(base+"/import",{method:"POST",body:{...serp,digest:preview.data.digest}})).status,409);
 assert.equal((await request(base+"/import",{method:"POST",body:{...serp,source_name:"changed",digest:preview.data.digest,attest:true}})).status,409);
 assert.equal((await request(base+"/import",{method:"POST",body:{...serp,csv:serp.csv.replace(row.origin,"https://other.example.com"),preview:true}})).status,400);
 assert.equal((await request(base+"/import",{method:"POST",body:{...serp,csv:serp.csv.replace("7,100","101,100"),preview:true}})).status,400);
 const saved=await request(base+"/import",{method:"POST",body:{...serp,digest:preview.data.digest,attest:true}});
 assert.equal(saved.status,200,JSON.stringify(saved.data));assert.equal(saved.data.provenance,"ADMIN_DECLARED_NOT_PROVIDER_VERIFIED");
 const duplicate=await request(base+"/import",{method:"POST",body:{...serp,digest:preview.data.digest,attest:true}});assert.equal(duplicate.data.id,saved.data.id);assert.equal(duplicate.data.cached,true);
 assert.deepEqual((await request(base+"/"+saved.data.id)).data.rows,saved.data.rows);
 const other=[
  {...common,kind:"BACKLINKS",csv:"scope_url,backlinks,referring_domains\n"+row.origin+"/,150,20"},
  {...common,kind:"LAB_PERFORMANCE",csv:"url,device,performance_score,lcp_ms,cls,tbt_ms\n"+row.origin+"/,MOBILE,70,2600,0.12,350\n"+row.origin+"/,DESKTOP,92,1400,0.02,120"}
 ];
 for(const item of other){
  const p=await request(base+"/import",{method:"POST",body:{...item,preview:true}});assert.equal(p.status,200,JSON.stringify(p.data));
  const result=await request(base+"/import",{method:"POST",body:{...item,digest:p.data.digest,attest:true}});assert.equal(result.status,200,JSON.stringify(result.data));assert.equal(result.data.kind,item.kind);
 }
 assert.equal((await request(base)).data.items.length,3);
 assert.deepEqual(db.pragma("foreign_key_check"),[]);
});

test("actual Chrome external evidence CSV preview and confirmation",{timeout:60000},async()=>{
 await browserRun(async({send,evaluate,wait,errors})=>{
  await send("Page.addScriptToEvaluateOnNewDocument",{source:"if(location.origin==="+JSON.stringify(origin)+"){sessionStorage.setItem('kh_token',"+JSON.stringify(admin)+");localStorage.setItem('kh_language','en');window.confirm=()=>true;}"});
  await send("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:1,mobile:false});
  await send("Page.navigate",{url:origin+"/#seo"});await wait("!!document.querySelector('.seo-metric')","overview");
  await evaluate("document.querySelector('[data-seo-tab=competitors]').click()");await wait("!!document.querySelector('#seoCompSelected')","registry");
  const competitor=db.prepare("SELECT id,origin FROM seo_competitors WHERE host_key='piano-competitor.example.com'").get();
  await evaluate("(()=>{const s=document.querySelector('#seoCompSelected');s.value="+JSON.stringify(competitor.id)+";s.dispatchEvent(new Event('change',{bubbles:true}));return true})()");
  await wait("!!document.querySelector('#seoCompEvidenceForm')","evidence form");
  const content="scope_url,backlinks,referring_domains\n"+competitor.origin+"/,210,25";
  await evaluate("(()=>{const f=document.querySelector('#seoCompEvidenceForm');document.querySelector('#seoCompEvidence details').open=true;f.elements.kind.value='BACKLINKS';f.elements.kind.dispatchEvent(new Event('change',{bubbles:true}));f.elements.source_name.value='Browser fixture';f.elements.source_reference.value='Browser fixture report';const dt=new DataTransfer();dt.items.add(new File(["+JSON.stringify(content)+"],'fixture.csv',{type:'text/csv'}));f.elements.file.files=dt.files;f.elements.file.dispatchEvent(new Event('change',{bubbles:true}));f.requestSubmit();return true})()");
  await wait("document.querySelector('#seoCompEvidenceResult')?.innerText.includes('Preview (not saved)')","evidence preview");
  assert.equal(await evaluate("document.querySelector('#seoCompEvidenceImport').disabled"),true);
  await evaluate("document.querySelector('#seoCompEvidenceForm [name=attest]').click()");
  await wait("!document.querySelector('#seoCompEvidenceImport').disabled","attested evidence");
  await evaluate("document.querySelector('#seoCompEvidenceImport').click()");
  await wait("document.querySelector('#seoCompEvidenceResult')?.innerText.includes('Saved declared report')","evidence saved");
  assert.ok(await evaluate("document.querySelector('#seoCompEvidenceResult').innerText.includes('210')"));
  assert.deepEqual(errors,[]);
 });
});


test("audit routes enforce administrator access, explicit run confirmation and persistent single-run reservation",async()=>{
 for(const url of ["/api/seo/audits","/api/seo/audits/history","/api/seo/issues"]){
  for(const [auth,status] of [[null,401],[worker,403],[manager,403]])assert.equal((await request(url,{auth})).status,status);
  const r=await request(url);assert.equal(r.status,200);assert.equal(r.headers.get("cache-control"),"no-store");
 }
 assert.equal((await request("/api/seo/audits/run",{method:"POST",body:{}})).status,400);
 assert.equal((await request("/api/seo/audits/run",{method:"POST",body:{confirm:true,external_links:"yes"}})).status,400);
 const started=await request("/api/seo/audits/run",{method:"POST",body:{confirm:true,external_links:true,origin:"https://evil.example.com"}});
 assert.equal(started.status,200,JSON.stringify(started.data));assert.equal(started.data.origin,"https://klavierhaus.com");assert.equal(started.data.status,"PENDING");assert.ok(started.data.progress.published>=24);assert.equal(started.data.summary,null);
 assert.equal((await request("/api/seo/audits/run",{method:"POST",body:{confirm:true}})).status,409);
 assert.equal((await request("/api/seo/audits/"+started.data.id+"/step",{method:"POST",auth:worker,body:{}})).status,403);
 assert.equal((await request("/api/seo/audits/history/"+started.data.id+"/pages?limit=201")).status,400);
});

test("resumable full registry audit recognizes real findings and only successful verification resolves issues",{timeout:30000},async()=>{
 const {inventory,createAuditService}=require("../server/seo-audit-engine"),{createAuditNetwork}=require("../server/seo-audit-network");
 const own="https://klavierhaus.com",external="https://piano-competitor.example.com",NS="http://www.sitemaps.org/schemas/sitemap/0.9";
 const scope=inventory(db,own),published=scope.rows.filter(p=>p.kind==="PUBLISHED"),byUrl=new Map(scope.rows.map(p=>[p.url,p]));
 const rootPage=published.find(p=>p.url===own+"/"),otherPage=published.find(p=>p.expected.indexable&&p.expected.language==="en"&&p.url!==own+"/"),huPage=published.find(p=>p.expected.indexable&&p.expected.language==="hu");
 assert.ok(rootPage&&otherPage&&huPage);
 const response=(body="",status=200,headers={})=>({status,body,headers:{"content-type":"text/html; charset=utf-8",...headers},bytes:Buffer.byteLength(body),ttfb_ms:40,elapsed_ms:70});
 const htmlEsc=s=>String(s).replaceAll("&","&amp;").replaceAll('"',"&quot;").replaceAll("<","&lt;").replaceAll(">","&gt;");
 const sitemap=(urls)=>'<urlset xmlns="'+NS+'">'+urls.map(u=>'<url><loc>'+htmlEsc(u)+'</loc></url>').join("")+'</urlset>';
 let mode="bad",now=Date.now(),calls=[],networkBlocked=false;
 const network=createAuditNetwork({clock:()=>now,wait:async ms=>{now+=ms;},transport:async url=>{
  calls.push(url);const u=new URL(url);
  if(u.origin===external){
   if(u.pathname==="/robots.txt")return response("User-agent: *\nAllow: /",200,{"content-type":"text/plain"});
   if(u.pathname==="/audit-external")return response("",mode==="bad"||mode==="recur"?404:200);
   throw Error("Unexpected external request "+url);
  }
  assert.equal(u.origin,own);
  if(u.pathname==="/health")return response(JSON.stringify({status:"ok",service:"klavierhaus-public-website",indexing:mode==="bad"?"disabled":"enabled",erp_api:"configured"}),200,{"content-type":"application/json"});
  if(u.pathname==="/robots.txt"){
   let body="User-agent: *\nAllow: /\nSitemap: "+own+"/sitemap.xml\n";
   if(mode==="bad")body+="User-agent: Googlebot\nDisallow: "+new URL(huPage.url).pathname+"\n";
   if(mode==="unknown")body="User-agent: *\nDisallow: "+new URL(otherPage.url).pathname+"\n";
   return response(body,200,{"content-type":"text/plain"});
  }
  if(u.pathname==="/sitemap.xml"){
   let urls=published.filter(p=>p.expected.indexable).map(p=>p.url);
   if(mode==="bad"){urls=urls.filter(x=>x!==otherPage.url);urls.push(own+"/audit-unexpected");}
   return response(sitemap(urls),200,{"content-type":"application/xml"});
  }
  if(u.pathname==="/audit-fixture-missing"||u.pathname==="/audit-unexpected")return response("",404);
  if(networkBlocked)return response("",429);
  const page=byUrl.get(url);assert.ok(page,"unexpected target "+url);
  if(page.kind==="REDIRECT")return response("",308,{location:page.expected.destination});
  const e=page.expected,bad=mode==="bad"||mode==="recur",defect=bad&&url===otherPage.url,root=url===rootPage.url;
  if(mode==="bad"&&url===huPage.url)return response("",404);
  const title=defect?"":("Klavierhaus public page "+e.page_key+" "+e.language);
  const canonical=defect?own+"/wrong-canonical":e.canonical;
  const alt=defect?'<img src="/piano.png">':'<img src="/piano.png" alt="Piano">';
  const links=root?published.filter(p=>p.url!==url).map(p=>'<a href="'+htmlEsc(p.url)+'">Public page</a>').join(""):'<a href="/">Home</a>';
  const content='<html lang="'+e.language+'"><head><title>'+htmlEsc(title)+'</title><meta name="description" content="Detailed public page description for '+htmlEsc(e.page_key)+' '+e.language+' with relevant service information"><link rel="canonical" href="'+htmlEsc(canonical)+'">'+e.hreflang.map(h=>'<link rel="alternate" hreflang="'+h.language+'" href="'+htmlEsc(h.url)+'">').join("")+'<meta name="viewport" content="width=device-width, initial-scale=1"><meta property="og:title" content="Page"><script type="application/ld+json">{"@type":"WebPage"}</script>'+(defect?'<meta name="robots" content="noindex">':"")+'</head><body><main><h1>Public page</h1>'+alt+links+(root&&bad?'<a href="/audit-fixture-missing">Broken</a><a href="'+external+'/audit-external">External</a><a href="https://unapproved.example.com/private">Unapproved</a>':"")+'</main></body></html>';
  return response(content);
 }});
 const measurement={status:()=>[{provider:"SEARCH_CONSOLE",status:"BLOCKED_EXTERNAL_CONFIGURATION",last_sync_at:null}],indexing:()=>({status:"BLOCKED_EXTERNAL_CONFIGURATION",items:[]})};
 const service=createAuditService({db,store:{sync:()=>{}},websiteBaseUrl:env.WEBSITE_BASE_URL,origin:own,network,measurementService:measurement});
 const advance=async start=>{
  let run=start,rounds=0,done=0;
  while(["PENDING","RUNNING"].includes(run.status)&&rounds++<30){
   run=await service.step(run.id);assert.ok(run.progress.done>=done);done=run.progress.done;
  }
  assert.ok(["COMPLETE","PARTIAL"].includes(run.status),JSON.stringify({status:run.status,error:run.error_code,site:run.site}));
  assert.equal(run.progress.done,run.progress.total);assert.ok(rounds>1);
  return run;
 };
 const firstRow=(await request("/api/seo/audits")).data.active;
 const first=await advance(firstRow);assert.equal(first.status,"PARTIAL");
 assert.equal(first.summary.published_urls,published.length);assert.equal(first.summary.critical_cap,true);assert.ok(first.summary.score<=49);assert.ok(first.summary.coverage<100);
 assert.ok(first.progress.total>first.progress.published);assert.ok(first.summary.unknown>0);
 const rules=db.prepare("SELECT code,subject,outcome FROM seo_audit_results WHERE run_id=?").all(first.id);
 const check=(code,subject,outcome)=>assert.ok(rules.some(r=>r.code===code&&r.subject===subject&&r.outcome===outcome),code+" "+subject+" "+outcome);
 check("CONFIG_MISMATCH",own+"/","FAIL");check("NOINDEX",otherPage.url,"FAIL");check("TITLE_MISSING",otherPage.url,"FAIL");check("ALT_MISSING",otherPage.url,"FAIL");check("CANONICAL_WRONG",otherPage.url,"FAIL");check("SITEMAP_MISSING_URL",otherPage.url,"FAIL");check("HTTP_404",huPage.url,"FAIL");check("ROBOTS_BLOCK",huPage.url,"FAIL");check("BROKEN_INTERNAL_LINK",own+"/","FAIL");check("BROKEN_EXTERNAL_LINK",own+"/","FAIL");check("SITEMAP_UNEXPECTED_URL",own+"/audit-unexpected","FAIL");check("CWV_FIELD",otherPage.url,"UNKNOWN");
 assert.ok(!calls.some(u=>u.includes("unapproved.example.com")||u.includes("/admin")||u.includes("/preview")));
 const initialIssue=db.prepare("SELECT * FROM seo_issues WHERE code='TITLE_MISSING' AND subject=?").get(otherPage.url);
 assert.ok(initialIssue);const issuePath="/api/seo/issues/"+initialIssue.id;
 assert.equal((await request(issuePath,{auth:manager})).status,403);
 assert.equal((await request(issuePath,{method:"PATCH",body:{revision:initialIssue.revision,state:"RESOLVED"}})).status,409);
 assert.equal((await request(issuePath,{method:"PATCH",body:{revision:"stale",state:"VERIFICATION"}})).status,409);
 const pending=await request(issuePath,{method:"PATCH",body:{revision:initialIssue.revision,state:"VERIFICATION",note:"Fixture fix applied"}});
 assert.equal(pending.status,200);assert.equal(pending.data.state,"VERIFICATION");
 assert.equal((await request("/api/seo/audits/history/"+first.id+"/results?outcome=FAIL&severity=CRITICAL")).data.items.every(r=>r.outcome==="FAIL"&&r.severity==="CRITICAL"),true);
 const overview=await request("/api/seo/overview");assert.equal(overview.data.measurements.seo_health_score,first.summary.score);
 assert.ok(!JSON.stringify((await request("/api/seo/audits/history/"+first.id)).data.site.robots).includes("User-agent"));
 const age=id=>db.prepare("UPDATE seo_audit_runs SET started_at='2025-01-01T00:00:00.000Z' WHERE id=?").run(id);
 age(first.id);
 mode="unknown";now=Date.now();const unknown=await advance(service.start({confirm:true},"fixture"));
 assert.equal(db.prepare("SELECT state FROM seo_issues WHERE id=?").get(initialIssue.id).state,"VERIFICATION");
 assert.equal(db.prepare("SELECT outcome FROM seo_audit_results WHERE run_id=? AND code='TITLE_MISSING' AND subject=?").get(unknown.id,otherPage.url).outcome,"UNKNOWN");
 age(unknown.id);
 mode="fixed";now=Date.now();const fixedService=createAuditService({db,store:{sync:()=>{}},websiteBaseUrl:own,origin:own,network,measurementService:measurement});
 // Same network, corrected configured origin. All verified checks may now resolve.
 let fixed=fixedService.start({confirm:true},"fixture"),n=0;
 while(fixed.status==="PENDING"&&n++<30)fixed=await fixedService.step(fixed.id);
 assert.equal(fixed.status,"COMPLETE",JSON.stringify({status:fixed.status,error:fixed.error_code,summary:fixed.summary,site:fixed.site}));
 const resolved=await request(issuePath);assert.equal(resolved.data.state,"RESOLVED");assert.equal(resolved.data.occurrence_count,1);assert.ok(resolved.data.events.some(e=>e.event==="VERIFIED_RESOLVED"));
 assert.equal(db.prepare("SELECT state FROM seo_issues WHERE code='SITEMAP_UNEXPECTED_URL' AND subject=?").get(own+"/audit-unexpected").state,"RESOLVED");
 assert.equal(db.prepare("SELECT state FROM seo_issues WHERE code='BROKEN_EXTERNAL_LINK' AND subject=?").get(own+"/").state,"RESOLVED");
 assert.equal(fixed.summary.critical_cap,false);assert.ok(fixed.summary.score>first.summary.score);assert.equal(fixed.summary.score_status,"PROVISIONAL_LOWER_BOUND");
 age(fixed.id);mode="recur";now=Date.now();let recur=fixedService.start({confirm:true},"fixture");n=0;
 while(recur.status==="PENDING"&&n++<30)recur=await fixedService.step(recur.id);
 assert.ok(["COMPLETE","PARTIAL"].includes(recur.status));
 const reopened=await request(issuePath);assert.equal(reopened.data.state,"OPEN");assert.equal(reopened.data.occurrence_count,2);assert.ok(reopened.data.events.some(e=>e.event==="REOPENED"));
 assert.equal(db.prepare("SELECT COUNT(*) n FROM seo_issues WHERE code='TITLE_MISSING' AND subject=?").get(otherPage.url).n,1);
 age(recur.id);mode="fixed";networkBlocked=true;now=Date.now();calls=[];
 let limited=fixedService.start({confirm:true},"fixture");n=0;while(limited.status==="PENDING"&&n++<30)limited=await fixedService.step(limited.id);
 assert.equal(limited.status,"PARTIAL");assert.ok(limited.site.restricted_origins.includes(own));
 assert.equal(calls.filter(u=>!["/health","/robots.txt","/sitemap.xml"].includes(new URL(u).pathname)).length,1);
 assert.equal(db.prepare("SELECT state FROM seo_issues WHERE id=?").get(initialIssue.id).state,"OPEN");
 assert.deepEqual(db.pragma("foreign_key_check"),[]);
 // Keep the first meaningful result available for the browser test.
 age(limited.id);
});

test("actual Chrome technical audit, historical score, findings and verification workflow",{timeout:60000},async()=>{
 await browserRun(async({send,evaluate,wait,errors})=>{
  await send("Page.addScriptToEvaluateOnNewDocument",{source:"if(location.origin==="+JSON.stringify(origin)+"){sessionStorage.setItem('kh_token',"+JSON.stringify(admin)+");localStorage.setItem('kh_language','en');window.confirm=()=>true;}"});
  await send("Emulation.setDeviceMetricsOverride",{width:1440,height:900,deviceScaleFactor:1,mobile:false});
  await send("Page.navigate",{url:origin+"/#seo"});await wait("!!document.querySelector('.seo-metric')","overview");
  await evaluate("document.querySelector('[data-seo-tab=audit]').click()");await wait("!!document.querySelector('#seoAuditHistory')","audit screen");
  const saved=db.prepare("SELECT id FROM seo_audit_runs WHERE status='PARTIAL' AND json_extract(summary_json,'$.critical_cap')=1 AND json_extract(site_json,'$.health.indexing')='disabled'").get();
  assert.ok(saved);
  await evaluate("(()=>{document.querySelector('#seoAuditHistory').value="+JSON.stringify(saved.id)+";document.querySelector('#seoAuditLoad').click();return true})()");
  await wait("seoAuditState.runId==="+JSON.stringify(saved.id)+" && document.querySelector('#seoAuditSummary')?.innerText.includes('Critical finding: the score is capped at 49')","weighted score");
  assert.ok(await evaluate("document.querySelector('#seoAuditSummary').innerText.includes('49')"));
  await evaluate("document.querySelector('[data-audit-view=checks]').click()");
  await wait("!!document.querySelector('#seoAuditRows .seo-audit-row')","audit checks");
  await evaluate("(()=>{const f=document.querySelector('#seoAuditFilters');f.elements.outcome.value='UNKNOWN';f.requestSubmit();return true})()");
  await wait("document.querySelector('#seoAuditRows')?.innerText.includes('Not verified')","unknown filter");
  await evaluate("document.querySelector('[data-audit-view=issues]').click()");
  await wait("!!document.querySelector('[data-audit-issue]')","issue registry");
  await evaluate("document.querySelector('[data-audit-issue]').click()");
  await wait("!!document.querySelector('#seoAuditIssueForm')","issue workflow");
  await evaluate("(()=>{const f=document.querySelector('#seoAuditIssueForm');f.elements.state.value='IN_PROGRESS';f.elements.note.value='Chrome fixture workflow';f.requestSubmit();return true})()");
  await wait("document.querySelector('#seoAuditIssueDetail')?.innerText.includes('Chrome fixture workflow')","saved workflow");
  const evidence=process.env.SEO_BROWSER_EVIDENCE;
  for(const [width,height] of [[1440,900],[1024,768],[768,1024],[390,844],[320,720]]){
   await send("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:false});await sleep(100);
   assert.ok(await evaluate("(()=>{const e=document.querySelector('.seo-layout');return e&&e.scrollWidth<=e.clientWidth+2})()"),"audit layout overflow "+width);
   if(evidence&&(width===1440||width===390)){await evaluate("document.querySelector('#seoAuditSummary').scrollIntoView()");const snap=await send("Page.captureScreenshot",{format:"png"});fs.writeFileSync(path.join(evidence,"seo-audit-"+width+".png"),Buffer.from(snap.data,"base64"));}
  }
  assert.deepEqual(errors,[]);
 });
});

test("round 09 migration backs up preceding SEO tables and preserves data",()=>{
 const dir=path.join(temp,"audit-migration");fs.mkdirSync(dir,{recursive:true});
 const oldDb=path.join(dir,"old.sqlite"),backupDir=path.join(dir,"backups"),migrationEnv={...env,DB_PATH:oldDb,BACKUP_DIR:backupDir,UPLOAD_DIR:path.join(dir,"uploads")};
 const runInit=()=>spawnSync(process.execPath,[path.join(root,"server","init-db.js")],{cwd:root,env:migrationEnv,encoding:"utf8"});
 const init=runInit();assert.equal(init.status,0,init.stdout+"\n"+init.stderr);
 const old=new Database(oldDb);
 try{old.exec("DROP TABLE seo_issue_events; DROP TABLE seo_issues; DROP TABLE seo_audit_results; DROP TABLE seo_audit_pages; DROP TABLE seo_audit_runs;");old.prepare("INSERT INTO seo_keywords(id,phrase,phrase_key,language,source,revision) VALUES('preserved-audit-key','Preserved phrase','preserved phrase','en','MANUAL','old')").run();}finally{old.close();}
 const migrated=runInit();assert.equal(migrated.status,0,migrated.stdout+"\n"+migrated.stderr);
 const names=fs.readdirSync(backupDir).filter(x=>x.startsWith("seo-audit-pre-migration-"));assert.equal(names.length,1);
 const backup=new Database(path.join(backupDir,names[0]),{readonly:true});
 try{assert.equal(backup.pragma("integrity_check",{simple:true}),"ok");assert.equal(backup.prepare("SELECT phrase FROM seo_keywords WHERE id='preserved-audit-key'").get().phrase,"Preserved phrase");}finally{backup.close();}
 const current=new Database(oldDb);
 try{assert.equal(current.prepare("SELECT COUNT(*) n FROM seo_audit_runs").get().n,0);assert.equal(current.prepare("SELECT revision FROM seo_keywords WHERE id='preserved-audit-key'").get().revision,"old");assert.deepEqual(current.pragma("foreign_key_check"),[]);}finally{current.close();}
});


test("actual ERP audit step honors live-equivalent robots fixture without issuing content requests",{timeout:30000},async()=>{
 const https=require("node:https"),dns=require("node:dns").promises,{EventEmitter}=require("node:events"),{Readable}=require("node:stream");
 const priorRequest=https.request,priorLookup=dns.lookup,calls=[];
 https.request=function(options,callback){
  if(options.hostname!=="klavierhaus.com")return priorRequest.call(this,options,callback);
  calls.push(options.path);const req=new EventEmitter();req.destroy=()=>{};
  req.end=()=>queueMicrotask(()=>{
   options.lookup(options.hostname,{all:true},(error,items)=>{assert.ifError(error);assert.deepEqual(items,[{address:"8.8.8.8",family:4}]);});
   const socket=new EventEmitter();socket.remoteAddress="8.8.8.8";req.emit("socket",socket);socket.emit("secureConnect");
   const body=options.path==="/health"?JSON.stringify({status:"ok",service:"klavierhaus-public-website",indexing:"disabled",erp_api:"configured"}):options.path==="/robots.txt"?"User-agent: *\nDisallow: /":"";
   const res=Readable.from([Buffer.from(body)]);res.statusCode=options.path==="/sitemap.xml"?404:200;res.headers={"content-type":options.path==="/health"?"application/json":"text/plain"};callback(res);
  });return req;
 };
 dns.lookup=async function(host,options){if(host==="klavierhaus.com")return [{address:"8.8.8.8",family:4}];return priorLookup.call(this,host,options);};
 try{
  db.prepare("UPDATE seo_audit_runs SET started_at='2025-01-01T00:00:00Z'").run();
  const start=await request("/api/seo/audits/run",{method:"POST",body:{confirm:true}});
  assert.equal(start.status,200,JSON.stringify(start.data));let run=start.data,n=0;
  while(run.status==="PENDING"&&n++<20){
   const next=await request("/api/seo/audits/"+run.id+"/step",{method:"POST",body:{}});assert.equal(next.status,200,JSON.stringify(next.data));run=next.data;
  }
  assert.equal(run.status,"PARTIAL");assert.equal(run.progress.done,run.progress.total);assert.ok(n>1);
  assert.deepEqual(calls,["/health","/robots.txt","/sitemap.xml"]);
  assert.equal(run.summary.html_published,0);assert.equal(run.summary.critical_cap,true);
  const robots=await request("/api/seo/audits/history/"+run.id+"/results?code=ROBOTS_BLOCK&outcome=FAIL");
  assert.ok(robots.data.total>0);assert.ok(robots.data.items.every(r=>r.detail.googlebot_allowed===false));
  db.prepare("UPDATE seo_audit_runs SET started_at='2025-01-01T00:00:00Z' WHERE id=?").run(run.id);
  const cancelStart=await request("/api/seo/audits/run",{method:"POST",body:{confirm:true}});
  assert.equal(cancelStart.status,200);
  assert.equal((await request("/api/seo/audits/"+cancelStart.data.id+"/cancel",{auth:worker,method:"POST",body:{}})).status,403);
  const cancelled=await request("/api/seo/audits/"+cancelStart.data.id+"/cancel",{method:"POST",body:{}});
  assert.equal(cancelled.data.status,"CANCELLED");assert.equal(cancelled.data.summary,null);
  assert.deepEqual(db.pragma("foreign_key_check"),[]);
 }finally{https.request=priorRequest;dns.lookup=priorLookup;}
});


test("runtime endpoints enforce real ERP privileges, configuration gates and exact performance scope",async()=>{
 const urls=["/api/seo/performance","/api/seo/performance/history?source=CRUX&scope=ORIGIN&device=MOBILE","/api/seo/alerts","/api/seo/scheduler","/api/seo/scheduler/history"];
 for(const url of urls){
  for(const [auth,status] of [[null,401],[worker,403],[manager,403]])assert.equal((await request(url,{auth})).status,status,url);
  const ok=await request(url);assert.equal(ok.status,200,JSON.stringify(ok.data));assert.equal(ok.headers.get("cache-control"),"no-store");
 }
 const status=(await request("/api/seo/scheduler")).data;
 assert.equal(status.runtime_enabled,false);assert.equal(status.status,"DISABLED");assert.equal(status.jobs.length,15);
 assert.equal(status.jobs.find(j=>j.job_key==="COMPETITORS").enabled,false);assert.equal(status.jobs.find(j=>j.job_key==="KEYWORD_VOLUME").enabled,false);
 const job=status.jobs.find(j=>j.job_key==="COMPETITORS"),endpoint="/api/seo/scheduler/jobs/COMPETITORS";
 assert.equal((await request(endpoint,{method:"PUT",body:{revision:job.revision,enabled:true}})).status,403);
 assert.equal((await request(endpoint,{auth:superadmin,method:"PUT",body:{revision:"stale",enabled:true}})).status,409);
 const enabled=await request(endpoint,{auth:superadmin,method:"PUT",body:{revision:job.revision,enabled:true}});
 assert.equal(enabled.status,200);assert.equal(enabled.data.enabled,true);
 assert.equal((await request(endpoint+"/queue",{auth:superadmin,method:"POST",body:{confirm:true}})).data.error,"SEO_SCHEDULER_RUNTIME_DISABLED");
 const disabled=await request(endpoint,{auth:superadmin,method:"PUT",body:{revision:enabled.data.revision,enabled:false}});assert.equal(disabled.data.enabled,false);
 const body={source:"CRUX",scope:"URL",target:"https://klavierhaus.com/",device:"MOBILE",confirm:true};
 assert.equal((await request("/api/seo/performance/measure",{method:"POST",auth:worker,body})).status,403);
 assert.equal((await request("/api/seo/performance/measure",{method:"POST",body:{...body,target:"https://evil.example.com/"}})).data.error,"SEO_PERFORMANCE_TARGET_NOT_PUBLISHED");
 assert.equal((await request("/api/seo/performance/measure",{method:"POST",body:{...body,confirm:false}})).data.error,"SEO_PERFORMANCE_CONFIRMATION_REQUIRED");
 assert.equal((await request("/api/seo/performance/measure",{method:"POST",body})).data.error,"SEO_PERFORMANCE_DISABLED");
 const cfg=(await request("/api/seo/performance")).data.configuration;assert.equal(cfg.crux.configured,false);
});

test("actual ERP performance endpoints use isolated CrUX provider responses, persist measurements and generate admin alerts",async()=>{
 const prior=global.fetch,keys=["SEO_CRUX_ENABLED","SEO_CRUX_API_KEY"],saved=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
 const scope="https://klavierhaus.com/",now=new Date(Date.now()-2*86400000),start=new Date(now.getTime()-27*86400000);
 const date=d=>({year:d.getUTCFullYear(),month:d.getUTCMonth()+1,day:d.getUTCDate()});
 let mode="bad",calls=0;
 process.env.SEO_CRUX_ENABLED="true";process.env.SEO_CRUX_API_KEY="isolated-crux-fixture-secret";
 global.fetch=async(url,options)=>{
  if(new URL(String(url)).hostname!=="chromeuxreport.googleapis.com")return prior(url,options);
  calls++;const u=new URL(String(url)),body=JSON.parse(options.body);assert.equal(u.searchParams.get("key"),"isolated-crux-fixture-secret");assert.equal(options.redirect,"error");
  assert.ok(body.url===scope||body.origin==="https://klavierhaus.com");
  const p75=v=>({percentiles:{p75:v}});
  const r={record:{key:{...(body.url?{url:body.url}:{origin:body.origin}),formFactor:body.formFactor},collectionPeriod:{firstDate:date(start),lastDate:date(now)},metrics:{largest_contentful_paint:p75(mode==="bad"?4300:1900),interaction_to_next_paint:p75(150),cumulative_layout_shift:p75("0.07")}}};
  return new Response(JSON.stringify(r),{status:200,headers:{"content-type":"application/json"}});
 };
 try{
  const args={source:"CRUX",scope:"URL",target:scope,device:"MOBILE",confirm:true},path="/api/seo/performance/measure";
  const bad=await request(path,{method:"POST",body:args});
  assert.equal(bad.status,200,JSON.stringify(bad.data));assert.equal(bad.data.status,"SUCCESS");assert.equal(bad.data.result.verdict,"FAIL");assert.equal(bad.data.result.metrics.lcp_ms,4300);assert.equal(calls,1);
  const cached=await request(path,{method:"POST",body:args});assert.equal(cached.data.cached,true);assert.equal(calls,1);
  const alert=db.prepare("SELECT * FROM seo_alerts WHERE source='PERFORMANCE' AND code='CWV_MOBILE' AND subject=?").get(scope);
  assert.ok(alert);assert.equal(alert.state,"ACTIVE");assert.equal(alert.occurrences,1);
  const n=db.prepare("SELECT id FROM notification_events WHERE category='SEO_ALERT' AND entity_id='PERFORMANCE:CWV_MOBILE' AND resolved_at IS NULL").get();assert.ok(n);
  const recipients=db.prepare("SELECT user_id FROM notification_recipients WHERE notification_id=?").all(n.id).map(r=>r.user_id);
  assert.ok(recipients.includes("SEO-ADMIN"));assert.ok(recipients.includes("SEO-SUPER"));assert.ok(!recipients.includes("SEO-WORKER"));assert.ok(!recipients.includes("SEO-MANAGER"));
  const history=await request("/api/seo/performance/history?"+new URLSearchParams({source:"CRUX",scope:"URL",target:scope,device:"MOBILE"}));
  assert.equal(history.data.items.length,1);assert.equal(history.data.items[0].result.verdict,"FAIL");assert.ok(!JSON.stringify(history.data).includes("isolated-crux-fixture-secret"));
  const detail=await request("/api/seo/alerts/"+alert.id);assert.equal(detail.status,200);assert.equal(detail.data.events[0].event,"DETECTED");
  assert.equal((await request("/api/seo/alerts/"+alert.id,{auth:worker})).status,403);
  db.prepare("UPDATE seo_performance_measurements SET started_at='2025-01-01T00:00:00.000Z' WHERE id=?").run(bad.data.id);
  mode="good";const fixed=await request(path,{method:"POST",body:args});assert.equal(fixed.data.result.verdict,"PASS");assert.equal((await request("/api/seo/alerts/"+alert.id)).data.state,"RESOLVED");assert.ok(db.prepare("SELECT resolved_at FROM notification_events WHERE id=?").get(n.id).resolved_at);
  const desktop=await request(path,{method:"POST",body:{...args,device:"DESKTOP"}});assert.equal(desktop.data.result.verdict,"PASS");
  const aggregate=await request(path,{method:"POST",body:{source:"CRUX",scope:"ORIGIN",device:"MOBILE",confirm:true}});assert.equal(aggregate.data.result.scope,"ORIGIN");
  assert.equal(calls,4);
  // A separate active alert for browser and deep-link verification.
  mode="bad";db.prepare("UPDATE seo_performance_measurements SET started_at='2025-01-02T00:00:00.000Z' WHERE id=?").run(desktop.data.id);
  const recur=await request(path,{method:"POST",body:{...args,device:"DESKTOP"}});assert.equal(recur.data.result.verdict,"FAIL");
 }finally{global.fetch=prior;for(const k of keys){if(saved[k]===undefined)delete process.env[k];else process.env[k]=saved[k];}}
});

test("actual Chrome performance history, alert deep link, superadmin scheduler controls and responsive layout",{timeout:60000},async()=>{
 await browserRun(async({send,evaluate,wait,errors})=>{
  await send("Page.addScriptToEvaluateOnNewDocument",{source:"if(location.origin==="+JSON.stringify(origin)+"){sessionStorage.setItem('kh_token',"+JSON.stringify(superadmin)+");localStorage.setItem('kh_language','en');window.confirm=()=>true;}"});
  await send("Emulation.setDeviceMetricsOverride",{width:1440,height:900,deviceScaleFactor:1,mobile:false});
  await send("Page.navigate",{url:origin+"/?view=seo&seo=alerts"});
  await wait("!!document.querySelector('#seoAlertFilter')","SEO alerts direct link");
  await wait("!!document.querySelector('[data-seo-alert]')","active alerts");
  assert.equal(await evaluate("document.querySelector('[data-job-queue=HEALTH]').disabled"),true);
  assert.ok(await evaluate("document.querySelector('#seoContent').innerText.includes('Server-side scheduler')"));
  const alert=db.prepare("SELECT id FROM seo_alerts WHERE source='PERFORMANCE' AND state='ACTIVE' LIMIT 1").get();assert.ok(alert);
  await evaluate("(()=>{const f=document.querySelector('#seoAlertFilter');f.elements.state.value='ACTIVE';f.elements.severity.value='HIGH';f.requestSubmit();return true})()");
  // Open the first available high alert, not an arbitrary unrendered page.
  await wait("!!document.querySelector('[data-seo-alert]')","high alert");
  await evaluate("document.querySelector('[data-seo-alert]').click()");await wait("!!document.querySelector('#seoAlertDetail .seo-audit-issue')","alert detail");
  const evidence=process.env.SEO_BROWSER_EVIDENCE;
  for(const [width,height] of [[1440,900],[1024,768],[768,1024],[390,844],[320,720]]){
   await send("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:false});await sleep(100);
   assert.ok(await evaluate("(()=>{const e=document.querySelector('.seo-layout');return e&&e.scrollWidth<=e.clientWidth+2})()"),"alerts layout overflow "+width);
   if(evidence&&(width===1440||width===390)){await evaluate("document.querySelector('#seoContent').scrollIntoView()");const snap=await send("Page.captureScreenshot",{format:"png"});fs.writeFileSync(path.join(evidence,"seo-alerts-"+width+".png"),Buffer.from(snap.data,"base64"));}
  }
  await evaluate("document.querySelector('[data-seo-tab=performance]').click()");await wait("!!document.querySelector('#seoPerfForm')","performance screen");
  await wait("document.querySelector('#seoPerfLatest')?.innerText.includes('Chrome UX Report')","origin observation");
  assert.equal(await evaluate("document.querySelector('#seoPerfRun').disabled"),true);
  await evaluate("(()=>{const f=document.querySelector('#seoPerfForm');f.elements.scope.value='URL';f.elements.target.value='https://klavierhaus.com/';f.elements.device.value='DESKTOP';f.elements.device.dispatchEvent(new Event('change',{bubbles:true}));return true})()");
  await wait("document.querySelector('#seoPerfLatest')?.innerText.includes('4,300')||document.querySelector('#seoPerfLatest')?.innerText.includes('4300')","desktop fixture");
  for(const [width,height] of [[1440,900],[1024,768],[768,1024],[390,844],[320,720]]){
   await send("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:false});await sleep(100);
   assert.ok(await evaluate("(()=>{const e=document.querySelector('.seo-layout');return e&&e.scrollWidth<=e.clientWidth+2})()"),"performance layout overflow "+width);
   if(evidence&&(width===1440||width===390)){await evaluate("document.querySelector('#seoPerfLatest').scrollIntoView()");const snap=await send("Page.captureScreenshot",{format:"png"});fs.writeFileSync(path.join(evidence,"seo-performance-"+width+".png"),Buffer.from(snap.data,"base64"));}
  }
  assert.deepEqual(errors,[]);
 });
});

test("round 10 migration backs up preceding audit data and adds runtime tables",()=>{
 const dir=path.join(temp,"runtime-migration");fs.mkdirSync(dir,{recursive:true});
 const oldDb=path.join(dir,"old.sqlite"),backupDir=path.join(dir,"backups"),migrationEnv={...env,DB_PATH:oldDb,BACKUP_DIR:backupDir,UPLOAD_DIR:path.join(dir,"uploads")};
 const runInit=()=>spawnSync(process.execPath,[path.join(root,"server","init-db.js")],{cwd:root,env:migrationEnv,encoding:"utf8"});
 const init=runInit();assert.equal(init.status,0,init.stdout+"\n"+init.stderr);
 const old=new Database(oldDb);
 try{old.exec("DROP TABLE seo_alert_events; DROP TABLE seo_alerts; DROP TABLE seo_runtime_state; DROP TABLE seo_job_runs; DROP TABLE seo_scheduled_jobs; DROP TABLE seo_performance_measurements;");old.prepare("INSERT INTO seo_keywords(id,phrase,phrase_key,language,source,revision) VALUES('preserved-runtime-key','Preserved phrase','preserved phrase','en','MANUAL','old')").run();}finally{old.close();}
 const migrated=runInit();assert.equal(migrated.status,0,migrated.stdout+"\n"+migrated.stderr);
 const names=fs.readdirSync(backupDir).filter(x=>x.startsWith("seo-runtime-pre-migration-"));assert.equal(names.length,1);
 const backup=new Database(path.join(backupDir,names[0]),{readonly:true});
 try{assert.equal(backup.pragma("integrity_check",{simple:true}),"ok");assert.equal(backup.prepare("SELECT phrase FROM seo_keywords WHERE id='preserved-runtime-key'").get().phrase,"Preserved phrase");}finally{backup.close();}
 const current=new Database(oldDb);
 try{assert.equal(current.prepare("SELECT COUNT(*) n FROM seo_scheduled_jobs").get().n,0);assert.equal(current.prepare("SELECT revision FROM seo_keywords WHERE id='preserved-runtime-key'").get().revision,"old");assert.deepEqual(current.pragma("foreign_key_check"),[]);}finally{current.close();}
});


test("ERP startServer launches and stops the durable scheduler without a browser",{timeout:15000},async()=>{
 const original=process.env.SEO_SCHEDULER_ENABLED,previous=db.prepare("SELECT job_key,enabled,next_run_at FROM seo_scheduled_jobs").all();
 let running;
 try{
  db.prepare("UPDATE seo_scheduled_jobs SET enabled=0").run();
  db.prepare("UPDATE seo_scheduled_jobs SET enabled=1,next_run_at=? WHERE job_key='ALERT_RECONCILE'").run(new Date().toISOString());
  process.env.SEO_SCHEDULER_ENABLED="true";
  const runtime=require("../server/index.js");
  assert.ok(runtime.backgroundStatus().every(x=>!x.running&&!x.in_flight),"imported test app must not launch workers");
  running=runtime.startServer(0);
  await waitFor(async()=>{const r=(await request("/api/seo/scheduler")).data;return r.process_running&&r.heartbeat_fresh&&r.jobs.find(j=>j.job_key==="ALERT_RECONCILE").last_status==="SUCCESS";},"ERP server scheduler execution");
  assert.ok(db.prepare("SELECT 1 FROM seo_job_runs WHERE job_key='ALERT_RECONCILE' AND status='SUCCESS'").get());
  assert.ok(runtime.backgroundStatus().every(x=>x.running));
  await new Promise(resolve=>running.close(resolve));running=null;
  await runtime.stopBackgroundTasks();
  assert.ok(runtime.backgroundStatus().every(x=>!x.running&&!x.in_flight));
  assert.equal((await request("/api/seo/scheduler")).data.process_running,false);
 }finally{
  if(running)await new Promise(resolve=>running.close(resolve));
  if(original===undefined)delete process.env.SEO_SCHEDULER_ENABLED;else process.env.SEO_SCHEDULER_ENABLED=original;
  const restore=db.prepare("UPDATE seo_scheduled_jobs SET enabled=?,next_run_at=? WHERE job_key=?");for(const r of previous)restore.run(r.enabled,r.next_run_at,r.job_key);
 }
});


test("management dashboard/report APIs authorize administrators, synchronize exact period, and export immutable evidence",async()=>{
 const urls=["/api/seo/dashboard","/api/seo/reports"];
 for(const url of urls){
  for(const [auth,status] of [[null,401],[worker,403],[manager,403]])assert.equal((await request(url,{auth})).status,status);
  const ok=await request(url);assert.equal(ok.status,200,JSON.stringify(ok.data));assert.equal(ok.headers.get("cache-control"),"no-store");
 }
 assert.equal((await request("/api/seo/dashboard?days=8")).status,400);
 assert.equal((await request("/api/seo/reports",{method:"POST",body:{kind:"CUSTOM",days:7}})).data.error,"SEO_REPORT_CONFIRMATION_REQUIRED");
 assert.equal((await request("/api/seo/reports",{method:"POST",auth:worker,body:{kind:"CUSTOM",days:7,confirm:true}})).status,403);
 assert.equal((await request("/api/seo/dashboard/sync",{method:"POST",body:{provider:"GA4",window:"current",dimension:"query",days:7,confirm:true}})).status,400);
 const saved=global.fetch,calls=[],range=(await request("/api/seo/dashboard?days=7")).data.period;
 const gaNames=["sessions","totalUsers","engagedSessions","engagementRate"];
 global.fetch=async(url,init={})=>{
  const u=new URL(String(url));if(u.hostname==="127.0.0.1"||u.hostname==="localhost")return saved(url,init);
  calls.push(u.hostname);
  if(u.hostname==="oauth2.googleapis.com")return Response.json({access_token:"reporting-fixture-access",expires_in:3600,token_type:"Bearer"});
  if(u.hostname==="analyticsdata.googleapis.com"){
   const body=JSON.parse(init.body),p=body.dateRanges[0],cur=p.startDate===range.current.start;
   assert.ok(cur||p.startDate===range.previous.start);assert.equal(p.endDate,cur?range.current.end:range.previous.end);
   assert.equal(body.dimensionFilter.filter.stringFilter.value,"Organic Search");
   const row={...(body.dimensions?{dimensionValues:[{value:p.startDate.replaceAll("-","")}]}:{}),metricValues:(cur?[120,90,84,.7]:[80,60,48,.6]).map(value=>({value:String(value)}))};
   return Response.json({metricHeaders:gaNames.map(name=>({name})),metadata:{timeZone:"America/New_York"},rows:[row]});
  }
  throw Error("Unexpected reporting provider call");
 };
 try{
  const blocked=await request("/api/seo/dashboard/sync",{method:"POST",body:{provider:"SEARCH_CONSOLE",window:"current",dimension:"date",days:7,confirm:true}});
  assert.equal(blocked.status,409,JSON.stringify(blocked.data));assert.equal(blocked.data.error,"SEO_REPORT_PROPERTY_SCOPE_MISMATCH");
  for(const window of ["current","previous"]){
   const r=await request("/api/seo/dashboard/sync",{method:"POST",body:{provider:"GA4",window,dimension:"date",days:7,confirm:true}});
   assert.equal(r.status,200,JSON.stringify(r.data));assert.equal(r.data.measurement.result.totals.sessions,window==="current"?120:80);
  }
  assert.equal(calls.filter(x=>x==="analyticsdata.googleapis.com").length,4);
  const d=await request("/api/seo/dashboard?days=7");
  assert.equal(d.data.providers.SEARCH_CONSOLE.current.status,"SCOPE_MISMATCH");assert.equal(d.data.providers.SEARCH_CONSOLE.current.totals,null);
  assert.equal(d.data.providers.GA4.comparable,true);assert.equal(d.data.providers.GA4.comparison.sessions.absolute,40);assert.equal(d.data.providers.GA4.comparison.totalUsers.absolute,30);
  assert.equal(d.data.report_status,"PARTIAL");
  const count=calls.length,generated=await request("/api/seo/reports",{method:"POST",body:{kind:"CUSTOM",days:7,confirm:true}});
  assert.equal(generated.status,200,JSON.stringify(generated.data));const r=generated.data.report;
  assert.equal(r.status,"PARTIAL");assert.equal(r.period_start,range.current.start);assert.equal(r.sha256.length,64);assert.equal(calls.length,count);
  const reportPath="/api/seo/reports/"+r.id;
  assert.equal((await request(reportPath,{auth:manager})).status,403);
  const stored=await request(reportPath);assert.deepEqual(stored.data.snapshot,r.snapshot);
  const csv=await fetch(origin+reportPath+"/export?format=csv",{headers:{Authorization:"Bearer "+admin}});
  assert.equal(csv.status,200);assert.equal(csv.headers.get("cache-control"),"no-store");assert.match(csv.headers.get("content-disposition"),/attachment; filename="klavierhaus-seo-/);
  const csvText=await csv.text();assert.match(csvText,/section,scope,period_start/);assert.match(csvText,/"GA4","current"/);assert.ok(!csvText.includes("reporting-fixture-access"));
  const json=await request(reportPath+"/export?format=json");assert.equal(json.data.sha256,r.sha256);
  assert.equal((await request(reportPath+"/export?format=html")).status,400);
  assert.equal((await request(reportPath+"/export?format=json",{auth:worker})).status,403);
  assert.equal((await request("/api/seo/reports?kind=CUSTOM")).data.total,1);
  assert.equal(calls.length,count);
 }finally{global.fetch=saved;}
});

test("actual Chrome management dashboard, period selector, dated chart, report generation and downloads",{timeout:60000},async()=>{
 await browserRun(async({send,evaluate,wait,errors})=>{
  await send("Page.addScriptToEvaluateOnNewDocument",{source:"if(location.origin==="+JSON.stringify(origin)+"){sessionStorage.setItem('kh_token',"+JSON.stringify(superadmin)+");localStorage.setItem('kh_language','en');window.confirm=()=>true;}"});
  await send("Emulation.setDeviceMetricsOverride",{width:1440,height:900,deviceScaleFactor:1,mobile:false});
  await send("Page.navigate",{url:origin+"/#seo"});await wait("!!document.querySelector('#seoDashboardForm')","dashboard");
  await wait("!!document.querySelector('#seoReportPeriodSummary')","initial saved snapshot");
  await evaluate("document.querySelector('#seoDashboardPresets [data-report-days=\"7\"]').click()");
  await wait("document.querySelector('#seoReportPeriodSummary')?.innerText.includes('7 days')&&!!document.querySelector('.seo-chart-current-point')","exact seven-day report and chart");
  assert.ok(await evaluate("document.querySelector('#seoDashboardResults').innerText.includes('Organic sessions')"));
  assert.equal(await evaluate("document.querySelector('[data-report-sync=SEARCH_CONSOLE]').disabled"),true);
  const evidence=process.env.SEO_BROWSER_EVIDENCE;
  for(const [width,height] of [[1440,900],[1024,768],[768,1024],[390,844],[320,720]]){
   await send("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:false});await sleep(100);
   assert.ok(await evaluate("(()=>{const e=document.querySelector('.seo-layout');return e&&e.scrollWidth<=e.clientWidth+2})()"),"dashboard overflow "+width);
   if(evidence&&(width===1440||width===390)){await evaluate("document.querySelector('.seo-report-chart svg').scrollIntoView({block:'center'})");const snap=await send("Page.captureScreenshot",{format:"png"});fs.writeFileSync(path.join(evidence,"seo-dashboard-"+width+".png"),Buffer.from(snap.data,"base64"));}
  }
  await evaluate("document.querySelector('[data-seo-tab=reports]').click()");
  await wait("!!document.querySelector('#seoReportForm')&&!!document.querySelector('[data-report-open]')","saved management reports");
  await evaluate("document.querySelector('#seoReportForm').requestSubmit()");
  await wait("document.querySelector('#seoReportMessage')?.textContent==='Report saved.'&&!!document.querySelector('[data-export-report=csv]')","manual report saved");
  const count=(await request("/api/seo/reports?kind=CUSTOM")).data.total;assert.equal(count,2);
  // Intercept the download click after the real authenticated export response is returned.
  await evaluate("(()=>{window.__reportDownloads=[];const original=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=function(){if(this.download){window.__reportDownloads.push(this.download);return;}return original.call(this);};return true})()");
  await evaluate("document.querySelector('[data-export-report=csv]').click()");await wait("window.__reportDownloads?.some(x=>x.endsWith('.csv'))","CSV download");
  await evaluate("document.querySelector('[data-export-report=json]').click()");await wait("window.__reportDownloads?.some(x=>x.endsWith('.json'))","JSON download");
  for(const [width,height] of [[1440,900],[1024,768],[768,1024],[390,844],[320,720]]){
   await send("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:false});await sleep(100);
   assert.ok(await evaluate("(()=>{const e=document.querySelector('.seo-layout');return e&&e.scrollWidth<=e.clientWidth+2})()"),"report overflow "+width);
   if(evidence&&(width===1440||width===390)){await evaluate("document.querySelector('#seoReportDetail').scrollIntoView()");const snap=await send("Page.captureScreenshot",{format:"png"});fs.writeFileSync(path.join(evidence,"seo-reports-"+width+".png"),Buffer.from(snap.data,"base64"));}
  }
  await evaluate("setLanguage('hu',{save:false})");await wait("document.querySelector('#seoReportForm')?.innerText.includes('Riporttípus')","Hungarian report UI");
  assert.deepEqual(errors,[]);
 });
});

test("round 11 migration backs up scheduler data and adds immutable reports without data loss",()=>{
 const dir=path.join(temp,"reporting-migration");fs.mkdirSync(dir,{recursive:true});
 const oldDb=path.join(dir,"old.sqlite"),backupDir=path.join(dir,"backups"),migrationEnv={...env,DB_PATH:oldDb,BACKUP_DIR:backupDir,UPLOAD_DIR:path.join(dir,"uploads")};
 const runInit=()=>spawnSync(process.execPath,[path.join(root,"server","init-db.js")],{cwd:root,env:migrationEnv,encoding:"utf8"});
 const init=runInit();assert.equal(init.status,0,init.stdout+"\n"+init.stderr);
 const old=new Database(oldDb);
 try{old.exec("DROP TABLE seo_reports");old.prepare("INSERT INTO seo_scheduled_jobs(job_key,enabled,interval_seconds,next_run_at,revision,cursor_json) VALUES('HEALTH',1,900,'2026-11-29T00:00:00Z','preserved','{}')").run();}finally{old.close();}
 const migrated=runInit();assert.equal(migrated.status,0,migrated.stdout+"\n"+migrated.stderr);
 const names=fs.readdirSync(backupDir).filter(x=>x.startsWith("seo-reporting-pre-migration-"));assert.equal(names.length,1);
 const backup=new Database(path.join(backupDir,names[0]),{readonly:true});
 try{assert.equal(backup.pragma("integrity_check",{simple:true}),"ok");assert.equal(backup.prepare("SELECT revision FROM seo_scheduled_jobs WHERE job_key='HEALTH'").get().revision,"preserved");}finally{backup.close();}
 const current=new Database(oldDb);
 try{assert.equal(current.prepare("SELECT COUNT(*) n FROM seo_reports").get().n,0);assert.equal(current.prepare("SELECT revision FROM seo_scheduled_jobs WHERE job_key='HEALTH'").get().revision,"preserved");assert.deepEqual(current.pragma("foreign_key_check"),[]);}finally{current.close();}
});


test("admin theme acceptance: all views, SEO tabs, shared overlays and persisted user preference",{timeout:120000},async()=>{
 await browserRun(async({send,evaluate,wait,errors})=>{
  await send("Page.addScriptToEvaluateOnNewDocument",{source:"if(location.origin==="+JSON.stringify(origin)+"){sessionStorage.setItem('kh_token',"+JSON.stringify(superadmin)+");localStorage.setItem('kh_language','en');window.confirm=()=>true;}"});
  await send("Emulation.setDeviceMetricsOverride",{width:1440,height:900,deviceScaleFactor:1,mobile:false});
  await send("Page.navigate",{url:origin+"/#seo"});try{await wait("!!document.querySelector('.seo-metric')","admin boot");}catch(e){throw Error(e.message+" "+JSON.stringify({errors,view:await evaluate("typeof state!=='undefined'?state.view:null"),body:await evaluate("document.body.innerText.slice(0,600)")}));}
  const failures=[],observations=[];
  async function check(theme,context,selectors){
   await sleep(220);
   const report=await evaluate("("+((theme,selectors)=>{
    // Canvas resolves rgb(), color(srgb ...), alpha and CSS color spaces.
    const ctx=document.createElement("canvas").getContext("2d",{willReadFrequently:true});
    const lum=c=>{ctx.clearRect(0,0,1,1);ctx.fillStyle=c;ctx.fillRect(0,0,1,1);const a=ctx.getImageData(0,0,1,1).data;if(!a[3])return null;const p=Array.from(a.slice(0,3)).map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;});return .2126*p[0]+.7152*p[1]+.0722*p[2];};
    return {theme:document.documentElement.dataset.theme,scheme:getComputedStyle(document.documentElement).colorScheme,items:selectors.map(selector=>{
     const node=document.querySelector(selector);if(!node)return {selector,missing:true};
     const s=getComputedStyle(node),visible=node.getClientRects().length>0,background=s.backgroundColor,color=s.color,gradient=s.backgroundImage==="none"?null:s.backgroundImage,bg=lum(background)??(gradient?lum((gradient.match(/rgba?\([^)]*\)/g)||[]).filter(v=>!v.endsWith(", 0)")).at(-1)||background):null),fg=lum(color);
     return {selector,visible,background,color,image:s.backgroundImage==="none"?null:s.backgroundImage,background_luminance:bg,contrast:bg===null||fg===null?null:(Math.max(bg,fg)+.05)/(Math.min(bg,fg)+.05)};
    })};
   }).toString()+")("+JSON.stringify(theme)+","+JSON.stringify(selectors)+")");
   observations.push({theme,context,...report});
   if(report.theme!==theme||report.scheme!==theme)failures.push(context+" theme/scheme mismatch");
   for(const r of report.items){
    if(r.missing||!r.visible){failures.push(context+" missing/hidden "+r.selector);continue;}
    const v=r.background_luminance;
    if(v===null||theme==="light"&&v<.55||theme==="dark"&&v>.25)failures.push(context+" "+theme+" "+r.selector+" bg="+r.background+" image="+r.image);
    if(r.contrast!==null&&r.contrast<4.5)failures.push(context+" "+theme+" "+r.selector+" contrast="+r.contrast.toFixed(2));
   }
  }
  async function apply(theme){
   await evaluate("(()=>{if(document.documentElement.dataset.theme!=="+JSON.stringify(theme)+")document.querySelector('#themeToggle').click();return true})()");
   await wait("document.documentElement.dataset.theme==="+JSON.stringify(theme),"theme "+theme);
  }
  const views=await evaluate("Array.from(activeViews)");assert.equal(views.length,13);
  for(const view of views){
   await evaluate("navTo("+JSON.stringify(view)+")");
   await wait("state.view==="+JSON.stringify(view)+"&&!document.querySelector('#retryView')&&document.querySelector('#workspace').children.length>0","view "+view);
   const selectors=[".app-sidebar",".app-header"];
   if(view==="milestone")selectors.push(".ms-growth-head",".ms-roadmap-panel",".ms-shortcuts-grid .ms-info-card",".ms-footer-grid .ms-craft");
   if(view==="cms")selectors.push(".cms-sidebar");
   if(view==="seo")selectors.push(".seo-tabs",".seo-section");
   for(const theme of ["light","dark"]) {await apply(theme);await check(theme,view,selectors);}
  }
  await evaluate("navTo('seo')");
  const tabs=await evaluate("Array.from(document.querySelectorAll('[data-seo-tab]')).map(e=>e.dataset.seoTab)");assert.equal(tabs.length,12);
  for(const tab of tabs){
   await evaluate("document.querySelector('[data-seo-tab="+tab+"]').click()");
   await wait("seoCenterState.section==="+JSON.stringify(tab)+"&&!!document.querySelector('#seoContent .seo-section')","SEO "+tab);
   for(const theme of ["light","dark"]){await apply(theme);await check(theme,"seo/"+tab,[".app-sidebar",".seo-tabs",".seo-section"]);}
  }
  await evaluate("navTo('settings')");
  await evaluate("document.querySelector('#profileButton').click()");
  for(const theme of ["light","dark"]){await apply(theme);await evaluate("(()=>{if(document.querySelector('#profileMenu').hidden)document.querySelector('#profileButton').click();return true})()");await check(theme,"profile menu",[".profile-menu"]); }
  await evaluate("v6CloseProfileMenu()");
  await evaluate("document.querySelector('.notification-bell').click()");
  await wait("!!document.querySelector('.notification-layer.open')","notification drawer");
  for(const theme of ["light","dark"]){
   const atomic=await evaluate("(()=>{v6ApplyTheme("+JSON.stringify(theme)+",{save:false});const drawer=document.querySelector('.notification-drawer'),header=document.querySelector('.notification-drawer-header');return getComputedStyle(drawer).color===getComputedStyle(header).color&&getComputedStyle(document.body).color===getComputedStyle(header).color})()");
   assert.equal(atomic,true,"notification foreground changes atomically with "+theme+" surface");
   await check(theme,"notification drawer",[".notification-drawer",".notification-drawer-header"]);
  }
  await evaluate("document.querySelector('.notification-backdrop').click()");
  await evaluate("openDialog({title:'Theme fixture',body:'<label class=\"field\"><span>Input</span><input value=\"Theme input\"></label>'})");
  for(const theme of ["light","dark"]){await evaluate("v6ApplyTheme("+JSON.stringify(theme)+",{save:false})");await check(theme,"main dialog",[".dialog-card",".dialog-header","#dialogBody input"]);}
  await evaluate("openMiniDialog({title:'Nested fixture',body:'<input value=\"Nested\">'})");
  for(const theme of ["light","dark"]){await evaluate("v6ApplyTheme("+JSON.stringify(theme)+",{save:false})");await check(theme,"nested dialog",[".mini-dialog-card",".mini-dialog-card>header",".mini-dialog input"]);}
  await evaluate("document.querySelector('.mini-dialog').close();closeDialog()");
  // Auxiliary module CSS is tested as a separate surface; the shared app uses its native dialog.
  await evaluate("(async()=>{for(const href of ['/master-data.css','/workshop-v2.css']){await new Promise((ok,err)=>{const l=document.createElement('link');l.rel='stylesheet';l.href=href;l.onload=ok;l.onerror=err;document.head.append(l)})}return true})()");
  for(const cls of ["md-dialog","wf2-dialog"]){
   await evaluate("(()=>{const d=document.createElement('dialog');d.className="+JSON.stringify(cls)+";d.innerHTML='<header class=\"wf2-header\">Fixture</header><main><input value=\"Theme fixture\"></main>';document.body.append(d);d.showModal();return true})()");
   for(const theme of ["light","dark"]){await evaluate("v6ApplyTheme("+JSON.stringify(theme)+",{save:false})");await check(theme,cls,["."+cls,"."+cls+" header","."+cls+" input"]);}
   await evaluate("(()=>{const d=document.querySelector('."+cls+"');d.close();d.remove()})()");
  }
  await evaluate("navTo('seo')");
  await send("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:1,mobile:false});
  for(const theme of ["light","dark"]){
   await evaluate("v6ApplyTheme("+JSON.stringify(theme)+",{save:false});v6CloseMore();v6OpenMore()");
   await check(theme,"mobile navigation",[".mobile-nav",".mobile-more-popover",".mobile-more-card"]);
   await evaluate("v6CloseMore()");
  }
  await send("Emulation.setDeviceMetricsOverride",{width:1440,height:900,deviceScaleFactor:1,mobile:false});
  await evaluate("v6ToggleSidebar()");
  for(const theme of ["light","dark"]){await apply(theme);await check(theme,"collapsed sidebar",[".app-sidebar"]);}
  await evaluate("v6ToggleSidebar();v6ApplyTheme('light',{save:true});v6ApplyTheme('dark',{save:true});v6ApplyTheme('light',{save:true});v6ThemeSaveQueue");

  await waitFor(()=>db.prepare("SELECT theme_preference FROM users WHERE id='SEO-SUPER'").get()?.theme_preference==="light","persisted light");
  await send("Page.reload");await wait("state.user?.id==='SEO-SUPER'&&!!document.querySelector('.seo-metric')&&document.documentElement.dataset.theme==='light'","reload retains light");
  await check("light","reloaded sidebar",[".app-sidebar"]);
  const dir=process.env.SEO_BROWSER_EVIDENCE;if(dir){fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,"admin-theme-observations.json"),JSON.stringify({observations,failures,errors},null,2));for(const theme of ["light","dark"]){await apply(theme);const snap=await send("Page.captureScreenshot",{format:"png"});fs.writeFileSync(path.join(dir,"admin-theme-"+theme+".png"),Buffer.from(snap.data,"base64"));}}
  assert.deepEqual(errors,[]);
  assert.deepEqual(failures,[]);
 });
});
