"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path"),crypto=require("node:crypto");
const Database=require("better-sqlite3");
const {createBackgroundTask}=require("../server/background-task");
const {createBackup,verifyBackup,restoreTest,storageInventory}=require("../scripts/seo-release-backup");
test("background work starts only with owner, does not overlap, drains and never touches a closed database",async()=>{
 let runs=0,available=true,release,warnings=[];
 const task=createBackgroundTask({name:"fixture",intervalMs:100000,initialDelayMs:100000,isAvailable:()=>available,logger:{warn:(...v)=>warnings.push(v)},run:()=>{runs++;return new Promise(resolve=>{release=resolve;});}});
 assert.equal(task.tick(),null);assert.equal(runs,0);
 assert.equal(task.start(),true);assert.equal(task.start(),false);
 const a=task.tick(),b=task.tick();assert.equal(a,b);await Promise.resolve();assert.equal(runs,1);
 const drain=task.stop();assert.equal(task.status().running,false);assert.equal(task.status().in_flight,true);
 assert.equal(task.tick(),a);release();await drain;assert.equal(task.status().in_flight,false);
 available=false;task.start();assert.equal(task.tick(),null);await task.stop();assert.equal(runs,1);assert.deepEqual(warnings,[]);
});

test("full backup captures committed WAL, all SEO tables, verifies checksum and rehearses restoration without overwrite",async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),"kh-release-backup-")),source=path.join(root,"source.sqlite"),bundle=path.join(root,"bundle"),restored=path.join(root,"rehearsal");
 const db=new Database(source);
 t.after(()=>{if(db.open)db.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:100});});
 db.pragma("journal_mode=WAL");db.pragma("wal_autocheckpoint=0");
 db.exec(fs.readFileSync(path.join(__dirname,"../server/schema.sql"),"utf8"));
 db.prepare("INSERT INTO app_settings(setting_key,setting_value) VALUES('release-fixture','committed-wal-value')").run();
 db.prepare("INSERT INTO seo_keywords(id,phrase,phrase_key,language,source,revision) VALUES('fixture-keyword','Piano tuning','piano tuning','en','MANUAL','r')").run();
 db.prepare("INSERT INTO seo_scheduled_jobs(job_key,enabled,interval_seconds,next_run_at,revision,cursor_json) VALUES('HEALTH',1,900,'2026-12-01T00:00:00Z','r','{}')").run();
 const snapshot=JSON.stringify({fixture:true}),sha=crypto.createHash("sha256").update(snapshot).digest("hex");
 db.prepare("INSERT INTO seo_reports(id,kind,trigger,period_start,period_end,status,snapshot_json,sha256,created_at) VALUES('fixture-report','CUSTOM','MANUAL','2026-11-01','2026-11-28','PARTIAL',?,?,?)").run(snapshot,sha,new Date().toISOString());
 assert.ok(fs.statSync(source+"-wal").size>0);
 const m=await createBackup(source,bundle);
 assert.equal(m.tables.seo_reports,1);assert.equal(m.tables.seo_keywords,1);assert.equal(m.tables.seo_scheduled_jobs,1);assert.equal(Object.keys(m.tables).filter(k=>k.startsWith("seo_")).length,29);
 assert.deepEqual(verifyBackup(bundle),m);
 db.prepare("UPDATE app_settings SET setting_value='newer-live-value' WHERE setting_key='release-fixture'").run();
 const rehearsal=restoreTest(bundle,restored);assert.equal(rehearsal.status,"PASS");assert.equal(rehearsal.restored_sha256,m.sha256);
 const copy=new Database(path.join(restored,"database.sqlite"),{readonly:true,fileMustExist:true});
 try{assert.equal(copy.prepare("SELECT setting_value FROM app_settings WHERE setting_key='release-fixture'").get().setting_value,"committed-wal-value");assert.equal(copy.prepare("SELECT sha256 FROM seo_reports").get().sha256,sha);}finally{copy.close();}
 assert.equal(db.prepare("SELECT setting_value FROM app_settings WHERE setting_key='release-fixture'").get().setting_value,"newer-live-value");
 await assert.rejects(createBackup(source,bundle),{code:"EEXIST"});
 assert.throws(()=>restoreTest(bundle,restored),{code:"EEXIST"});
 const inventory=storageInventory(source,root);assert.equal(inventory.seo_table_counts.seo_reports,1);assert.equal(inventory.retention,"NO_AUTOMATIC_DELETION");assert.ok(inventory.database_bytes>0);
 fs.appendFileSync(path.join(bundle,"database.sqlite"),Buffer.from([1]));
 assert.throws(()=>verifyBackup(bundle),/BACKUP_CHECKSUM_MISMATCH/);
});

test("full backup fails closed for non-ERP or inconsistent data",async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),"kh-release-invalid-")),source=path.join(root,"source.sqlite"),db=new Database(source);
 t.after(()=>{if(db.open)db.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:100});});
 db.exec("CREATE TABLE sample(id TEXT PRIMARY KEY)");
 await assert.rejects(createBackup(source,path.join(root,"bundle")),/BACKUP_NOT_ERP_DATABASE/);
 db.exec("CREATE TABLE users(id TEXT PRIMARY KEY); CREATE TABLE app_settings(setting_key TEXT PRIMARY KEY); CREATE TABLE child(id TEXT REFERENCES users(id)); PRAGMA foreign_keys=OFF; INSERT INTO child VALUES('missing')");
 await assert.rejects(createBackup(source,path.join(root,"bad-fk")),/BACKUP_FOREIGN_KEY_VIOLATIONS/);
});
