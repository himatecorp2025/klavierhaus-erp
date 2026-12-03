"use strict";

const crypto = require("node:crypto");
const { routeDefinitions } = require("../website/server/site-content");
const {dynamicKey,pageEntries}=require("./seo-page-registry");
const KEY = "website_seo_settings";
const GLOBAL = "@global";
const LANG = ["en","hu"];
const PAGES = Object.keys(routeDefinitions).map(key=>key==="our"?"story":key);
const SCOPES = [GLOBAL,...PAGES];
const PRIORITIES = ["LOW","NORMAL","HIGH","CRITICAL"];
const INTENTS = ["UNKNOWN","INFORMATIONAL","NAVIGATIONAL","COMMERCIAL","TRANSACTIONAL"];
const STATUSES = ["ACTIVE","ARCHIVED"];
const CSV_FIELDS = ["phrase","language","country","region","category","intent","priority","business_relevance","status","assignments"];
const id = () => crypto.randomUUID();
const hash = row => crypto.createHash("sha256").update(row ? row.setting_value : "defaults").digest("hex");
const keyOf = value => String(value).normalize("NFKC").trim().replace(/\s+/gu," ").toLocaleLowerCase("en-US");
const pageIn = value => value==="our"?"story":value;
const pageOut = value => value==="story"?"our":value;
function fail(code,status=400,details=null){throw Object.assign(new Error(code),{status,details});}
function parse(value){try{return JSON.parse(value||"{}");}catch(_error){fail("SEO_LEGACY_SETTINGS_INVALID",500);}}
function string(value,max,required=false){
  if(value===undefined||value===null)value="";
  if(typeof value!=="string"||/[\u0000-\u001f\u007f]/u.test(value)||value.length>max)fail("SEO_INVALID_KEYWORD_FIELD");
  const result=value.trim().replace(/\s+/gu," ");
  if(required&&!result)fail("SEO_INVALID_KEYWORD_FIELD");
  return result;
}
function enumeration(value,allowed,fallback){const v=value===undefined||value===""?fallback:value;if(!allowed.includes(v))fail("SEO_INVALID_KEYWORD_FIELD");return v;}
function validate(body){
  if(!body||typeof body!=="object"||Array.isArray(body))fail("SEO_INVALID_KEYWORD_FIELD");
  const phrase=string(body.phrase,120,true),language=enumeration(body.language,LANG,"en");
  const country=string(body.country,2).toUpperCase(),region=string(body.region,100);
  if(country&&!/^[A-Z]{2}$/.test(country)||region&&!country)fail("SEO_INVALID_GEOGRAPHY");
  const raw=body.business_relevance;
  if(raw!==undefined&&raw!==null&&typeof raw!=="string"&&typeof raw!=="number")fail("SEO_INVALID_KEYWORD_FIELD");
  const relevance=raw===""||raw===null||raw===undefined?null:Number(raw);
  if(relevance!==null&&(!Number.isInteger(relevance)||relevance<0||relevance>100))fail("SEO_INVALID_KEYWORD_FIELD");
  if(!Array.isArray(body.assignments)||body.assignments.length>500)fail("SEO_INVALID_ASSIGNMENTS");
  const assignments=[...new Set(body.assignments.map(pageIn))];
  if(assignments.some(page=>!SCOPES.includes(page)&&!dynamicKey(page)))fail("SEO_INVALID_ASSIGNMENTS");
  return {phrase,phrase_key:keyOf(phrase),language,country,region,region_key:keyOf(region),category:string(body.category,100),
    intent:enumeration(body.intent,INTENTS,"UNKNOWN"),priority:enumeration(body.priority,PRIORITIES,"NORMAL"),
    business_relevance:relevance,status:enumeration(body.status,STATUSES,"ACTIVE"),assignments};
}

// A coverage-weighted, deterministic decision aid, not a Google ranking metric.
// Absent inputs do not become zero. Intent weights are explicit policy choices.
function priorityScore(keyword,metrics={}){
  const valid=value=>typeof value==="number"&&Number.isFinite(value);
  const clamp=value=>Math.max(0,Math.min(100,value));
  const intent={INFORMATIONAL:35,NAVIGATIONAL:55,COMMERCIAL:80,TRANSACTIONAL:100}[keyword.intent];
  const parts=[
    ["volume",25,valid(metrics.search_volume)?clamp(25*Math.log10(1+metrics.search_volume)):null],
    ["business_relevance",30,valid(keyword.business_relevance)?keyword.business_relevance:null],
    ["position_opportunity",20,valid(metrics.average_position)?(metrics.average_position<=3?15:metrics.average_position<=20?100:metrics.average_position<=50?60:25):null],
    ["intent",15,intent??null],
    ["trend",10,valid(metrics.trend_percent)?clamp(50+metrics.trend_percent/2):null]
  ];
  const coverage=parts.reduce((sum,[,weight,value])=>sum+(value===null?0:weight),0);
  const score=coverage===0?null:Math.round(parts.reduce((sum,[,weight,value])=>sum+(value===null?0:weight*value),0)/coverage);
  return {score,coverage,status:coverage===100?"COMPLETE":coverage?"PARTIAL":"NOT_MEASURED",missing:parts.filter(p=>p[2]===null).map(p=>p[0]),components:parts.map(([name,weight,value])=>({name,weight,value}))};
}
function csvCell(value){
  let s=String(value??"");
  // Protect formula injection in Excel. The importer reverses only this escape.
  if(/^[\s]*[=+\-@']/.test(s))s="'"+s;
  return '"'+s.replaceAll('"','""')+'"';
}
function exportCsv(rows){
  return "\uFEFF"+CSV_FIELDS.join(",")+"\r\n"+rows.map(row=>CSV_FIELDS.map(field=>csvCell(field==="assignments"?row.assignments.join("|"):row[field])).join(",")).join("\r\n")+"\r\n";
}
function parseCsvRows(content){
  if(typeof content!=="string"||Buffer.byteLength(content,"utf8")>1000000)fail("SEO_CSV_TOO_LARGE");
  const input=content.replace(/^\uFEFF/,""),first=input.split(/\r?\n/,1)[0];
  const delimiter=first.includes(";")&&!first.includes(",")?";":",";
  const rows=[];let row=[],cell="",quoted=false,closed=false;
  const push=()=>{row.push(cell);cell="";closed=false;};
  const line=()=>{push();if(row.some(v=>v.trim()))rows.push(row);row=[];if(rows.length>501)fail("SEO_CSV_TOO_MANY_ROWS");};
  for(let i=0;i<input.length;i++){
    const c=input[i];
    if(quoted){if(c==='"'){if(input[i+1]==='"'){cell+='"';i++;}else{quoted=false;closed=true;}}else cell+=c;continue;}
    if(c===delimiter){push();continue;}
    if(c==="\r"||c==="\n"){if(c==="\r"&&input[i+1]==="\n")i++;line();continue;}
    if(c==='"'&&!cell&&!closed){quoted=true;continue;}
    if(c==='"'||closed)fail("SEO_CSV_INVALID_QUOTING");
    cell+=c;
  }
  if(quoted)fail("SEO_CSV_INVALID_QUOTING");
  if(cell||row.length||closed)line();
  if(!rows.length)fail("SEO_CSV_EMPTY");
  return rows;
}
function parseCsv(content){
  const rows=parseCsvRows(content);
  const headers=rows.shift().map(x=>x.trim().toLowerCase());
  if(!headers.includes("phrase")||!headers.includes("language")||new Set(headers).size!==headers.length||headers.some(h=>!CSV_FIELDS.includes(h)))fail("SEO_CSV_INVALID_HEADER");
  if(!rows.length)fail("SEO_CSV_EMPTY");
  return rows.map((values,index)=>{
    if(values.length!==headers.length)fail("SEO_CSV_INVALID_ROW",400,{row:index+2});
    const body=Object.fromEntries(headers.map((h,i)=>[h,values[i].replace(/^'(?=\s*[=+\-@'])/,"")]));
    try{if(!LANG.includes(body.language))fail("SEO_INVALID_KEYWORD_FIELD");return validate({...body,assignments:(body.assignments||"").split("|").filter(Boolean)});}
    catch(error){fail(error.message,400,{row:index+2});}
  });
}

function createKeywordStore(db,normalizeSeoSettings){
  const setting=()=>db.prepare("SELECT setting_value,updated_at,updated_by FROM app_settings WHERE setting_key=?").get(KEY);
  const state=()=>db.prepare("SELECT * FROM seo_keyword_state WHERE id=1").get();
  const knownScopes=()=>[...new Set([...SCOPES,...pageEntries(db,{includeHidden:true}).map(page=>page.keyword_key)])];
  const allScopes=cfg=>[...new Set([...knownScopes(),...Object.keys(cfg.page_keywords_en||{}),...Object.keys(cfg.page_keywords_hu||{}),...db.prepare("SELECT DISTINCT page_key FROM seo_page_keywords").all().map(row=>row.page_key)])];
  function validateTargets(record,previous=[]){const allowed=new Set([...knownScopes(),...previous.map(pageIn)]);if(record.assignments.some(page=>!allowed.has(page)))fail("SEO_INVALID_ASSIGNMENTS");return record;}
  const touch=projectionHash=>db.prepare("INSERT INTO seo_keyword_state(id,projection_hash,revision) VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET projection_hash=excluded.projection_hash,revision=excluded.revision").run(projectionHash,id());
  const rawById=keywordId=>db.prepare("SELECT * FROM seo_keywords WHERE id=?").get(keywordId);
  const identity=record=>db.prepare("SELECT * FROM seo_keywords WHERE phrase_key=? AND language=? AND country=? AND region_key=?").get(record.phrase_key,record.language,record.country,record.region_key);
  const readAssignments=keywordId=>db.prepare("SELECT page_key FROM seo_page_keywords WHERE keyword_id=? ORDER BY page_key").all(keywordId).map(row=>pageOut(row.page_key));
  const maxOrder=(page,language)=>db.prepare("SELECT COALESCE(MAX(a.sort_order),-1)+1 AS n FROM seo_page_keywords a JOIN seo_keywords k ON k.id=a.keyword_id WHERE a.page_key=? AND k.language=?").get(page,language).n;
  const addAssignment=(keywordId,page,order)=>db.prepare("INSERT INTO seo_page_keywords(keyword_id,page_key,sort_order) VALUES(?,?,?) ON CONFLICT(keyword_id,page_key) DO UPDATE SET sort_order=excluded.sort_order").run(keywordId,page,order);
  function insert(record,source){
    const keywordId=id();
    db.prepare("INSERT INTO seo_keywords(id,phrase,phrase_key,language,country,region,region_key,category,intent,priority,business_relevance,status,source,revision) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(keywordId,record.phrase,record.phrase_key,record.language,record.country,record.region,record.region_key,record.category,record.intent,record.priority,record.business_relevance,record.status,source,id());
    for(const page of record.assignments)addAssignment(keywordId,page,maxOrder(page,record.language));
    return keywordId;
  }
  function reconcile(){
    const row=setting(),digest=hash(row);
    if(state()?.projection_hash===digest)return false;
    const cfg=normalizeSeoSettings(parse(row?.setting_value),!row);
    for(const lang of LANG)for(const page of allScopes(cfg)){
      const phrases=page===GLOBAL?cfg["global_keywords_"+lang]:(cfg["page_keywords_"+lang][page]||[]);
      const wanted=new Map(phrases.map((phrase,index)=>[keyOf(phrase),{phrase,index}]));
      const assigned=db.prepare("SELECT k.id,k.phrase_key,k.status FROM seo_page_keywords a JOIN seo_keywords k ON k.id=a.keyword_id WHERE a.page_key=? AND k.language=?").all(page,lang);
      for(const item of assigned){
        if(!wanted.has(item.phrase_key)&&item.status==="ACTIVE")db.prepare("DELETE FROM seo_page_keywords WHERE keyword_id=? AND page_key=?").run(item.id,page);
      }
      for(const [phraseKey,{phrase,index}] of wanted){
        const matches=assigned.filter(item=>item.phrase_key===phraseKey&&item.status==="ACTIVE");
        if(matches.length){for(const item of matches){addAssignment(item.id,page,index);db.prepare("UPDATE seo_keywords SET phrase=? WHERE id=?").run(phrase,item.id);}continue;}
        // Preserve existing records and metadata on legacy edits; use unspecified
        // geography for phrases that did not have geography in the legacy settings.
        const existing=db.prepare("SELECT * FROM seo_keywords WHERE phrase_key=? AND language=? AND status='ACTIVE' ORDER BY CASE WHEN country='' THEN 0 ELSE 1 END,created_at,id LIMIT 1").get(phraseKey,lang);
        let keywordId=existing?.id;
        if(!keywordId){
          const record=validate({phrase,language:lang,assignments:[]});
          const archived=identity(record);
          if(archived){keywordId=archived.id;db.prepare("UPDATE seo_keywords SET status='ACTIVE',revision=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").run(id(),keywordId);}
          else keywordId=insert(record,"LEGACY");
        }
        addAssignment(keywordId,page,index);
      }
    }
    db.prepare("UPDATE seo_keywords SET revision=?").run(id());
    touch(digest);
    return true;
  }
  const sync=db.transaction(reconcile);
  function projection(actor){
    const row=setting(),cfg=normalizeSeoSettings(parse(row?.setting_value),!row);
    for(const lang of LANG)for(const page of allScopes(cfg)){
      const list=db.prepare("SELECT k.phrase,k.phrase_key FROM seo_page_keywords a JOIN seo_keywords k ON k.id=a.keyword_id WHERE a.page_key=? AND k.language=? AND k.status='ACTIVE' ORDER BY a.sort_order,CASE k.priority WHEN 'CRITICAL' THEN 0 WHEN 'HIGH' THEN 1 WHEN 'NORMAL' THEN 2 ELSE 3 END,k.id").all(page,lang);
      const seen=new Set(),phrases=[];
      for(const item of list){if(!seen.has(item.phrase_key)){seen.add(item.phrase_key);phrases.push(item.phrase);}}
      if(phrases.length>40)fail("SEO_ASSIGNMENT_LIMIT",409,{language:lang,page_key:pageOut(page),limit:40});
      if(page===GLOBAL)cfg["global_keywords_"+lang]=phrases;else cfg["page_keywords_"+lang][page]=phrases;
    }
    const normalized=JSON.stringify(normalizeSeoSettings(cfg,false));
    // Metadata-only edits must not change the existing public settings revision.
    if(normalized!==JSON.stringify(normalizeSeoSettings(parse(row?.setting_value),!row))){
      db.prepare("INSERT INTO app_settings(setting_key,setting_value,updated_by,updated_at) VALUES(?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(setting_key) DO UPDATE SET setting_value=excluded.setting_value,updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP").run(KEY,normalized,actor);
    }
    touch(hash(setting()));
  }
  function metricsFor(keywordId){
    const history=db.prepare("SELECT * FROM seo_keyword_metrics WHERE keyword_id=? ORDER BY observed_at DESC,created_at DESC,id DESC").all(keywordId);
    const metrics={},sources={};
    const researchSources=["GOOGLE_ADS_KEYWORD_PLANNER","KEYWORD_PLANNER_CSV_DECLARED"];
    const volumeFields=["search_volume","ads_competition_index","trend_percent"];
    const latestVolume=history.find(item=>researchSources.includes(item.source)||volumeFields.some(f=>item[f]!==null));
    const linked=latestVolume?db.prepare("SELECT run_id,observation_json FROM seo_keyword_research_links WHERE metric_id=? ORDER BY run_id LIMIT 1").get(latestVolume.id):null;
    for(const field of [...volumeFields,"average_position","impressions","clicks","ctr"]){
      const row=volumeFields.includes(field)&&latestVolume&&researchSources.includes(latestVolume.source)?latestVolume:history.find(item=>item[field]!==null);
      metrics[field]=row?row[field]:null;
      sources[field]=row?{source:row.source,observed_at:row.observed_at,period_start:row.period_start,period_end:row.period_end}:null;
    }
    return {metrics,sources,research_observation:linked?{run_id:linked.run_id,...parse(linked.observation_json)}:null};
  }
  function serialize(row){
    const {phrase_key,region_key,...safe}=row,{metrics,sources,research_observation}=metricsFor(row.id);
    return {...safe,assignments:readAssignments(row.id),metrics,metric_sources:sources,research_observation,computed_priority:priorityScore(row,metrics)};
  }
  function filters(query){
    const clauses=[],params=[];
    const add=(sql,value)=>{clauses.push(sql);params.push(value);};
    if(query.q){const q=keyOf(string(query.q,200));add("(instr(k.phrase_key,?)>0 OR instr(lower(k.category),?)>0)",q);params.push(q);}
    if(query.language)add("k.language=?",enumeration(query.language,LANG));
    if(query.country)add("k.country=?",string(query.country,2).toUpperCase());
    if(query.region)add("k.region_key=?",keyOf(string(query.region,100)));
    if(query.category)add("k.category=?",string(query.category,100));
    if(query.priority)add("k.priority=?",enumeration(query.priority,PRIORITIES));
    if(query.intent)add("k.intent=?",enumeration(query.intent,INTENTS));
    if(query.status!=="ALL")add("k.status=?",enumeration(query.status,STATUSES,"ACTIVE"));
    if(query.page){const page=pageIn(query.page);if(!SCOPES.includes(page)&&!dynamicKey(page))fail("SEO_INVALID_ASSIGNMENTS");add("EXISTS(SELECT 1 FROM seo_page_keywords a WHERE a.keyword_id=k.id AND a.page_key=?)",page);}
    return {where:clauses.length?" WHERE "+clauses.join(" AND "):"",params};
  }
  function list(query={},all=false){
    sync();
    const {where,params}=filters(query);
    const limit=all?10001:Math.min(100,Math.max(1,Number.parseInt(query.limit,10)||25));
    const offset=all?0:Math.min(10000000,Math.max(0,Number.parseInt(query.offset,10)||0));
    const total=db.prepare("SELECT COUNT(*) n FROM seo_keywords k"+where).get(...params).n;
    if(all&&total>10000)fail("SEO_EXPORT_LIMIT",400);
    const order=query.sort==="phrase"?"k.phrase_key,k.id":query.sort==="recent"?"k.updated_at DESC,k.id":"CASE k.priority WHEN 'CRITICAL' THEN 0 WHEN 'HIGH' THEN 1 WHEN 'NORMAL' THEN 2 ELSE 3 END,k.phrase_key,k.id";
    let rows;
    if(query.sort==="computed"){
      if(total>10000)fail("SEO_COMPUTED_SORT_LIMIT");
      const rank={COMPLETE:2,PARTIAL:1,NOT_MEASURED:0};
      rows=db.prepare("SELECT k.* FROM seo_keywords k"+where+" ORDER BY "+order).all(...params).map(serialize);
      rows.sort((a,b)=>rank[b.computed_priority.status]-rank[a.computed_priority.status]||(b.computed_priority.score??-1)-(a.computed_priority.score??-1)||b.computed_priority.coverage-a.computed_priority.coverage||a.phrase.localeCompare(b.phrase)||a.id.localeCompare(b.id));
      rows=rows.slice(offset,offset+limit);
    }else rows=db.prepare("SELECT k.* FROM seo_keywords k"+where+" ORDER BY "+order+" LIMIT ? OFFSET ?").all(...params,limit,offset).map(serialize);
    return {items:rows,total,limit,offset,revision:state().revision,pages:knownScopes().map(pageOut),page_labels:Object.fromEntries(pageEntries(db,{includeHidden:true}).map(page=>[page.key,{en:page.label_en,hu:page.label_hu}]))};
  }
  function requireRevision(revision){if(revision!==state().revision)fail("SEO_CATALOG_REVISION_CONFLICT",409);}
  function modify(keywordId,record,revision){
    const old=rawById(keywordId);
    if(!old)fail("SEO_KEYWORD_NOT_FOUND",404);
    validateTargets(record,readAssignments(keywordId));
    if(old.revision!==revision)fail("SEO_KEYWORD_REVISION_CONFLICT",409);
    const duplicate=identity(record);if(duplicate&&duplicate.id!==keywordId)fail("SEO_KEYWORD_DUPLICATE",409);
    // Historical observations must never be attached to a different phrase/locale.
    if((old.phrase_key!==record.phrase_key||old.language!==record.language||old.country!==record.country||old.region_key!==record.region_key)&&db.prepare("SELECT 1 FROM seo_keyword_metrics WHERE keyword_id=? LIMIT 1").get(keywordId))fail("SEO_MEASURED_IDENTITY_IMMUTABLE",409);
    const prior=new Map(db.prepare("SELECT page_key,sort_order FROM seo_page_keywords WHERE keyword_id=?").all(keywordId).map(a=>[a.page_key,a.sort_order]));
    db.prepare("UPDATE seo_keywords SET phrase=?,phrase_key=?,language=?,country=?,region=?,region_key=?,category=?,intent=?,priority=?,business_relevance=?,status=?,revision=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").run(record.phrase,record.phrase_key,record.language,record.country,record.region,record.region_key,record.category,record.intent,record.priority,record.business_relevance,record.status,id(),keywordId);
    db.prepare("DELETE FROM seo_page_keywords WHERE keyword_id=?").run(keywordId);
    for(const page of record.assignments)addAssignment(keywordId,page,old.language===record.language&&prior.has(page)?prior.get(page):maxOrder(page,record.language));
    return keywordId;
  }
  const mutate=db.transaction((action,body,actor,keywordId)=>{
    reconcile();
    let result,before=null;
    if(action==="create"){
      const record=validateTargets(validate(body));if(identity(record))fail("SEO_KEYWORD_DUPLICATE",409);
      result=insert(record,"MANUAL");
    }else if(action==="update"||action==="archive"){
      const old=rawById(keywordId);if(!old)fail("SEO_KEYWORD_NOT_FOUND",404);
      before=serialize(old);
      const record=validate(action==="archive"?{...before,status:"ARCHIVED"}:body);
      result=modify(keywordId,record,body.revision);
    }else if(action==="bulk"){
      requireRevision(body.revision);
      if(!Array.isArray(body.ids)||!body.ids.length||body.ids.length>100||new Set(body.ids).size!==body.ids.length)fail("SEO_INVALID_BULK");
      const changes=body.changes;
      if(!changes||typeof changes!=="object"||Array.isArray(changes)||!Object.keys(changes).length||Object.keys(changes).some(key=>!["status","priority","category","intent","business_relevance","add_assignment","remove_assignment"].includes(key)))fail("SEO_INVALID_BULK");
      before=[];
      result=body.ids.map(keywordId=>{
        if(typeof keywordId!=="string")fail("SEO_INVALID_BULK");
        const old=rawById(keywordId);if(!old)fail("SEO_KEYWORD_NOT_FOUND",404);
        const row=serialize(old);before.push(row);
        const assignments=new Set(row.assignments);
        for(const [field,method] of [["add_assignment","add"],["remove_assignment","delete"]])if(changes[field]!==undefined){
          const page=pageOut(pageIn(changes[field]));if(!knownScopes().includes(pageIn(page))&&!assignments.has(page))fail("SEO_INVALID_ASSIGNMENTS");assignments[method](page);
        }
        return modify(keywordId,validate({...row,...changes,assignments:[...assignments]}),row.revision);
      });
    }else fail("SEO_INVALID_ACTION");
    projection(actor);
    return {before,result:Array.isArray(result)?result.map(i=>serialize(rawById(i))):serialize(rawById(result)),revision:state().revision};
  });
  const importRows=db.transaction((body,actor)=>{
    reconcile();
    const rows=parseCsv(body.csv).map(row=>validateTargets(row)),seen=new Set(),accepted=[];
    let duplicates=0;
    for(const row of rows){
      const key=JSON.stringify([row.phrase_key,row.language,row.country,row.region_key]);
      if(seen.has(key)||identity(row)){duplicates++;continue;}seen.add(key);accepted.push(row);
    }
    if(body.preview===true){
      // Validate publication capacity as well; rollback all simulated writes.
      db.exec("SAVEPOINT seo_import_preview");
      try{for(const row of accepted)insert(row,"CSV");projection(actor);}
      finally{db.exec("ROLLBACK TO seo_import_preview; RELEASE seo_import_preview");}
      return {preview:true,total:rows.length,accepted:accepted.length,duplicates,revision:state().revision};
    }
    requireRevision(body.revision);
    const ids=accepted.map(row=>insert(row,"CSV"));
    if(ids.length)projection(actor);
    return {preview:false,total:rows.length,imported:ids.length,duplicates,revision:state().revision};
  });
  const applyResearch=db.transaction((run,rows,actor)=>{
    reconcile();const out=[];let created=0,linked=0,already=0;
    for(const row of rows){
      const record=validate({phrase:row.phrase,language:run.request.language,country:run.request.country,region:run.request.region,assignments:[]});
      let existing=identity(record),keywordId=existing?.id;
      if(!keywordId){keywordId=insert(record,run.source==="KEYWORD_PLANNER_CSV_DECLARED"?"CSV":"MANUAL");created++;}
      if(db.prepare("SELECT 1 FROM seo_keyword_research_links WHERE run_id=? AND result_key=? AND keyword_id=?").get(run.id,row.key,keywordId)){already++;out.push(keywordId);continue;}
      const observed=run.observed_at,start=run.request.start_month+"-01",[y,m]=run.request.end_month.split("-").map(Number),end=new Date(Date.UTC(y,m,0)).toISOString().slice(0,10);
      const old=db.prepare("SELECT * FROM seo_keyword_metrics WHERE keyword_id=? AND source=? AND observed_at=? AND period_start=? AND period_end=?").get(keywordId,run.source,observed,start,end);
      const observation={volume_min:row.volume_min,volume_max:row.volume_max,close_variants:row.close_variants,competition:row.competition,known_months:row.known_months,total_months:row.total_months,trend_method:row.trend_method,monthly_sha256:crypto.createHash("sha256").update(JSON.stringify(row.monthly)).digest("hex"),network:run.request.network,geo_target:run.request.geo_target||null,source_reference:run.request.source_reference||null,provenance:run.request.provenance||"PROVIDER_APPROXIMATE_GROUPED_VARIANTS"};
      let metricId;
      if(old){
        const previous=db.prepare("SELECT observation_json FROM seo_keyword_research_links WHERE metric_id=? LIMIT 1").get(old.id);
        if(old.search_volume!==row.search_volume||old.ads_competition_index!==row.ads_competition_index||old.trend_percent!==row.trend_percent||previous&&previous.observation_json!==JSON.stringify(observation))fail("SEO_RESEARCH_OBSERVATION_CONFLICT",409,{phrase:row.phrase});
        metricId=old.id;
      }else{
        metricId=id();db.prepare("INSERT INTO seo_keyword_metrics(id,keyword_id,source,observed_at,period_start,period_end,search_volume,ads_competition_index,trend_percent) VALUES(?,?,?,?,?,?,?,?,?)").run(metricId,keywordId,run.source,observed,start,end,row.search_volume,row.ads_competition_index,row.trend_percent);
      }
      db.prepare("INSERT INTO seo_keyword_research_links(run_id,result_key,keyword_id,metric_id,observation_json) VALUES(?,?,?,?,?)").run(run.id,row.key,keywordId,metricId,JSON.stringify(observation));
      db.prepare("UPDATE seo_keywords SET revision=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").run(id(),keywordId);linked++;out.push(keywordId);
    }
    if(linked)projection(actor);
    return {created,linked,already,items:out.map(k=>serialize(rawById(k))),revision:state().revision};
  });
  function history(keywordId){sync();if(!rawById(keywordId))fail("SEO_KEYWORD_NOT_FOUND",404);return db.prepare("SELECT * FROM seo_keyword_metrics WHERE keyword_id=? ORDER BY observed_at DESC LIMIT 1000").all(keywordId).map(row=>({...row,research:db.prepare("SELECT run_id,result_key,observation_json FROM seo_keyword_research_links WHERE metric_id=?").all(row.id).map(link=>({run_id:link.run_id,result_key:link.result_key,...parse(link.observation_json)}))}));}
  return {sync,list,mutate,importRows,history,applyResearch};
}

function registerKeywordRoutes({app,auth,admin,noStore,audit,store}){
  const handle=fn=>(req,res)=>{try{return fn(req,res);}catch(error){if(!error.status)throw error;return res.status(error.status).json({error:error.message,...(error.details?{details:error.details}:{})});}};
  const actor=req=>req.user.name||req.user.id;
  app.get("/api/seo/keywords",auth,admin,noStore,handle((req,res)=>res.json(store.list(req.query))));
  app.get("/api/seo/keywords/export",auth,admin,noStore,handle((req,res)=>{
    const data=store.list({...req.query,status:req.query.status||"ALL"},true);
    res.setHeader("Content-Disposition",'attachment; filename="klavierhaus-keywords.csv"');
    res.type("text/csv; charset=utf-8").send(exportCsv(data.items));
  }));
  app.post("/api/seo/keywords/import",auth,admin,noStore,handle((req,res)=>{
    const result=store.importRows(req.body||{},actor(req));
    if(!result.preview)audit(req,"IMPORT","marketing_seo","keywords",null,result,1,"SEO keyword CSV imported");
    res.json(result);
  }));
  app.post("/api/seo/keywords/bulk",auth,admin,noStore,handle((req,res)=>{
    const result=store.mutate("bulk",req.body||{},actor(req));
    audit(req,"UPDATE","marketing_seo","keywords",result.before,result.result,1,"SEO keywords bulk updated");
    res.json({items:result.result,revision:result.revision});
  }));
  app.post("/api/seo/keywords",auth,admin,noStore,handle((req,res)=>{
    const result=store.mutate("create",req.body||{},actor(req));
    audit(req,"CREATE","marketing_seo",result.result.id,null,result.result,1,"SEO keyword created");
    res.status(201).json(result.result);
  }));
  app.put("/api/seo/keywords/:id",auth,admin,noStore,handle((req,res)=>{
    const result=store.mutate("update",req.body||{},actor(req),req.params.id);
    audit(req,"UPDATE","marketing_seo",req.params.id,result.before,result.result,1,"SEO keyword updated");
    res.json(result.result);
  }));
  app.delete("/api/seo/keywords/:id",auth,admin,noStore,handle((req,res)=>{
    const result=store.mutate("archive",req.body||{},actor(req),req.params.id);
    audit(req,"ARCHIVE","marketing_seo",req.params.id,result.before,result.result,1,"SEO keyword archived");
    res.json(result.result);
  }));
  app.get("/api/seo/keywords/:id/history",auth,admin,noStore,handle((req,res)=>res.json({items:store.history(req.params.id)})));
}

module.exports={createKeywordStore,registerKeywordRoutes,priorityScore,parseCsv,parseCsvRows,exportCsv,validate};
