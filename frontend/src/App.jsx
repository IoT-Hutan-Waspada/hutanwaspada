import React,{useEffect,useId,useRef,useState} from 'react';
import {AlertTriangle,Flame,Droplets,RefreshCw,X} from 'lucide-react';
import {io} from 'socket.io-client';
import ForestScene from './components/ForestScene';
import {RISK,LEVELS,riskOf,COLOR,FIRE,ALARM_STATES,HIGH} from './lib/risk';
import {fmtNum,fmtTemp,fmtPct,fmtTime,fmtDateTime,fmtAgo,isStale} from './lib/format';

const API_URL=import.meta.env.VITE_API_URL||'http://localhost:4000';
// Hanya node fisik yang ditampilkan: tidak ada node virtual / data sintetis
const NODE_IDS=(import.meta.env.VITE_PHYSICAL_NODES||'NODE-02').split(',').map(s=>s.trim()).filter(Boolean);
const PAGES=['Dasbor','Log sensor'];
const WATER_LOW=20;

// Belum ada data sampai telemetri pertama dari gateway diterima
const emptyNode=id=>({nodeId:id,temperature:null,humidity:null,hotspot:null,sensorValid:null,fireState:null,ledFire:false,ledSprinkler:false,
 rssi:null,snr:null,hop:null,via:null,loraConnected:false,arahan:'Menunggu telemetri pertama dari gateway.',fwi:null,fwiCategory:null,fwiError:null,timestamp:null});
const toEvent=e=>({time:e.time,type:e.type,message:e.nodeId?`${e.nodeId}: ${e.message}`:e.message});
const unknownOf=(n,now)=>!n.timestamp||!n.loraConnected||isStale(n.timestamp,now);

function App(){
 const [page,setPage]=useState('Dasbor');
 const [nodes,setNodes]=useState(()=>NODE_IDS.map(emptyNode));
 const [events,setEvents]=useState([]),[eventsState,setEventsState]=useState('loading'),[eventsTry,setEventsTry]=useState(0);
 const [cmdStatus,setCmdStatus]=useState({}),[fwiConfigs,setFwiConfigs]=useState({});
 // Status sistem dari pengecekan nyata; null = belum pernah diterima (Tidak diketahui)
 const [sys,setSys]=useState({mqtt:null,gateway:null,fwi:null});
 const [toasts,setToasts]=useState([]);
 const [notifPerm,setNotifPerm]=useState(()=>typeof Notification==='undefined'?'unsupported':Notification.permission);
 const [now,setNow]=useState(Date.now());
 // Sensor air tadah hujan belum ada di alat: null = tidak diukur ("-"), angka = simulasi
 const [water,setWater]=useState(()=>{const s=localStorage.getItem('rw_water');return s===null||s===''||!Number.isFinite(Number(s))?null:Number(s)});
 const prevWater=useRef(water);

 function notify(e){if(!['danger','warning','pump'].includes(e.type))return;const id=Math.random();setToasts(t=>[...t.slice(-3),{...e,id}]);setTimeout(()=>setToasts(t=>t.filter(x=>x.id!==id)),9000);
  if(typeof Notification!=='undefined'&&Notification.permission==='granted'&&e.type==='danger')new Notification('RIMBAWASPADA',{body:e.message})}
 function postEvent(type,message){fetch(`${API_URL}/api/events`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({type,message})}).then(r=>{if(!r.ok)throw 0}).catch(()=>{const e={time:new Date().toISOString(),type,message:message+' (lokal, tidak tersimpan)'};setEvents(o=>[e,...o]);notify(e)})}

 const applyTelemetry=(incoming)=>{
  if(!NODE_IDS.includes(incoming?.nodeId))return;
  setNodes(old=>old.map(n=>n.nodeId!==incoming.nodeId?n:{...n,...incoming,
   // Pertahankan nilai lama bila sensor tidak valid
   temperature:incoming.sensorValid===false?n.temperature:incoming.temperature??n.temperature,
   humidity:incoming.sensorValid===false?n.humidity:incoming.humidity??n.humidity,
   hotspot:LEVELS.includes(incoming.hotspot)?incoming.hotspot:n.hotspot,
   fwi:Number.isFinite(incoming.fwi)?incoming.fwi:n.fwi,fwiCategory:incoming.fwiCategory??n.fwiCategory,
   timestamp:incoming.timestamp||new Date().toISOString()}));
 };

 async function sendCmd(nodeId,cmd){
  const ask={fire:`Kirim simulasi api ke ${nodeId}?`,reset:`Reset ${nodeId} ke NORMAL dan matikan semua LED?`}[cmd];
  if(ask&&!window.confirm(ask))return;
  setCmdStatus(s=>({...s,[nodeId]:{cmd,status:'mengirim ...'}}));
  try{
   const r=await fetch(`${API_URL}/api/nodes/${nodeId}/cmd`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({cmd})});
   if(!r.ok){const e=await r.json().catch(()=>({}));setCmdStatus(s=>({...s,[nodeId]:{cmd,status:`ditolak backend${e.error?` (${e.error})`:''}`}}))}
   else setCmdStatus(s=>({...s,[nodeId]:{cmd,status:'terkirim ke gateway, menunggu ACK node'}}));
  }catch{setCmdStatus(s=>({...s,[nodeId]:{cmd,status:'backend tidak dapat dihubungi'}}))}
 }

 useEffect(()=>{const socket=io(import.meta.env.VITE_SOCKET_URL||'http://localhost:4000');
  const at=()=>new Date().toISOString();
  socket.on('disconnect',()=>setSys(s=>({...s,mqtt:null,gateway:null})));
  socket.on('system-status',s=>setSys(o=>({...o,mqtt:{ok:!!s.mqttConnected,at:at()}})));
  socket.on('gateway-status',g=>setSys(o=>({...o,gateway:{ok:g.status==='online',at:at()}})));
  socket.on('telemetry',applyTelemetry);
  socket.on('alert',applyTelemetry);
  socket.on('cmd-ack',a=>setCmdStatus(s=>({...s,[a.nodeId]:{cmd:a.cmd,status:a.status==='delivered'?'diterima node':'gagal, tidak ada ACK'}})));
  socket.on('event',raw=>{const e=toEvent(raw);setEvents(old=>[e,...old].slice(0,300));notify(e)});
  socket.on('fwi-config-all',setFwiConfigs);
  socket.on('fwi-config',c=>setFwiConfigs(o=>({...o,[c.nodeId]:c})));
  const fwiCheck=()=>fetch(`${API_URL}/api/fwi/health`).then(async r=>{const d=await r.json().catch(()=>({}));setSys(o=>({...o,fwi:{ok:r.ok&&d.model_loaded!==false,at:at(),data:d}}))}).catch(()=>setSys(o=>({...o,fwi:{ok:false,at:at()}})));
  fwiCheck();const t1=setInterval(fwiCheck,30000),t2=setInterval(()=>setNow(Date.now()),5000);
  return()=>{socket.disconnect();clearInterval(t1);clearInterval(t2)}},[]);

 // riwayat kejadian dari backend (SQLite); kejadian baru masuk lewat socket 'event'
 useEffect(()=>{setEventsState('loading');fetch(`${API_URL}/api/events?limit=200`).then(r=>r.ok?r.json():Promise.reject()).then(list=>{setEvents(e=>[...e,...list.map(toEvent)]);setEventsState('ok')}).catch(()=>setEventsState('error'))},[eventsTry]);

 useEffect(()=>{if(water===null)localStorage.removeItem('rw_water');else localStorage.setItem('rw_water',water);
  const zone=w=>w<=0?2:w<=WATER_LOW?1:0,prev=prevWater.current;prevWater.current=water;
  // air habis: alat mematikan LED sprinkler walau masih terbakar; air ada lagi: normal
  const empty=w=>w!=null&&w<=0;if(empty(prev)!==empty(water))NODE_IDS.forEach(id=>sendCmd(id,empty(water)?'water_empty':'water_ok'));
  if(prev!=null&&water!=null&&zone(prev)!==zone(water))postEvent(water<=0?'danger':water<=WATER_LOW?'warning':'info',water<=0?'Simulasi: air habis. Tadah hujan kosong, sprinkler tidak bisa menyemprot.':water<=WATER_LOW?`Simulasi: air hampir habis (${water}%).`:`Simulasi: air tersedia kembali (${water}%).`)},[water]);

 const fireNode=nodes.find(n=>ALARM_STATES.includes(n.fireState))||nodes.find(n=>n.fireState==='PEMULIHAN');
 const overall=(()=>{const i=Math.max(-1,...nodes.map(n=>LEVELS.indexOf(n.hotspot)));return i<0?null:LEVELS[i]})();
 return <div className="min-h-screen">
  <header className="sticky top-0 z-30 border-b border-line bg-surface">
   <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-x-6 gap-y-2 px-4 py-2 md:px-6">
    <Wordmark/>
    <nav aria-label="Navigasi utama" className="flex gap-1">{PAGES.map(n=><button key={n} aria-current={page===n?'page':undefined} className="tab" onClick={()=>setPage(n)}>{n}</button>)}</nav>
    <div className="ml-auto"><SystemStatus sys={sys}/></div>
   </div>
  </header>
  <div className="fixed right-4 top-20 z-50 flex w-[min(340px,calc(100vw-2rem))] flex-col gap-2" aria-live="polite">{toasts.map(t=><Toast key={t.id} t={t} onClose={()=>setToasts(x=>x.filter(y=>y.id!==t.id))}/>)}</div>
  <main className="mx-auto max-w-[1600px] p-4 md:p-6">
   <h1 className="sr-only">RIMBAWASPADA, {page}</h1>
   {fireNode?<FireBanner node={fireNode} unknown={unknownOf(fireNode,now)}/>:HIGH.includes(overall)&&<RiskBanner risk={overall}/>}
   {page==='Dasbor'?<Workspace {...{nodes,now,water,setWater,events,eventsState,cmdStatus,notifPerm,setNotifPerm}} configs={fwiConfigs} onCmd={sendCmd} health={sys.fwi?.data} onRetryEvents={()=>setEventsTry(x=>x+1)}/>
    :<SensorLog nodes={nodes} now={now}/>}
   <footer className="mt-8 flex flex-wrap justify-between gap-2 text-xs text-subtle"><span>Tim Hutan Waspada · Sistem Peringatan Dini Kebakaran Hutan Lahan Mineral</span><span>Pembaruan terakhir {fmtTime(nodes.map(n=>n.timestamp).filter(Boolean).sort().pop())}</span></footer>
  </main>
 </div>
}

/* ===== Dasbor 3 kolom: kiri isi sensor, tengah digital twin, kanan hasil FWI/XGBoost + heatmap ===== */
const DHT_FIELDS=[['temperature','Suhu','°C',-40,60,0.1],['humidity','Kelembapan (RH)','%',0,100,0.1]];
const SIM_FIELDS=[['wind_speed','Kecepatan angin','km/jam',0,300,0.1],['rainfall','Curah hujan 24 jam','mm',0,1000,0.1],['ffmc_sebelumnya','FFMC kemarin','',0,101,0.1],['dmc_sebelumnya','DMC kemarin','',0,500,0.1],['dc_sebelumnya','DC kemarin','',0,2000,0.1],['latitude','Latitude','derajat',-90,90,0.0001]];
const SAT_FIELDS=[['ndvi_mean','NDVI','-1 sampai 1',-1,1,0.001],['ndmi_mean','NDMI','-1 sampai 1',-1,1,0.001],['ndmi_dry_pct','Piksel kering','%',0,100,0.1]];
const PARAM_KEYS=['wind_speed','rainfall','ffmc_sebelumnya','dmc_sebelumnya','dc_sebelumnya','latitude','month'];
const MONTHS=['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
// nilai awal standar CFFDRS (FFMC 85, DMC 6, DC 15) bila belum ada hitungan hari sebelumnya
const DEFAULTS={temperature:'',humidity:'',wind_speed:'',rainfall:0,ffmc_sebelumnya:85,dmc_sebelumnya:6,dc_sebelumnya:15,latitude:-7.9216,month:new Date().getMonth()+1,ndvi_mean:'',ndmi_mean:'',ndmi_dry_pct:''};
const numeric=o=>Object.fromEntries(Object.entries(o).map(([k,v])=>[k,Number(v)]));
// konfigurasi lama dengan kode kemarin 0 semua dianggap belum diisi, supaya nilai awal 85/6/15 tidak tertimpa
const fromCfg=cfg=>!cfg||(!+cfg.ffmc_sebelumnya&&!+cfg.dmc_sebelumnya&&!+cfg.dc_sebelumnya)?{}:Object.fromEntries(PARAM_KEYS.filter(k=>cfg[k]!=null).map(k=>[k,cfg[k]]));

function Workspace({nodes,now,water,setWater,events,eventsState,cmdStatus,notifPerm,setNotifPerm,configs,onCmd,health,onRetryEvents}){
 const [target,setTarget]=useState(NODE_IDS[0]);
 const node=nodes.find(n=>n.nodeId===target);
 const [form,setForm]=useState(DEFAULTS),[live,setLive]=useState(true);
 const [result,setResult]=useState(null),[error,setError]=useState(''),[loading,setLoading]=useState(false),[msg,setMsg]=useState('');
 const cfg=configs[target];
 // isi parameter dari konfigurasi tersimpan saat node dipilih / disimpan ulang
 useEffect(()=>{setForm(f=>({...f,...fromCfg(cfg)}));setMsg('')},[target,cfg?.updatedAt]);
 const set=(k,v)=>setForm(p=>({...p,[k]:v}));
 const dht=live?{temperature:node?.temperature??'',humidity:node?.humidity??''}:{temperature:form.temperature,humidity:form.humidity};
 const satFilled=SAT_FIELDS.filter(([k])=>form[k]!=='').length;
 const paramsOk=PARAM_KEYS.every(k=>form[k]!==''&&form[k]!=null);
 // hasil hitungan langsung tampil di digital twin (tanpa menunggu telemetri berikutnya)
 const twinNodes=result?.xgb?nodes.map(n=>n.nodeId===target?{...n,hotspot:result.xgb.label,fwi:result.fwi,fwiCategory:result.category}:n):nodes;

 async function simulate(e){e.preventDefault();setLoading(true);setError('');
  try{if(live&&node?.temperature==null)throw new Error('Belum ada data DHT22 dari node. Matikan "Pakai DHT22 langsung" untuk mengisi manual.');
   if(satFilled>0&&satFilled<3)throw new Error('NDVI, NDMI dan piksel kering harus diisi semua, atau kosongkan semua untuk memakai citra terbaru.');
   const body=Object.fromEntries(Object.entries({...form,...dht}).filter(([,v])=>v!==''));
   const r=await fetch(`${API_URL}/api/fwi/predict`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...numeric(body),nodeId:target})});const d=await r.json();
   if(!r.ok)throw new Error(typeof d.detail==='string'?d.detail:d.error||'Perhitungan gagal');setResult({...d,at:new Date().toISOString(),live});
   // perintah ke alat (fire / reset) dikirim backend sesuai hasil XGBoost ini
  }catch(err){setError(err.message)}finally{setLoading(false)}}
 async function save(){setMsg('');try{const r=await fetch(`${API_URL}/api/fwi/config/${target}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(numeric(Object.fromEntries(PARAM_KEYS.map(k=>[k,form[k]]))))});const d=await r.json();if(!r.ok)throw new Error(d.error||'Gagal menyimpan');setMsg(`Tersimpan. FWI ${target} dihitung otomatis dari setiap telemetri DHT22.`)}catch(e){setMsg(`Gagal menyimpan. ${e.message}.`)}}
 function reset(){setForm({...DEFAULTS,...fromCfg(cfg)});setResult(null);setError('');onCmd(target,'reset')}

 return <div className="grid gap-4 lg:grid-cols-[320px_minmax(0,1fr)] 2xl:grid-cols-[340px_minmax(0,1fr)_400px]">
  {/* KIRI: isi sensor */}
  <form onSubmit={simulate} className="panel order-2 flex flex-col gap-5 self-start p-4 lg:order-1 lg:row-span-2 2xl:row-span-1" aria-labelledby="h-input">
   <div className="flex flex-wrap items-center justify-between gap-2"><h2 id="h-input" className="text-lg font-semibold">Input sensor</h2>
    {NODE_IDS.length>1&&<select aria-label="Node" value={target} onChange={e=>setTarget(e.target.value)} className="input w-auto">{NODE_IDS.map(id=><option key={id}>{id}</option>)}</select>}</div>

   <fieldset className="space-y-3"><legend className="mb-2 flex w-full items-center justify-between text-sm font-semibold">DHT22 · {target}<span className="text-xs font-normal text-muted">{node?.timestamp?fmtAgo(node.timestamp,now):'belum ada data'}</span></legend>
    <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={live} onChange={e=>setLive(e.target.checked)} className="h-4 w-4 accent-[var(--accent)]"/>Pakai DHT22 langsung dari node</label>
    <div className="grid grid-cols-2 gap-3">{DHT_FIELDS.map(([k,label,unit,min,max,step])=><Field key={k} {...{k,label,unit,min,max,step}} required={!live} disabled={live} value={dht[k]} onChange={set}/>)}</div>
    {!live&&<p className="text-xs text-muted">Nilai DHT22 diisi manual (simulasi).</p>}
   </fieldset>

   <fieldset className="space-y-3 rounded-lg border border-dashed border-control p-3"><legend className="px-1 text-sm font-semibold">Sensor simulasi <Chip>Simulasi</Chip></legend>
    <div className="grid grid-cols-2 gap-3">{SIM_FIELDS.map(([k,label,unit,min,max,step])=><Field key={k} {...{k,label,unit,min,max,step}} value={form[k]} onChange={set}/>)}<MonthSelect value={form.month} onChange={set}/></div>
    <WaterControl water={water} setWater={setWater}/>
    <p className="text-xs text-muted">Nilai ini simulasi, bukan hasil pengukuran sensor. FFMC/DMC/DC kemarin diperbarui otomatis tiap hari setelah disimpan.</p>
    {cfg&&Number(cfg.ffmc_sebelumnya)<30&&<p className="rounded-md bg-surface-2 p-2 text-xs" style={{color:COLOR.warn}}>FFMC tersimpan {cfg.ffmc_sebelumnya}: bahan bakar dianggap basah total, FWI mendekati 0. Pakai 85, 6 dan 15 bila belum punya data.</p>}
   </fieldset>

   <details className="rounded-lg border border-line p-3"><summary className="min-h-6 text-sm font-semibold">Citra satelit (opsional)</summary>
    <p className="mt-2 text-xs text-muted">Kosongkan untuk memakai citra Sentinel-2 terbaru.</p>
    <div className="mt-3 grid grid-cols-3 gap-2">{SAT_FIELDS.map(([k,label,unit,min,max,step])=><Field key={k} {...{k,label,unit,min,max,step}} required={false} placeholder="otomatis" value={form[k]} onChange={set}/>)}</div>
   </details>

   <div className="flex flex-col gap-2">
    <button disabled={loading} className="btn btn-primary w-full">{loading?'Menghitung ...':'Hitung FWI dan klasifikasi'}</button>
    <div className="grid grid-cols-2 gap-2"><button type="button" disabled={!paramsOk} onClick={save} className="btn">Simpan parameter</button><button type="button" onClick={reset} className="btn btn-danger">Reset node</button></div>
    <p className="text-xs text-muted">Hasil XGBoost langsung dikirim ke {target}: Tinggi ke atas menyalakan LED merah dan sprinkler, Sedang atau Rendah mematikannya.</p>
    {error&&<p role="alert" className="rounded-md border-l-4 bg-surface-2 p-2 text-sm" style={{borderColor:COLOR.danger}}>{error}</p>}
    {msg&&<p className="text-sm" aria-live="polite">{msg}</p>}
   </div>
  </form>

  {/* TENGAH: digital twin + heatmap */}
  <div className="order-1 flex min-w-0 flex-col gap-4 lg:order-2">
   <section className="panel flex flex-col overflow-hidden" aria-labelledby="h-twin">
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
     <div className="flex flex-wrap items-center gap-2"><h2 id="h-twin" className="text-lg font-semibold">Digital twin</h2>
      {result?.xgb&&<><Chip>Hasil hitungan {fmtTime(result.at)}</Chip><button type="button" className="text-xs font-medium text-accent underline" onClick={()=>setResult(null)}>Kembali ke data langsung</button></>}</div>
     <div className="flex flex-wrap items-center gap-2 text-sm"><span className="text-muted">Status kebakaran</span><FireChip state={node?.fireState} unknown={node?.timestamp&&unknownOf(node,now)}/></div>
    </div>
    <ForestScene nodes={twinNodes} water={water}/>
    <div className="grid gap-3 border-t border-line px-4 py-3 text-sm sm:grid-cols-3">
     <Stat label="Suhu · RH (DHT22)" value={node?.sensorValid===false?'Sensor gagal dibaca':`${fmtTemp(node?.temperature)} · ${fmtPct(node?.humidity)}`}/>
     <Stat label="Sprinkler" value={node?.ledSprinkler?'Menyiram':'Siaga'} color={node?.ledSprinkler?COLOR.info:undefined}/>
     <Stat label="Sinyal LoRa" value={node?.rssi!=null?`${node.rssi} dBm · hop ${node.hop??'-'}`:'-'}/>
    </div>
    <p className="px-4 pb-3 text-xs text-muted" aria-live="polite">{cmdStatus[target]?`Perintah ${cmdStatus[target].cmd}: ${cmdStatus[target].status}. `:''}{node?.arahan}</p>
   </section>
   <section className="panel overflow-hidden" aria-labelledby="h-peta">
    <div className="border-b border-line px-4 py-3"><h2 id="h-peta" className="text-lg font-semibold">Heatmap hotspot</h2><p className="text-xs text-muted">Klasifikasi XGBoost di area uji. Sebelum dihitung, node tampil Rendah. Peta dimuat ulang saat kelas berubah.</p></div>
    {/* versi = kelas risiko saja: telemetri biasa tidak memuat ulang peta */}
    <HeatmapFrame version={nodes.map(n=>`${n.hotspot}:${!!(n.loraConnected&&n.sensorValid)}`).join()}/>
    <MapLegend/>
   </section>
  </div>

  {/* KANAN: hasil FWI + XGBoost + riwayat kejadian */}
  <div className="order-3 flex min-w-0 flex-col gap-4 lg:col-start-2 2xl:col-start-3 2xl:row-start-1">
   <Results result={result} node={node} now={now} health={health} water={water}/>
   <section className="panel p-4" aria-labelledby="h-riwayat">
    <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><h2 id="h-riwayat" className="text-lg font-semibold">Riwayat kejadian</h2><NotifButton perm={notifPerm} setPerm={setNotifPerm}/></div>
    <EventList events={events} state={eventsState} onRetry={onRetryEvents}/>
   </section>
  </div>
 </div>
}

function Results({result,node,now,health,water}){
 // tanpa hitungan manual: tampilkan hasil langsung dari telemetri node
 const sim=!!result;
 const fwi=sim?result.fwi:node?.fwi, cat=sim?result.category:node?.fwiCategory, comps=sim?result.components:node?.fwiComponents;
 const cls=sim?result.xgb?.label:node?.hotspot, conf=sim?result.xgb?.confidence:node?.confidence, proba=sim?result.xgb?.proba:null;
 return <section className={`panel p-4 ${sim&&!result.live?'panel-sim':''}`} aria-labelledby="h-hasil">
  <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h2 id="h-hasil" className="text-lg font-semibold">Hasil FWI dan XGBoost</h2>
   {sim?<Chip>Hitungan {fmtTime(result.at)}{result.live?'':' · simulasi'}</Chip>:<Chip>Langsung dari {node?.nodeId} · {fmtAgo(node?.timestamp,now)}</Chip>}</div>
  {health&&!health.xgb_loaded&&<p className="mb-3 text-xs" style={{color:COLOR.warn}}>Model XGBoost tidak tersedia di layanan FWI.</p>}
  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2 2xl:grid-cols-1">
   <div className="rounded-lg bg-surface-2 p-3">
    <div className="text-xs font-medium text-muted">Fire Weather Index</div>
    <div className="num mt-1 flex flex-wrap items-baseline gap-3"><span className="text-[32px] font-bold leading-10" style={{color:riskOf(cat)?.color}}>{fmtNum(fwi,2)}</span><RiskValue k={cat}/></div>
    {comps&&<div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">{Object.entries(comps).map(([k,v])=><span key={k} className="num">{k.toUpperCase()} <b className="text-ink">{fmtNum(v)}</b></span>)}</div>}
    {!sim&&!Number.isFinite(fwi)&&<p className="mt-1 text-xs text-muted">{node?.fwiError||'Belum dihitung. Simpan parameter di kolom kiri.'}</p>}
   </div>
   <div className="rounded-lg bg-surface-2 p-3">
    <div className="text-xs font-medium text-muted">Klasifikasi hotspot XGBoost</div>
    {!sim&&node&&!node.hotspot&&<p className="mt-1 text-xs text-muted">Belum dihitung. Tekan Simpan parameter atau Hitung FWI dan klasifikasi.</p>}
    {!sim&&node?.xgbAt&&<p className="mt-1 text-xs text-muted">Dihitung {fmtTime(node.xgbAt)}, tidak berubah sampai dihitung lagi.</p>}
    <div className="mt-1 text-2xl font-semibold"><RiskValue k={cls} size={20}/></div>
    <div className="text-xs text-muted">{conf!=null?`keyakinan ${Math.round(conf*100)}%`:'-'}{sim&&result.xgb?`, citra ${result.xgb.satellite_date==='manual'?'diisi manual':result.xgb.satellite_date}`:''}</div>
    {proba&&<div className="mt-2 space-y-1.5">{RISK.map(r=><div key={r.key} className="text-xs"><div className="flex justify-between"><span>{r.label}</span><span className="num">{Math.round((proba[r.key]||0)*100)}%</span></div><div className="mt-0.5 h-1.5 rounded bg-line"><div className="h-1.5 rounded" style={{width:`${(proba[r.key]||0)*100}%`,background:r.color}}/></div></div>)}</div>}
    {sim&&!result.xgb&&<p className="mt-1 text-xs" style={{color:COLOR.warn}}>{result.xgb_error||'XGBoost tidak tersedia'}</p>}
   </div>
  </div>
  {sim&&result.xgb&&<p className="mt-3 text-xs text-muted">{HIGH.includes(cls)?(water!=null&&water<=0?'Alarm dikirim, tetapi air habis: sprinkler tidak bisa menyemprot. Kerahkan petugas.':'Perintah nyala dikirim ke alat (Tinggi atau lebih).'):'Di bawah Tinggi: perintah mati dikirim bila LED atau sprinkler masih menyala.'}</p>}
 </section>}

const FIRE_TITLE={INDIKASI:'Indikasi api di',TERKONFIRMASI:'Kebakaran terkonfirmasi di',PEMADAMAN:'Pemadaman berjalan di',PEMULIHAN:'Pemulihan pascakejadian di'};
function FireBanner({node,unknown}){const c=FIRE[node.fireState];
 return <section role="alert" className="mb-4 rounded-xl border-l-4 bg-surface p-4" style={{borderColor:c,boxShadow:'var(--shadow-alert)'}}>
  <h2 className="flex items-center gap-2 text-lg font-semibold" style={{color:c}}><Flame size={20} aria-hidden="true"/>{FIRE_TITLE[node.fireState]} {node.nodeId}</h2>
  <p className="mt-1 text-sm">{node.arahan}</p>
  {unknown&&<p className="mt-1 text-xs text-muted">Data terakhir. Node tidak melapor, status lapangan tidak diketahui.</p>}
 </section>}
function RiskBanner({risk}){const r=riskOf(risk);
 return <section role="status" className="mb-4 rounded-xl border border-l-4 border-line bg-surface p-4" style={{borderLeftColor:r.color}}>
  <h2 className="flex items-center gap-2 text-base font-semibold" style={{color:r.color}}><AlertTriangle size={18} aria-hidden="true"/>Risiko kebakaran {r.label.toLowerCase()}</h2>
  <p className="mt-1 text-sm">Siagakan perangkat dan tingkatkan patroli. Sprinkler tetap siaga.</p>
 </section>}

function EventList({events,state,onRetry}){
 if(state==='loading'&&events.length===0)return <div role="status"><span className="sr-only">Memuat riwayat kejadian ...</span>{[0,1,2].map(i=><div key={i} className="mb-2 h-10 rounded bg-surface-2"/>)}</div>;
 if(state==='error'&&events.length===0)return <ErrorState msg="Riwayat gagal dimuat. Periksa koneksi backend." onRetry={onRetry}/>;
 if(events.length===0)return <p className="py-6 text-center text-sm text-muted">Belum ada kejadian tercatat.</p>;
 return <ul className="max-h-[520px] divide-y divide-[var(--border)] overflow-auto">{events.slice(0,40).map((e,i)=><li key={i} className="flex items-start gap-3 py-2">
  <span className="mt-0.5 shrink-0">{e.type==='danger'?<Flame size={16} style={{color:COLOR.danger}} aria-label="Bahaya"/>:e.type==='warning'?<AlertTriangle size={16} style={{color:COLOR.warn}} aria-label="Peringatan"/>:e.type==='pump'?<Droplets size={16} style={{color:COLOR.info}} aria-label="Sprinkler"/>:<span className="mt-1.5 block h-2 w-2 rounded-full bg-[var(--border-strong)]" aria-hidden="true"/>}</span>
  <div className="min-w-0 flex-1 text-sm">{e.message}</div><span className="shrink-0 text-xs text-subtle">{fmtTime(e.time)}</span></li>)}</ul>}

/* ===== Komponen kecil ===== */
// logo resmi PENS di public/logo-pens.png; bila file belum ada, tampil penanda [LOGO]
function Wordmark(){const [ok,setOk]=useState(true);
 return <div className="flex items-center gap-2">{ok?<img src="/logo-pens.png" alt="PENS" width="28" height="28" className="h-7 w-7 shrink-0 object-contain" onError={()=>setOk(false)}/>
  :<span className="grid h-7 w-7 shrink-0 place-items-center rounded border border-dashed border-line-strong text-[10px] text-subtle" title="Logo PENS belum ada: simpan di frontend/public/logo-pens.png">LOGO</span>}
  <span className="font-bold">RIMBAWASPADA</span></div>}
const SYS_ROWS=[['mqtt','MQTT','Terhubung','Terputus'],['gateway','Gateway','Terhubung','Terputus'],['fwi','Layanan FWI','Berjalan','Tidak menjawab']];
const sysColor=v=>v==null?COLOR.unknown:v.ok?COLOR.ok:COLOR.danger;
const sysText=(v,ok,bad)=>v==null?'Tidak diketahui':v.ok?ok:bad;
function SystemStatus({sys}){return <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs" aria-label="Status sistem">{SYS_ROWS.map(([k,name,ok,bad])=><li key={k} className="flex items-center gap-1.5" title={sys[k]?`Dicek ${fmtTime(sys[k].at)}`:'Belum ada data'}><i className="h-2 w-2 shrink-0 rounded-full" style={{background:sysColor(sys[k])}} aria-hidden="true"/><span className="text-muted">{name}</span><span>{sysText(sys[k],ok,bad)}</span></li>)}</ul>}
function RiskIcon({k,size=16}){const r=riskOf(k);if(!r)return null;const tri=r.shape.startsWith('triangle');
 return <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" className="shrink-0">{r.shape==='circle'?<circle cx="8" cy="8" r="6.5" fill={r.color}/>:tri?<path d="M8 1 15.5 14.5H.5z" fill={r.color}/>:<path d="M8 .5 15.5 8 8 15.5.5 8z" fill={r.color}/>}
  {r.shape.endsWith('alert')&&<path d={tri?'M8 5.5v4.5M8 12v.5':'M8 4.5v4.5M8 11v.5'} stroke="var(--surface)" strokeWidth="1.8" strokeLinecap="round"/>}</svg>}
function RiskValue({k,size=16}){const r=riskOf(k);return r?<span className="inline-flex items-center gap-2 font-semibold" style={{color:r.color}}><RiskIcon k={k} size={size}/>{r.label}</span>:<span className="text-subtle">-</span>}
function FireChip({state,unknown}){
 if(unknown)return <span className="inline-flex items-center rounded-full border border-dashed border-line-strong px-2.5 py-0.5 text-xs text-subtle">{state?`Tidak diketahui (terakhir ${state})`:'Tidak diketahui'}</span>;
 if(!state)return <span className="text-xs text-subtle">Belum ada data</span>;
 const c=FIRE[state]||COLOR.muted;
 return <span className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold" style={{color:c,background:state==='NORMAL'?'var(--surface-2)':c+'1A'}}>{state!=='NORMAL'&&state!=='PEMULIHAN'&&<Flame size={14} aria-hidden="true"/>}{state}{(state==='PEMADAMAN'||state==='PEMULIHAN')&&<Droplets size={14} style={{color:COLOR.info}} aria-hidden="true"/>}</span>}
/* Peta baru dimuat di belakang peta lama, lalu ditampilkan perlahan setelah siap: tanpa kedip / layar kosong */
const SETTLE_MS=700,FADE_MS=500;
function HeatmapFrame({version}){
 const [frames,setFrames]=useState([{v:version,ready:false}]);
 useEffect(()=>{setFrames(f=>f.some(x=>x.v===version)?f:[...f.filter(x=>x.ready).slice(-1),{v:version,ready:false}])},[version]);
 // tunggu ubin satelit di dalam peta selesai digambar, tampilkan, lalu buang peta lama setelah transisi
 const onReady=v=>setTimeout(()=>{setFrames(f=>f.map(x=>x.v===v?{...x,ready:true}:x));
  setTimeout(()=>setFrames(f=>{const i=f.findIndex(x=>x.v===v);return i<0?f:f.slice(i)}),FADE_MS+100)},SETTLE_MS);
 return <div className="relative h-[380px] w-full bg-surface-2">{frames.map(fr=><iframe key={fr.v} src={`${API_URL}/api/heatmap?v=${encodeURIComponent(fr.v)}`}
  onLoad={()=>!fr.ready&&onReady(fr.v)} title="Heatmap klasifikasi hotspot" width="100%" height="380" aria-hidden={!fr.ready} tabIndex={fr.ready?undefined:-1}
  className="absolute inset-0 h-full w-full border-0 transition-opacity ease-out" style={{opacity:fr.ready?1:0,transitionDuration:`${FADE_MS}ms`}}/>)}
  {!frames.some(f=>f.ready)&&<p role="status" className="absolute inset-0 grid place-items-center text-sm text-muted">Memuat peta ...</p>}
 </div>}
const MEANING={RENDAH:'aman',SEDANG:'waspada',TINGGI:'siaga, alarm LED','SANGAT TINGGI':'awas, alarm LED'};
function MapLegend(){return <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-line px-4 py-3 text-xs" aria-label="Legenda heatmap">
 {RISK.map(r=><span key={r.key} className="flex items-center gap-1.5"><RiskValue k={r.key} size={14}/><span className="text-muted">{MEANING[r.key]}</span></span>)}
 <span className="flex items-center gap-1.5"><i className="h-3 w-4 border-2 border-[red]" aria-hidden="true"/><span className="text-muted">Area pengujian (ROI GEE)</span></span></div>}
const Chip=({children})=><span className="rounded-full bg-surface-2 px-2 py-0.5 text-xs font-normal text-muted">{children}</span>;
const Stat=({label,value,color})=><div><div className="text-xs text-muted">{label}</div><div className="num font-semibold" style={{color}}>{value}</div></div>;
function Toast({t,onClose}){const c={danger:COLOR.danger,pump:COLOR.info}[t.type]||COLOR.warn;
 return <div className="rounded-xl border border-l-4 border-line bg-surface p-3 text-sm" style={{borderLeftColor:c,boxShadow:'var(--shadow-alert)'}}>
  <div className="flex items-start justify-between gap-2"><b style={{color:c}}>{t.type==='danger'?'Bahaya':t.type==='pump'?'Pemadaman':'Peringatan'}</b><button onClick={onClose} className="-m-2 grid h-9 w-9 shrink-0 place-items-center rounded text-muted hover:text-ink" aria-label="Tutup notifikasi"><X size={16} aria-hidden="true"/></button></div>
  <p className="mt-1">{t.message}</p></div>}
function NotifButton({perm,setPerm}){if(perm==='unsupported')return null;
 return <button onClick={()=>Notification.requestPermission().then(setPerm)} disabled={perm!=='default'} className="btn">{perm==='granted'?'Notifikasi browser aktif':perm==='denied'?'Notifikasi browser diblokir':'Aktifkan notifikasi browser'}</button>}
function ErrorState({msg,onRetry}){return <div className="flex flex-wrap items-center gap-3 py-4 text-sm"><RefreshCw size={16} aria-hidden="true" style={{color:COLOR.danger}}/><span>{msg}</span><button className="btn" onClick={onRetry}>Coba lagi</button></div>}
function WaterControl({water,setWater}){const id=useId();
 return <div><label htmlFor={id} className="mb-1 flex items-center gap-2 text-sm font-medium"><Droplets size={16} aria-hidden="true" style={{color:COLOR.info}}/>Air tadah hujan</label>
  <div className="flex items-center gap-3"><input id={id} type="range" min="0" max="100" step="1" value={water??100} onChange={e=>setWater(Number(e.target.value))} className="h-11 w-full accent-[var(--info)]"/><output htmlFor={id} className="num w-12 text-right font-semibold">{water==null?'-':`${water}%`}</output></div>
  <p className="text-xs text-muted">{water==null?'Belum diatur: alat belum punya sensor level air.':water<=0?'Air habis: sprinkler tidak bisa menyemprot.':water<=WATER_LOW?'Air hampir habis.':'Air tersedia.'}{water!=null&&<> <button type="button" className="underline" onClick={()=>setWater(null)}>Hapus</button></>}</p>
 </div>}
function Field({k,label,unit,min,max,step,value,onChange,required=true,placeholder,disabled}){const id=useId();
 return <div><label htmlFor={id} className="mb-1 block text-xs font-medium text-muted">{label}{unit?` (${unit})`:''}</label><input id={id} required={required} disabled={disabled} type="number" min={min} max={max} step={step} placeholder={placeholder} value={value??''} onChange={e=>onChange(k,e.target.value)} className="input num"/></div>}
function MonthSelect({value,onChange}){const id=useId();
 return <div><label htmlFor={id} className="mb-1 block text-xs font-medium text-muted">Bulan</label><select id={id} value={value} onChange={e=>onChange('month',Number(e.target.value))} className="input">{MONTHS.map((m,i)=><option key={i+1} value={i+1}>{m}</option>)}</select></div>}

/* ===== Log sensor: setiap paket telemetri dari telemetry.db backend ===== */
function SensorLog({nodes,now}){
 const [id,setId]=useState(NODE_IDS[0]),[rows,setRows]=useState(null),[err,setErr]=useState(false),[tries,setTries]=useState(0);
 const ts=nodes.find(n=>n.nodeId===id)?.timestamp,sel=useId();
 useEffect(()=>{fetch(`${API_URL}/api/telemetry/${id}?limit=200`).then(r=>r.ok?r.json():Promise.reject()).then(d=>{setRows(d);setErr(false)}).catch(()=>setErr(true))},[id,ts,tries]);
 const v=(r,x,f)=>r.sensor_valid?f(x):'-';
 return <section className="panel p-4 md:p-5" aria-labelledby="h-log">
  <div className="mb-4 flex flex-wrap items-end justify-between gap-3"><div><h2 id="h-log" className="text-lg font-semibold">Log sensor DHT22</h2><p className="text-sm text-muted">Paket telemetri yang diterima backend (200 terakhir, terbaru di atas). Diperbarui otomatis.</p></div>
   <div className="flex flex-wrap items-center gap-2"><label htmlFor={sel} className="text-sm text-muted">Node</label><select id={sel} value={id} onChange={e=>{setId(e.target.value);setRows(null)}} className="input w-auto">{NODE_IDS.map(x=><option key={x}>{x}</option>)}</select><a href={`${API_URL}/api/telemetry/${id}?format=csv&limit=5000`} className="btn">Unduh CSV</a></div></div>
  {err&&!rows?<ErrorState msg="Log gagal dimuat. Periksa koneksi backend." onRetry={()=>setTries(t=>t+1)}/>
   :rows===null?<div role="status"><span className="sr-only">Memuat log DHT22 ...</span>{[0,1,2,3,4].map(i=><div key={i} className="mb-1 h-9 rounded bg-surface-2"/>)}</div>
   :rows.length===0?<p className="py-8 text-center text-sm text-muted">Belum ada data dari gateway.</p>
   :<>{err&&<p className="mb-2 text-sm" style={{color:COLOR.warn}}>Pembaruan terakhir gagal. Menampilkan data sebelumnya.</p>}
    <div className="max-h-[680px] overflow-auto rounded-lg border border-line"><table className="num w-full min-w-[760px] text-left text-sm"><thead className="sticky top-0 bg-surface-2 text-xs text-muted"><tr>{['Waktu','Node','Suhu','RH','Status sensor','RSSI','SNR','Hop','FWI','Klasifikasi'].map(h=><th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr></thead>
    <tbody>{rows.map((r,i)=><tr key={i} className="border-t border-line hover:bg-surface-2"><td className="whitespace-nowrap px-3 py-2" style={{color:i===0&&isStale(r.received_at,now)?COLOR.warn:undefined}}>{fmtDateTime(r.received_at)}</td><td className="px-3">{r.node_id||id}</td><td className="px-3 font-semibold">{v(r,r.temperature,fmtTemp)}</td><td className="px-3 font-semibold">{v(r,r.humidity,fmtPct)}</td><td className="px-3" style={{color:r.sensor_valid?undefined:COLOR.warn}}>{r.sensor_valid?'Valid':'Gagal dibaca'}</td><td className="px-3">{r.rssi!=null?`${r.rssi} dBm`:'-'}</td><td className="px-3">{r.snr!=null?`${fmtNum(r.snr)} dB`:'-'}</td><td className="px-3">{r.hop??'-'}</td><td className="px-3" title={r.fwi_error||''}>{r.fwi!=null?fmtNum(r.fwi,2):'-'}</td><td className="whitespace-nowrap px-3"><RiskValue k={r.hotspot} size={12}/>{r.hotspot_source&&<span className="text-muted"> · {r.hotspot_source}</span>}</td></tr>)}</tbody></table></div></>}
 </section>}

export default App;
