"use strict";

const {routeDefinitions}=require("../website/server/site-content");
const {createRouteRegistry}=require("../website/server/seo-route-registry");
const {activePianoRows,brandRows}=require("./website-brand-registry");
const LANG=["en","hu"];
const ROUTES_KEY="website_page_route_settings";
const TABLES={piano:"website_showroom_pianos",service:"website_services",artist:"website_artists"};
const PREFIX={piano:{en:"/pianos/",hu:"/hu/zongorak/"},service:{en:"/services/",hu:"/hu/szolgaltatasok/"},artist:{en:"/artists/",hu:"/hu/muveszek/"}};
const kindForTable=table=>Object.keys(TABLES).find(key=>TABLES[key]===table);
const entityKey=(kind,id)=>kind+"--"+id;
const brandKey=slug=>slug==="steinway"?"steinway":"piano-brand--"+slug;
const keywordKey=key=>key==="our"?"story":key;
const fromKeywordKey=key=>key==="story"?"our":key;
const dynamicKey=value=>typeof value==="string"&&/^(?:piano|service|artist|piano-brand)--[a-zA-Z0-9_-]{1,160}$/.test(value);
function safePath(value){return typeof value==="string"&&value.length<=512&&/^(?:\/|\/hu\/|\/[a-z0-9_-]+(?:\/[a-z0-9_-]+)*)$/.test(value);}
function json(value,fallback={}){try{return JSON.parse(value||"{}");}catch(_error){return fallback;}}
function routesFor(kind,row){return Object.fromEntries(LANG.map(lang=>[lang,PREFIX[kind][lang]+row["slug_"+lang]]));}
function staticRoutes(db){return createRouteRegistry(json(db.prepare("SELECT setting_value FROM app_settings WHERE setting_key=?").get(ROUTES_KEY)?.setting_value)).routes;}
function pageEntries(db,{includeHidden=false}={}){
  const routes=staticRoutes(db);
  const items=Object.keys(routeDefinitions).map(key=>({key,kind:key==="steinway"?"brand":"static",keyword_key:keywordKey(key),routes:routes[key],published:true,cms_key:key,label:key,label_en:key,label_hu:key}));
  for(const row of brandRows(db)){
    if(row.slug==="steinway")continue;
    items.push({key:brandKey(row.slug),kind:"brand",keyword_key:brandKey(row.slug),routes:{en:PREFIX.piano.en+row.slug,hu:PREFIX.piano.hu+row.slug},published:!row.archived,cms_key:brandKey(row.slug),label:row.name,label_en:row.name,label_hu:row.name});
  }
  const visiblePianos=new Set(activePianoRows(db).map(row=>row.id));
  for(const [kind,table] of Object.entries(TABLES)){
    for(const row of db.prepare("SELECT * FROM "+table+" ORDER BY id").all()){
      const published=kind==="piano"?visiblePianos.has(row.id):kind==="service"?Number(row.visible)===1:Number(row.published)===1;
      const key=entityKey(kind,row.id);
      if(!dynamicKey(key))continue;
      items.push({key,kind,keyword_key:key,routes:routesFor(kind,row),published,cms_key:null,entity_id:row.id,label:row.name||row.title_en,label_en:row.name||row.title_en,label_hu:row.name||row.title_hu});
    }
  }
  return items.filter(item=>includeHidden||item.published);
}
function getEntry(db,key,includeHidden=false){return pageEntries(db,{includeHidden}).find(item=>item.key===fromKeywordKey(key));}
function readMetadata(db,key,language){return json(db.prepare("SELECT metadata_json FROM seo_page_metadata WHERE page_key=? AND language=?").get(key,language)?.metadata_json);}
function routeOwners(db){
  const owners=new Map();
  for(const page of pageEntries(db,{includeHidden:true}))for(const lang of LANG)if(safePath(page.routes[lang])){
    const path=page.routes[lang],owner=owners.get(path)||[];
    owner.push({key:page.key,language:lang});owners.set(path,owner);
  }
  return owners;
}
function routeTaken(db,path,key,language){
  if(!safePath(path))return true;
  const old=db.prepare("SELECT page_key,language FROM seo_redirects WHERE old_path=?").get(path);
  if(old&&(old.page_key!==key||old.language!==language))return true;
  for(const [staticKey,pair] of Object.entries(routeDefinitions))for(const lang of LANG)if(pair[lang]===path&&(staticKey!==key||lang!==language))return true;
  const owners=routeOwners(db).get(path)||[];
  return owners.some(owner=>owner.key!==key||owner.language!==language);
}
function rememberRoute(db,key,language,oldPath,newPath){
  if(oldPath===newPath||!safePath(oldPath))return;
  const prior=db.prepare("SELECT page_key,language FROM seo_redirects WHERE old_path=?").get(oldPath);
  if(prior&&(prior.page_key!==key||prior.language!==language))throw new Error("SEO_HISTORICAL_ROUTE_RESERVED");
  db.prepare("INSERT OR IGNORE INTO seo_redirects(old_path,page_key,language) VALUES(?,?,?)").run(oldPath,key,language);
  // A path may be restored by its original owner. It then stops being a redirect.
  db.prepare("DELETE FROM seo_redirects WHERE old_path=? AND page_key=? AND language=?").run(newPath,key,language);
}
function rememberEntityRoutes(db,table,before,after){
  const kind=kindForTable(table);
  if(!kind)return;
  for(const language of LANG){
    const oldPath=PREFIX[kind][language]+before["slug_"+language],newPath=PREFIX[kind][language]+after["slug_"+language];
    rememberRoute(db,entityKey(kind,before.id),language,oldPath,newPath);
  }
}
function allocateSlug(db,table,column,base,excludeId=""){
  const kind=kindForTable(table),language=column==="slug_hu"?"hu":"en",key=entityKey(kind,excludeId||"NEW");
  const prefix=PREFIX[kind][language];
  let candidate=base.slice(0,280)||"item",sequence=2;
  while(routeTaken(db,prefix+candidate,key,language)||db.prepare("SELECT 1 FROM "+table+" WHERE "+column+"=? AND id<>?").get(candidate,excludeId)){
    if(sequence>10000)throw new Error("SEO_ROUTE_EXHAUSTED");
    candidate=base.slice(0,270)+"-"+sequence++;
  }
  return candidate;
}
function setCanonical(db,key,target){
  if(!target||target===key){db.prepare("DELETE FROM seo_page_canonical WHERE page_key=?").run(key);return;}
  const entry=getEntry(db,key),other=getEntry(db,target);
  if(!entry||!other||entry.kind!==other.kind)throw new Error("SEO_INVALID_CANONICAL_TARGET");
  const owners=routeOwners(db);
  if(LANG.some(lang=>(owners.get(entry.routes[lang])||[]).length!==1||(owners.get(other.routes[lang])||[]).length!==1))throw new Error("SEO_CANONICAL_ROUTE_CONFLICT");
  if(db.prepare("SELECT 1 FROM seo_page_canonical WHERE page_key=? OR target_key=?").get(target,key))throw new Error("SEO_CANONICAL_CHAIN");
  db.prepare("INSERT INTO seo_page_canonical(page_key,target_key) VALUES(?,?) ON CONFLICT(page_key) DO UPDATE SET target_key=excluded.target_key,updated_at=CURRENT_TIMESTAMP").run(key,target);
}
function publicRegistry(db){
  const pages=pageEntries(db),all=pageEntries(db,{includeHidden:true}),owners=new Map();
  for(const page of pages)for(const lang of LANG){
    const path=page.routes[lang],list=owners.get(path)||[];
    list.push({key:page.key,language:lang});owners.set(path,list);
  }
  const byKey=new Map(pages.map(page=>[page.key,page]));
  const conflicts=[...owners].filter(([,list])=>list.length>1).map(([path,list])=>({path,pages:list.map(item=>item.key)}));
  const redirects={};
  for(const row of db.prepare("SELECT old_path,page_key,language FROM seo_redirects ORDER BY old_path").all()){
    const destination=byKey.get(row.page_key)?.routes[row.language];
    if(safePath(row.old_path)&&safePath(destination)&&row.old_path!==destination&&!owners.has(row.old_path)&&(owners.get(destination)||[]).length===1)redirects[row.old_path]=destination;
  }
  const canonical={},canonicalRows=db.prepare("SELECT page_key,target_key FROM seo_page_canonical").all(),outgoing=new Set(canonicalRows.map(row=>row.page_key));
  for(const row of canonicalRows){
    const from=byKey.get(row.page_key),to=byKey.get(row.target_key);
    if(!from||!to||from.kind!==to.kind||outgoing.has(to.key)||LANG.some(lang=>(owners.get(from.routes[lang])||[]).length!==1||(owners.get(to.routes[lang])||[]).length!==1))continue;
    canonical[from.key]={target_key:to.key,routes:to.routes};
  }
  const metadata={};
  for(const row of db.prepare("SELECT page_key,language,metadata_json FROM seo_page_metadata").all()){
    if(!byKey.has(row.page_key))continue;
    const value=json(row.metadata_json);metadata[row.page_key]??={};metadata[row.page_key][row.language]=value;
  }
  const dynamic_routes=Object.fromEntries(pages.filter(p=>dynamicKey(p.key)&&LANG.every(lang=>safePath(p.routes[lang])&&(owners.get(p.routes[lang])||[]).length===1)).map(p=>[p.key,p.routes]));
  return {routes:staticRoutes(db),redirects,canonical,metadata,dynamic_routes,conflicts,published_keys:pages.map(page=>page.key),known_keys:all.map(page=>page.key)};
}
module.exports={LANG,TABLES,PREFIX,kindForTable,entityKey,brandKey,keywordKey,fromKeywordKey,dynamicKey,safePath,pageEntries,getEntry,readMetadata,routeTaken,rememberRoute,rememberEntityRoutes,allocateSlug,setCanonical,publicRegistry};
