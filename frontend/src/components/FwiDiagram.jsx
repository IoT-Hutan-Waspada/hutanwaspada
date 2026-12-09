import React,{useState} from 'react';

// Diagram Fire Weather Index System (Figure 1):
//   Observasi cuaca -> Fuel Moisture Codes (FFMC, DMC, DC) -> Fire Behavior Indexes (ISI, BUI) -> FWI
//   FFMC + Wind -> ISI ; DMC + DC -> BUI ; ISI + BUI -> FWI
export const FWI_KEYS=['FFMC','DMC','DC','ISI','BUI','FWI'];
const CAT_COLOR={Rendah:'#48d597',Sedang:'#e7c64b',Tinggi:'#f39b45','Sangat Tinggi':'#ff4e4e'};

const BLUE={fill:'rgba(87,184,220,.16)',stroke:'#57b8dc'};
const RED={fill:'rgba(240,122,134,.17)',stroke:'#f08a96'};
const LINE='#9db8a8';
const TXT='#e7f0e9',MUTED='#91a99a';

const num=(v,d=2)=>Number.isFinite(Number(v))&&v!==null&&v!==''?Number(v).toFixed(d):'—';

function Box({x,y,w=200,h=96,name,abbr,value,tone,valueColor,sub}){
 return <g>
  <rect x={x} y={y} width={w} height={h} rx={14} fill={tone.fill} stroke={tone.stroke} strokeWidth={1.6}/>
  <text x={x+w/2} y={y+25} textAnchor="middle" fontSize={12.5} fill={TXT}>{name}</text>
  <text x={x+w/2} y={y+43} textAnchor="middle" fontSize={12.5} fill={TXT}>({abbr})</text>
  <text x={x+w/2} y={y+(sub?72:78)} textAnchor="middle" fontSize={27} fontWeight={800} fill={valueColor||tone.stroke}>{value}</text>
  {sub&&<text x={x+w/2} y={y+88} textAnchor="middle" fontSize={11} fontWeight={700} fill={valueColor||tone.stroke}>{sub}</text>}
 </g>;
}

// Daftar masukan di atas panah; baris tanpa nilai tetap tampil sebagai label
function Obs({cx,items}){
 return <g>{items.map(([label,val,unit],i)=><text key={label} x={cx} y={24+i*18} textAnchor="middle" fontSize={13} fill={TXT}>
  {label}{val!==undefined&&<tspan fill={MUTED}> {num(val,1)}{unit?` ${unit}`:''}</tspan>}
 </text>)}</g>;
}

export default function FwiDiagram({components,category,inputs={}}){
 const c=components||{};
 const v=k=>num(c[k]);
 const catColor=CAT_COLOR[category]||RED.stroke;
 const {temperature:T,humidity:RH,wind_speed:W,rainfall:R}=inputs;
 const arrow=(x1,y1,x2,y2)=><line x1={x1} y1={y1} x2={x2} y2={y2} stroke={LINE} strokeWidth={1.6} markerEnd="url(#fwi-arrow)"/>;
 const seg=(d)=><path d={d} fill="none" stroke={LINE} strokeWidth={1.6}/>;
 return <div className="overflow-x-auto">
  <svg viewBox="0 0 980 624" role="img" aria-label="Diagram sistem Fire Weather Index: FFMC, DMC, DC menjadi ISI dan BUI, lalu FWI" className="mx-auto block h-auto w-full min-w-[760px] max-w-[980px]">
   <defs><marker id="fwi-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill={LINE}/></marker></defs>

   {/* label baris di kiri */}
   <g fontSize={13} fill={MUTED}>
    <text x={6} y={44}>Fire Weather</text><text x={6} y={62}>Observations</text>
    <text x={6} y={212}>Fuel Moisture</text><text x={6} y={230}>Codes</text>
    <text x={6} y={392}>Fire Behavior</text><text x={6} y={410}>Indexes</text>
   </g>

   {/* observasi */}
   <Obs cx={290} items={[['Temperature',T,'°C'],['Relative Humidity',RH,'%'],['Wind',W,'km/j'],['Rain',R,'mm']]}/>
   <Obs cx={610} items={[['Temperature',T,'°C'],['Relative Humidity',RH,'%'],['Rain',R,'mm']]}/>
   <Obs cx={850} items={[['Temperature',T,'°C'],['Rain',R,'mm']]}/>
   <text x={450} y={24} textAnchor="middle" fontSize={13} fill={TXT}>Wind<tspan fill={MUTED}> {num(W,1)} km/j</tspan></text>

   {/* panah observasi -> kode */}
   {arrow(290,98,290,168)}{arrow(610,82,610,168)}{arrow(850,66,850,168)}
   {/* angin langsung ke ISI */}
   {arrow(450,34,450,344)}

   {/* Fuel moisture codes */}
   <Box x={190} y={170} name="Fine Fuel Moisture Code" abbr="FFMC" value={v('FFMC')} tone={BLUE}/>
   <Box x={510} y={170} name="Duff Moisture Code" abbr="DMC" value={v('DMC')} tone={BLUE}/>
   <Box x={750} y={170} name="Drought Code" abbr="DC" value={v('DC')} tone={BLUE}/>

   {/* FFMC -> ISI (bertemu garis angin), DMC + DC -> BUI */}
   {seg('M290 266V318H450')}
   {seg('M610 266V318H850V266')}
   {arrow(730,318,730,344)}

   {/* Fire behavior indexes */}
   <Box x={350} y={346} name="Initial Spread Index" abbr="ISI" value={v('ISI')} tone={RED}/>
   <Box x={630} y={346} name="Build Up Index" abbr="BUI" value={v('BUI')} tone={RED}/>

   {/* ISI + BUI -> FWI */}
   {seg('M450 442V478H730V442')}
   {arrow(590,478,590,502)}

   <Box x={490} y={504} name="Fire Weather Index" abbr="FWI" value={v('FWI')} tone={RED} valueColor={catColor} sub={category?category.toUpperCase():undefined}/>
  </svg>
 </div>;
}

// Nilai numerik fitur XGBoost: enam komponen FWI + NDVI + NDMI
export function FwiFeatureStrip({components,extra={}}){
 const [copied,setCopied]=useState(false);
 const c={...(components||{}),...extra};
 const keys=[...FWI_KEYS,'NDVI','NDMI'];
 const obj=Object.fromEntries(keys.map(k=>[k,c[k]!=null&&Number.isFinite(Number(c[k]))?Number(Number(c[k]).toFixed(4)):null]));
 async function copy(){try{await navigator.clipboard.writeText(JSON.stringify(obj));setCopied(true);setTimeout(()=>setCopied(false),1500)}catch{}}
 const color=k=>['ISI','BUI','FWI'].includes(k)?'#f08a96':k==='NDVI'||k==='NDMI'?'#8bd48f':'#57b8dc';
 return <div className="mt-4 border-t border-white/5 pt-4">
  <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><div className="smallcaps">Nilai numerik (fitur untuk XGBoost)</div><button type="button" onClick={copy} className="rounded-lg border border-white/10 px-2.5 py-1 text-[11px] text-emerald-200">{copied?'Tersalin ✓':'Salin JSON'}</button></div>
  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">{keys.map(k=><div key={k} className="rounded-lg bg-black/20 p-3"><div className="text-[11px] muted">{k}</div><div className="mt-1 text-lg font-bold" style={{color:color(k)}}>{obj[k]!=null?num(obj[k],k==='NDVI'||k==='NDMI'?3:2):'—'}</div></div>)}</div>
 </div>;
}
