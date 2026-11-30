'use strict';
/* Mariana LC 開站進度 — static site; data.json in GitHub repo; edits committed via GitHub contents API */
(function(){
let editLinkToken=null;
try{
  const hm=/(?:^#|&)t=([^&]*)/.exec(location.hash||'');
  if(hm){
    try{ editLinkToken=decodeURIComponent(hm[1]); }catch(e){ editLinkToken=hm[1]; }
    history.replaceState(null, '', location.pathname+location.search);
  }
}catch(e){}
const CFG = Object.assign({owner:'aeyou52kimo-boop', repo:'dut-status-board', branch:'main', path:'data.json',
  api:'https://api.github.com', raw:'https://raw.githubusercontent.com'}, window.DUT_CONFIG||{});
const LS = {token:'dut_token', by:'dut_by', pending:'dut_pending', cache:'dut_cache'};
const $ = s=>document.querySelector(s);
const esc = s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let data=null, sha=null, pending=[], saving=false, saveTimer=null;
let ui={tab:'overview', floor:null, line:null, tlFilter:'open', tlLine:'', tlLimit:60};
try{ pending = JSON.parse(localStorage.getItem(LS.pending)||'[]'); }catch(e){ pending=[]; }
const token = ()=>localStorage.getItem(LS.token)||'';
const editing = ()=>!!token();

/* ---------- utils ---------- */
function nowISO(){ const d=new Date(), o=-d.getTimezoneOffset(), p=n=>String(Math.abs(n)).padStart(2,'0');
  return d.getFullYear()+'-'+p(d.getMonth()+1)+'-'+p(d.getDate())+'T'+p(d.getHours())+':'+p(d.getMinutes())+':'+p(d.getSeconds())+(o>=0?'+':'-')+p(Math.floor(Math.abs(o)/60))+':'+p(Math.abs(o)%60); }
function fmt(ts){ if(!ts) return ''; const d=new Date(ts); if(isNaN(d)) return ts; const p=n=>String(n).padStart(2,'0');
  return d.getFullYear()+'/'+p(d.getMonth()+1)+'/'+p(d.getDate())+' '+p(d.getHours())+':'+p(d.getMinutes()); }
function uid(p){ return (p||'e')+Date.now().toString(36)+Math.random().toString(36).slice(2,6); }
function curShift(){ const h=new Date().getHours(); return (h>=8&&h<20)?'D':'N'; }
function b64enc(str){ const bytes=new TextEncoder().encode(str); let bin=''; for(let i=0;i<bytes.length;i+=0x8000) bin+=String.fromCharCode.apply(null,bytes.subarray(i,i+0x8000)); return btoa(bin); }
function b64dec(b64){ const bin=atob(b64.replace(/\s/g,'')); const u=new Uint8Array(bin.length); for(let i=0;i<bin.length;i++) u[i]=bin.charCodeAt(i); return new TextDecoder().decode(u); }
function toast(msg,ms){ const t=$('#toast'); t.textContent=msg; t.hidden=false; clearTimeout(toast._t); toast._t=setTimeout(()=>t.hidden=true, ms||2200); }
function copyEditLink(){
  const url=location.origin+location.pathname+'#t='+encodeURIComponent(token());
  const done=()=>toast('已複製');
  const fallback=()=>{
    const ta=document.createElement('textarea');
    ta.value=url; ta.setAttribute('readonly','');
    ta.style.position='fixed'; ta.style.top='0'; ta.style.left='0';
    document.body.appendChild(ta); ta.focus(); ta.select();
    try{ ta.setSelectionRange(0, url.length); }catch(e){}
    let ok=false; try{ ok=document.execCommand('copy'); }catch(e){ ok=false; }
    ta.remove(); if(ok) done();
  };
  if(navigator.clipboard&&navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(done, fallback);
  else fallback();
}
function showErr(msg){ const e=$('#err'); if(!msg){e.hidden=true;return;} e.textContent=msg; e.hidden=false; }

/* ---------- model helpers ---------- */
function findLine(d, lineId){ for(const f of d.floors) for(const z of f.zones) for(const l of z.lines) if(l.id===lineId) return {f,z,l}; return null; }
function allLines(d){ const r=[]; for(const f of d.floors) for(const z of f.zones) for(const l of z.lines) r.push({f,z,l}); return r; }
function lineStats(l){ let tot=0,pass=0,fail=0; for(const r of l.racks) for(const c of r.cells){ if(c.s==='NA') continue; tot++; if(c.s==='PASS') pass++; else if(c.s==='FAIL') fail++; } return {tot,pass,fail,down:tot-pass,rate:tot?pass/tot:0}; }
function addStats(a,b){ return {tot:a.tot+b.tot,pass:a.pass+b.pass,fail:a.fail+b.fail,down:a.down+b.down}; }
function rateOf(s){ return s.tot? s.pass/s.tot : 0; }
function pct(x){ return (x*100).toFixed(1)+'%'; }
function rateCls(x){ return x>=0.97?'hi':x>=0.9?'mid':'low'; }
function addReason(d, r){ r=(r||'').trim(); if(!r) return; d.reasons=d.reasons||[]; const i=d.reasons.indexOf(r); if(i>=0) d.reasons.splice(i,1); d.reasons.unshift(r); }
function uniqId(d, base){ let id=base.replace(/\s+/g,'_')||'X', n=1; const ids=new Set(); for(const f of d.floors){ids.add(f.id); for(const z of f.zones){ids.add(z.id); for(const l of z.lines) ids.add(l.id);}} while(ids.has(id)) id=base+'_'+(++n); return id; }

/* ---------- operations (applied locally, re-applied onto latest remote on save) ---------- */
function applyOp(d, op){
  d.events=d.events||[]; d.reasons=d.reasons||[];
  if((op.t==='cell'||op.t==='close') && d.events.some(e=>e.id===op.id||e.id===op.id+'r')) return; // already applied (idempotent retry)
  switch(op.t){
  case 'cell': {
    const L=findLine(d, op.line); if(!L) return;
    const rack=L.l.racks.find(r=>r.name===op.rack); if(!rack) return;
    const c=rack.cells[op.dut-1]; if(!c) return;
    const prev={s:c.s, reason:c.reason, ev:c.ev};
    const base={floor:L.f.name, zone:L.z.name, line:L.l.name, lineId:L.l.id, rack:op.rack, dut:op.dut};
    // close previous open fail event when leaving FAIL or changing reason
    if(prev.s==='FAIL' && (op.s!=='FAIL' || (op.reason||'')!==(prev.reason||''))){
      const ev=d.events.find(e=>e.id===prev.ev); if(ev && ev.status==='open'){ ev.status='closed'; ev.closedAt=op.ts; ev.closedBy=op.by; }
      if(op.s==='PASS') d.events.push(Object.assign({id:op.id+'r', type:'resolve', ts:op.ts, reason:prev.reason, ref:prev.ev, by:op.by, shift:op.shift, note:op.note||undefined}, base));
    }
    Object.keys(c).forEach(k=>delete c[k]);
    c.s=op.s;
    if(op.note) c.note=op.note;
    if(op.s==='FAIL'){
      c.reason=op.reason||'';
      if(prev.s==='FAIL' && (op.reason||'')===(prev.reason||'') && prev.ev){ c.ev=prev.ev; const ev=d.events.find(e=>e.id===prev.ev); c.since=ev?ev.ts:op.ts; if(ev&&op.note) ev.note=op.note; }
      else { c.ev=op.id; c.since=op.ts; d.events.push(Object.assign({id:op.id, type:'fail', ts:op.ts, reason:c.reason, status:'open', by:op.by, shift:op.shift, note:op.note||undefined}, base)); }
      addReason(d, c.reason);
    }
    break; }
  case 'close': {
    const ev=d.events.find(e=>e.id===op.ev); if(!ev||ev.status!=='open') return;
    ev.status='closed'; ev.closedAt=op.ts; ev.closedBy=op.by; if(op.note) ev.closeNote=op.note;
    const L=findLine(d, ev.lineId||ev.line);
    let setPass=false;
    if(L){ const rack=L.l.racks.find(r=>r.name===ev.rack); const c=rack&&rack.cells[ev.dut-1];
      if(c && c.s==='FAIL' && (c.ev===ev.id || (c.reason||'')===(ev.reason||''))){ Object.keys(c).forEach(k=>delete c[k]); c.s='PASS'; setPass=true; } }
    d.events.push({id:op.id, type:'resolve', ts:op.ts, floor:ev.floor, zone:ev.zone, line:ev.line, lineId:ev.lineId, rack:ev.rack, dut:ev.dut, reason:ev.reason, ref:ev.id, by:op.by, shift:op.shift, note:op.note||undefined, setPass});
    break; }
  case 'addFloor': { if(d.floors.some(f=>f.name===op.name)) return; d.floors.push({id:op.id, name:op.name, zones:[]}); break; }
  case 'addZone': { const f=d.floors.find(f=>f.id===op.floor); if(!f||f.zones.some(z=>z.name===op.name)) return; f.zones.push({id:op.id, name:op.name, lines:[]}); break; }
  case 'addLine': { const f=d.floors.find(f=>f.id===op.floor); const z=f&&f.zones.find(z=>z.id===op.zone); if(!z||findLine(d,op.id)) return;
    z.lines.push({id:op.id, name:op.name, duts:op.duts, racks:op.racks.map(n=>({name:n, cells:Array.from({length:op.duts},()=>({s:'PASS'}))}))}); break; }
  case 'addRack': { const L=findLine(d, op.line); if(!L||L.l.racks.some(r=>r.name===op.name)) return;
    L.l.racks.push({name:op.name, cells:Array.from({length:L.l.duts||8},()=>({s:'PASS'}))});
    L.l.racks.sort((a,b)=>(parseInt(a.name.replace(/\D/g,''))||0)-(parseInt(b.name.replace(/\D/g,''))||0)); break; }
  case 'delRack': { const L=findLine(d, op.line); if(!L) return; L.l.racks=L.l.racks.filter(r=>r.name!==op.name); break; }
  case 'delLine': { const L=findLine(d, op.line); if(!L) return; L.z.lines=L.z.lines.filter(l=>l.id!==op.line); break; }
  case 'delZone': { for(const f of d.floors){ const z=f.zones.find(z=>z.id===op.zone); if(z&&!z.lines.length) f.zones=f.zones.filter(x=>x!==z); } break; }
  case 'delFloor': { d.floors=d.floors.filter(f=>!(f.id===op.floor && !f.zones.length)); break; }
  case 'delReason': { d.reasons=(d.reasons||[]).filter(r=>r!==op.reason); break; }
  case 'addReason': { addReason(d, op.reason); break; }
  }
  d.updatedAt=op.ts; d.updatedBy=op.by||'';
}
function doOp(op){
  op.id=op.id||uid('o'); op.ts=op.ts||nowISO(); op.by=op.by||(localStorage.getItem(LS.by)||''); op.shift=op.shift||curShift();
  applyOp(data, op); pending.push(op); persistPending(); render(); scheduleSave();
}
function persistPending(){ localStorage.setItem(LS.pending, JSON.stringify(pending)); updSaveStat(); }
function updSaveStat(msg){ const s=$('#savestat'); if(msg!=null){s.textContent=msg;return;} s.textContent = pending.length? (saving?'儲存中…':'待儲存 '+pending.length+' 筆') : ''; }

/* ---------- GitHub I/O ---------- */
function apiUrl(){ return CFG.api+'/repos/'+CFG.owner+'/'+CFG.repo+'/contents/'+CFG.path; }
async function ghGet(){
  const r=await fetch(apiUrl()+'?ref='+encodeURIComponent(CFG.branch)+'&_='+Date.now(), {headers:{Authorization:'Bearer '+token(), Accept:'application/vnd.github+json'}, cache:'no-store'});
  if(r.status===401) throw new Error('權杖無效或已過期（401），請重新登入編輯模式。');
  if(r.status===403||r.status===404) throw new Error('權杖沒有此 repo 的讀取權限（'+r.status+'）。');
  if(!r.ok) throw new Error('讀取失敗 HTTP '+r.status);
  const j=await r.json(); return {data:JSON.parse(b64dec(j.content)), sha:j.sha};
}
async function loadPublic(preferApi){
  let last;
  if(preferApi){ // unauthenticated API = always newest commit (limit 60 次/小時/IP); falls back to raw if rate-limited
    try{ const r=await fetch(apiUrl()+'?ref='+encodeURIComponent(CFG.branch)+'&_='+Date.now(),{headers:{Accept:'application/vnd.github+json'},cache:'no-store'});
      if(r.ok){ const j=await r.json(); return {data:JSON.parse(b64dec(j.content)), sha:null}; } }catch(e){ last=e; }
  }
  const urls=[CFG.raw+'/'+CFG.owner+'/'+CFG.repo+'/'+CFG.branch+'/'+CFG.path+'?t='+Date.now(), 'data.json?t='+Date.now()];
  for(const u of urls){ try{ const r=await fetch(u,{cache:'no-store'}); if(r.ok) return {data:await r.json(), sha:null}; last=new Error('HTTP '+r.status); }catch(e){ last=e; } }
  throw last||new Error('無法載入資料');
}
async function load(silent){
  try{
    let res;
    if(editing()){ try{ res=await ghGet(); }catch(e){ if(!silent) showErr(e.message); res=await loadPublic(!silent); } }
    else res=await loadPublic(!silent);
    const remote=res.data; sha=res.sha;
    for(const op of pending) applyOp(remote, op);   // keep unsaved local edits on top
    const same = data && JSON.stringify(remote)===JSON.stringify(data);
    data=remote; localStorage.setItem(LS.cache, JSON.stringify(data));
    if(!silent) showErr('');
    if(silent && same) return;
  }catch(e){
    const c=localStorage.getItem(LS.cache);
    if(c && !data){ data=JSON.parse(c); showErr('無法連線取得最新資料，顯示本機快取。\n'+e.message); }
    else if(!data) { showErr('載入失敗：'+e.message); return; }
  }
  render(); if(pending.length && editing()) scheduleSave();
}
function scheduleSave(){ clearTimeout(saveTimer); saveTimer=setTimeout(save, 700); }
async function save(){
  if(saving||!pending.length||!editing()) return;
  saving=true; updSaveStat();
  const batch=pending.slice();
  try{
    for(let attempt=0; attempt<5; attempt++){
      const cur=await ghGet();
      const d=cur.data; for(const op of batch) applyOp(d, op);
      d.schema=d.schema||1;
      const body={message:'更新 DUT 狀態 ('+batch.length+' 筆) by '+(localStorage.getItem(LS.by)||'editor'), content:b64enc(JSON.stringify(d,null,1)), sha:cur.sha, branch:CFG.branch};
      const r=await fetch(apiUrl(), {method:'PUT', headers:{Authorization:'Bearer '+token(), Accept:'application/vnd.github+json','Content-Type':'application/json'}, body:JSON.stringify(body)});
      if(r.ok){ const j=await r.json(); sha=j.content&&j.content.sha;
        pending=pending.slice(batch.length); persistPending();
        const before=JSON.stringify(data);
        const nd=d; for(const op of pending) applyOp(nd, op);
        const changed=JSON.stringify(nd)!==before; data=nd;
        localStorage.setItem(LS.cache, JSON.stringify(data));
        saving=false; updSaveStat(); if(!pending.length) toast('已儲存 ✓');
        if(changed && $('#modal').hidden) render();   // only re-render when someone else's change arrived (avoid eating taps)
        if(pending.length) scheduleSave(); return; }
      if(r.status===409||r.status===422){ await new Promise(s=>setTimeout(s, 400+attempt*600)); continue; }  // sha conflict → refetch & merge
      if(r.status===401) throw new Error('權杖無效或已過期（401）');
      if(r.status===403||r.status===404) throw new Error('權杖沒有寫入權限（'+r.status+'）。請確認 Contents 設為 Read and write。');
      throw new Error('HTTP '+r.status);
    }
    throw new Error('多次衝突，稍後自動重試');
  }catch(e){
    saving=false; updSaveStat('儲存失敗'); showErr('儲存失敗：'+e.message+'\n修改已暫存在這支手機，會再自動重試。');
    clearTimeout(saveTimer); saveTimer=setTimeout(save, 15000);
  }
}

/* ---------- render ---------- */
function render(){
  if(!data) return;
  $('#updated').textContent='更新 '+fmt(data.updatedAt).slice(5)+(data.updatedBy?' · '+data.updatedBy:'');
  const b=$('#btnEdit'); b.textContent=editing()?'✎ 編輯中':'編輯模式'; b.className=editing()?'on':'pri';
  document.querySelectorAll('#tabs button').forEach(x=>x.classList.toggle('on', x.dataset.tab===ui.tab));
  ['overview','lines','timeline','manage'].forEach(t=>$('#tab-'+t).hidden=(t!==ui.tab));
  if(ui.tab==='overview') renderOverview();
  if(ui.tab==='lines') renderLines();
  if(ui.tab==='timeline') renderTimeline();
  if(ui.tab==='manage') renderManage();
  updSaveStat();
}
function natCmp(a,b){ return String(a).localeCompare(String(b), 'en', {numeric:true, sensitivity:'base'}); }
function sumRow(name, s, cls, attrs){
  const r=rateOf(s);
  return '<tr class="'+(cls||'')+'" '+(attrs||'')+'><td>'+esc(name)+'</td><td>'+s.tot+'</td><td>'+s.pass+'</td><td>'+s.down+'</td><td><span class="rate '+rateCls(r)+'">'+pct(r)+'</span><div class="bar"><i style="width:'+(r*100).toFixed(1)+'%"></i></div></td></tr>';
}
function renderOverview(){
  let all={tot:0,pass:0,fail:0,down:0}, html='';
  for(const f of data.floors){
    let fs={tot:0,pass:0,fail:0,down:0}, zh='';
    for(const z of f.zones){
      let zs={tot:0,pass:0,fail:0,down:0}, rows='';
      for(const l of z.lines.slice().sort((a,b)=>natCmp(a.name,b.name))){ const s=lineStats(l); zs=addStats(zs,s); rows+=sumRow(l.name, s, 'clk', 'data-goline="'+esc(l.id)+'"'); }
      fs=addStats(fs,zs);
      zh+='<h3>'+esc(z.name)+'</h3><table class="sum"><thead><tr><th>線體</th><th>總測試站</th><th>PASS</th><th>待修機</th><th>開站率</th></tr></thead><tbody>'+rows+sumRow(z.name+' 合計', zs, 'tot')+'</tbody></table>';
    }
    all=addStats(all,fs);
    html+='<div class="card"><h2>'+esc(f.name)+' <span class="muted">開站率 '+pct(rateOf(fs))+'（'+fs.pass+'/'+fs.tot+'）</span></h2>'+(zh||'<div class="muted">尚無區域，請到「管理」新增。</div>')+'</div>';
  }
  const openN=(data.events||[]).filter(e=>e.type==='fail'&&e.status==='open').length;
  const k='<div class="card"><div class="kpis">'+
    '<div class="kpi"><div class="v">'+all.tot+'</div><div class="l">總測試站</div></div>'+
    '<div class="kpi good"><div class="v">'+all.pass+'</div><div class="l">PASS</div></div>'+
    '<div class="kpi badk"><div class="v">'+all.down+'</div><div class="l">待修機</div></div>'+
    '<div class="kpi"><div class="v rate '+rateCls(rateOf(all))+'">'+pct(rateOf(all))+'</div><div class="l">整體開站率</div></div>'+
    '</div><div class="ro-note">'+(editing()?'編輯模式：到「線體」點格子即可改 PASS / FAIL。':'目前為唯讀檢視。')+' 未結案 FAIL 紀錄：'+openN+' 筆</div>'+
    '<div class="row"><button id="btnXlsx" class="sm">匯出 Excel</button><button id="btnCsv" class="sm">匯出 CSV</button></div></div>';
  $('#tab-overview').innerHTML=k+html;
}
function renderLines(){
  const lines=allLines(data);
  if(!lines.length){ $('#tab-lines').innerHTML='<div class="card muted">尚無線體。</div>'; return; }
  if(!ui.floor || !data.floors.some(f=>f.id===ui.floor)) ui.floor=data.floors[0].id;
  const fl=data.floors.find(f=>f.id===ui.floor);
  const flLines=lines.filter(x=>x.f.id===ui.floor).sort((a,b)=>natCmp(a.l.name,b.l.name));
  if(!ui.line || !flLines.some(x=>x.l.id===ui.line)) ui.line=flLines.length?flLines[0].l.id:null;
  let h='<div class="chips">'+data.floors.map(f=>'<button class="chip '+(f.id===ui.floor?'on':'')+'" data-floor="'+esc(f.id)+'">'+esc(f.name)+'</button>').join('')+'</div>';
  h+='<div class="chips">'+flLines.map(x=>'<button class="chip '+(x.l.id===ui.line?'on':'')+'" data-line="'+esc(x.l.id)+'">'+esc(x.l.name)+'</button>').join('')+'</div>';
  if(!ui.line){ $('#tab-lines').innerHTML=h+'<div class="card muted">'+esc(fl.name)+' 尚無線體。</div>'; return; }
  const L=findLine(data, ui.line), l=L.l, s=lineStats(l), n=l.duts||8;
  h+='<div class="card"><div class="linehead"><h2>'+esc(L.f.name)+' · '+esc(L.z.name)+' · '+esc(l.name)+'</h2><div class="stat">總 '+s.tot+'｜PASS '+s.pass+'｜待修 '+s.down+'｜開站率 <b class="rate '+rateCls(s.rate)+'">'+pct(s.rate)+'</b></div></div>';
  h+='<div class="legend"><span><i style="background:var(--okbg)"></i>PASS</span><span><i style="background:var(--okbg);box-shadow:inset 0 0 0 2px #fbbf24"></i>PASS(有備註)</span><span><i style="background:var(--bad)"></i>FAIL</span><span><i style="background:#e2e8f0"></i>無此站位</span></div>';
  h+='<div class="gridwrap"><table class="grid"><thead><tr><th style="width:44px">Rack</th>'+Array.from({length:n},(_,i)=>'<th>DUT'+(i+1)+'</th>').join('')+'</tr></thead><tbody>';
  for(const r of l.racks){
    h+='<tr><td class="rk">'+esc(r.name)+'</td>';
    r.cells.forEach((c,i)=>{
      const txt=c.s==='PASS'?'PASS':c.s==='FAIL'?(c.reason||'FAIL'):'—';
      h+='<td><button class="cell '+c.s+(c.note?' note':'')+'" data-rack="'+esc(r.name)+'" data-dut="'+(i+1)+'" title="'+esc(c.reason||c.note||c.s)+'"><span>'+esc(txt)+'</span></button></td>';
    });
    h+='</tr>';
  }
  h+='</tbody></table></div>';
  const fails=[]; l.racks.forEach(r=>r.cells.forEach((c,i)=>{ if(c.s==='FAIL') fails.push({r:r.name,d:i+1,c}); }));
  if(fails.length) h+='<div class="failist"><b>FAIL 清單</b>'+fails.map(x=>'<div>'+esc(x.r)+'-DUT'+x.d+'：'+esc(x.c.reason||'')+(x.c.since?' <span class="muted">（'+fmt(x.c.since)+' 起）</span>':'')+'</div>').join('')+'</div>';
  h+=editing()?'<div class="row" style="margin-top:10px"><button class="sm" id="btnAddRack">＋ 新增 Rack</button></div>':'<div class="ro-note">唯讀檢視，點格子可看詳細；要修改請先開「編輯模式」。</div>';
  h+='</div>';
  $('#tab-lines').innerHTML=h;
}
function evPos(e){ return [e.floor,e.line,e.rack+'-DUT'+e.dut].filter(Boolean).join(' · '); }
function renderTimeline(){
  const lines=allLines(data).sort((a,b)=>natCmp(a.l.name,b.l.name));
  let ev=(data.events||[]).slice();
  if(ui.tlLine) ev=ev.filter(e=>(e.lineId||e.line)===ui.tlLine || e.line===ui.tlLine);
  if(ui.tlFilter==='open') ev=ev.filter(e=>e.type==='fail'&&e.status==='open');
  else if(ui.tlFilter==='fail') ev=ev.filter(e=>e.type==='fail');
  ev.sort((a,b)=>new Date(b.ts)-new Date(a.ts) || (b.id>a.id?1:-1));
  const total=ev.length; ev=ev.slice(0, ui.tlLimit);
  let h='<div class="filters">'+[['open','未結案 FAIL'],['fail','全部 FAIL'],['all','全部（含結案紀錄）']].map(([k,t])=>'<button class="chip '+(ui.tlFilter===k?'on':'')+'" data-tlf="'+k+'">'+t+'</button>').join('')+
    '<select id="tlLine"><option value="">全部線體</option>'+lines.map(x=>'<option value="'+esc(x.l.id)+'" '+(ui.tlLine===x.l.id?'selected':'')+'>'+esc(x.f.name+' '+x.l.name)+'</option>').join('')+'</select></div>';
  h+='<div class="muted" style="margin-bottom:8px">共 '+total+' 筆，最新的在最上面</div><ul class="tl">';
  for(const e of ev){
    if(e.type==='resolve'){
      h+='<li class="resolve"><div class="when">'+fmt(e.ts)+(e.shift?' · '+esc(e.shift)+'班':'')+'</div><div class="pos">'+esc(evPos(e))+'<span class="badge res">已排除 → PASS</span></div><div class="rs">原因：'+esc(e.reason||'')+'</div>'+((e.note||e.by)?'<div class="meta">'+(e.note?'說明：'+esc(e.note)+' ':'')+(e.by?'· '+esc(e.by):'')+'</div>':'')+'</li>';
      continue;
    }
    h+='<li class="'+(e.status==='open'?'':'closed')+'"><div class="when">'+fmt(e.ts)+(e.shift?' · '+esc(e.shift)+'班':'')+(e.src?' · '+esc(e.src):'')+'</div>'+
      '<div class="pos">'+esc(evPos(e))+'<span class="badge '+(e.status==='open'?'open':'closed')+'">'+(e.status==='open'?'未結案':'已結案')+'</span></div>'+
      '<div class="rs">'+esc(e.reason||'')+'</div>'+
      ((e.note||e.by||e.closedAt)?'<div class="meta">'+(e.note?'備註：'+esc(e.note)+'<br>':'')+(e.by?'填寫：'+esc(e.by)+' ':'')+(e.closedAt?'結案：'+fmt(e.closedAt)+(e.closedBy?' '+esc(e.closedBy):''):'')+'</div>':'')+
      (editing()&&e.status==='open'?'<div class="btns"><button class="sm ok" data-close="'+esc(e.id)+'">結案 / 已修復</button><button class="sm" data-goev="'+esc(e.id)+'">看站位</button></div>':'')+'</li>';
  }
  h+='</ul>'+(total>ev.length?'<button id="tlMore" style="width:100%">顯示更多</button>':'');
  if(!total) h+='<div class="card muted">沒有符合的紀錄 🎉</div>';
  $('#tab-timeline').innerHTML=h;
}
function renderManage(){
  if(!editing()){ $('#tab-manage').innerHTML='<div class="card"><h2>管理</h2><p class="muted">新增樓層、區域、線體、Rack 需要先登入「編輯模式」。</p><button class="pri" id="btnEdit2">登入編輯模式</button></div>'+helpHtml(); return; }
  let h='<div class="card"><h2>新增</h2><div class="row"><button id="mAddFloor">＋ 樓層</button><button id="mAddZone">＋ 區域</button><button id="mAddLine" class="pri">＋ 線體</button></div></div>';
  h+='<div class="card"><h2>目前結構</h2>';
  for(const f of data.floors){
    h+='<div class="mgline"><b>'+esc(f.name)+'</b>'+(f.zones.length?'':'<button class="sm" data-delfloor="'+esc(f.id)+'">刪除空樓層</button>')+'</div>';
    for(const z of f.zones){
      h+='<div class="mgline" style="padding-left:12px"><span>'+esc(z.name)+'</span>'+(z.lines.length?'':'<button class="sm" data-delzone="'+esc(z.id)+'">刪除空區域</button>')+'</div>';
      for(const l of z.lines){ const s=lineStats(l);
        h+='<div class="mgline" style="padding-left:24px"><span>'+esc(l.name)+' <span class="muted">'+l.racks.length+' racks × '+(l.duts||8)+' DUT，'+s.tot+' 站</span></span><span><button class="sm" data-mrack="'+esc(l.id)+'">Rack 增刪</button> <button class="sm bad" data-delline="'+esc(l.id)+'">刪除</button></span></div>'; }
    }
  }
  h+='</div><div class="card"><h2>FAIL 原因清單 <span class="muted">（'+(data.reasons||[]).length+'）</span></h2><div class="muted">下拉選單會列出這些原因；不再使用的可刪除（不影響歷史紀錄）。</div><div style="max-height:260px;overflow:auto;margin-top:6px">'+
    (data.reasons||[]).map(r=>'<div class="mgline"><span>'+esc(r)+'</span><button class="sm" data-delreason="'+esc(r)+'">刪除</button></div>').join('')+'</div></div>';
  h+='<div class="card"><h2>編輯者</h2><label class="f">你的名字（會記在紀錄上）</label><input type="text" id="byName" value="'+esc(localStorage.getItem(LS.by)||'')+'" placeholder="例如：小明"><div class="row" style="margin-top:10px"><button id="saveBy">儲存名字</button><button id="logout" class="bad">登出編輯模式</button></div></div>';
  h+='<div class="card"><h2>編輯用連結</h2><div class="muted">持有此連結的人即可編輯。若連結外洩，請到 GitHub 廢止權杖，再產生一條新的連結。</div><div class="row" style="margin-top:10px"><button id="copyEditLink" class="pri">複製編輯用連結</button></div></div>';
  $('#tab-manage').innerHTML=h;
}
function helpHtml(){
  return '<div class="card help"><b>如何取得編輯權杖（只需做一次）</b><ol>'+
  '<li>電腦或手機登入 GitHub，打開 <b>github.com/settings/personal-access-tokens/new</b>（Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token）。</li>'+
  '<li>Token name 填「dut-status-board 編輯」，Expiration 選 90 天（或自訂）。</li>'+
  '<li>Repository access 選 <b>Only select repositories</b>，只勾 <b>'+esc(CFG.owner+'/'+CFG.repo)+'</b>。</li>'+
  '<li>Permissions → Repository permissions → <b>Contents</b> 設成 <b>Read and write</b>（Metadata 會自動變 Read-only），其他都不用開。</li>'+
  '<li>按 Generate token，複製 github_pat_ 開頭的字串，貼到本頁「編輯模式」。</li></ol>'+
  '權杖只存在這支手機／瀏覽器（localStorage），不會上傳到網站。手機遺失或不用時，到同一頁按 Revoke 即可作廢。</div>';
}

/* ---------- modals ---------- */
function openModal(html){ $('#sheet').innerHTML=html; $('#modal').hidden=false; }
function closeModal(){ $('#modal').hidden=true; $('#sheet').innerHTML=''; }
function reasonCombo(id, val){
  return '<div class="combo"><input type="text" id="'+id+'" value="'+esc(val||'')+'" placeholder="選擇或輸入新的 FAIL 原因" autocomplete="off"><div class="list" id="'+id+'_list"></div></div>';
}
function bindCombo(id){
  const inp=$('#'+id), list=$('#'+id+'_list');
  const counts={}; (data.events||[]).forEach(e=>{ if(e.type==='fail'&&e.reason) counts[e.reason]=(counts[e.reason]||0)+1; });
  const draw=()=>{ const q=inp.value.trim().toLowerCase();
    const items=(data.reasons||[]).filter(r=>!q||r.toLowerCase().includes(q)).slice(0,50);
    let h=items.map(r=>'<div data-r="'+esc(r)+'">'+esc(r)+(counts[r]?'<span class="cnt">'+counts[r]+' 次</span>':'')+'</div>').join('');
    if(q && !(data.reasons||[]).some(r=>r.toLowerCase()===q)) h='<div data-r="'+esc(inp.value.trim())+'" class="hl">＋ 新增原因：「'+esc(inp.value.trim())+'」</div>'+h;
    list.innerHTML=h||'<div class="muted">尚無原因，直接輸入即可</div>'; };
  inp.addEventListener('input', draw);
  list.addEventListener('click', e=>{ const t=e.target.closest('[data-r]'); if(t){ inp.value=t.dataset.r; draw(); } });
  draw();
}
function openCell(rack, dut){
  const L=findLine(data, ui.line); const r=L.l.racks.find(x=>x.name===rack); const c=r.cells[dut-1];
  const title=L.f.name+' · '+L.z.name+' · '+L.l.name+' · '+rack+' - DUT'+dut;
  const hist=(data.events||[]).filter(e=>(e.lineId||e.line)===L.l.id||e.line===L.l.name).filter(e=>e.rack===rack&&e.dut===dut).sort((a,b)=>new Date(b.ts)-new Date(a.ts)).slice(0,8);
  const histH='<label class="f">此站位最近紀錄</label>'+(hist.length?'<ul class="tl">'+hist.map(e=>'<li class="'+(e.type==='resolve'?'resolve':e.status==='open'?'':'closed')+'"><div class="when">'+fmt(e.ts)+(e.shift?' · '+esc(e.shift)+'班':'')+'</div><div class="rs">'+(e.type==='resolve'?'已排除：':'')+esc(e.reason||'')+'</div>'+(e.note?'<div class="meta">'+esc(e.note)+'</div>':'')+'</li>').join('')+'</ul>':'<div class="muted">無</div>');
  if(!editing()){
    openModal('<h3>'+esc(title)+'</h3><div class="sub">目前狀態：<b>'+(c.s==='NA'?'無此站位':c.s)+'</b></div>'+(c.reason?'<div>原因：'+esc(c.reason)+'</div>':'')+(c.note?'<div>備註：'+esc(c.note)+'</div>':'')+(c.since?'<div class="muted">'+fmt(c.since)+' 起</div>':'')+histH+'<div class="foot"><button id="mClose">關閉</button></div>');
    $('#mClose').onclick=closeModal; return;
  }
  let st=c.s;
  openModal('<h3>'+esc(title)+'</h3><div class="sub">目前：'+(c.s==='NA'?'無此站位':c.s)+(c.reason?'（'+esc(c.reason)+'）':'')+'</div>'+
    '<div class="seg"><button data-st="PASS" class="PASS">PASS</button><button data-st="FAIL" class="FAIL">FAIL</button><button data-st="NA" class="NA">無此站</button></div>'+
    '<div id="failBox"><label class="f">FAIL 原因（可下拉選之前的，或輸入新的）</label>'+reasonCombo('rIn', c.reason)+'</div>'+
    '<label class="f">備註（選填）</label><textarea id="noteIn" rows="2" placeholder="例如：已換 thermal pad，待 N 測">'+esc(c.note||'')+'</textarea>'+
    '<div class="row"><div><label class="f">班別</label><select id="shiftIn" style="width:100%"><option value="D">D 班</option><option value="N">N 班</option></select></div><div><label class="f">填寫人</label><input type="text" id="byIn" value="'+esc(localStorage.getItem(LS.by)||'')+'" placeholder="名字"></div></div>'+
    '<div class="foot"><button id="mCancel">取消</button><button id="mSave" class="pri">儲存</button></div>'+histH);
  $('#shiftIn').value=curShift();
  const seg=()=>{ document.querySelectorAll('.seg button').forEach(b=>b.classList.toggle('sel', b.dataset.st===st)); $('#failBox').hidden=(st!=='FAIL'); };
  document.querySelectorAll('.seg button').forEach(b=>b.onclick=()=>{ st=b.dataset.st; seg(); if(st==='FAIL') setTimeout(()=>{const r=$('#rIn'); if(r) r.focus();},50); });
  seg(); bindCombo('rIn');
  $('#mCancel').onclick=closeModal;
  $('#mSave').onclick=()=>{
    const reason=$('#rIn').value.trim(), note=$('#noteIn').value.trim(), by=$('#byIn').value.trim();
    if(st==='FAIL' && !reason){ toast('請選擇或輸入 FAIL 原因'); return; }
    if(by) localStorage.setItem(LS.by, by);
    if(st===c.s && (st!=='FAIL'||reason===c.reason) && note===(c.note||'')){ closeModal(); return; }
    doOp({t:'cell', line:L.l.id, rack, dut, s:st, reason:st==='FAIL'?reason:undefined, note:note||undefined, shift:$('#shiftIn').value, by});
    closeModal();
  };
}
function openCloseEvent(id){
  const e=data.events.find(x=>x.id===id); if(!e) return;
  openModal('<h3>結案：'+esc(evPos(e))+'</h3><div class="sub">原因：'+esc(e.reason||'')+'</div><label class="f">處理說明（選填）</label><textarea id="cNote" rows="2" placeholder="例如：已換水泵，N 測 PASS"></textarea><div class="muted" style="margin-top:6px">若此站位目前為 FAIL（同一筆），會自動改回 PASS。</div><div class="foot"><button id="mCancel">取消</button><button id="mOk" class="ok">確認結案</button></div>');
  $('#mCancel').onclick=closeModal;
  $('#mOk').onclick=()=>{ doOp({t:'close', ev:id, note:$('#cNote').value.trim()||undefined}); closeModal(); };
}
function openLogin(){
  openModal('<h3>編輯模式登入</h3><div class="sub">貼上 GitHub fine-grained 權杖（只限 '+esc(CFG.owner+'/'+CFG.repo)+'，Contents 讀寫）。權杖只會存在這個瀏覽器。</div>'+
    '<label class="f">GitHub 權杖</label><input type="password" id="tokIn" placeholder="github_pat_..." autocomplete="off">'+
    '<label class="f">你的名字（記錄用）</label><input type="text" id="byIn" value="'+esc(localStorage.getItem(LS.by)||'')+'" placeholder="例如：小明">'+
    '<div class="foot"><button id="mCancel">取消</button><button id="mOk" class="pri">驗證並登入</button></div>'+helpHtml());
  $('#mCancel').onclick=closeModal;
  $('#mOk').onclick=async()=>{
    const t=$('#tokIn').value.trim(); if(!t){ toast('請貼上權杖'); return; }
    $('#mOk').disabled=true; $('#mOk').textContent='驗證中…';
    try{
      const r=await fetch(CFG.api+'/repos/'+CFG.owner+'/'+CFG.repo, {headers:{Authorization:'Bearer '+t, Accept:'application/vnd.github+json'}});
      if(!r.ok) throw new Error(r.status===401?'權杖無效':'這個權杖看不到 '+CFG.repo+'（HTTP '+r.status+'）');
      const j=await r.json(); if(j.permissions && !j.permissions.push) throw new Error('權杖沒有寫入權限，請把 Contents 設為 Read and write');
      localStorage.setItem(LS.token, t); const by=$('#byIn').value.trim(); if(by) localStorage.setItem(LS.by, by);
      closeModal(); toast('已進入編輯模式'); await load();
    }catch(e){ $('#mOk').disabled=false; $('#mOk').textContent='驗證並登入'; toast(e.message, 4000); }
  };
}
function floorOpts(sel){ return data.floors.map(f=>'<option value="'+esc(f.id)+'" '+(f.id===sel?'selected':'')+'>'+esc(f.name)+'</option>').join(''); }
function openAddFloor(){
  openModal('<h3>新增樓層</h3><label class="f">樓層名稱</label><input type="text" id="nIn" placeholder="例如：4F"><div class="foot"><button id="mCancel">取消</button><button id="mOk" class="pri">新增</button></div>');
  $('#mCancel').onclick=closeModal;
  $('#mOk').onclick=()=>{ const n=$('#nIn').value.trim(); if(!n) return toast('請輸入名稱'); if(data.floors.some(f=>f.name===n)) return toast('已有這個樓層');
    doOp({t:'addFloor', id:uniqId(data,n), name:n}); closeModal(); toast('已新增 '+n+'，接著新增區域與線體'); };
}
function openAddZone(){
  if(!data.floors.length) return openAddFloor();
  openModal('<h3>新增區域</h3><label class="f">樓層</label><select id="fIn" style="width:100%">'+floorOpts(ui.floor)+'</select><label class="f">區域名稱</label><input type="text" id="nIn" placeholder="例如：Zone4-1"><div class="foot"><button id="mCancel">取消</button><button id="mOk" class="pri">新增</button></div>');
  $('#mCancel').onclick=closeModal;
  $('#mOk').onclick=()=>{ const n=$('#nIn').value.trim(), f=$('#fIn').value; if(!n) return toast('請輸入名稱');
    const F=data.floors.find(x=>x.id===f); if(F.zones.some(z=>z.name===n)) return toast('此樓層已有這個區域');
    doOp({t:'addZone', floor:f, id:uniqId(data,F.name+'-'+n), name:n}); closeModal(); toast('已新增區域 '+n); };
}
function openAddLine(){
  if(!data.floors.length) return openAddFloor();
  openModal('<h3>新增線體</h3><div class="row"><div><label class="f">樓層</label><select id="fIn" style="width:100%">'+floorOpts(ui.floor)+'</select></div><div><label class="f">區域</label><select id="zIn" style="width:100%"></select></div></div>'+
    '<label class="f">線體名稱</label><input type="text" id="nIn" placeholder="例如：W9">'+
    '<div class="row"><div><label class="f">Rack 起始編號</label><input type="number" id="rsIn" value="1" min="0"></div><div><label class="f">Rack 數量</label><input type="number" id="rcIn" value="17" min="1" max="200"></div><div><label class="f">每 Rack DUT 數</label><input type="number" id="dIn" value="8" min="1" max="32"></div></div>'+
    '<div class="muted" style="margin-top:6px">新站位預設為 PASS；不存在的站位之後點格子改成「無此站」。</div>'+
    '<div class="foot"><button id="mCancel">取消</button><button id="mOk" class="pri">新增</button></div>');
  const fillZ=()=>{ const F=data.floors.find(x=>x.id===$('#fIn').value); $('#zIn').innerHTML=F.zones.map(z=>'<option value="'+esc(z.id)+'">'+esc(z.name)+'</option>').join('')||'<option value="">（請先新增區域）</option>'; };
  $('#fIn').onchange=fillZ; fillZ();
  $('#mCancel').onclick=closeModal;
  $('#mOk').onclick=()=>{
    const f=$('#fIn').value, z=$('#zIn').value, n=$('#nIn').value.trim(), rs=parseInt($('#rsIn').value,10), rc=parseInt($('#rcIn').value,10), du=parseInt($('#dIn').value,10);
    if(!z) return toast('這個樓層還沒有區域，請先新增區域'); if(!n) return toast('請輸入線體名稱');
    if(!(rc>0&&rc<=200&&du>0&&du<=32&&rs>=0)) return toast('數字不正確');
    const F=data.floors.find(x=>x.id===f); if(F.zones.some(Z=>Z.lines.some(l=>l.name===n))) return toast('此樓層已有同名線體');
    const id=uniqId(data, F.name==='3F'?n:F.name+'-'+n);
    doOp({t:'addLine', floor:f, zone:z, id, name:n, duts:du, racks:Array.from({length:rc},(_,i)=>'R'+(rs+i))});
    ui.floor=f; ui.line=id; ui.tab='lines'; closeModal(); render(); toast('已新增線體 '+n);
  };
}
function openRackMgr(lineId){
  const L=findLine(data, lineId); if(!L) return;
  openModal('<h3>'+esc(L.l.name)+' · Rack 增刪</h3><label class="f">新增 Rack 名稱</label><div class="row"><input type="text" id="rIn" placeholder="例如：R19"><button id="rAdd" class="pri" style="flex:0 0 auto">新增</button></div>'+
    '<label class="f">現有 Rack（刪除會移除該列所有 DUT 狀態）</label>'+L.l.racks.map(r=>'<div class="mgline"><span>'+esc(r.name)+'</span><button class="sm bad" data-delrack="'+esc(r.name)+'">刪除</button></div>').join('')+
    '<div class="foot"><button id="mCancel">完成</button></div>');
  $('#mCancel').onclick=closeModal;
  $('#rAdd').onclick=()=>{ let n=$('#rIn').value.trim(); if(!n) return toast('請輸入名稱'); if(/^\d+$/.test(n)) n='R'+n;
    if(L.l.racks.some(r=>r.name===n)) return toast('已有 '+n); doOp({t:'addRack', line:lineId, name:n}); openRackMgr(lineId); toast('已新增 '+n); };
  document.querySelectorAll('[data-delrack]').forEach(b=>b.onclick=()=>{ if(confirm('確定刪除 '+L.l.name+' 的 '+b.dataset.delrack+'？')){ doOp({t:'delRack', line:lineId, name:b.dataset.delrack}); openRackMgr(lineId);} });
}

/* ---------- export ---------- */
function exportRows(){
  const sum=[['樓層','區域','線體','總測試站','PASS','待修機','開站率']];
  const cells=[['樓層','區域','線體','Rack','DUT','狀態','FAIL原因','備註','FAIL起始時間']];
  for(const {f,z,l} of allLines(data)){ const s=lineStats(l); sum.push([f.name,z.name,l.name,s.tot,s.pass,s.down,+(s.rate*100).toFixed(1)+'%']);
    l.racks.forEach(r=>r.cells.forEach((c,i)=>cells.push([f.name,z.name,l.name,r.name,'DUT'+(i+1),c.s==='NA'?'無此站':c.s,c.reason||'',c.note||'',c.since?fmt(c.since):'']))); }
  const ev=[['時間','類型','狀態','樓層','區域','線體','Rack','DUT','原因','班別','填寫人','備註','結案時間','來源']];
  (data.events||[]).slice().sort((a,b)=>new Date(b.ts)-new Date(a.ts)).forEach(e=>ev.push([fmt(e.ts),e.type==='fail'?'FAIL':'排除',e.type==='fail'?(e.status==='open'?'未結案':'已結案'):'',e.floor||'',e.zone||'',e.line||'',e.rack||'','DUT'+e.dut,e.reason||'',e.shift||'',e.by||e.closedBy||'',e.note||e.closeNote||'',e.closedAt?fmt(e.closedAt):'',e.src||'']));
  return {sum,cells,ev};
}
function stamp(){ const d=new Date(),p=n=>String(n).padStart(2,'0'); return d.getFullYear()+p(d.getMonth()+1)+p(d.getDate())+'_'+p(d.getHours())+p(d.getMinutes()); }
function exportXlsx(){
  if(!window.XLSX) return toast('Excel 元件載入中，請稍候再試');
  const {sum,cells,ev}=exportRows(); const wb=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sum), '開站率');
  for(const {f,l} of allLines(data)){ const n=l.duts||8; const aoa=[['Rack'].concat(Array.from({length:n},(_,i)=>'DUT'+(i+1)))];
    l.racks.forEach(r=>aoa.push([r.name].concat(r.cells.map(c=>c.s==='PASS'?(c.note?'PASS('+c.note+')':'PASS'):c.s==='FAIL'?(c.reason||'FAIL'):'/'))));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), (f.name+' '+l.name).replace(/[\\\/\?\*\[\]:]/g,'_').slice(0,31)); }
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(cells), '站位明細');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(ev), 'FAIL紀錄');
  XLSX.writeFile(wb, 'Mariana_LC_開站進度_'+stamp()+'.xlsx');
}
function exportCsv(){
  const {cells,ev}=exportRows(); const q=v=>'"'+String(v).replace(/"/g,'""')+'"';
  const csv=cells.map(r=>r.map(q).join(',')).join('\r\n')+'\r\n\r\n'+ev.map(r=>r.map(q).join(',')).join('\r\n');
  const a=document.createElement('a'); a.href=URL.createObjectURL(new Blob(['\ufeff'+csv],{type:'text/csv;charset=utf-8'})); a.download='Mariana_LC_開站進度_'+stamp()+'.csv'; document.body.appendChild(a); a.click(); a.remove();
}

/* ---------- events ---------- */
document.addEventListener('click', e=>{
  const t=e.target.closest('button,tr[data-goline]'); if(!t) return;
  if(t.dataset.tab){ ui.tab=t.dataset.tab; render(); window.scrollTo(0,0); return; }
  if(t.dataset.goline){ const L=findLine(data,t.dataset.goline); ui.floor=L.f.id; ui.line=L.l.id; ui.tab='lines'; render(); window.scrollTo(0,0); return; }
  if(t.dataset.floor){ ui.floor=t.dataset.floor; ui.line=null; render(); return; }
  if(t.dataset.line){ ui.line=t.dataset.line; render(); return; }
  if(t.classList.contains('cell')){ openCell(t.dataset.rack, +t.dataset.dut); return; }
  if(t.dataset.tlf){ ui.tlFilter=t.dataset.tlf; ui.tlLimit=60; render(); return; }
  if(t.dataset.close){ openCloseEvent(t.dataset.close); return; }
  if(t.dataset.goev){ const ev=data.events.find(x=>x.id===t.dataset.goev); const L=ev&&findLine(data, ev.lineId||ev.line); if(L){ ui.floor=L.f.id; ui.line=L.l.id; ui.tab='lines'; render(); } return; }
  if(t.dataset.delline){ const L=findLine(data,t.dataset.delline); if(L&&confirm('確定刪除線體 '+L.l.name+'？（所有站位狀態會移除，歷史紀錄保留）')) doOp({t:'delLine', line:L.l.id}); return; }
  if(t.dataset.delzone){ doOp({t:'delZone', zone:t.dataset.delzone}); return; }
  if(t.dataset.delfloor){ doOp({t:'delFloor', floor:t.dataset.delfloor}); return; }
  if(t.dataset.delreason){ if(confirm('從下拉清單移除「'+t.dataset.delreason+'」？')) doOp({t:'delReason', reason:t.dataset.delreason}); return; }
  if(t.dataset.mrack){ openRackMgr(t.dataset.mrack); return; }
  switch(t.id){
    case 'btnRefresh': load().then(()=>toast('已更新')); break;
    case 'btnEdit': case 'btnEdit2': if(editing()){ ui.tab='manage'; render(); } else openLogin(); break;
    case 'btnXlsx': exportXlsx(); break;
    case 'btnCsv': exportCsv(); break;
    case 'btnAddRack': openRackMgr(ui.line); break;
    case 'tlMore': ui.tlLimit+=60; render(); break;
    case 'mAddFloor': openAddFloor(); break;
    case 'mAddZone': openAddZone(); break;
    case 'mAddLine': openAddLine(); break;
    case 'saveBy': localStorage.setItem(LS.by, $('#byName').value.trim()); toast('已儲存'); break;
    case 'logout': if(pending.length && !confirm('還有 '+pending.length+' 筆未儲存，登出會捨棄，確定？')) return; localStorage.removeItem(LS.token); pending=[]; persistPending(); toast('已登出'); load(); break;
    case 'copyEditLink': copyEditLink(); break;
  }
});
document.addEventListener('change', e=>{ if(e.target.id==='tlLine'){ ui.tlLine=e.target.value; render(); } });
$('#modal').addEventListener('click', e=>{ if(e.target.id==='modal') closeModal(); });
setInterval(()=>{ if(document.hidden||!$('#modal').hidden||saving||pending.length) return; load(true); }, 60000);
document.addEventListener('visibilitychange', ()=>{ if(!document.hidden && $('#modal').hidden && !pending.length) load(true); });
window.__dut={get data(){return data;}, get pending(){return pending;}, applyOp, lineStats, save, load, ui};
async function loginFromEditLink(){
  const t=String(editLinkToken==null?'':editLinkToken).trim();
  const bad=()=>toast('權杖無效或已過期（401），請重新登入編輯模式。', 4000);
  if(!t){ bad(); return; }
  try{
    const r=await fetch(CFG.api+'/repos/'+CFG.owner+'/'+CFG.repo, {headers:{Authorization:'Bearer '+t, Accept:'application/vnd.github+json'}});
    if(!r.ok){ bad(); return; }
    const j=await r.json();
    if(j.permissions && !j.permissions.push){ bad(); return; }
    localStorage.setItem(LS.token, t);
    toast('已透過編輯連結登入');
  }catch(e){ bad(); }
}
if(editLinkToken==null) load();
else loginFromEditLink().then(()=>load());
})();
