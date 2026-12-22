export interface GoldenStock { m:'TWSE'|'TPEX'; s:string; n:string; i:string; px:number; chg:number; v:Record<string,number|null>; }
export interface GoldenSnapshot { date:string; generatedAt:string; universe:{total:number;excludedDisposal:number;TWSE:number;TPEX:number}; fin:{ready:number;total:number;updated:string}; depths:{years:number[];vol:number[];inst:number[]}; industries:string[]; stocks:GoldenStock[]; }
export interface GoldenSettings { gmYears:number;gmPct:number;opgYears:number;opgPct:number;pbPct:number;nmYears:number;nmPct:number;pePct:number;epsMinYears:number;epsMinPct:number;volDays:number;volPct:number;tanglePct:number;instDays:number;instPct:number;capPct:number;epsAvgYears:number;epsAvgMin:number;roeShort:number;roeLong:number;corePct:number; }
export const DEFAULT_GOLDEN_SETTINGS:GoldenSettings={gmYears:3,gmPct:30,opgYears:1,opgPct:20,pbPct:30,nmYears:1,nmPct:30,pePct:30,epsMinYears:3,epsMinPct:50,volDays:60,volPct:50,tanglePct:30,instDays:20,instPct:30,capPct:30,epsAvgYears:1,epsAvgMin:0,roeShort:1,roeLong:3,corePct:30};
export type GoldenCondId='gm'|'opg'|'pb'|'nm'|'pe'|'epsmin'|'vol'|'tangle'|'inst'|'cap'|'epsavg'|'roe'|'revhigh'|'core';
export type GoldenMode='all'|'any';
export type GoldenNode={kind:'cond';id:GoldenCondId}|{kind:'group';id:string;mode:GoldenMode;ids:GoldenCondId[]};
export interface GoldenCombo{overall:GoldenMode;nodes:GoldenNode[];disabled:GoldenCondId[];}
export const DEFAULT_GOLDEN_COMBO:GoldenCombo={overall:'all',disabled:[],nodes:[
 {kind:'group',id:'g-cheap',mode:'any',ids:['gm','opg','pb','nm','pe']},
 {kind:'cond',id:'epsmin'},{kind:'cond',id:'vol'},{kind:'cond',id:'tangle'},{kind:'cond',id:'inst'},{kind:'cond',id:'cap'},{kind:'cond',id:'epsavg'},
 {kind:'group',id:'g-growth',mode:'any',ids:['roe','revhigh','core']}]};
export interface GoldenLine{id:GoldenCondId;pass:boolean;enabled:boolean;text:string;}
export interface GoldenResult{stock:GoldenStock;pass:boolean;lines:GoldenLine[];}
const fmt=(v:number|null|undefined,nd=2,suffix='')=>v==null||Number.isNaN(v)?'—':`${Number(v).toFixed(nd)}${suffix}`;
function pctAlong(stocks:GoldenStock[],key:string,order:'asc'|'desc',group?:(s:GoldenStock)=>string){
 const out=new Float64Array(stocks.length).fill(NaN); const buckets=new Map<string,[number,number][]>();
 stocks.forEach((st,i)=>{const raw=st.v[key]; if(raw==null||Number.isNaN(raw))return; const g=group?group(st):'*'; if(!buckets.has(g))buckets.set(g,[]); buckets.get(g)!.push([raw,i]);});
 for(const items of buckets.values()){items.sort((a,b)=>a[0]-b[0]);const m=items.length;let i=0;while(i<m){let j=i;while(j<m&&items[j][0]===items[i][0])j++;const better=order==='asc'?i:m-j;const pct=((better+1)/m)*100;for(let k=i;k<j;k++)out[items[k][1]]=pct;i=j;}}
 return out;
}
export function goldenCondLabel(id:GoldenCondId,s:GoldenSettings):string{
 switch(id){
  case 'gm':return `同產業近 ${s.gmYears} 年平均毛利率前 ${s.gmPct}%`;
  case 'opg':return `近 ${s.opgYears} 年平均年成長率營業利益 ≥ ${s.opgPct}%`;
  case 'pb':return `股價淨值比最低 ${s.pbPct}%`;
  case 'nm':return `近 ${s.nmYears} 年平均稅後純益率前 ${s.nmPct}%`;
  case 'pe':return `同產業本益比最低 ${s.pePct}%`;
  case 'epsmin':return `近 ${s.epsMinYears} 年最低 EPS 前 ${s.epsMinPct}%`;
  case 'vol':return `${s.volDays} 日均量前 ${s.volPct}%`;
  case 'tangle':return `均線糾結度最低 ${s.tanglePct}%`;
  case 'inst':return `三大法人近 ${s.instDays} 日買超前 ${s.instPct}%`;
  case 'cap':return `市值前 ${s.capPct}%`;
  case 'epsavg':return `近 ${s.epsAvgYears} 年平均 EPS ≥ ${s.epsAvgMin} 元`;
  case 'roe':return `ROE 近 ${s.roeShort} 年 ≥ 近 ${s.roeLong} 年`;
  case 'revhigh':return `月營收創歷史新高`;
  case 'core':return `同產業本業獲利率前 ${s.corePct}%`;
 }
}
/** 組合求值：關閉的條件/整組不參與；群組與整體都可全部/任一。 */
export function evalGoldenCombo(combo:GoldenCombo,pass:Partial<Record<GoldenCondId,boolean>>):boolean{
 const disabled=new Set(combo.disabled);
 const nodePass=(n:GoldenNode):boolean|null=>{
  if(n.kind==='cond') return disabled.has(n.id)?null:!!pass[n.id];
  const vals=n.ids.filter(id=>!disabled.has(id)).map(id=>!!pass[id]);
  if(!vals.length)return null;
  return n.mode==='all'?vals.every(Boolean):vals.some(Boolean);
 };
 const vals=combo.nodes.map(nodePass).filter((v):v is boolean=>v!==null);
 if(!vals.length)return false;
 return combo.overall==='all'?vals.every(Boolean):vals.some(Boolean);
}
export function evaluateGolden(snapshot:GoldenSnapshot,s:GoldenSettings,combo:GoldenCombo):{results:GoldenResult[];passed:GoldenResult[]}{
 const stocks=snapshot.stocks, byInd=(st:GoldenStock)=>st.i||'';
 const gmKey=`gm${s.gmYears}`,opgKey=`opg${s.opgYears}`,nmKey=`nm${s.nmYears}`,epsMinKey=`epsmin${s.epsMinYears}`,volKey=`vol${s.volDays}`,instKey=`inst${s.instDays}`,epsAvgKey=`epsavg${s.epsAvgYears}`;
 const pGm=pctAlong(stocks,gmKey,'desc',byInd),pPb=pctAlong(stocks,'pb','asc'),pNm=pctAlong(stocks,nmKey,'desc'),pPe=pctAlong(stocks,'pe','asc',byInd),pEps=pctAlong(stocks,epsMinKey,'desc'),pVol=pctAlong(stocks,volKey,'desc'),pTan=pctAlong(stocks,'tangle','asc'),pInst=pctAlong(stocks,instKey,'desc'),pCap=pctAlong(stocks,'cap','desc'),pCore=pctAlong(stocks,'core_q','desc',byInd);
 const disabled=new Set(combo.disabled); const results:GoldenResult[]=[]; const passed:GoldenResult[]=[];
 stocks.forEach((st,i)=>{const v=st.v,ind=!!st.i;
  const pass:Record<GoldenCondId,boolean>={
   gm:ind&&!Number.isNaN(pGm[i])&&pGm[i]<=s.gmPct,
   opg:v[opgKey]!=null&&v[opgKey]!>=s.opgPct,
   pb:!Number.isNaN(pPb[i])&&pPb[i]<=s.pbPct,
   nm:!Number.isNaN(pNm[i])&&pNm[i]<=s.nmPct,
   pe:ind&&!Number.isNaN(pPe[i])&&pPe[i]<=s.pePct,
   epsmin:!Number.isNaN(pEps[i])&&pEps[i]<=s.epsMinPct,
   vol:!Number.isNaN(pVol[i])&&pVol[i]<=s.volPct,
   tangle:!Number.isNaN(pTan[i])&&pTan[i]<=s.tanglePct,
   inst:!Number.isNaN(pInst[i])&&pInst[i]<=s.instPct,
   cap:!Number.isNaN(pCap[i])&&pCap[i]<=s.capPct,
   epsavg:v[epsAvgKey]!=null&&v[epsAvgKey]!>=s.epsAvgMin,
   roe:v[`roe${s.roeShort}`]!=null&&v[`roe${s.roeLong}`]!=null&&v[`roe${s.roeShort}`]!>=v[`roe${s.roeLong}`]!,
   revhigh:v.revhigh===1,
   core:ind&&!Number.isNaN(pCore[i])&&pCore[i]<=s.corePct};
  const detail:Record<GoldenCondId,string>={
   gm:`毛利率 ${fmt(v[gmKey],1,'%')}，產業前 ${fmt(pGm[i],1,'%')}`,
   opg:`營業利益年增 ${fmt(v[opgKey],1,'%')}`,
   pb:`淨值比 ${fmt(v.pb)}，最低 ${fmt(pPb[i],1,'%')}`,
   nm:`純益率 ${fmt(v[nmKey],1,'%')}，前 ${fmt(pNm[i],1,'%')}`,
   pe:`本益比 ${fmt(v.pe,1)}，產業最低 ${fmt(pPe[i],1,'%')}`,
   epsmin:`最低 EPS ${fmt(v[epsMinKey])} 元，前 ${fmt(pEps[i],1,'%')}`,
   vol:`均量 ${fmt(v[volKey],0)} 張，前 ${fmt(pVol[i],1,'%')}`,
   tangle:`糾結度 ${fmt(v.tangle,2,'%')}，最低 ${fmt(pTan[i],1,'%')}`,
   inst:`法人買超 ${fmt(v[instKey],0)} 張，前 ${fmt(pInst[i],1,'%')}`,
   cap:`市值 ${fmt(v.cap,0)} 億，前 ${fmt(pCap[i],1,'%')}`,
   epsavg:`平均 EPS ${fmt(v[epsAvgKey])} 元`,
   roe:`ROE ${fmt(v[`roe${s.roeShort}`],1,'%')} / ${fmt(v[`roe${s.roeLong}`],1,'%')}`,
   revhigh:`月營收新高：${v.revhigh===1?'是':'否'}`,
   core:`本業獲利率 ${fmt(v.core_q,1,'%')}，產業前 ${fmt(pCore[i],1,'%')}`};
  const lines=(Object.keys(pass) as GoldenCondId[]).map(id=>({id,pass:pass[id],enabled:!disabled.has(id),text:`${goldenCondLabel(id,s)}｜${detail[id]}`}));
  const ok=evalGoldenCombo(combo,pass); const r={stock:st,pass:ok,lines}; results.push(r); if(ok)passed.push(r);
 });
 passed.sort((a,b)=>(b.stock.v.cap??0)-(a.stock.v.cap??0));
 return {results,passed};
}
