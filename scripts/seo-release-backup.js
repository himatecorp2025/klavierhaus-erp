"use strict";

// Full SQLite backup, checksum verification and non-destructive restore rehearsal.
// Never writes to the original database or overwrites an existing destination.
// File uploads, encryption keys and hosting configuration require separate
// operator-managed backups; the manifest contains counts, never record contents.
const fs=require("node:fs");
const path=require("node:path");
const crypto=require("node:crypto");
const Database=require("better-sqlite3");
const DATABASE="database.sqlite",MANIFEST="manifest.json";
const quote=n=>'"'+n.replaceAll('"','""')+'"';
function regularFile(filename){
 const info=fs.lstatSync(filename);
 if(!info.isFile()||info.isSymbolicLink())throw Error("BACKUP_REGULAR_FILE_REQUIRED");
 return info;
}
function sha256(filename){
 const h=crypto.createHash("sha256"),f=fs.openSync(filename,"r"),b=Buffer.alloc(1024*1024);
 try{for(let n;(n=fs.readSync(f,b,0,b.length,null))>0;)h.update(b.subarray(0,n));return h.digest("hex");}finally{fs.closeSync(f);}
}
function inspect(filename){
 regularFile(filename);
 const db=new Database(filename,{readonly:true,fileMustExist:true});
 try{
  db.pragma("busy_timeout = 5000");
  if(db.pragma("integrity_check",{simple:true})!=="ok")throw Error("BACKUP_SQLITE_INTEGRITY_FAILED");
  const violations=db.pragma("foreign_key_check");
  if(violations.length)throw Error("BACKUP_FOREIGN_KEY_VIOLATIONS:"+violations.length);
  const tables=db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map(r=>r.name);
  if(!tables.includes("app_settings")||!tables.includes("users"))throw Error("BACKUP_NOT_ERP_DATABASE");
  return Object.fromEntries(tables.map(t=>[t,db.prepare("SELECT COUNT(*) n FROM "+quote(t)).get().n]));
 }finally{db.close();}
}
function newDirectory(directory){
 const dir=path.resolve(directory);
 fs.mkdirSync(dir,{recursive:false,mode:0o700});
 return dir;
}
async function createBackup(source,directory){
 source=path.resolve(source);regularFile(source);
 const dir=newDirectory(directory),filename=path.join(dir,DATABASE),manifestPath=path.join(dir,MANIFEST);
 const db=new Database(source,{readonly:true,fileMustExist:true});
 try{
  db.pragma("busy_timeout = 5000");
  // SQLite online backup captures a consistent database including committed WAL data.
  await db.backup(filename);
 }finally{db.close();}
 fs.chmodSync(filename,0o600);
 const manifest={format:1,kind:"ERP_FULL_SQLITE",created_at:new Date().toISOString(),database:DATABASE,bytes:regularFile(filename).size,sha256:sha256(filename),tables:inspect(filename),integrity:"ok",foreign_key_violations:0};
 fs.writeFileSync(manifestPath,JSON.stringify(manifest,null,2)+"\n",{flag:"wx",mode:0o600});
 return verifyBackup(dir);
}
function verifyBackup(directory){
 const dir=path.resolve(directory),manifestPath=path.join(dir,MANIFEST),filename=path.join(dir,DATABASE);
 const info=regularFile(manifestPath);
 if(info.size>2*1024*1024)throw Error("BACKUP_MANIFEST_TOO_LARGE");
 const m=JSON.parse(fs.readFileSync(manifestPath,"utf8"));
 if(m.format!==1||m.kind!=="ERP_FULL_SQLITE"||m.database!==DATABASE||!m.tables||typeof m.tables!=="object"||m.integrity!=="ok"||m.foreign_key_violations!==0||!/^[a-f0-9]{64}$/.test(m.sha256||""))throw Error("BACKUP_MANIFEST_INVALID");
 if(regularFile(filename).size!==m.bytes||sha256(filename)!==m.sha256)throw Error("BACKUP_CHECKSUM_MISMATCH");
 const tables=inspect(filename);
 if(JSON.stringify(tables)!==JSON.stringify(m.tables))throw Error("BACKUP_TABLE_COUNT_MISMATCH");
 return m;
}
function restoreTest(directory,destination){
 const verified=verifyBackup(directory),dir=newDirectory(destination),filename=path.join(dir,DATABASE);
 fs.copyFileSync(path.join(path.resolve(directory),DATABASE),filename,fs.constants.COPYFILE_EXCL);
 fs.chmodSync(filename,0o600);
 const actual=inspect(filename);
 if(sha256(filename)!==verified.sha256||JSON.stringify(actual)!==JSON.stringify(verified.tables))throw Error("RESTORE_TEST_MISMATCH");
 const evidence={status:"PASS",source_sha256:verified.sha256,restored_sha256:sha256(filename),table_count:Object.keys(actual).length,seo_table_count:Object.keys(actual).filter(n=>n.startsWith("seo_")).length,integrity:"ok",foreign_key_violations:0,checked_at:new Date().toISOString()};
 fs.writeFileSync(path.join(dir,"restore-evidence.json"),JSON.stringify(evidence,null,2)+"\n",{flag:"wx",mode:0o600});
 return evidence;
}
function storageInventory(source,backupDirectory){
 regularFile(source);const db=new Database(source,{readonly:true,fileMustExist:true});
 try{
  const tables=db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name LIKE 'seo_%' ORDER BY name").all().map(r=>r.name);
  const counts=Object.fromEntries(tables.map(n=>[n,db.prepare("SELECT COUNT(*) n FROM "+quote(n)).get().n]));
  const root=path.resolve(backupDirectory),volume=fs.statfsSync(root,{bigint:true});
  // No automatic purges. Report disk capacity and preserve independent evidence.
  const used=fs.statSync(source).size,wal=fs.existsSync(source+"-wal")?fs.statSync(source+"-wal").size:0;
  let allocated=null;try{allocated=Object.fromEntries(db.prepare("SELECT name,SUM(pgsize) bytes FROM dbstat GROUP BY name").all().filter(r=>r.name.startsWith("seo_")||r.name.startsWith("idx_seo_")).map(r=>[r.name,r.bytes]));}catch(_){}
  const free=Number(volume.bavail*volume.bsize);
  return {database_bytes:used,wal_bytes:wal,backup_volume_free_bytes:free,seo_table_counts:counts,seo_allocated_bytes:allocated,backup_headroom_warning:free<3*(used+wal)+64*1024*1024,retention:"NO_AUTOMATIC_DELETION",checked_at:new Date().toISOString()};
 }finally{db.close();}
}
async function main(){
 const [command,a,b,...rest]=process.argv.slice(2);
 if(rest.length||!a||!["create","verify","restore-test","inventory"].includes(command)||((command!=="verify")!==Boolean(b)))throw Error("Usage: node scripts/seo-release-backup.js create <database> <new-backup-directory> | verify <backup-directory> | restore-test <backup-directory> <new-isolated-directory> | inventory <database> <existing-backup-directory>");
 const result=command==="create"?await createBackup(a,b):command==="verify"?verifyBackup(a):command==="restore-test"?restoreTest(a,b):storageInventory(a,b);
 console.log(JSON.stringify(result,null,2));
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={createBackup,verifyBackup,restoreTest,storageInventory,inspect,sha256};
