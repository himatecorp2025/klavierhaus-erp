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
  APP_BASE_URL:"https://erp.example.test",STRIPE_SECRET_KEY:"",STRIPE_WEBHOOK_SECRET:"",RESEND_API_KEY:"",EMAIL_FROM:"",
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
  for(const asset of ["/seo-center.js","/seo-center.css"]){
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
  old.exec("DROP TABLE seo_keyword_metrics; DROP TABLE seo_page_keywords; DROP TABLE seo_keywords; DROP TABLE seo_keyword_state;");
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
