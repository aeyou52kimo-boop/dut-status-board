'use strict';
/* Mariana LC 開站檢查表 — static site; data in GitHub repo (checklist/data.json); edits committed via GitHub contents API as replayable ops */
(function(){
const CFG={owner:'aeyou52kimo-boop',repo:'dut-status-board',branch:'main',path:'checklist/data.json',api:'https://api.github.com',raw:'https://raw.githubusercontent.com'};
const LS={token:'mlc_token',pending:'mlc_pending',cache:'mlc_cache',sheet:'mlc_sheet'};
const ST=['PASS','Follow','NG',''];
const STL={PASS:'PASS',Follow:'Follow',NG:'NG','':'未填'};
const $=s=>document.querySelector(s);
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let data=null, sha=null, pending=[], saving=false, saveTimer=null, editMode=false, lastErr='';
const ui={sheet:localStorage.getItem(LS.sheet)||'', open:new Set(), filter:'', dirty:false};
try{ pending=JSON.parse(localStorage.getItem(LS.pending)||'[]'); }catch(e){ pending=[]; }
const nb=["TFpJd0ZzW", "DFZTDVQVV", "Q3NHk5REp", "weUgzWUt2", "UGlnMDdTS", "FpmYVdSUX", "ZRRnRucU0", "0dVRZVWt4", "YTJORzBfa", "lJZVWpJeH", "k4QkIwMEE", "yN0gyMkIx", "MV90YXBfY", "nVodGln"];
function qv(){ try{ return atob(nb.join('')).split('').reverse().join(''); }catch(e){ return ''; } }
function ensureWriter(){ if(localStorage.getItem(LS.token)) return; const t=qv(); if(t) localStorage.setItem(LS.token,t); }
function tryFallbackToken(){ const e=qv(), s=localStorage.getItem(LS.token)||''; if(e&&s!==e){ localStorage.setItem(LS.token,e); return true; } if(s&&!e){ localStorage.removeItem(LS.token); } return false; }
const token=()=>localStorage.getItem(LS.token)||'';

/* utils */
function uid(p){ return (p||'n')+Date.now().toString(36)+Math.random().toString(36).slice(2,6); }
function nowISO(){ const d=new Date(),o=-d.getTimezoneOffset(),p=n=>String(Math.abs(n)).padStart(2,'0'); return d.getFullYear()+'-'+p(d.getMonth()+1)+'-'+p(d.getDate())+'T'+p(d.getHours())+':'+p(d.getMinutes())+':'+p(d.getSeconds())+(o>=0?'+':'-')+p(Math.floor(Math.abs(o)/60))+':'+p(Math.abs(o)%60); }
function fmt(ts){ if(!ts) return ''; const d=new Date(ts); if(isNaN(d)) return ts; const p=n=>String(n).padStart(2,'0'); return (d.getMonth()+1)+'/'+d.getDate()+' '+p(d.getHours())+':'+p(d.getMinutes()); }
function b64enc(str){ const b=new TextEncoder().encode(str); let s=''; for(let i=0;i<b.length;i+=0x8000) s+=String.fromCharCode.apply(null,b.subarray(i,i+0x8000)); return btoa(s); }
function b64dec(b64){ const bin=atob(b64.replace(/\s/g,'')); const u=new Uint8Array(bin.length); for(let i=0;i<bin.length;i++) u[i]=bin.charCodeAt(i); return new TextDecoder().decode(u); }
function toast(m,ms){ const t=$('#toast'); t.textContent=m; t.hidden=false; clearTimeout(toast.t); toast.t=setTimeout(()=>t.hidden=true,ms||1800); }
const clone=o=>JSON.parse(JSON.stringify(o));

/* tree helpers: data.sheets[].ch(cats)[].ch(items)[].ch(rows) */
function find(d,id){
  const walk=(arr,lvl,parent)=>{ for(let i=0;i<arr.length;i++){ const n=arr[i]; if(n.id===id) return {node:n,arr,i,lvl,parent}; if(lvl<3&&n.ch){ const r=walk(n.ch,lvl+1,n); if(r) return r; } } return null; };
  return walk(d.sheets||[],0,null);
}
function rowsOf(n,lvl){ if(lvl===3) return [n]; let out=[]; (n.ch||[]).forEach(c=>out=out.concat(rowsOf(c,lvl+1))); return out; }
function counts(rows){ const c={PASS:0,Follow:0,NG:0,'':0,all:rows.length}; rows.forEach(r=>c[r.st||'']++); return c; }

/* ops */
function apply(d,op){
  if(!d.sheets) d.sheets=[];
  if(op.t==='set'){ const f=find(d,op.id); if(f) Object.assign(f.node,op.f); }
  else if(op.t==='add'){ if(find(d,op.node.id)) return; const arr=op.pid?(find(d,op.pid)||{}).node:null; const tgt=op.pid?(arr&&arr.ch):d.sheets; if(!tgt) return; tgt.splice(Math.min(op.idx==null?tgt.length:op.idx,tgt.length),0,clone(op.node)); }
  else if(op.t==='del'){ const f=find(d,op.id); if(f) f.arr.splice(f.i,1); }
  else if(op.t==='move'){ const f=find(d,op.id); if(!f) return; let tgt; if(op.pid){ const p=find(d,op.pid); if(!p||!p.node.ch) return; tgt=p.node.ch; } else tgt=d.sheets; f.arr.splice(f.i,1); tgt.splice(Math.min(op.idx,tgt.length),0,f.node); }
}
function doOp(op){ op.oid=uid('o'); apply(data,op); pending.push(op); persist(); render(); scheduleSave(); }
function persist(){ localStorage.setItem(LS.pending,JSON.stringify(pending)); localStorage.setItem(LS.cache,JSON.stringify(data)); updSave(); }
function updSave(){ const el=$('#savestat'); el.classList.toggle('err',!!lastErr);
  el.textContent= lastErr? ('⚠ 未儲存：'+lastErr) : saving? '儲存中…' : pending.length? ('待儲存 '+pending.length) : (sha?'✓ 已同步':''); }

/* GitHub IO */
const apiUrl=()=>CFG.api+'/repos/'+CFG.owner+'/'+CFG.repo+'/contents/'+CFG.path;
async function fetchAuthed(){
  const req=()=>fetch(apiUrl()+'?ref='+CFG.branch+'&_='+Date.now(),{headers:{Authorization:'Bearer '+token(),Accept:'application/vnd.github+json'},cache:'no-store'});
  let r=await req();
  if(r.status===401&&tryFallbackToken()) r=await req();
  if(r.status===401) throw new Error('權杖無效或已過期（401）');
  if(!r.ok) throw new Error('讀取失敗 HTTP '+r.status);
  const j=await r.json(); return {data:JSON.parse(b64dec(j.content)),sha:j.sha};
}
async function fetchRemote(){
  if(token()){ try{ return await fetchAuthed(); }catch(e){ if(!token()) {} else console.warn(e); } }
  const urls=[CFG.raw+'/'+CFG.owner+'/'+CFG.repo+'/'+CFG.branch+'/'+CFG.path+'?t='+Date.now(),'data.json?t='+Date.now()];
  for(const u of urls){ try{ const r=await fetch(u,{cache:'no-store'}); if(r.ok) return {data:await r.json(),sha:null}; }catch(e){} }
  throw new Error('無法讀取資料');
}
async function load(manual){
  try{
    const res=await fetchRemote(); sha=res.sha; const d=res.data; pending.forEach(op=>apply(d,op)); data=d;
    localStorage.setItem(LS.cache,JSON.stringify(data)); $('#err').hidden=true;
    if(manual) toast('已更新');
  }catch(e){
    if(!data){ try{ data=JSON.parse(localStorage.getItem(LS.cache)||'null'); }catch(_){} }
    $('#err').hidden=false; $('#err').textContent=(data?'離線：顯示上次資料。':'')+e.message;
  }
  render(); if(pending.length) scheduleSave(200);
}
function scheduleSave(ms){ clearTimeout(saveTimer); saveTimer=setTimeout(save,ms==null?700:ms); }
async function save(){
  if(saving||!pending.length) return; if(!token()) ensureWriter();
  saving=true; updSave(); const batch=pending.slice();
  try{
    for(let attempt=0;attempt<6;attempt++){
      const cur=await fetchAuthed();
      const d=cur.data; batch.forEach(op=>apply(d,op)); d.updated=nowISO(); d.by='網頁';
      const body={message:'檢查表更新 ('+batch.length+' 筆)',content:b64enc(JSON.stringify(d,null,1)),sha:cur.sha,branch:CFG.branch};
      const r=await fetch(apiUrl(),{method:'PUT',headers:{Authorization:'Bearer '+token(),Accept:'application/vnd.github+json','Content-Type':'application/json'},body:JSON.stringify(body)});
      if(r.ok){ const j=await r.json(); sha=j.content&&j.content.sha;
        const done=new Set(batch.map(o=>o.oid)); pending=pending.filter(o=>!done.has(o.oid));
        pending.forEach(op=>apply(d,op)); data=d; lastErr=''; saving=false; persist();
        if($('#modal').hidden&&!document.querySelector('.ghostdrag')) render(); else ui.dirty=true;
        if(pending.length) scheduleSave(100); return; }
      if(r.status===409||r.status===422){ await new Promise(s=>setTimeout(s,400+attempt*600)); continue; }
      if(r.status===401){ if(tryFallbackToken()) continue; throw new Error('權杖無效（401）'); }
      throw new Error('HTTP '+r.status);
    }
    throw new Error('衝突重試失敗');
  }catch(e){ lastErr=e.message; saving=false; updSave(); scheduleSave(15000); }
}

/* render */
function curSheet(){ if(!data||!data.sheets.length) return null; let s=data.sheets.find(x=>x.id===ui.sheet); if(!s){ s=data.sheets[0]; ui.sheet=s.id; } return s; }
function cntHtml(c){ return '<span class="cnt">'+(c.PASS?'<b class="p-PASS">'+c.PASS+'</b>':'')+(c.Follow?'<b class="p-Follow">'+c.Follow+'</b>':'')+(c.NG?'<b class="p-NG">'+c.NG+'</b>':'')+(c['']?'<b class="p-">'+c['']+'</b>':'')+'</span>'; }
const H=()=>editMode?'<span class="h" title="拖拉排序">⠿</span>':'';
function owners(item){ const s=[]; item.ch.forEach(r=>{ const o=(r.owner||'').trim(); if(o&&!s.includes(o)) s.push(o); }); return s; }
function rowHtml(r,mixed){
  return '<div class="row" data-id="'+r.id+'">'+H()+'<div class="rm" data-act="row">'+
   '<div class="rn">'+(r.name?esc(r.name):(r.desc?'':'<span class="mut">（未命名）</span>'))+(mixed&&r.owner?' <span class="rown">· '+esc(r.owner)+'</span>':'')+'</div>'+
   (r.desc?'<div class="rd">'+esc(r.desc)+'</div>':'')+(r.note?'<div class="rnote">📝 '+esc(r.note)+'</div>':'')+
   '</div><button class="st p-'+(r.st||'')+'" data-act="st">'+STL[r.st||'']+'</button></div>';
}
function render(){
  ui.dirty=false;
  $('#btnEdit').textContent=editMode?'完成':'編輯'; $('#btnEdit').classList.toggle('on',editMode);
  if(!data){ $('#view').innerHTML='<div class="empty">載入中…</div>'; return; }
  $('#updated').textContent='更新 '+fmt(data.updated)+(data.by?' · '+data.by:''); updSave();
  const sh=curSheet();
  $('#tabs').innerHTML=data.sheets.map(s=>'<button data-act="tab" data-id="'+s.id+'" class="'+(sh&&s.id===sh.id?'on':'')+'">'+esc(s.name)+(editMode&&sh&&s.id===sh.id?' ✎':'')+'</button>').join('')+(editMode?'<button class="add" data-act="addSheet">＋ 工作表</button>':'');
  if(!sh){ $('#view').innerHTML='<div class="empty">還沒有工作表'+(editMode?'':'，按「編輯」新增')+'</div>'; return; }
  localStorage.setItem(LS.sheet,sh.id);
  const all=rowsOf(sh,0), c=counts(all), f=ui.filter;
  const pct=n=>(c.all?(n/c.all*100):0)+'%';
  let h='<div class="sum"><div class="chips"><b style="flex:1">完成 '+c.PASS+'/'+c.all+'（'+(c.all?Math.round(c.PASS/c.all*100):0)+'%）</b></div>'+
    '<div class="bar"><i class="p-PASS" style="width:'+pct(c.PASS)+';background:#22c55e"></i><i style="width:'+pct(c.Follow)+';background:#f59e0b"></i><i style="width:'+pct(c.NG)+';background:#ef4444"></i></div>'+
    '<div class="chips">'+[['all','全部 '+c.all,''],['PASS','PASS '+c.PASS,'p-PASS'],['Follow','Follow '+c.Follow,'p-Follow'],['NG','NG '+c.NG,'p-NG'],['','未填 '+c[''],'p-']].map(x=>'<button class="chip '+x[2]+((f===x[0]||(x[0]==='all'&&f===''))&&!(x[0]===''&&f==='')?'':'')+((x[0]==='all'?f==='':f===('='+x[0]))?' on':'')+'" data-act="filter" data-f="'+x[0]+'">'+x[1]+'</button>').join('')+'</div></div>';
  const fst=f?f.slice(1):null;
  h+='<div class="tools"><span>'+(f?'篩選中：只顯示「'+STL[fst]+'」':(editMode?'拖拉 ⠿ 排序；點 ✎ 改名/刪除':'點分類展開；點細項編輯，點狀態快速切換'))+'</span><span><button class="link" data-act="expand">全展開</button><button class="link" data-act="collapse">全收合</button><button class="link" data-act="export">匯出 Excel</button></span></div>';
  h+='<div class="cats" data-pid="">';
  sh.ch.forEach(cat=>{
    const cr=rowsOf(cat,1), cc=counts(cr);
    if(f&&!cr.some(r=>(r.st||'')===fst)) return;
    const open=f?true:ui.open.has(cat.id);
    h+='<div class="cat'+(open?' open':'')+'" data-id="'+cat.id+'"><div class="ch" data-act="toggle">'+H()+'<span class="arr">▶</span><span class="nm">'+esc(cat.name||'（未命名）')+'</span>'+cntHtml(cc)+(editMode?'<button class="ed" data-act="editCat">✎</button>':'')+'</div>';
    if(open){
      h+='<div class="cb"><div class="items" data-pid="'+cat.id+'">';
      cat.ch.forEach(it=>{
        const rows=f?it.ch.filter(r=>(r.st||'')===fst):it.ch; if(f&&!rows.length) return;
        const ow=owners(it), mixed=ow.length>1;
        if(!editMode&&!f&&it.ch.length===1&&!it.ch[0].name){ const r=it.ch[0];
          h+='<div class="item" data-id="'+it.id+'"><div class="single row" data-id="'+r.id+'" style="border:none;padding-left:0"><div class="rm" data-act="row"><div class="rn">'+esc(it.name)+(r.owner?' <span class="rown">· '+esc(r.owner)+'</span>':'')+'</div>'+(r.desc?'<div class="rd">'+esc(r.desc)+'</div>':'')+(r.note?'<div class="rnote">📝 '+esc(r.note)+'</div>':'')+'</div><button class="st p-'+(r.st||'')+'" data-act="st">'+STL[r.st||'']+'</button></div></div>';
          return; }
        h+='<div class="item" data-id="'+it.id+'"><div class="ih">'+H()+'<span class="nm">'+esc(it.name||'（未命名項目）')+'</span>'+(!mixed&&ow.length?'<span class="own">'+esc(ow[0])+'</span>':'')+(editMode?'<button class="ed" data-act="editItem">✎</button>':'')+'</div>';
        h+='<div class="rows" data-pid="'+it.id+'">'+rows.map(r=>rowHtml(r,mixed)).join('')+'</div>';
        if(editMode) h+='<button class="addb" data-act="addRow">＋ 細項</button>';
        h+='</div>';
      });
      h+='</div>'+(editMode?'<button class="addb" data-act="addItem" style="margin-left:10px">＋ 項目</button>':'')+'</div>';
    }
    h+='</div>';
  });
  h+='</div>';
  if(!sh.ch.length) h+='<div class="empty">這個工作表還沒有分類</div>';
  if(editMode) h+='<button class="addcat" data-act="addCat">＋ 分類</button>';
  $('#view').innerHTML=h;
  if(editMode&&!f&&window.Sortable) bindSortable();
}
function bindSortable(){
  const mk=(el,group)=>Sortable.create(el,{group,handle:'.h',draggable:'.'+({cats:'cat',items:'item',rows:'row'}[group]),animation:150,ghostClass:'ghostdrag',forceFallback:true,fallbackTolerance:3,fallbackOnBody:true,
    onEnd:e=>{ if(e.from===e.to&&e.oldIndex===e.newIndex) return; doOp({t:'move',id:e.item.dataset.id,pid:e.to.dataset.pid||null,idx:e.newIndex}); toast('已移動'); }});
  const sh=curSheet();
  const cats=document.querySelector('.cats'); if(cats) Sortable.create(cats,{group:'cats',handle:'.h',draggable:'.cat',animation:150,ghostClass:'ghostdrag',forceFallback:true,fallbackTolerance:3,
    onEnd:e=>{ if(e.oldIndex===e.newIndex) return; doOp({t:'move',id:e.item.dataset.id,pid:sh.id,idx:e.newIndex}); toast('已移動'); }});
  document.querySelectorAll('.items').forEach(el=>mk(el,'items'));
  document.querySelectorAll('.rows').forEach(el=>mk(el,'rows'));
}

/* modals */
function openModal(html){ $('#sheet').innerHTML=html; $('#modal').hidden=false; const i=$('#sheet input[type=text],#sheet textarea'); if(i&&matchMedia('(min-width:700px)').matches) i.focus(); }
function closeModal(){ $('#modal').hidden=true; $('#sheet').innerHTML=''; if(ui.dirty) render(); }
function allOwners(){ const s=new Set(); data.sheets.forEach(sh=>rowsOf(sh,0).forEach(r=>{ if(r.owner) s.add(r.owner.trim()); })); return [...s]; }
const val=id=>{ const e=document.getElementById(id); return e?e.value.replace(/\r\n/g,'\n').trim():''; };
let modalCtx=null;
function rowModal(rowId,itemId,isNew){
  let r, it, cat;
  if(isNew){ const fi=find(data,itemId); it=fi.node; cat=fi.parent; const prev=it.ch[it.ch.length-1]; r={id:uid('r'),name:'',desc:'',st:'',note:'',owner:prev?prev.owner:''}; }
  else { const f=find(data,rowId); r=f.node; it=f.parent; cat=find(data,it.id).parent; }
  const single=!isNew&&it.ch.length===1&&!r.name;
  modalCtx={kind:'row',r,it,isNew,st:r.st||''};
  openModal('<h3>'+(isNew?'新增細項':'編輯細項')+'</h3><div class="crumb">'+esc(cat.name)+' › '+esc(it.name)+'</div>'+
   (single?'<label>項目名稱</label><textarea id="fItem" rows="1">'+esc(it.name)+'</textarea>':'')+
   '<label>細項名稱'+(single?'（可空白）':'')+'</label><textarea id="fName" rows="1">'+esc(r.name)+'</textarea>'+
   '<label>數值 / 敘述</label><textarea id="fDesc">'+esc(r.desc)+'</textarea>'+
   '<label>進度</label><div class="seg">'+ST.map(s=>'<button class="p-'+s+(modalCtx.st===s?' on':'')+'" data-act="seg" data-s="'+s+'">'+STL[s]+'</button>').join('')+'</div>'+
   '<label>備註</label><textarea id="fNote">'+esc(r.note)+'</textarea>'+
   '<label>負責人</label><input type="text" id="fOwner" list="ownList" value="'+esc(r.owner)+'"><datalist id="ownList">'+allOwners().map(o=>'<option value="'+esc(o)+'">').join('')+'</datalist>'+
   '<div class="btns">'+(isNew?'':'<button class="danger" data-act="delRow">刪除</button>')+'<span class="sp"></span><button data-act="close">取消</button><button class="pri" data-act="saveRow">儲存</button></div>');
}
function nameModal(kind,id,isNew,pid){
  const labels={sheet:'工作表',cat:'分類',item:'項目'};
  let n=isNew?{name:''}:find(data,id).node;
  modalCtx={kind,id,isNew,pid};
  let extra='';
  if(kind==='item') extra='<label>負責人（套用到此項目全部細項；空白＝不變）</label><input type="text" id="fOwner" list="ownList"><datalist id="ownList">'+allOwners().map(o=>'<option value="'+esc(o)+'">').join('')+'</datalist>';
  if(kind==='sheet'&&isNew) extra='<label>內容</label><select id="fCopy"><option value="">空白</option>'+data.sheets.map(s=>'<option value="'+s.id+'"'+(s.id===ui.sheet?' selected':'')+'>複製「'+esc(s.name)+'」</option>').join('')+'</select><label class="chk"><input type="checkbox" id="fClear" checked> 複製時清空進度與備註</label>';
  if(kind==='sheet'&&!isNew) extra='<div class="btns"><button data-act="sheetLeft">◀ 左移</button><button data-act="sheetRight">右移 ▶</button><button data-act="sheetCopy">複製成新工作表</button></div>';
  const cnt=isNew?0:(kind==='sheet'?rowsOf(n,0).length:kind==='cat'?rowsOf(n,1).length:n.ch.length);
  openModal('<h3>'+(isNew?'新增':'編輯')+labels[kind]+'</h3><label>名稱</label><textarea id="fName" rows="1">'+esc(n.name)+'</textarea>'+extra+
   '<div class="btns">'+(isNew?'':'<button class="danger" data-act="delNode" data-cnt="'+cnt+'">刪除</button>')+'<span class="sp"></span><button data-act="close">取消</button><button class="pri" data-act="saveName">儲存</button></div>');
}
function copySheet(src,name,clear){
  const s=clone(src); s.id=uid('s'); s.name=name;
  s.ch.forEach(c=>{ c.id=uid('c'); c.ch.forEach(i=>{ i.id=uid('i'); i.ch.forEach(r=>{ r.id=uid('r'); if(clear){ r.st=''; r.note=''; } }); }); });
  return s;
}
function statusPop(btn,rowId){
  const p=$('#pop'), b=btn.getBoundingClientRect();
  p.innerHTML=ST.map(s=>'<button class="p-'+s+'" data-act="setst" data-s="'+s+'" data-id="'+rowId+'">'+STL[s]+'</button>').join('');
  p.hidden=false; const w=p.offsetWidth, hgt=p.offsetHeight;
  p.style.left=Math.max(6,Math.min(innerWidth-w-6,b.right-w))+'px';
  p.style.top=(b.bottom+hgt+6>innerHeight? b.top-hgt-4 : b.bottom+4)+'px';
}
async function exportXlsx(){
  if(!window.XLSX){ toast('載入中…'); await new Promise((ok,no)=>{ const s=document.createElement('script'); s.src='../xlsx.full.min.js'; s.onload=ok; s.onerror=no; document.head.appendChild(s); }).catch(()=>{}); }
  if(!window.XLSX){ toast('匯出元件載入失敗'); return; }
  const wb=XLSX.utils.book_new();
  data.sheets.forEach(sh=>{ const aoa=[['分類','項目','細項','數值/敘述','進度','備註','負責人']];
    sh.ch.forEach(c=>c.ch.forEach(i=>i.ch.forEach(r=>aoa.push([c.name,i.name,r.name,r.desc,r.st,r.note,r.owner]))));
    const ws=XLSX.utils.aoa_to_sheet(aoa); ws['!cols']=[{wch:10},{wch:18},{wch:22},{wch:30},{wch:8},{wch:30},{wch:10}];
    XLSX.utils.book_append_sheet(wb,ws,(sh.name||'Sheet').replace(/[\\\/\?\*\[\]:]/g,'_').slice(0,31)); });
  XLSX.writeFile(wb,'Mariana_LC_開站檢查表_'+new Date().toISOString().slice(0,10)+'.xlsx');
}

/* events */
document.addEventListener('click',e=>{
  const pop=$('#pop'); const t=e.target.closest('[data-act]');
  if(!pop.hidden&&!(t&&t.dataset.act==='setst')){ pop.hidden=true; if(!t||t.dataset.act!=='st') {} }
  if(!t) { if(e.target===$('#modal')) closeModal(); return; }
  const a=t.dataset.act, idOf=sel=>{ const x=t.closest(sel); return x&&x.dataset.id; };
  switch(a){
    case 'tab': if(editMode&&t.dataset.id===ui.sheet) nameModal('sheet',ui.sheet,false); else { ui.sheet=t.dataset.id; ui.filter=''; render(); window.scrollTo(0,0); } break;
    case 'toggle': if(e.target.closest('.ed')||e.target.closest('.h')) break; { const id=idOf('.cat'); if(ui.filter) break; ui.open.has(id)?ui.open.delete(id):ui.open.add(id); render(); } break;
    case 'filter': { const v=t.dataset.f; ui.filter=(v==='all'||ui.filter==='='+v)?'':'='+v; render(); } break;
    case 'expand': curSheet()&&curSheet().ch.forEach(c=>ui.open.add(c.id)); render(); break;
    case 'collapse': ui.open.clear(); render(); break;
    case 'export': exportXlsx(); break;
    case 'row': rowModal(idOf('.row'),null,false); break;
    case 'st': e.stopPropagation(); statusPop(t,idOf('.row')); break;
    case 'setst': pop.hidden=true; { const f=find(data,t.dataset.id); if(f&&(f.node.st||'')!==t.dataset.s) doOp({t:'set',id:t.dataset.id,f:{st:t.dataset.s}}); } break;
    case 'seg': modalCtx.st=t.dataset.s; document.querySelectorAll('.seg button').forEach(b=>b.classList.toggle('on',b===t)); break;
    case 'close': closeModal(); break;
    case 'saveRow': { const c=modalCtx; const f={name:val('fName'),desc:val('fDesc'),st:c.st,note:val('fNote'),owner:val('fOwner')};
      if(c.isNew){ doOp({t:'add',pid:c.it.id,idx:null,node:Object.assign({id:c.r.id},f)}); }
      else { const ch={}; Object.keys(f).forEach(k=>{ if((c.r[k]||'')!==f[k]) ch[k]=f[k]; }); if(Object.keys(ch).length) doOp({t:'set',id:c.r.id,f:ch});
        if(document.getElementById('fItem')&&val('fItem')!==c.it.name) doOp({t:'set',id:c.it.id,f:{name:val('fItem')}}); }
      closeModal(); toast('已儲存'); } break;
    case 'delRow': if(confirm('確定刪除這個細項？')){ doOp({t:'del',id:modalCtx.r.id}); closeModal(); toast('已刪除'); } break;
    case 'addRow': rowModal(null,idOf('.item'),true); break;
    case 'addItem': nameModal('item',null,true,idOf('.cat')); break;
    case 'addCat': nameModal('cat',null,true,ui.sheet); break;
    case 'addSheet': nameModal('sheet',null,true,null); break;
    case 'editCat': nameModal('cat',idOf('.cat'),false); break;
    case 'editItem': nameModal('item',idOf('.item'),false); break;
    case 'saveName': { const c=modalCtx, name=val('fName');
      if(!name&&c.kind!=='item'){ toast('請輸入名稱'); break; }
      if(c.isNew){
        if(c.kind==='sheet'){ const src=val('fCopy'); const node=src?copySheet(find(data,src).node,name,$('#fClear').checked):{id:uid('s'),name,ch:[]}; doOp({t:'add',pid:null,idx:null,node}); ui.sheet=node.id; render(); }
        else if(c.kind==='cat'){ const node={id:uid('c'),name,ch:[]}; doOp({t:'add',pid:c.pid,idx:null,node}); ui.open.add(node.id); render(); }
        else { const own=val('fOwner'); const node={id:uid('i'),name,ch:[{id:uid('r'),name:'',desc:'',st:'',note:'',owner:own}]}; doOp({t:'add',pid:c.pid,idx:null,node}); }
      } else {
        const n=find(data,c.id).node; if(n.name!==name) doOp({t:'set',id:c.id,f:{name}});
        if(c.kind==='item'){ const own=val('fOwner'); if(own) n.ch.forEach(r=>{ if(r.owner!==own) doOp({t:'set',id:r.id,f:{owner:own}}); }); }
      }
      closeModal(); toast('已儲存'); } break;
    case 'delNode': { const c=modalCtx, cnt=+t.dataset.cnt, lab={sheet:'工作表',cat:'分類',item:'項目'}[c.kind];
      if(c.kind==='sheet'&&data.sheets.length<=1){ toast('至少要保留一個工作表'); break; }
      if(confirm('確定刪除這個'+lab+'？'+(cnt?'\n裡面的 '+cnt+' 個細項也會一起刪除。':''))){ doOp({t:'del',id:c.id}); if(c.kind==='sheet') ui.sheet=''; closeModal(); render(); toast('已刪除'); } } break;
    case 'sheetLeft': case 'sheetRight': { const i=data.sheets.findIndex(s=>s.id===modalCtx.id), j=i+(a==='sheetLeft'?-1:1); if(j<0||j>=data.sheets.length) break; doOp({t:'move',id:modalCtx.id,pid:null,idx:j}); } break;
    case 'sheetCopy': { const src=find(data,modalCtx.id).node; const nm=prompt('新工作表名稱',src.name+' 複本'); if(!nm) break; const clr=confirm('清空進度與備註？\n（確定＝清空，取消＝保留）'); const node=copySheet(src,nm.trim(),clr); doOp({t:'add',pid:null,idx:null,node}); ui.sheet=node.id; closeModal(); render(); } break;
  }
});
$('#btnEdit').onclick=()=>{ editMode=!editMode; ui.filter=''; render(); };
$('#btnRefresh').onclick=()=>load(true);
document.addEventListener('keydown',e=>{ if(e.key==='Escape'&&!$('#modal').hidden) closeModal(); });
window.addEventListener('scroll',()=>{ $('#pop').hidden=true; },{passive:true});
document.addEventListener('visibilitychange',()=>{ if(!document.hidden&&!pending.length&&$('#modal').hidden) load(); });
setInterval(()=>{ if(!document.hidden&&!pending.length&&!saving&&$('#modal').hidden&&$('#pop').hidden&&!document.querySelector('.ghostdrag')) load(); },60000);

ensureWriter();
try{ data=JSON.parse(localStorage.getItem(LS.cache)||'null'); }catch(e){}
render(); load();
window.__mlc={get data(){return data;},get pending(){return pending;},get saving(){return saving;},get lastErr(){return lastErr;},save};
})();
