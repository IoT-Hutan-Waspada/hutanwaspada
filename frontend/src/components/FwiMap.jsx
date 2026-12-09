import React,{useEffect,useRef,useState} from 'react';

// Peta lokasi node. Setelah FWI keluar, peta berganti ke citra NDMI dan setiap node
// diberi hotspot berwarna sesuai kelas risikonya.
// File citra: frontend/public/maps/true-color.jpg dan frontend/public/maps/ndmi.png
const TRUE_COLOR='/maps/true-color.jpg', NDMI='/maps/ndmi.png';
const LEVELS=['RENDAH','SEDANG','TINGGI','SANGAT TINGGI'];

export default function FwiMap({markers,colors,hasResult,placingId,onPlace,compact=false}){
 // markers: [{nodeId,x,y,risk,fwi,ndmi,ndvi,selected}]
 const [view,setView]=useState('auto');          // auto | truecolor | ndmi
 const [ndmiOk,setNdmiOk]=useState(null);        // null = memeriksa
 const box=useRef(null);
 useEffect(()=>{const i=new Image();i.onload=()=>setNdmiOk(true);i.onerror=()=>setNdmiOk(false);i.src=NDMI},[]);

 const wantNdmi=view==='ndmi'||(view==='auto'&&hasResult);
 const showNdmi=wantNdmi&&ndmiOk===true;
 const click=e=>{
  if(!placingId||!box.current)return;
  const r=box.current.getBoundingClientRect();
  const x=Math.min(100,Math.max(0,(e.clientX-r.left)/r.width*100)),y=Math.min(100,Math.max(0,(e.clientY-r.top)/r.height*100));
  onPlace(placingId,Math.round(x*10)/10,Math.round(y*10)/10);
 };
 const tab=(id,label)=><button type="button" onClick={()=>setView(id)} className={`rounded-md px-2.5 py-1 text-[11px] ${view===id?'bg-emerald-500/25 text-emerald-100':'text-slate-300 hover:bg-white/5'}`}>{label}</button>;

 return <div>
  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
   <div className="flex items-center gap-1 rounded-lg border border-white/10 p-0.5">{tab('auto','Otomatis')}{tab('truecolor','True color')}{tab('ndmi','NDMI')}</div>
   <div className="flex flex-wrap gap-3 text-[10px]">{LEVELS.map(l=><span key={l} className="flex items-center gap-1"><i className="h-2 w-2 rounded-full" style={{background:colors[l]}}/>{l}</span>)}</div>
  </div>
  <div ref={box} onClick={click} className={`relative w-full select-none overflow-hidden rounded-xl border border-white/10 bg-black/40 ${placingId?'cursor-crosshair ring-2 ring-emerald-400/60':''}`} style={{aspectRatio:compact?'1 / 1':'250 / 209',maxHeight:compact?'430px':undefined}}>
   <img src={TRUE_COLOR} alt="Citra satelit Sentinel-2 true color" draggable={false} className="absolute inset-0 h-full w-full object-cover"/>
   {showNdmi&&<img src={NDMI} alt="Citra NDMI" draggable={false} className="absolute inset-0 h-full w-full object-cover"/>}
   <div className="pointer-events-none absolute left-2 top-2 rounded-md bg-black/60 px-2 py-1 text-[10px] font-bold tracking-wider text-white">{showNdmi?'NDMI':'SENTINEL-2 TRUE COLOR'}</div>
   {markers.filter(m=>Number.isFinite(m.x)&&Number.isFinite(m.y)).map(m=>{
    const c=m.risk?colors[m.risk]:'#9aa8a0';
    const sprinkler=!!m.ledSprinkler;
    return <div key={m.nodeId} className="pointer-events-none absolute" style={{left:`${m.x}%`,top:`${m.y}%`,transform:'translate(-50%,-50%)'}}>
     {(m.risk||sprinkler)&&<div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full" style={{width:compact?'clamp(42px,7vw,90px)':'clamp(70px,22vw,150px)',aspectRatio:'1',background:`radial-gradient(circle,${c}cc 0%,${c}66 38%,${c}00 70%)`,mixBlendMode:'normal'}}/>}
     <div className="relative grid place-items-center"><span className="block h-3.5 w-3.5 rounded-full border-2 border-white shadow" style={{background:c,outline:m.selected?'2px solid #fff':'none',outlineOffset:2,borderStyle:m.risk?'solid':'dashed'}}/></div>
     <div className="absolute left-1/2 top-full mt-1 -translate-x-1/2 whitespace-nowrap rounded-md bg-black/75 px-1.5 py-1 text-center text-[10px] leading-tight text-white">
      <b>{m.nodeId}</b><div style={{color:c}}>{m.risk?`Risiko ${m.risk}`:'menunggu FWI'}</div>
      {sprinkler&&<div className="mt-1 rounded bg-sky-500/25 px-1.5 py-1 font-bold text-sky-200 animate-pulse">💧 PENYIRAMAN MENYALA</div>}
      {!sprinkler&&m.sprinklerNotice==='PADAM'&&<div className="mt-1 rounded bg-slate-500/25 px-1.5 py-1 font-bold text-slate-200">PENYIRAMAN PADAM</div>}
      {m.fireState==='PEMULIHAN'&&!sprinkler&&<div className="mt-1 rounded bg-sky-500/15 px-1.5 py-1 font-bold text-sky-200">PENDINGINAN</div>}
     </div>
    </div>;
   })}
   {placingId&&<div className="pointer-events-none absolute inset-x-0 bottom-0 bg-emerald-600/80 px-3 py-1.5 text-center text-[11px] font-semibold text-white">Klik lokasi {placingId} pada peta</div>}
  </div>
  <p className="mt-2 text-[11px] muted">
   {wantNdmi&&ndmiOk===false?<span className="text-amber-200">Citra NDMI belum dipasang (letakkan <code>frontend/public/maps/ndmi.png</code>, lihat <code>public/maps/README.md</code>). Hotspot sementara ditampilkan di atas citra true color.</span>
    :showNdmi?'Hotspot berwarna menandai risiko di sekitar tiap node. Latar: citra NDMI.'
    :hasResult?'Hotspot berwarna menandai risiko di sekitar tiap node.':'Peta akan berganti ke citra NDMI dengan hotspot setelah hasil FWI muncul.'}
  </p>
 </div>;
}
