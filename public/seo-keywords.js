"use strict";

const seoKeywordPriorities=["LOW","NORMAL","HIGH","CRITICAL"];
const seoKeywordIntents=["UNKNOWN","INFORMATIONAL","NAVIGATIONAL","COMMERCIAL","TRANSACTIONAL"];
const seoKeywordStatuses=["ACTIVE","ARCHIVED"];
const seoKeywordLabels={LOW:["Low","Alacsony"],NORMAL:["Normal","Normál"],HIGH:["High","Magas"],CRITICAL:["Critical","Kritikus"],UNKNOWN:["Unknown","Ismeretlen"],INFORMATIONAL:["Informational","Információs"],NAVIGATIONAL:["Navigational","Navigációs"],COMMERCIAL:["Commercial","Kereskedelmi"],TRANSACTIONAL:["Transactional","Tranzakciós"],ACTIVE:["Active","Aktív"],ARCHIVED:["Archived","Archivált"],ALL:["All","Összes"],COMPLETE:["Complete","Teljes"],PARTIAL:["Partial","Részleges"],NOT_MEASURED:["Not measured","Nincs mérési adat"]};
function seoKwLabel(value){const pair=seoKeywordLabels[value]||[value,value];return seoText(...pair);}
function seoKwPage(value){return value==="@global"?seoText("Global","Globális"):seoLabel(value);}
function seoKwOptions(values,current,first=""){return first+values.map(value=>'<option value="'+esc(value)+'"'+(value===current?' selected':'')+'>'+seoKwLabel(value)+'</option>').join("");}
function seoKwField(name,label,control){return '<label class="field"><span>'+label+'</span>'+control+'</label>';}
function seoKwInput(name,value,extra=""){return '<input name="'+esc(name)+'" value="'+esc(value??"")+'" '+extra+'>';}
function seoKwError(error){
  const messages={
    SEO_KEYWORD_DUPLICATE:["This phrase already exists for the same language and market.","Ez a kifejezés már létezik azonos nyelven és célpiacon."],
    SEO_KEYWORD_REVISION_CONFLICT:["This keyword has changed. Close and reload before editing.","A kulcsszó megváltozott. Zárd be és töltsd újra szerkesztés előtt."],
    SEO_CATALOG_REVISION_CONFLICT:["The catalogue changed. Reload and retry.","A katalógus megváltozott. Töltsd újra, majd próbáld ismét."],
    SEO_ASSIGNMENT_LIMIT:["The selected scope would exceed 40 distinct published phrases per language. Remove existing assignments first.","A kiválasztott hatókör nyelvenként több mint 40 különböző publikált kifejezést tartalmazna. Előbb távolíts el hozzárendeléseket."],
    SEO_INVALID_GEOGRAPHY:["Use a two-letter country code, or leave country and region empty.","Kétbetűs országkódot adj meg, vagy hagyd üresen az országot és a régiót."],
    SEO_INVALID_KEYWORD_FIELD:["Check phrase, field lengths, and relevance (0–100).","Ellenőrizd a kifejezést, a mezők hosszát és a relevanciát (0–100)."],
    SEO_MEASURED_IDENTITY_IMMUTABLE:["A measured identity cannot change. Create a new keyword instead.","Mért kulcsszó identitása nem módosítható. Hozz létre új kulcsszót."],
    SEO_CSV_INVALID_HEADER:["CSV must contain phrase and language and only supported headers.","A CSV-ben szükséges a phrase és language fejléc, és csak támogatott oszlopok szerepelhetnek."],
    SEO_CSV_TOO_MANY_ROWS:["A file can contain at most 500 records.","Egy fájl maximum 500 rekordot tartalmazhat."],
    SEO_CSV_TOO_LARGE:["The CSV must be at most 1 MB.","A CSV legfeljebb 1 MB lehet."],
    SEO_COMPUTED_SORT_LIMIT:["Filter to at most 10,000 records to sort by score.","Szűkítsd a listát legfeljebb 10 000 rekordra a pontszám szerinti rendezéshez."],
    SEO_CSV_INVALID_QUOTING:["Invalid CSV quoting.","Hibás CSV-idézőjelezés."],
    SEO_CSV_INVALID_ROW:["Incorrect column count.","Hibás oszlopszám."],
    SEO_INVALID_ASSIGNMENTS:["Choose valid assignment targets.","Érvényes hozzárendelési célokat válassz."]
  };
  const pair=messages[error?.message];
  const row=error?.payload?.details?.row;
  return (pair?tr(...pair):seoErrorText(error))+(row?" · "+tr("CSV row ","CSV-sor ")+row:"");
}
function seoKwCatalogMarkup(){
  const any='<option value="">'+seoText("All","Összes")+'</option>';
  return '<section class="seo-section" id="seoKeywordCatalog"><div class="seo-kw-head"><div><h2>'+seoText("Keyword catalogue","Kulcsszó-adatbázis")+'</h2><p class="seo-help">'+seoText("Manage each phrase, market and page assignment. Publication is limited to 40 distinct phrases per language and scope; the catalogue itself is not limited to 40.","Kifejezések, célpiacok és oldal-hozzárendelések kezelése. A publikáció hatóköre nyelvenként 40 egyedi kifejezésre korlátozott; az adatbázis nem.")+'</p></div><div class="seo-actions"><button type="button" class="secondary-button" id="seoKwImport">'+seoText("Import CSV","CSV-import")+'</button><button type="button" class="secondary-button" id="seoKwExport">'+seoText("Export CSV","CSV-export")+'</button><button type="button" class="primary-button" id="seoKwAdd">'+seoText("New keyword","Új kulcsszó")+'</button></div></div>'+
  '<form class="seo-kw-filters" id="seoKwFilters">'+[
    seoKwField("q",seoText("Search","Keresés"),seoKwInput("q","","maxlength=\"200\" type=\"search\"")),
    seoKwField("language",seoText("Language","Nyelv"),'<select name="language">'+any+'<option value="en">English</option><option value="hu">Magyar</option></select>'),
    seoKwField("country",seoText("Country code","Országkód"),seoKwInput("country","","maxlength=\"2\" placeholder=\"US\"")),
    seoKwField("region",seoText("Region","Régió"),seoKwInput("region","","maxlength=\"100\"")),
    seoKwField("category",seoText("Category","Kategória"),seoKwInput("category","","maxlength=\"100\"")),
    seoKwField("intent",seoText("Intent","Keresési szándék"),'<select name="intent">'+seoKwOptions(seoKeywordIntents,"",any)+'</select>'),
    seoKwField("priority",seoText("Priority","Prioritás"),'<select name="priority">'+seoKwOptions(seoKeywordPriorities,"",any)+'</select>'),
    seoKwField("status",seoText("Status","Állapot"),'<select name="status">'+seoKwOptions([...seoKeywordStatuses,"ALL"],"ACTIVE")+'</select>'),
    seoKwField("page",seoText("Assignment","Hozzárendelés"),'<select name="page">'+any+'<option value="@global">'+seoKwPage("@global")+'</option>'+[...new Set([...Object.keys(seoPageLabels),...Object.keys(seoPageEditorState.labels)])].map(page=>'<option value="'+esc(page)+'">'+seoKwPage(page)+'</option>').join("")+'</select>'),
    seoKwField("sort",seoText("Sort","Rendezés"),'<select name="sort"><option value="priority">'+seoText("Manual priority","Manuális prioritás")+'</option><option value="computed">'+seoText("Computed score (complete first)","Számított pontszám (teljes adatok elöl)")+'</option><option value="phrase">'+seoText("Phrase","Kifejezés")+'</option><option value="recent">'+seoText("Recently updated","Legutóbb módosított")+'</option></select>')
  ].join("")+'<button class="secondary-button" type="submit">'+seoText("Apply filters","Szűrés")+'</button><button class="secondary-button" type="reset">'+seoText("Reset filters","Szűrők törlése")+'</button></form>'+
  '<div class="seo-kw-toolbar"><p id="seoKwTotal" class="seo-help" role="status"></p><button class="secondary-button" id="seoKwBulk" type="button" disabled>'+seoText("Bulk edit selected","Kijelöltek tömeges szerkesztése")+'</button></div><div id="seoKwTable" aria-live="polite">'+loading()+'</div><div class="seo-actions"><button type="button" class="secondary-button" id="seoKwPrev" disabled>'+seoText("Previous","Előző")+'</button><button type="button" class="secondary-button" id="seoKwNext" disabled>'+seoText("Next","Következő")+'</button></div></section>';
}
function seoKwRows(items){
  if(!items.length)return '<p class="seo-help">'+seoText("No matching keywords.","Nincs megfelelő kulcsszó.")+'</p>';
  const labels=[seoText("Phrase / market","Kifejezés / célpiac"),seoText("Category / intent","Kategória / szándék"),seoText("Priority","Prioritás"),seoText("Assignments","Hozzárendelések"),seoText("Search volume","Keresési volumen"),seoText("Average position","Átlagos pozíció"),seoText("Search metrics","Keresési mutatók"),seoText("Ads competition / trend","Hirdetési verseny / trend"),seoText("Computed score","Számított pontszám"),seoText("Status","Állapot"),seoText("Actions","Műveletek")];
  const rows=items.map(row=>{
    const score=row.computed_priority||{},metrics=row.metrics||{},research=row.research_observation;
    const metric=(value,field)=>value===null||value===undefined?"—":esc(field==="ctr"?(value*100).toFixed(2)+"%":field==="trend_percent"?value+"%":value)+(row.metric_sources?.[field]?'<small>'+esc(row.metric_sources[field].source)+' · '+seoDate(row.metric_sources[field].observed_at)+'</small>':"");
    return '<tr><td><input type="checkbox" class="seo-kw-select" data-kw-id="'+esc(row.id)+'" aria-label="'+seoText("Select ","Kijelölés: ")+esc(row.phrase)+'"></td><td><strong>'+esc(row.phrase)+'</strong><small>'+esc(row.language.toUpperCase())+' · '+esc([row.country,row.region].filter(Boolean).join(" / ")||tr("Unspecified","Nincs megadva"))+'</small><small>'+esc(row.source)+'</small></td><td>'+esc(row.category||"—")+'<small>'+seoKwLabel(row.intent)+'</small></td><td>'+seoKwLabel(row.priority)+'</td><td>'+row.assignments.map(seoKwPage).join(", ")+'</td><td>'+(research&&metrics.search_volume==null&&research.volume_min!=null?esc(seoResearchVolume(research))+'<small>'+seoText("Range; volume component not scored","Tartomány; volumenkomponens nincs pontozva")+'</small>':metric(metrics.search_volume,"search_volume"))+(research?'<small>'+esc(seoResearchSource(row.metric_sources?.search_volume?.source))+' · '+esc(research.known_months)+'/'+esc(research.total_months)+' '+seoText("months","hónap")+'</small>'+(research.close_variants?.length?'<small>'+seoText("Grouped variants: ","Összevont változatok: ")+esc(research.close_variants.join(", "))+'</small>':""):"")+'</td><td>'+metric(metrics.average_position,"average_position")+'</td><td><small>'+seoText("Impressions","Megjelenések")+'</small>'+metric(metrics.impressions,"impressions")+'<small>'+seoText("Clicks","Kattintások")+'</small>'+metric(metrics.clicks,"clicks")+'<small>CTR</small>'+metric(metrics.ctr,"ctr")+'</td><td><small>'+seoText("Ads index (0–100)","Hirdetési index (0–100)")+'</small>'+metric(metrics.ads_competition_index,"ads_competition_index")+'<small>'+seoText("Trend","Trend")+'</small>'+metric(metrics.trend_percent,"trend_percent")+'</td><td>'+esc(score.score??"—")+'<small>'+seoKwLabel(score.status||"NOT_MEASURED")+' · '+esc(score.coverage??0)+'%</small></td><td>'+seoKwLabel(row.status)+'</td><td><button class="secondary-button" type="button" data-kw-edit="'+esc(row.id)+'">'+seoText("Edit","Szerkesztés")+'</button></td></tr>';
  }).join("");
  return '<div class="seo-kw-table-wrap"><table class="seo-kw-table"><thead><tr><th><input type="checkbox" id="seoKwSelectAll" aria-label="'+seoText("Select all on this page","Minden rekord kijelölése ezen az oldalon")+'"></th>'+labels.map(label=>'<th scope="col">'+label+'</th>').join("")+'</tr></thead><tbody>'+rows+'</tbody></table></div>';
}
function seoKwDialog(title,markup,host,handler){
  const dialog=document.createElement("dialog");dialog.className="seo-kw-dialog";
  dialog.innerHTML='<header><h2>'+title+'</h2><button class="secondary-button" type="button" data-kw-close aria-label="'+seoText("Close","Bezárás")+'">×</button></header><form>'+markup+'<p class="seo-error" role="alert" data-kw-error></p><div class="seo-actions"><button type="button" class="secondary-button" data-kw-close>'+seoText("Cancel","Mégse")+'</button><button type="submit" class="primary-button" data-kw-submit>'+seoText("Save","Mentés")+'</button></div></form>';
  host.append(dialog);
  const form=dialog.querySelector("form"),button=dialog.querySelector("[data-kw-submit]"),error=dialog.querySelector("[data-kw-error]");
  let busy=false;
  const close=()=>{if(!busy)dialog.close();};
  dialog.querySelectorAll("[data-kw-close]").forEach(b=>b.addEventListener("click",close));
  dialog.addEventListener("cancel",event=>{if(busy)event.preventDefault();});
  dialog.addEventListener("close",()=>dialog.remove(),{once:true});
  form.addEventListener("submit",async event=>{
    event.preventDefault();if(busy)return;
    const values=new FormData(form);busy=true;button.disabled=true;error.textContent="";
    const inputs=[...form.querySelectorAll("input,select,textarea")].filter(el=>!el.disabled);inputs.forEach(el=>el.disabled=true);
    try{const done=await handler(values,form,button,error);if(done!==false){busy=false;dialog.close();}}
    catch(err){error.textContent=seoKwError(err);}
    finally{busy=false;button.disabled=false;inputs.forEach(el=>el.disabled=false);}
  });
  dialog.showModal();
  return {dialog,form,button,error};
}
function seoKwReady(){
  if(seoCenterState.saving||seoDirty()){toast(tr("Save or reload the global keyword form before changing the catalogue.","A katalógus módosítása előtt mentsd vagy töltsd újra a globális kulcsszóűrlapot."),"error");return false;}
  return true;
}
function seoKwEdit(host,row,pages,refresh){
  if(!seoKwReady())return;
  const value=row||{phrase:"",language:"en",country:"US",region:"New York",category:"",intent:"UNKNOWN",priority:"NORMAL",business_relevance:null,status:"ACTIVE",assignments:[]};
  const fields=[
    seoKwField("phrase",seoText("Keyword phrase","Kulcsszó"),seoKwInput("phrase",value.phrase,'required maxlength="120"')),
    seoKwField("language",seoText("Language","Nyelv"),'<select name="language"><option value="en"'+(value.language==="en"?' selected':'')+'>English</option><option value="hu"'+(value.language==="hu"?' selected':'')+'>Magyar</option></select>'),
    seoKwField("country",seoText("Country code","Országkód"),seoKwInput("country",value.country,'maxlength="2"')),
    seoKwField("region",seoText("Region","Régió"),seoKwInput("region",value.region,'maxlength="100"')),
    seoKwField("category",seoText("Category","Kategória"),seoKwInput("category",value.category,'maxlength="100"')),
    seoKwField("intent",seoText("Search intent","Keresési szándék"),'<select name="intent">'+seoKwOptions(seoKeywordIntents,value.intent)+'</select>'),
    seoKwField("priority",seoText("Manual priority","Manuális prioritás"),'<select name="priority">'+seoKwOptions(seoKeywordPriorities,value.priority)+'</select>'),
    seoKwField("business_relevance",seoText("Business relevance (0–100, optional)","Üzleti relevancia (0–100, opcionális)"),seoKwInput("business_relevance",value.business_relevance,'type="number" min="0" max="100" step="1"')),
    seoKwField("status",seoText("Status","Állapot"),'<select name="status">'+seoKwOptions(seoKeywordStatuses,value.status)+'</select>')
  ].join("");
  const assignment='<fieldset class="seo-kw-assign"><legend>'+seoText("Publish on selected pages","Publikálás a kijelölt oldalakon")+'</legend>'+pages.map(page=>'<label class="seo-checkbox"><input type="checkbox" name="assignments" value="'+esc(page)+'"'+(value.assignments.includes(page)?' checked':'')+'><span>'+seoKwPage(page)+'</span></label>').join("")+'</fieldset>';
  seoKwDialog(row?seoText("Edit keyword","Kulcsszó szerkesztése"):seoText("New keyword","Új kulcsszó"),'<div class="seo-kw-edit-grid">'+fields+'</div>'+assignment+'<p class="seo-help">'+seoText("Archived records retain their assignments but are not published. Metrics are acquired separately; this form cannot invent them.","Az archivált rekordok megőrzik hozzárendeléseiket, de nem publikálódnak. A mérési adatok külön érkeznek; itt nem adhatók meg kitalált értékek.")+'</p>',host,async data=>{
    const body=Object.fromEntries(data);body.assignments=data.getAll("assignments");if(row)body.revision=row.revision;
    await api("/api/seo/keywords"+(row?"/"+encodeURIComponent(row.id):""),{method:row?"PUT":"POST",body:JSON.stringify(body)});
    toast(tr("Keyword saved.","Kulcsszó mentve."),"success");await refresh();
  });
}
function seoKwBulkDialog(host,ids,revision,pages,refresh){
  if(!seoKwReady())return;
  const choices='<option value="">'+seoText("Keep unchanged","Változatlan")+'</option>';
  const pageChoices='<option value="">'+seoText("None","Nincs")+'</option>'+pages.map(page=>'<option value="'+esc(page)+'">'+seoKwPage(page)+'</option>').join("");
  const markup='<p>'+esc(ids.length)+' '+seoText("selected records","kijelölt rekord")+'</p><div class="seo-kw-edit-grid">'+[
    seoKwField("status",seoText("Status","Állapot"),'<select name="status">'+seoKwOptions(seoKeywordStatuses,"",choices)+'</select>'),
    seoKwField("priority",seoText("Priority","Prioritás"),'<select name="priority">'+seoKwOptions(seoKeywordPriorities,"",choices)+'</select>'),
    seoKwField("intent",seoText("Intent","Keresési szándék"),'<select name="intent">'+seoKwOptions(seoKeywordIntents,"",choices)+'</select>'),
    seoKwField("category",seoText("New category (blank: keep)","Új kategória (üres: változatlan)"),seoKwInput("category","","maxlength=\"100\"")),
    seoKwField("business_relevance",seoText("Business relevance (blank: keep)","Üzleti relevancia (üres: változatlan)"),seoKwInput("business_relevance","",'type="number" min="0" max="100"')),
    seoKwField("add_assignment",seoText("Add assignment","Hozzárendelés hozzáadása"),'<select name="add_assignment">'+pageChoices+'</select>'),
    seoKwField("remove_assignment",seoText("Remove assignment","Hozzárendelés eltávolítása"),'<select name="remove_assignment">'+pageChoices+'</select>')
  ].join("")+'</div>';
  seoKwDialog(seoText("Bulk update","Tömeges módosítás"),markup,host,async data=>{
    const changes=Object.fromEntries([...data].filter(([,v])=>v!==""));
    if(!Object.keys(changes).length)throw new Error("SEO_INVALID_BULK");
    await api("/api/seo/keywords/bulk",{method:"POST",body:JSON.stringify({ids,revision,changes})});toast(tr("Selected keywords updated.","Kijelölt kulcsszavak módosítva."),"success");await refresh();
  });
}
function seoKwImportDialog(host,refresh){
  if(!seoKwReady())return;
  let preview=null,previewCsv=null;
  const ui=seoKwDialog(seoText("Import keyword CSV","Kulcsszó CSV-import"),'<p class="seo-help">'+seoText("UTF-8 CSV, comma or semicolon delimiter. Required headers: phrase, language. Optional: country, region, category, intent, priority, business_relevance, status, assignments (separated by |). Up to 500 records / 1 MB. Existing duplicates are skipped, not overwritten.","UTF-8 CSV, vessző vagy pontosvessző. Kötelező fejléc: phrase, language. Opcionális: country, region, category, intent, priority, business_relevance, status, assignments (| jellel elválasztva). Legfeljebb 500 rekord / 1 MB. A meglévő duplikátumokat nem írjuk felül.")+'</p>'+seoKwField("file",seoText("CSV file","CSV-fájl"),'<input name="file" type="file" accept=".csv,text/csv" required>')+'<p id="seoKwImportPreview" role="status"></p>',host,async(data,form,button)=>{
    const file=data.get("file");if(!file||!file.size||file.size>1000000)throw new Error("SEO_CSV_TOO_LARGE");
    const csv=await file.text();
    if(!preview||previewCsv!==csv){previewCsv=csv;preview=await api("/api/seo/keywords/import",{method:"POST",body:JSON.stringify({csv,preview:true})});form.querySelector("#seoKwImportPreview").textContent=tr("Rows: ","Sorok: ")+preview.total+" · "+tr("New: ","Új: ")+preview.accepted+" · "+tr("Duplicates: ","Duplikátumok: ")+preview.duplicates;button.textContent=tr("Confirm import","Import jóváhagyása");return false;}
    const result=await api("/api/seo/keywords/import",{method:"POST",body:JSON.stringify({csv,revision:preview.revision})});toast(tr("Imported: ","Importálva: ")+result.imported,"success");await refresh();
  });
  ui.button.textContent=tr("Preview","Előnézet");ui.form.elements.file.addEventListener("change",()=>{preview=null;ui.button.textContent=tr("Preview","Előnézet");ui.form.querySelector("#seoKwImportPreview").textContent="";});
}
function seoBindKeywordCatalog(host,valid){
  const root=host.querySelector("#seoKeywordCatalog");if(!root)return;
  const form=$("#seoKwFilters",root),table=$("#seoKwTable",root),total=$("#seoKwTotal",root),bulk=$("#seoKwBulk",root);
  let page=0,request=0,data=null,query="",selected=new Set();
  const refresh=async()=>{
    // Keep global editor and catalogue in sync after a persisted mutation.
    if(valid()){seoCenterState.draft=null;await renderSeoCenter();}
  };
  function updateSelection(){bulk.disabled=!selected.size;bulk.textContent=tr("Bulk edit selected","Kijelöltek tömeges szerkesztése")+(selected.size?" ("+selected.size+")":"");}
  async function load(){
    const seq=++request;selected.clear();updateSelection();table.innerHTML=loading();
    try{
      const dataNext=await api("/api/seo/keywords?"+query+"&limit=25&offset="+(page*25),{memoryCacheMs:0});
      if(!valid()||seq!==request)return;data=dataNext;
      for(const [key,pair] of Object.entries(data.page_labels||{}))seoPageEditorState.labels[key]=[pair.en,pair.hu];
      total.textContent=tr("Records: ","Rekordok: ")+data.total+" · "+(data.total?data.offset+1:0)+"–"+Math.min(data.offset+data.items.length,data.total);
      table.innerHTML=seoKwRows(data.items);$("#seoKwPrev",root).disabled=page===0;$("#seoKwNext",root).disabled=data.offset+data.items.length>=data.total;
      table.querySelectorAll(".seo-kw-select").forEach(box=>box.addEventListener("change",()=>{if(box.checked)selected.add(box.dataset.kwId);else selected.delete(box.dataset.kwId);const all=$("#seoKwSelectAll",root);if(all){all.checked=selected.size===data.items.length;all.indeterminate=selected.size>0&&selected.size<data.items.length;}updateSelection();}));
      $("#seoKwSelectAll",root)?.addEventListener("change",event=>{selected.clear();table.querySelectorAll(".seo-kw-select").forEach(box=>{box.checked=event.target.checked;if(box.checked)selected.add(box.dataset.kwId);});updateSelection();});
      table.querySelectorAll("[data-kw-edit]").forEach(button=>button.addEventListener("click",()=>seoKwEdit(root,data.items.find(row=>row.id===button.dataset.kwEdit),data.pages,refresh)));
    }catch(error){if(valid()&&seq===request){table.textContent=seoKwError(error);total.textContent="";data=null;}}
  }
  function apply(){query=new URLSearchParams([...new FormData(form)].filter(([,v])=>v!=="")).toString();page=0;void load();}
  form.addEventListener("submit",event=>{event.preventDefault();apply();});
  form.addEventListener("reset",()=>setTimeout(apply,0));
  $("#seoKwPrev",root).addEventListener("click",()=>{if(page>0){page--;void load();}});
  $("#seoKwNext",root).addEventListener("click",()=>{if(data&&data.offset+data.items.length<data.total){page++;void load();}});
  $("#seoKwAdd",root).addEventListener("click",()=>seoKwEdit(root,null,data?.pages||["@global",...Object.keys(seoPageLabels)],refresh));
  $("#seoKwImport",root).addEventListener("click",()=>seoKwImportDialog(root,refresh));
  bulk.addEventListener("click",()=>{if(data&&selected.size)seoKwBulkDialog(root,[...selected],data.revision,data.pages,refresh);});
  $("#seoKwExport",root).addEventListener("click",async event=>{
    const button=event.currentTarget;button.disabled=true;
    try{const params=new URLSearchParams(query);const csv=await api("/api/seo/keywords/export?"+params.toString(),{memoryCacheMs:0});if(!valid())return;const url=URL.createObjectURL(new Blob([csv.startsWith("\uFEFF")?csv:"\uFEFF"+csv],{type:"text/csv;charset=utf-8"}));const anchor=document.createElement("a");anchor.href=url;anchor.download="klavierhaus-keywords.csv";anchor.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
    catch(error){toast(seoKwError(error),"error");}finally{button.disabled=false;}
  });
  apply();
}
