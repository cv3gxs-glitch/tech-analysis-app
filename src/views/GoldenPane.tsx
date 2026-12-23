import { useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_GOLDEN_COMBO, DEFAULT_GOLDEN_SETTINGS, evaluateGolden, goldenCondLabel,
  type GoldenCombo, type GoldenCondId, type GoldenMode, type GoldenNode,
  type GoldenSettings, type GoldenSnapshot, type GoldenStock,
} from '../lib/golden';
import { loadGoldenCache, updateGoldenSnapshot, type GoldenUpdateProgress } from '../data/goldenSnapshot';
import { DecisionTag } from '../components/DecisionTag';
import { buildDecision, type DecisionGate } from '../lib/gate';
import { analyzePeriod } from '../lib/indicators';
import { loadBars, loadHourlyBars } from '../lib/markets';

const SETTINGS_KEY='golden_screener_settings_v1';
const COMBO_KEY='golden_combo_v1';
const ALL_IDS:GoldenCondId[]=['gm','opg','pb','nm','pe','epsmin','vol','tangle','inst','cap','epsavg','roe','revhigh','core'];
const fmt=(v:number|null|undefined,nd=2,suffix='')=>v==null||Number.isNaN(v)?'—':`${Number(v).toFixed(nd)}${suffix}`;
function load<T>(key:string,fallback:T):T{try{const r=localStorage.getItem(key);return r?{...fallback,...JSON.parse(r)}:fallback;}catch{return fallback;}}
function save(key:string,v:unknown){try{localStorage.setItem(key,JSON.stringify(v));}catch{}}

export function GoldenPane({onPickStock}:{onPickStock:(s:{market:string;symbol:string;name:string})=>void}){
 const [snapshot,setSnapshot]=useState<GoldenSnapshot|null>(()=>loadGoldenCache());
 const [progress,setProgress]=useState<GoldenUpdateProgress|null>(null);
 const [error,setError]=useState('');
 const [view,setView]=useState<'list'|'edit'|'detail'>('list');
 const [detail,setDetail]=useState<GoldenStock|null>(null);
 const [settings,setSettings]=useState<GoldenSettings>(()=>load(SETTINGS_KEY,DEFAULT_GOLDEN_SETTINGS));
 const [combo,setCombo]=useState<GoldenCombo>(()=>load(COMBO_KEY,DEFAULT_GOLDEN_COMBO));
 const started=useRef(false);
 const [tags,setTags]=useState<Record<string,DecisionGate>>({});
 const tagCache=useRef<Record<string,DecisionGate>>({});
 const refresh=async()=>{setError('');try{const d=await updateGoldenSnapshot(setProgress);setSnapshot(d);}catch(e:any){setError(e?.message||'更新失敗');}};
 useEffect(()=>{if(started.current)return;started.current=true;void refresh();},[]);
 const evaluation=useMemo(()=>snapshot?evaluateGolden(snapshot,settings,combo):null,[snapshot,settings,combo]);
 // 今日決策標籤：跟技術分析同一套 buildDecision，背景分批算（上限 60 檔、同時 3 檔），不擋清單
 const passedKeys=evaluation?.passed.slice(0,60).map(r=>`${r.stock.m}:${r.stock.s}`).join(',')??'';
 useEffect(()=>{
   if(!evaluation)return;
   let cancelled=false;
   const todo=evaluation.passed.slice(0,60).map(r=>r.stock).filter(st=>!tagCache.current[`${st.m}:${st.s}`]);
   if(!todo.length){setTags({...tagCache.current});return;}
   let idx=0;
   const worker=async()=>{while(!cancelled&&idx<todo.length){const st=todo[idx++];
     try{const [bars,hourly]=await Promise.all([loadBars(st.m,st.s,'day'),loadHourlyBars(st.m,st.s).catch(()=>null)]);
       if(bars.length>30){tagCache.current[`${st.m}:${st.s}`]=buildDecision(analyzePeriod(bars,[],'day'),hourly,{market:st.m});
         if(!cancelled)setTags({...tagCache.current});}
     }catch{/* 單檔失敗不顯示標籤，不擋其他檔 */}}};
   void Promise.all([worker(),worker(),worker()]);
   return ()=>{cancelled=true;};
 },[passedKeys]);
 const patchSettings=(p:Partial<GoldenSettings>)=>setSettings(prev=>{const n={...prev,...p};save(SETTINGS_KEY,n);return n;});
 const patchCombo=(c:GoldenCombo)=>{setCombo(c);save(COMBO_KEY,c);};
 if(view==='edit'&&snapshot&&evaluation)return <GoldenEditor snapshot={snapshot} settings={settings} combo={combo} passed={evaluation.passed.length}
   onSettings={patchSettings} onCombo={patchCombo} onBack={()=>setView('list')} onReset={()=>{patchSettings({...DEFAULT_GOLDEN_SETTINGS});patchCombo(structuredClone(DEFAULT_GOLDEN_COMBO));}}/>;
 if(view==='detail'&&detail&&evaluation){
   const res=evaluation.results.find(r=>r.stock.m===detail.m&&r.stock.s===detail.s);
   const v=detail.v;
   return <div className="h-full overflow-y-auto px-[5px] py-[5px] text-[var(--foreground)]">
     <div className="flex items-center gap-2 px-1 py-1">
       <button className="text-sm text-[var(--primary)]" onClick={()=>setView('list')}>‹ 返回</button>
       <span className="font-mono text-sm text-[var(--muted-foreground)]">{detail.s}</span>
       <span className="w-[4.2rem] shrink-0 truncate font-semibold">{detail.n}</span><DecisionTag decision={tags[`${detail.m}:${detail.s}`]} />
       <span className="ml-auto font-mono font-semibold">{fmt(detail.px)} <span className={detail.chg>0?'text-red-400':detail.chg<0?'text-emerald-400':''}>{detail.chg>0?'+':''}{fmt(detail.chg)}</span></span>
     </div>
     <button className="mb-[5px] w-full rounded-lg bg-[var(--primary)] py-1.5 text-sm font-semibold text-black" onClick={()=>onPickStock({market:detail.m,symbol:detail.s,name:detail.n})}>看技術分析</button>
     <div className="grid grid-cols-4 gap-[5px] text-center">
       {[['市值',`${fmt(v.cap,0)}億`],['PE',fmt(v.pe,1)],['PB',fmt(v.pb)],['糾結',fmt(v.tangle,2,'%')],['毛利率',fmt(v[`gm${settings.gmYears}`],1,'%')],['營益增',fmt(v[`opg${settings.opgYears}`],1,'%')],['EPS',fmt(v[`epsavg${settings.epsAvgYears}`])],['ROE',fmt(v[`roe${settings.roeShort}`],1,'%')]].map(([k,val])=>(
         <div key={k} className="rounded-lg border border-[var(--border)] bg-[var(--card)] px-1 py-1"><div className="text-[10px] text-[var(--muted-foreground)]">{k}</div><div className="font-mono text-xs">{val}</div></div>))}
     </div>
     <div className="mt-[5px] space-y-[5px]">
       {res?.lines.map(l=><div key={l.id} className={`rounded-lg border border-[var(--border)] bg-[var(--card)] px-2 py-1 text-xs leading-5 ${l.enabled?'':'opacity-40'}`}>
         <span className={l.pass?'text-[var(--primary)]':'text-[var(--muted-foreground)]'}>{l.pass?'●':'○'}</span> {l.text}{l.enabled?'':'（已關閉）'}</div>)}
     </div>
   </div>;
 }
 return <div className="h-full overflow-y-auto px-[5px] py-[5px] text-[var(--foreground)]">
   <div className="flex items-center gap-2 px-1 pb-1">
     <div className="min-w-0">
       <span className="text-xl font-bold text-amber-400">{evaluation?evaluation.passed.length:'—'}</span>
       <span className="ml-1 text-xs text-[var(--muted-foreground)]">檔符合</span>
       <div className="truncate text-[11px] text-[var(--muted-foreground)]">{snapshot?`資料日 ${snapshot.date}・全市場 ${snapshot.universe.total} 檔・財報 ${snapshot.fin.ready}/${snapshot.fin.total}`:'載入快照中…'}</div>
     </div>
     <button className="ml-auto shrink-0 rounded-full border border-[var(--border)] px-2.5 py-1 text-xs" onClick={()=>setView('edit')} disabled={!snapshot}>編輯組合</button>
   </div>
   {progress&&progress.stage!=='done'&&<div className="mb-[5px] rounded-lg border border-[var(--border)] bg-[var(--card)] px-2 py-1.5 text-xs text-[var(--muted-foreground)]">
     背景更新：{progress.message}<div className="mt-1 h-1 overflow-hidden rounded bg-[var(--muted)]"><div className="h-full bg-amber-400 transition-all" style={{width:progress.stage==='download'?'40%':progress.stage==='parse'?'70%':progress.stage==='save'?'90%':'100%'}}/></div></div>}
   {error&&snapshot&&<p className="mb-[5px] px-1 text-[11px] text-[var(--muted-foreground)]">資料自動更新中，先顯示上次資料</p>}{error&&!snapshot&&<p className="mb-[5px] px-1 text-xs text-red-400">{error}</p>}
   {snapshot&&snapshot.fin.ready<snapshot.fin.total&&<p className="mb-[5px] rounded-lg border border-[var(--border)] bg-[var(--card)] px-2 py-1 text-[11px] leading-4 text-[var(--muted-foreground)]">FinMind 財報背景回補中（{snapshot.fin.ready}/{snapshot.fin.total}），未齊的股票財務條件先不通過，清單會慢慢增加。</p>}
   {!snapshot&&!error&&<p className="py-16 text-center text-sm text-[var(--muted-foreground)]">正在下載選股資料…</p>}
   {evaluation&&evaluation.passed.length===0&&snapshot&&<p className="rounded-lg border border-[var(--border)] bg-[var(--card)] px-3 py-6 text-center text-sm text-[var(--muted-foreground)]">沒有符合的股票，可到「編輯組合」放寬或關閉條件。</p>}
   <div className="space-y-[5px]">
     {evaluation?.passed.map(({stock})=>(
       <button key={`${stock.m}:${stock.s}`} onClick={()=>{setDetail(stock);setView('detail');}}
         className="w-full rounded-lg border border-[var(--border)] bg-[var(--card)] px-2 py-1.5 text-left active:bg-[var(--muted)]">
         <div className="flex items-center gap-1.5">
           <span className="shrink-0 rounded bg-[var(--muted)] px-1 text-[10px] text-[var(--muted-foreground)]">{stock.m==='TWSE'?'上市':'上櫃'}</span>
           <span className="font-mono text-xs text-[var(--muted-foreground)]">{stock.s}</span>
           <span className="w-[4.2rem] shrink-0 truncate text-sm font-semibold">{stock.n}</span><DecisionTag decision={tags[`${stock.m}:${stock.s}`]} />
           <span className="ml-auto shrink-0 font-mono text-sm font-semibold">{fmt(stock.px)} <span className={`text-xs ${stock.chg>0?'text-red-400':stock.chg<0?'text-emerald-400':'text-[var(--muted-foreground)]'}`}>{stock.chg>0?'+':''}{fmt(stock.chg)}</span></span>
         </div>
         <div className="mt-0.5 grid grid-cols-3 gap-x-2 text-[11px] leading-4 text-[var(--muted-foreground)]">
           <span className="truncate">{stock.i}</span><span>均量 {fmt(stock.v[`vol${settings.volDays}`],0)}張</span><span>市值 {fmt(stock.v.cap,0)}億</span>
           <span>毛利 {fmt(stock.v[`gm${settings.gmYears}`],1,'%')}</span><span>營益 {fmt(stock.v[`opg${settings.opgYears}`],1,'%')}</span><span>PE {fmt(stock.v.pe,1)}/PB {fmt(stock.v.pb)}</span>
         </div>
       </button>))}
   </div>
   <p className="py-2 text-center text-[10px] text-[var(--muted-foreground)]">證交所・櫃買・FinMind，僅供參考，不構成投資建議</p>
 </div>;
}

type Param={key:keyof GoldenSettings;suffix:string;options?:number[]};
const PARAMS:Record<GoldenCondId,Param[]> = {
 gm:[{key:'gmYears',suffix:'年',options:[1,2,3,5,10]},{key:'gmPct',suffix:'%'}],
 opg:[{key:'opgYears',suffix:'年',options:[1,2,3,5,10]},{key:'opgPct',suffix:'%'}],
 pb:[{key:'pbPct',suffix:'%'}],
 nm:[{key:'nmYears',suffix:'年',options:[1,2,3,5,10]},{key:'nmPct',suffix:'%'}],
 pe:[{key:'pePct',suffix:'%'}],
 epsmin:[{key:'epsMinYears',suffix:'年',options:[1,2,3,5,10]},{key:'epsMinPct',suffix:'%'}],
 vol:[{key:'volDays',suffix:'日',options:[5,10,20,60,120,240]},{key:'volPct',suffix:'%'}],
 tangle:[{key:'tanglePct',suffix:'%'}],
 inst:[{key:'instDays',suffix:'日',options:[5,10,20,60]},{key:'instPct',suffix:'%'}],
 cap:[{key:'capPct',suffix:'%'}],
 epsavg:[{key:'epsAvgYears',suffix:'年',options:[1,2,3,5,10]},{key:'epsAvgMin',suffix:'元'}],
 roe:[{key:'roeShort',suffix:'年',options:[1,2,3,5,10]},{key:'roeLong',suffix:'年',options:[1,2,3,5,10]}],
 revhigh:[], core:[{key:'corePct',suffix:'%'}],
};

function GoldenEditor({snapshot,settings,combo,passed,onSettings,onCombo,onBack,onReset}:{
 snapshot:GoldenSnapshot;settings:GoldenSettings;combo:GoldenCombo;passed:number;
 onSettings:(p:Partial<GoldenSettings>)=>void;onCombo:(c:GoldenCombo)=>void;onBack:()=>void;onReset:()=>void;
}){
 const [selected,setSelected]=useState<GoldenCondId[]>([]);
 const used=new Set<GoldenCondId>(); combo.nodes.forEach(n=>n.kind==='cond'?used.add(n.id):n.ids.forEach(id=>used.add(id)));
 const removed=ALL_IDS.filter(id=>!used.has(id));
 const toggleDisabled=(id:GoldenCondId)=>onCombo({...combo,disabled:combo.disabled.includes(id)?combo.disabled.filter(x=>x!==id):[...combo.disabled,id]});
 const removeCond=(id:GoldenCondId)=>onCombo({...combo,nodes:combo.nodes.flatMap((n):GoldenNode[]=>{
   if(n.kind==='cond')return n.id===id?[]:[n];
   const ids=n.ids.filter(x=>x!==id); return ids.length?[{...n,ids}]:[];
 })});
 const groupSelected=(mode:GoldenMode)=>{
   if(selected.length<2)return;
   const nodes:GoldenNode[]=[]; let inserted=false;
   for(const n of combo.nodes){
     if(n.kind==='cond'&&selected.includes(n.id)){if(!inserted){nodes.push({kind:'group',id:`g-${Date.now()}`,mode,ids:[...selected]});inserted=true;}continue;}
     nodes.push(n);
   }
   onCombo({...combo,nodes}); setSelected([]);
 };
 const row=(id:GoldenCondId,inGroup:boolean)=>(
   <div key={id} className={`flex items-center gap-1.5 rounded-lg bg-[var(--muted)]/60 px-2 py-1.5 ${combo.disabled.includes(id)?'opacity-40':''}`}>
     {!inGroup&&<button aria-label="勾選" onClick={()=>setSelected(s=>s.includes(id)?s.filter(x=>x!==id):[...s,id])}
       className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[11px] ${selected.includes(id)?'border-sky-300 bg-sky-300 text-black':'border-[var(--muted-foreground)] text-transparent'}`}>✓</button>}
     <span className="min-w-0 flex-1 text-[13px] leading-5">{goldenCondLabel(id,settings)}</span>
     <span className="flex shrink-0 items-center gap-1">
       {PARAMS[id].map(p=>p.options?(
         <select key={p.key} value={settings[p.key]} onChange={e=>onSettings({[p.key]:Number(e.target.value)} as Partial<GoldenSettings>)}
           className="rounded border border-[var(--border)] bg-[var(--card)] px-0.5 py-0.5 text-[11px]">{p.options.map(n=><option key={n} value={n}>{n}{p.suffix}</option>)}</select>
       ):(
         <span key={p.key} className="flex items-center text-[11px] text-[var(--muted-foreground)]">
           <input type="number" inputMode="decimal" value={settings[p.key]} onChange={e=>{const n=Number(e.target.value);if(Number.isFinite(n))onSettings({[p.key]:n} as Partial<GoldenSettings>);}}
             className="w-11 rounded border border-[var(--border)] bg-[var(--card)] px-1 py-0.5 text-right font-mono text-[11px] text-[var(--foreground)]"/>{p.suffix}</span>
       ))}
     </span>
     <button aria-label={combo.disabled.includes(id)?'開啟條件':'關閉條件'} title={combo.disabled.includes(id)?'開啟':'關閉'} onClick={()=>toggleDisabled(id)} className="shrink-0 px-0.5 text-sm">{combo.disabled.includes(id)?'◌':'👁'}</button>
     <button aria-label="移除條件" onClick={()=>removeCond(id)} className="shrink-0 px-0.5 text-sm text-[var(--muted-foreground)]">✕</button>
   </div>);
 return <div className="flex h-full flex-col text-[var(--foreground)]">
   <div className="flex items-center gap-2 px-2 py-2">
     <button className="text-lg" onClick={onBack}>‹</button><span className="font-semibold">編輯組合</span>
     <button className="ml-auto text-xs text-[var(--muted-foreground)]" onClick={onReset}>恢復預設</button>
   </div>
   <div className="flex items-center gap-2 px-[5px] pb-1 text-sm">
     <span>以下</span>
     <select value={combo.overall} onChange={e=>onCombo({...combo,overall:e.target.value as GoldenMode})} className="rounded-lg border border-[var(--border)] bg-[var(--card)] px-2 py-1">
       <option value="all">全部成立</option><option value="any">任一成立</option></select>
     <span className="ml-auto text-xs text-emerald-400">● {passed} 檔符合</span>
   </div>
   <p className="px-[5px] pb-1 text-[11px] text-[var(--muted-foreground)]">點條件勾選，底部可變成任一／全部成立；👁 關閉、✕ 移除。資料日 {snapshot.date}</p>
   <div className="min-h-0 flex-1 space-y-[5px] overflow-y-auto px-[5px] pb-[5px]">
     {combo.nodes.map(n=>n.kind==='cond'?row(n.id,false):(
       <div key={n.id} className="rounded-xl border border-amber-500/60 bg-amber-500/5 px-[5px] py-[5px]">
         <div className="flex items-center gap-2 pb-1 text-sm"><span>其中</span>
           <select value={n.mode} onChange={e=>onCombo({...combo,nodes:combo.nodes.map(x=>x===n?{...n,mode:e.target.value as GoldenMode}:x)})}
             className="rounded-lg border border-[var(--border)] bg-[var(--card)] px-2 py-0.5">
             <option value="any">任一成立</option><option value="all">全部成立</option></select>
           <button className="ml-auto text-xs text-[var(--muted-foreground)]" title="整組關閉／開啟"
             onClick={()=>{const allOff=n.ids.every(id=>combo.disabled.includes(id));onCombo({...combo,disabled:allOff?combo.disabled.filter(id=>!n.ids.includes(id)):[...new Set([...combo.disabled,...n.ids])]});}}>
             {n.ids.every(id=>combo.disabled.includes(id))?'開啟整組':'關閉整組'}</button>
           <button className="text-xs text-[var(--muted-foreground)]"
             onClick={()=>onCombo({...combo,nodes:combo.nodes.flatMap((x):GoldenNode[]=>x===n?n.ids.map(id=>({kind:'cond' as const,id})):[x])})}>拆開</button>
         </div>
         <div className="space-y-[5px]">{n.ids.map(id=>row(id,true))}</div>
       </div>))}
     {removed.length>0&&<div className="flex flex-wrap items-center gap-1 px-1 py-1 text-xs text-[var(--muted-foreground)]"><span>＋條件</span>
       {removed.map(id=><button key={id} className="rounded-full border border-[var(--border)] px-2 py-0.5" onClick={()=>onCombo({...combo,nodes:[...combo.nodes,{kind:'cond',id}]})}>{goldenCondLabel(id,settings)}</button>)}</div>}
   </div>
   <div className="flex items-center gap-2 border-t border-[var(--border)] px-2 py-2">
     <span className="text-sm">{selected.length?`已選 ${selected.length} 條`:`${passed} 檔符合`}</span>
     {selected.length>0?<>
       <button className="ml-auto rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm" onClick={()=>setSelected([])}>取消</button>
       <button className="rounded-lg border border-[var(--border)] px-2 py-1.5 text-sm disabled:opacity-40" disabled={selected.length<2} onClick={()=>groupSelected('all')}>變成全部成立</button>
       <button className="rounded-lg bg-sky-200 px-2 py-1.5 text-sm font-semibold text-black disabled:opacity-40" disabled={selected.length<2} onClick={()=>groupSelected('any')}>變成任一成立</button>
     </>:<button className="ml-auto rounded-lg bg-sky-200 px-4 py-1.5 text-sm font-semibold text-black" onClick={onBack}>看結果</button>}
   </div>
 </div>;
}
