"use strict";

// Verify an upgrade from the exact selected historical Git schema, never an
// actual customer's database. The full-database rehearsal includes committed
// records from ERP finance, inventory, users, content and legacy SEO settings.
const assert=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path"),{spawnSync,execFileSync}=require("node:child_process");
const Database=require("better-sqlite3");
const {createBackup,verifyBackup,restoreTest}=require("../../scripts/seo-release-backup");
const root=path.resolve(__dirname,"../..");
async function main(){
 const input=process.argv[2];if(!/^[a-f0-9]{7,40}$/.test(input||""))throw Error("BASELINE_COMMIT_REQUIRED");
 const baseline=execFileSync("git",["rev-parse","--verify",input+"^{commit}"],{cwd:root,encoding:"utf8"}).trim();
 const schema=execFileSync("git",["show",baseline+":server/schema.sql"],{cwd:root,encoding:"utf8",maxBuffer:10*1024*1024});
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"kh-release-upgrade-")),file=path.join(dir,"fixture.sqlite");
 const env={...process.env,DB_PATH:file,BACKUP_DIR:path.join(dir,"migration-backups"),UPLOAD_DIR:path.join(dir,"uploads"),NODE_ENV:"test",JWT_SECRET:"local-upgrade-smoke-fixture-secret-123456",SEO_SCHEDULER_ENABLED:"false"};
 let db;
 try{
  db=new Database(file);db.exec(schema);db.pragma("foreign_keys=ON");
  assert.equal(db.prepare("SELECT COUNT(*) n FROM sqlite_schema WHERE name='seo_reports'").get().n,0);
  db.prepare("INSERT INTO users(id,name,email,password_hash,role) VALUES('RELEASE-USER','Release Fixture','release@example.test','fixture-password-hash','ADMIN')").run();
  const client=db.prepare("INSERT INTO clients(name,email,client_type) VALUES('Release Fixture Client','client@example.test','INDIVIDUAL')").run().lastInsertRowid;
  const piano=db.prepare("INSERT INTO pianos(client_id,brand,model,serial_number) VALUES(?,'Steinway','B','FIXTURE-SERIAL')").run(client).lastInsertRowid;
  const job=db.prepare("INSERT INTO jobs(job_code,client_id,piano_id,title,estimated_revenue) VALUES('RELEASE-JOB',?,?,'Fixture tuning',375)").run(client,piano).lastInsertRowid;
  db.prepare("INSERT INTO invoices(invoice_number,client_id,counterparty_name,summary,issue_date,due_date,total_amount) VALUES('RELEASE-INVOICE',?,'Release Fixture Client','Fixture invoice','2026-11-01','2026-12-01',375)").run(client);
  db.prepare("INSERT INTO website_showroom_pianos(id,slug_en,slug_hu,brand,model,title_en,title_hu,image_url,is_sample,price_cents) VALUES('release-piano','release-piano','release-zongora','Steinway','B','Fixture piano','Fixture piano','/uploads/website/fixture.jpg',0,1234500)").run();
  const settings=JSON.stringify({enabled:true,global_keywords_en:["Piano tuning NYC"],global_keywords_hu:["Zongorahangolas"],page_keywords_en:{home:["Piano services"]},page_keywords_hu:{home:[]}});
  db.prepare("INSERT INTO app_settings(setting_key,setting_value,updated_by) VALUES('website_seo_settings',?,'RELEASE-FIXTURE')").run(settings);
  const checks=[
   ["users","SELECT id,name,email,password_hash,role FROM users WHERE id='RELEASE-USER'"],
   ["clients","SELECT id,name,email,client_type FROM clients WHERE id="+client],
   ["pianos","SELECT id,client_id,brand,model,serial_number FROM pianos WHERE id="+piano],
   ["jobs","SELECT id,job_code,client_id,piano_id,title,estimated_revenue FROM jobs WHERE id="+job],
   ["invoices","SELECT invoice_number,client_id,counterparty_name,summary,total_amount FROM invoices WHERE invoice_number='RELEASE-INVOICE'"],
   ["showroom","SELECT id,slug_en,slug_hu,brand,model,title_en,title_hu,price_cents FROM website_showroom_pianos WHERE id='release-piano'"],
   ["legacy_seo","SELECT setting_key,setting_value,updated_by FROM app_settings WHERE setting_key='website_seo_settings'"]
  ];
  const expected=Object.fromEntries(checks.map(([k,q])=>[k,db.prepare(q).get()]));
  const check=database=>{for(const [k,q] of checks)assert.deepEqual(database.prepare(q).get(),expected[k],k);};
  db.close();db=null;
  const pre=await createBackup(file,path.join(dir,"pre-upgrade"));
  const run=()=>{const r=spawnSync(process.execPath,[path.join(root,"server/init-db.js")],{cwd:root,env,encoding:"utf8",timeout:60000});assert.equal(r.status,0,r.stdout+"\n"+r.stderr);};
  run();
  db=new Database(file,{readonly:true,fileMustExist:true});check(db);
  assert.equal(db.pragma("integrity_check",{simple:true}),"ok");assert.deepEqual(db.pragma("foreign_key_check"),[]);
  const seoTables=db.prepare("SELECT COUNT(*) n FROM sqlite_schema WHERE type='table' AND name LIKE 'seo_%'").get().n;assert.equal(seoTables,29);
  db.close();db=null;
  const files=fs.readdirSync(env.BACKUP_DIR).filter(f=>/^seo-keywords-pre-migration-.*\.sqlite$/.test(f));assert.equal(files.length,1);
  const migrationBackup=new Database(path.join(env.BACKUP_DIR,files[0]),{readonly:true,fileMustExist:true});try{check(migrationBackup);assert.equal(migrationBackup.pragma("integrity_check",{simple:true}),"ok");}finally{migrationBackup.close();}
  run();db=new Database(file,{readonly:true,fileMustExist:true});check(db);db.close();db=null;
  assert.equal(fs.readdirSync(env.BACKUP_DIR).filter(f=>/^seo-keywords-pre-migration-.*\.sqlite$/.test(f)).length,1);
  const post=await createBackup(file,path.join(dir,"post-upgrade"));
  const recovery=restoreTest(path.join(dir,"post-upgrade"),path.join(dir,"isolated-restore"));
  const restored=new Database(path.join(dir,"isolated-restore","database.sqlite"),{readonly:true,fileMustExist:true});try{check(restored);assert.deepEqual(restored.pragma("foreign_key_check"),[]);}finally{restored.close();}
  assert.equal(verifyBackup(path.join(dir,"pre-upgrade")).sha256,pre.sha256);
  console.log(JSON.stringify({status:"PASS",baseline,verified_groups:checks.map(([k])=>k),seo_tables:seoTables,pre_upgrade_tables:Object.keys(pre.tables).length,post_upgrade_tables:Object.keys(post.tables).length,automatic_migration_backup:true,repeated_startup_idempotent:true,isolated_restore:recovery},null,2));
 }finally{if(db?.open)db.close();fs.rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:200});}
}
main().catch(e=>{console.error(e.stack||e.message);process.exitCode=1;});
