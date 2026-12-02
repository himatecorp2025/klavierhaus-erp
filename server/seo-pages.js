"use strict";

const crypto=require("node:crypto");
const {LANG,TABLES,pageEntries,getEntry,readMetadata,setCanonical,publicRegistry}=require("./seo-page-registry");
const digest=value=>crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
function fail(code,status=400){throw Object.assign(new Error(code),{status});}
function text(value,max,required=false){
  if(typeof value!=="string"||value.length>max||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value)||required&&!value.trim())fail("SEO_INVALID_PAGE_FIELD");
  return value.trim().replace(/\s+/gu," ");
}
function image(value){
  const v=text(value,1000);
  if(!v)return "";
  if(/^\/assets\/[a-zA-Z0-9._/-]+$/.test(v)&&!v.includes("..")&&!v.includes("//"))return v;
  try{const u=new URL(v);if(u.protocol==="https:"&&!u.username&&!u.password&&!u.hash)return u.toString();}catch(_error){}
  fail("SEO_INVALID_IMAGE_URL");
}
function metaFields(value,entity){
  const m={};
  if(entity){m.title=text(value.title,300);m.description=text(value.description,2000);}
  for(const key of ["og_title","twitter_title"])m[key]=text(value[key],300);
  for(const key of ["og_description","twitter_description"])m[key]=text(value[key],2000);
  for(const key of ["og_image","twitter_image"])m[key]=image(value[key]);
  for(const key of ["og_image_alt","twitter_image_alt"])m[key]=text(value[key],500);
  return Object.fromEntries(Object.entries(m).filter(([,v])=>v!==""));
}
function cmsFields(content){
  const sections=Array.isArray(content.sections)?content.sections:[];
  const headings=[],links=[];
  const heading=(node,path,level)=>{if(typeof node?.title==="string")headings.push({index:headings.length,path,level,text:node.title});};
  const link=(node,path)=>{if(node&&typeof node.key==="string"&&typeof node.label==="string")links.push({index:links.length,path,key:node.key,label:node.label});};
  if(content.template==="home"){link(content.hero?.primary,["hero","primary"]);link(content.hero?.secondary,["hero","secondary"]);}
  sections.forEach((s,i)=>{const path=["sections",i];heading(s,path,2);link(s?.link,[...path,"link"]);
    if(s?.type==="cards"&&Array.isArray(s.items))s.items.forEach((item,j)=>{heading(item,[...path,"items",j],3);link(item?.link,[...path,"items",j,"link"]);});
  });
  if(content.cta)heading(content.cta,["cta"],2);
  return {title:content.seo?.title||"",description:content.seo?.description||"",h1:content.hero?.title||"",image_alt:content.hero?.imageAlt||"",image_url:content.hero?.image||"",
    headings,links,section_alts:sections.flatMap((s,index)=>typeof s?.image==="string"&&s.image?[{index,url:s.image,alt:s.imageAlt||""}]:[]),
    gallery:[]};
}
function entityFields(entry,row,lang){
  const artist=entry.kind==="artist",h1=artist?row.name:row["title_"+lang];
  let gallery=[];try{gallery=JSON.parse(row.gallery_json||"[]");}catch(_error){}
  if(!Array.isArray(gallery))gallery=[];
  return {title:h1+" | Klavierhaus",description:(artist?row["biography_"+lang]||row["role_"+lang]:row["summary_"+lang]||row["description_"+lang])||h1,h1,
    image_url:artist?row.portrait_url:row.image_url,image_alt:row[(artist?"portrait_alt_":"image_alt_")+lang]||"",
    headings:[],links:[],section_alts:[],gallery:gallery.flatMap((g,index)=>g&&typeof g==="object"&&g.url?[{index,url:g.url,alt:g["alt_"+lang]||""}]:[])};
}
function registerSeoPageRoutes({app,db,auth,admin,audit,websiteBaseUrl,cmsRead,cmsSave}){
  const noStore=(_req,res,next)=>{res.setHeader("Cache-Control","no-store");next();};
  const wrap=fn=>(req,res)=>{try{return fn(req,res);}catch(error){if(!error.status&&!/^SEO_/.test(error.message))throw error;return res.status(error.status||400).json({error:error.message});}};
  const base=String(websiteBaseUrl||"https://klavierhaus.com").replace(/\/$/,"");
  function read(key,lang){
    const entry=getEntry(db,key,true);
    if(!entry)fail("SEO_PAGE_NOT_FOUND",404);
    if(!LANG.includes(lang))fail("SEO_INVALID_LANGUAGE");
    const content=entry.cms_key?cmsRead(entry.cms_key,lang):null;
    const entity=entry.entity_id?db.prepare("SELECT * FROM "+TABLES[entry.kind]+" WHERE id=?").get(entry.entity_id):null;
    if(!content&&!entity)fail("SEO_PAGE_NOT_FOUND",404);
    const metadata=readMetadata(db,entry.key,lang);
    const original=content?cmsFields(content.content):entityFields(entry,entity,lang);
    const fields={...original,...metadata};
    const storedTarget=db.prepare("SELECT target_key FROM seo_page_canonical WHERE page_key=?").get(entry.key)?.target_key||null;
    const registry=publicRegistry(db),canonical=registry.canonical[entry.key]||null;
    const revision=digest({entry,content:content?.content,version:content?.version,entity,metadata,storedTarget});
    const {known_keys,published_keys,...rest}=registry;
    const history=db.prepare("SELECT old_path,language,created_at FROM seo_redirects WHERE page_key=? ORDER BY created_at DESC,old_path").all(entry.key);
    return {entry,language:lang,fields,defaults:original,metadata,revision,cms_version:content?.version??null,canonical_target:storedTarget,canonical_effective:canonical?.target_key||entry.key,
      canonical_url:base+(canonical?.routes[lang]||entry.routes[lang]),canonical_invalid:Boolean(storedTarget&&!canonical),
      schema_type:({piano:"Product",service:"Service",artist:"Person",brand:"ItemList"})[entry.kind]||"WebPage",
      redirect_history:history,route_conflicts:rest.conflicts.filter(c=>c.pages.includes(entry.key)),
      canonical_choices:pageEntries(db).filter(p=>p.kind===entry.kind&&p.key!==entry.key).map(p=>({key:p.key,label:p.label,routes:p.routes})),
      internal_links:pageEntries(db).filter(p=>p.key!==entry.key).map(p=>({key:p.key,label:p.label,routes:p.routes}))};
  }
  app.get("/api/seo/pages",auth,admin,noStore,(_req,res)=>res.json({items:pageEntries(db,{includeHidden:true})}));
  app.get("/api/seo/pages/:key",auth,admin,noStore,wrap((req,res)=>res.json(read(req.params.key,String(req.query.lang||"en")))));
  app.get("/api/seo/pages/:key/history",auth,admin,noStore,wrap((req,res)=>{
    const lang=String(req.query.lang||"en"),page=read(req.params.key,lang);
    const items=db.prepare("SELECT id,created_at,actor_id,before_json,after_json FROM seo_page_history WHERE page_key=? AND language=? ORDER BY created_at DESC,rowid DESC LIMIT 100").all(page.entry.key,lang).map(({before_json,after_json,...row})=>({...row,before:JSON.parse(before_json),after:JSON.parse(after_json)}));
    const cms_versions=page.entry.cms_key?db.prepare("SELECT id,version,status,created_at,published_at FROM website_content_versions WHERE page_key=? AND language=? ORDER BY version DESC LIMIT 100").all(page.entry.cms_key,lang):[];
    res.json({items,cms_versions});
  }));
  const save=db.transaction((key,lang,body,user)=>{
    const before=read(key,lang);
    if(before.revision!==body.revision)fail("SEO_PAGE_REVISION_CONFLICT",409);
    const entry=before.entry,fields=body.fields;
    if(!fields||typeof fields!=="object"||Array.isArray(fields))fail("SEO_INVALID_PAGE_FIELD");
    const meta=metaFields(fields,Boolean(entry.entity_id));
    const h1=text(fields.h1,300,true),alt=text(fields.image_alt,500);
    if(entry.cms_key){
      const current=cmsRead(entry.cms_key,lang),next=structuredClone(current.content);
      next.seo={...next.seo,title:text(fields.title,300,true),description:text(fields.description,2000,true)};
      next.hero={...next.hero,title:h1,imageAlt:alt};
      for(const field of ["headings","section_alts"]){
        if(!Array.isArray(fields[field])||fields[field].length!==before.fields[field].length)fail("SEO_INVALID_PAGE_FIELD");
        const seen=new Set();
        for(const item of fields[field]){
          const index=item.index;
          if(!Number.isInteger(index)||seen.has(index)||!before.fields[field].some(x=>x.index===index))fail("SEO_INVALID_PAGE_FIELD");
          seen.add(index);
          const original=before.fields[field].find(x=>x.index===index);
          if(field==="headings"){const node=original.path.reduce((value,part)=>value[part],next);node.title=text(item.text,500,true);}
          else next.sections[index].imageAlt=text(item.alt,500);
        }
      }
      if(!Array.isArray(fields.links)||fields.links.length!==before.fields.links.length)fail("SEO_INVALID_PAGE_FIELD");
      const seenLinks=new Set(),available=new Set(pageEntries(db).map(p=>p.key)),conflicted=new Set(publicRegistry(db).conflicts.flatMap(c=>c.pages));
      for(const item of fields.links){const original=before.fields.links.find(x=>x.index===item.index);if(!original||seenLinks.has(item.index))fail("SEO_INVALID_PAGE_FIELD");seenLinks.add(item.index);
        if(typeof item.key!=="string"||(!available.has(item.key)&&item.key!=="consultation"&&item.key!==original.key)||conflicted.has(item.key)&&item.key!==original.key)fail("SEO_INVALID_INTERNAL_LINK");
        const node=original.path.reduce((value,part)=>value[part],next);node.key=item.key;node.label=text(item.label,500,true);
      }
      cmsSave(entry.cms_key,lang,next,user.id);
    }else{
      const table=TABLES[entry.kind],artist=entry.kind==="artist";
      const row=db.prepare("SELECT * FROM "+table+" WHERE id=?").get(entry.entity_id);
      if(artist&&h1!==row.name)fail("SEO_ARTIST_NAME_USE_CMS");
      const gallery=JSON.parse(row.gallery_json||"[]");
      if(!Array.isArray(fields.gallery)||fields.gallery.length!==before.fields.gallery.length)fail("SEO_INVALID_PAGE_FIELD");
      const seen=new Set();
      for(const item of fields.gallery){
        if(!Number.isInteger(item.index)||seen.has(item.index)||!before.fields.gallery.some(x=>x.index===item.index))fail("SEO_INVALID_PAGE_FIELD");
        seen.add(item.index);gallery[item.index]["alt_"+lang]=text(item.alt,500);
      }
      const altColumn=(artist?"portrait_alt_":"image_alt_")+lang;
      if(artist)db.prepare("UPDATE "+table+" SET "+altColumn+"=?,gallery_json=?,updated_by_user_id=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").run(alt,JSON.stringify(gallery),user.id,entry.entity_id);
      else db.prepare("UPDATE "+table+" SET title_"+lang+"=?,"+altColumn+"=?,gallery_json=?,updated_by_user_id=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").run(h1,alt,JSON.stringify(gallery),user.id,entry.entity_id);
    }
    const target=body.canonical_target;
    if(target!==null&&typeof target!=="string")fail("SEO_INVALID_CANONICAL_TARGET");
    setCanonical(db,entry.key,target||null);
    db.prepare("INSERT INTO seo_page_metadata(page_key,language,metadata_json) VALUES(?,?,?) ON CONFLICT(page_key,language) DO UPDATE SET metadata_json=excluded.metadata_json,updated_at=CURRENT_TIMESTAMP").run(entry.key,lang,JSON.stringify(meta));
    const after=read(entry.key,lang);
    const snapshot=page=>({fields:page.fields,canonical_target:page.canonical_target,canonical_url:page.canonical_url,cms_version:page.cms_version,revision:page.revision});
    db.prepare("INSERT INTO seo_page_history(id,page_key,language,before_json,after_json,actor_id) VALUES(?,?,?,?,?,?)").run(crypto.randomUUID(),entry.key,lang,JSON.stringify(snapshot(before)),JSON.stringify(snapshot(after)),user.id);
    return {before:snapshot(before),after};
  });
  app.put("/api/seo/pages/:key",auth,admin,noStore,wrap((req,res)=>{
    const result=save(req.params.key,String(req.body?.language||""),req.body||{},req.user);
    audit(req,"UPDATE","marketing_seo",result.after.entry.key,result.before,{fields:result.after.fields,canonical_target:result.after.canonical_target},1,"Page SEO and native CMS content published");
    res.json(result.after);
  }));
}
module.exports={registerSeoPageRoutes};
