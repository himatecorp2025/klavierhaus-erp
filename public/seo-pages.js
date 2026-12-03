"use strict";

const seoPageEditorState={language:"en",draft:null,labels:{}};
function seoPageReset(){seoPageEditorState.language="en";seoPageEditorState.draft=null;seoPageEditorState.labels={};}
function seoPageRememberLabels(pages){for(const p of pages||[])seoPageEditorState.labels[p.key]=[p.label_en||p.label||p.key,p.label_hu||p.label||p.key];}
function seoPageDirty(){const d=seoPageEditorState.draft;return Boolean(d&&JSON.stringify(d.initial)!==JSON.stringify(d.values));}
function seoPageClearDraft(){seoPageEditorState.draft=null;}
function seoPageInput(name,value,max,required=false){return '<input name="'+esc(name)+'" value="'+esc(value??"")+'" maxlength="'+max+'"'+(required?' required':'')+'>';}
function seoPageTextarea(name,value,max,required=false){return '<textarea name="'+esc(name)+'" rows="3" maxlength="'+max+'"'+(required?' required':'')+'>'+esc(value??"")+'</textarea>';}
function seoPageError(error){const m={SEO_PAGE_REVISION_CONFLICT:["Page changed elsewhere. Reload before saving.","Az oldal máshol megváltozott. Mentés előtt töltsd újra."],SEO_INVALID_CANONICAL_TARGET:["Select a published page of the same type.","Azonos típusú, publikált oldalt válassz."],SEO_CANONICAL_CHAIN:["Canonical chains and cycles are not allowed.","Canonical-lánc vagy ciklus nem engedélyezett."],SEO_CANONICAL_ROUTE_CONFLICT:["Canonical target has a route conflict.","A canonical cél URL-je ütközik."],SEO_INVALID_PAGE_FIELD:["Check required values and field lengths.","Ellenőrizd a kötelező mezőket és a mezőhosszakat."],SEO_INVALID_IMAGE_URL:["Use an HTTPS image URL or a public /assets/ path.","HTTPS-kép URL-t vagy nyilvános /assets/ útvonalat használj."]};return m[error?.message]?tr(...m[error.message]):seoErrorText(error);}
function seoPageMetadataMarkup(page,history){
  const f=page.fields,entry=page.entry,lang=page.language,entity=Boolean(entry.entity_id);
  const key=entry.key+":"+lang;
  let d=seoPageEditorState.draft;
  if(!d||d.key!==key){
    const values={...structuredClone(f),title:entity?page.metadata.title||"":f.title,description:entity?page.metadata.description||"":f.description,canonical_target:page.canonical_target||""};
    for(const k of ["og_title","og_description","og_image","og_image_alt","twitter_title","twitter_description","twitter_image","twitter_image_alt"])values[k]=page.metadata[k]||"";
    d={key,revision:page.revision,initial:structuredClone(values),values};seoPageEditorState.draft=d;
  }
  const v=d.values;
  const field=(name,en,hu,control)=>seoKwField(name,seoText(en,hu),control);
  const title=field("title","SEO title","SEO-cím",seoPageInput("title",v.title,300,!entity));
  const description=field("description","Meta description","Meta leírás",seoPageTextarea("description",v.description,2000,!entity));
  const h1=field("h1","Visible H1 / native content title","Látható H1 / eredeti tartalomcím",seoPageInput("h1",v.h1,300,true));
  const alt=field("image_alt","Main image ALT","Főkép ALT",seoPageInput("image_alt",v.image_alt,500));
  const option='<option value="">'+seoText("Self canonical (recommended)","Saját canonical (ajánlott)")+'</option>'+page.canonical_choices.map(p=>'<option value="'+esc(p.key)+'"'+(p.key===v.canonical_target?' selected':'')+'>'+seoLabel(p.key)+' — '+esc(p.routes[lang])+'</option>').join("")+(page.canonical_invalid?'<option value="'+esc(v.canonical_target)+'" selected>'+seoText("Invalid saved target: ","Érvénytelen mentett cél: ")+esc(v.canonical_target)+'</option>':"");
  const social=prefix=>'<fieldset class="seo-page-social"><legend>'+esc(prefix==="og"?"Open Graph":"Twitter / X")+'</legend><div class="seo-kw-edit-grid">'+
    field(prefix+"_title","Share title (optional)","Megosztási cím (opcionális)",seoPageInput(prefix+"_title",v[prefix+"_title"],300))+
    field(prefix+"_image","Share image URL (optional)","Megosztási kép URL (opcionális)",seoPageInput(prefix+"_image",v[prefix+"_image"],1000))+
    field(prefix+"_description","Share description (optional)","Megosztási leírás (opcionális)",seoPageTextarea(prefix+"_description",v[prefix+"_description"],2000))+
    field(prefix+"_image_alt","Share image ALT (optional)","Megosztási kép ALT (opcionális)",seoPageInput(prefix+"_image_alt",v[prefix+"_image_alt"],500))+'</div></fieldset>';
  const list=(items,name,label,prop)=>items.length?'<fieldset class="seo-page-social"><legend>'+label+'</legend>'+items.map(item=>field(name+"_"+item.index,name==="headings"?"Heading "+item.level+" #"+(item.index+1):"Image #"+(item.index+1),name==="headings"?"H"+item.level+" címsor #"+(item.index+1):"Kép #"+(item.index+1),seoPageInput(name+"_"+item.index,item[prop],500,name==="headings"))+(item.url?'<small class="seo-help">'+esc(item.url)+'</small>':"")).join("")+'</fieldset>':"";
  const linkFields=v.links?.length?'<fieldset class="seo-page-social"><legend>'+seoText("Internal links in native CMS","Belső linkek az eredeti CMS-ben")+'</legend>'+v.links.map(link=>{
    const targets=[{key:"consultation",label:"consultation"},entry,...page.internal_links];
    const options=targets.map(target=>'<option value="'+esc(target.key)+'"'+(target.key===link.key?' selected':'')+'>'+(target.key==="consultation"?seoText("Consultation action","Konzultációs művelet"):seoLabel(target.key))+'</option>').join("")+(!targets.some(t=>t.key===link.key)?'<option value="'+esc(link.key)+'" selected>'+esc(link.key)+'</option>':"");
    return '<div class="seo-kw-edit-grid">'+field("link_label_"+link.index,"Link text","Linkszöveg",seoPageInput("link_label_"+link.index,link.label,500,true))+field("link_key_"+link.index,"Link target","Linkcél",'<select name="link_key_'+link.index+'">'+options+'</select>')+'</div>';
  }).join("")+'</fieldset>':"";
  const historyRows=(history?.items||[]).map(row=>'<li>'+seoDate(row.created_at)+' · '+esc(row.actor_id||"")+'<details><summary>'+seoText("Changes","Változások")+'</summary><pre>'+esc(JSON.stringify({before:row.before,after:row.after},null,2))+'</pre></details></li>').join("");
  const versions=(history?.cms_versions||[]).map(row=>'<li>v'+esc(row.version)+' · '+esc(row.status)+' · '+seoDate(row.created_at)+'</li>').join("");
  return '<section class="seo-section" id="seoPageMetadata"><div class="seo-kw-head"><div><h2>'+seoText("Page metadata and CMS","Oldalmetaadatok és CMS")+'</h2><p class="seo-help">'+seoLabel(entry.key)+' · '+esc(entry.kind)+' · '+(entry.published?seoText("Published","Publikált"):seoText("Hidden / unpublished","Rejtett / nem publikált"))+'</p><p class="seo-help">'+seoText("SEO edits publish directly to the shared CMS/catalogue. Blank social fields inherit page metadata. Artist names are edited in the artist CMS.","Az SEO-mentés közvetlenül a közös CMS/katalógusba publikál. Az üres közösségi mezők az oldal metaadatait öröklik. A művész neve a művész CMS-ben szerkeszthető.")+'</p></div><label class="field"><span>'+seoText("Content language","Tartalom nyelve")+'</span><select id="seoPageLanguage"><option value="en"'+(lang==="en"?' selected':'')+'>English</option><option value="hu"'+(lang==="hu"?' selected':'')+'>Magyar</option></select></label></div>'+
  '<form id="seoPageMetaForm"><div class="seo-kw-edit-grid">'+title+description+h1+alt+'</div><p class="seo-help">'+seoText("Character guidance: title about 50–60, description about 150–160; not hard ranking limits.","Tájékoztató karakterhossz: cím kb. 50–60, leírás kb. 150–160; nem rangsorolási határérték.")+'</p>'+
  '<div class="seo-snippet"><small>'+seoText("Approximate search preview","Közelítő keresési előnézet")+'</small><span id="seoPagePreviewUrl">'+esc(page.canonical_url)+'</span><strong id="seoPagePreviewTitle"></strong><p id="seoPagePreviewDescription"></p></div>'+
  list(v.headings,"headings",seoText("CMS section headings","CMS-szakaszcímek"),"text")+
  list(v.section_alts,"section_alts",seoText("CMS section images","CMS-szakaszképek"),"alt")+
  list(v.gallery,"gallery",seoText("Gallery image ALT","Galériaképek ALT-szövege"),"alt")+linkFields+
  social("og")+social("twitter")+
  '<fieldset class="seo-page-social"><legend>Canonical / hreflang</legend>'+field("canonical_target","Canonical page pair","Canonical oldalpár",'<select name="canonical_target">'+option+'</select>')+'<p class="seo-help">'+seoText("Only select an equivalent duplicate page. This setting applies to both languages and excludes the source from sitemap and hreflang; it is not a redirect.","Csak egyenértékű duplikált oldalt válassz. Mindkét nyelvre érvényes; a forrás kikerül a sitemapből és a hreflangból. Ez nem átirányítás.")+'</p><p>'+esc(page.canonical_url)+'</p>'+(page.canonical_invalid?'<p class="seo-error">'+seoText("Saved target invalid; self canonical is currently used.","Érvénytelen cél; jelenleg saját canonical használatos.")+'</p>':"")+(page.route_conflicts.length?'<p class="seo-error">'+seoText("Route collision detected","URL-ütközés észlelve")+'</p>':"")+'</fieldset>'+
  '<section class="seo-section"><h2>'+seoText("Structured data and routes","Strukturált adatok és URL-ek")+'</h2><p>Schema.org: <strong>'+esc(page.schema_type)+'</strong> · Organization · WebPage</p><p>EN: '+esc(entry.routes.en)+'</p><p>HU: '+esc(entry.routes.hu)+'</p><details><summary>'+seoText("Historical URL redirects","Történeti URL-átirányítások")+' ('+page.redirect_history.length+')</summary><ul>'+page.redirect_history.map(r=>'<li>'+esc(r.old_path)+' → '+esc(entry.routes[r.language])+'</li>').join("")+'</ul></details><details><summary>'+seoText("Internal link targets (published pages)","Belső linkcélok (publikált oldalak)")+'</summary><ul>'+page.internal_links.map(p=>'<li>'+seoLabel(p.key)+' · '+esc(p.routes[lang])+'</li>').join("")+'</ul></details></section>'+
  '<div class="seo-actions"><button type="button" class="secondary-button" id="seoPageMetaReload">'+seoText("Reload","Újratöltés")+'</button><button type="submit" class="primary-button" id="seoPageMetaSave">'+seoText("Save and publish page SEO","Oldal SEO mentése és publikálása")+'</button></div><p id="seoPageMetaMessage" role="status" class="seo-message"></p></form>'+
  '<details class="seo-page-history"><summary>'+seoText("SEO change history","SEO-változástörténet")+'</summary><ul>'+historyRows+'</ul></details><details class="seo-page-history"><summary>'+seoText("CMS version history","CMS-verziótörténet")+'</summary><ul>'+versions+'</ul></details></section>';
}
function seoBindPageMetadata(host,page,valid){
  const form=$("#seoPageMetaForm",host),draft=seoPageEditorState.draft,save=$("#seoPageMetaSave",host),message=$("#seoPageMetaMessage",host);
  if(page.entry.kind==="artist")form.elements.h1.readOnly=true;
  const sync=()=>{
    const d=draft.values;
    for(const name of ["title","description","h1","image_alt","canonical_target","og_title","og_description","og_image","og_image_alt","twitter_title","twitter_description","twitter_image","twitter_image_alt"])d[name]=form.elements[name].value;
    for(const [name,prop] of [["headings","text"],["section_alts","alt"],["gallery","alt"]])for(const item of d[name])item[prop]=form.elements[name+"_"+item.index].value;
    for(const link of d.links||[]){link.key=form.elements["link_key_"+link.index].value;link.label=form.elements["link_label_"+link.index].value;}
    const title=d.title||page.defaults.title,desc=d.description||page.defaults.description;
    $("#seoPagePreviewTitle",host).textContent=title+" · "+title.length;
    $("#seoPagePreviewDescription",host).textContent=desc+" · "+desc.length;
    const target=page.canonical_choices.find(p=>p.key===d.canonical_target);
    $("#seoPagePreviewUrl",host).textContent=target?new URL(page.canonical_url).origin+target.routes[page.language]:new URL(page.canonical_url).origin+page.entry.routes[page.language];
    save.disabled=!seoPageDirty()||seoCenterState.saving;
  };
  form.addEventListener("input",sync);sync();
  $("#seoPageLanguage",host).addEventListener("change",event=>{
    if(!seoConfirmDiscard()){event.target.value=seoPageEditorState.language;return;}
    seoPageEditorState.language=event.target.value;void renderSeoCenter();
  });
  $("#seoPageMetaReload",host).addEventListener("click",()=>{if(seoConfirmDiscard())void renderSeoCenter();});
  form.addEventListener("submit",async event=>{
    event.preventDefault();if(!seoPageDirty()||seoCenterState.saving)return;
    if(seoKeywordDraftDirty()){message.textContent=tr("Save or reload keyword changes first.","Először mentsd vagy töltsd újra a kulcsszó-módosításokat.");return;}
    if(!window.confirm(tr("Publish these changes to the website content?","Publikálod a módosításokat a weboldal tartalmában?")))return;
    const values=structuredClone(draft.values),target=values.canonical_target||null;delete values.canonical_target;
    seoCenterState.saving=true;const inputs=[...form.querySelectorAll("input,textarea,select,button")].filter(el=>!el.disabled);inputs.forEach(el=>el.disabled=true);save.disabled=true;
    try{
      await api("/api/seo/pages/"+encodeURIComponent(page.entry.key),{method:"PUT",body:JSON.stringify({language:page.language,revision:draft.revision,fields:values,canonical_target:target})});
      if(!valid())return;
      seoPageClearDraft();seoCenterState.draft=null;seoCenterState.saving=false;toast(tr("Page SEO published.","Oldal SEO publikálva."),"success");await renderSeoCenter();
    }catch(error){if(valid()){message.textContent=seoPageError(error);message.classList.add("seo-error");}}
    finally{if(valid()){seoCenterState.saving=false;inputs.forEach(el=>el.disabled=false);sync();}}
  });
}
async function seoLoadPageMetadata(host,valid){
  const key=seoCenterState.page,lang=seoPageEditorState.language,url="/api/seo/pages/"+encodeURIComponent(key);
  const data=await api(url+"?lang="+lang,{memoryCacheMs:0});
  const history=await api(url+"/history?lang="+lang,{memoryCacheMs:0});
  if(!valid())return;
  const el=document.createElement("div");el.innerHTML=seoPageMetadataMarkup(data,history);host.append(el);seoBindPageMetadata(el,data,valid);
}
