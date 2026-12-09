import React,{useEffect,useRef,useState} from 'react';
import {motion} from 'framer-motion';
import {AreaChart,Area,LineChart,Line,XAxis,YAxis,Tooltip,ResponsiveContainer,CartesianGrid,Legend} from 'recharts';
import {Activity,AlertTriangle,Flame,Radio,Droplets,LayoutDashboard,TreePine,Settings,History,ShieldCheck,Power,Satellite,Calculator} from 'lucide-react';
import {io} from 'socket.io-client';
import ForestScene from './components/ForestScene';
import FwiDiagram,{FwiFeatureStrip,FWI_KEYS} from './components/FwiDiagram';
import FwiMap from './components/FwiMap';

const levels=['RENDAH','SEDANG','TINGGI','SANGAT TINGGI'];
const colors={'RENDAH':'#48d597','SEDANG':'#e7c64b','TINGGI':'#f39b45','SANGAT TINGGI':'#ff4e4e'};
const fireColors={NORMAL:'#48d597',INDIKASI:'#e7c64b',TERKONFIRMASI:'#f39b45',PEMADAMAN:'#ff4e4e',PEMULIHAN:'#4fc3f7'};
const NO_DATA='#6b7d73';
const rc=h=>colors[h]||NO_DATA, fc=s=>fireColors[s]||NO_DATA;
const API_URL=import.meta.env.VITE_API_URL||'http://localhost:4000';
// Hanya node fisik yang ditampilkan: tidak ada node virtual / data sintetis
const NODE_IDS=(import.meta.env.VITE_PHYSICAL_NODES||'NODE-02').split(',').map(s=>s.trim()).filter(Boolean);
const LINE_COLORS=[['#f39b45','#57b8dc'],['#e7c64b','#8a9df1'],['#ff7b9c','#6be6a2']];

// Belum ada data sampai telemetri pertama dari gateway diterima
const emptyNode=id=>({
 nodeId:id,temperature:null,humidity:null,hotspot:null,sensorValid:null,
 fireState:null,ledFire:false,ledSprinkler:false,
 rssi:null,snr:null,hop:null,via:null,
 loraConnected:false,stale:false,arahan:'Menunggu telemetri pertama dari gateway.',
 fwi:null,fwiCategory:null,fwiError:null,timestamp:null
});
const fmt=t=>t?new Date(t).toLocaleTimeString('id-ID',{hour:'2-digit',minute:'2-digit',second:'2-digit'}):'—';
function risk(nodes){const i=Math.max(-1,...nodes.map(n=>levels.indexOf(n.hotspot)));return i<0?null:levels[i];}

function App(){
 const [nodes,setNodes]=useState(()=>NODE_IDS.map(emptyNode)),[selected,setSelected]=useState(null),[events,setEvents]=useState([{time:new Date().toISOString(),type:'info',message:'Dashboard dibuka. Menunggu data dari backend.'}]),[history,setHistory]=useState([]),[page,setPage]=useState('Dashboard'),[gateway,setGateway]=useState(false),[socketStatus,setSocketStatus]=useState(false),[mqttStatus,setMqttStatus]=useState(false),[cmdStatus,setCmdStatus]=useState({}),[fwiConfigs,setFwiConfigs]=useState({}),[siteConfigs,setSiteConfigs]=useState({}),[placingMap,setPlacingMap]=useState(null),[sprinklerNotices,setSprinklerNotices]=useState({});
 const overall=risk(nodes);
 // Pompa mengikuti status perangkat (ledSprinkler); risiko tinggi hanya SIAGA
 const pump=nodes.some(n=>n.ledSprinkler);
 const siaga=['TINGGI','SANGAT TINGGI'].includes(overall);
 const fireNow=nodes.find(n=>['INDIKASI','TERKONFIRMASI','PEMADAMAN'].includes(n.fireState))||nodes.find(n=>n.fireState==='PEMULIHAN');
 const addEvent=(type,message)=>setEvents(e=>[{time:new Date().toISOString(),type,message},...e].slice(0,40));

 const applyTelemetry=(incoming)=>{
  if(!NODE_IDS.includes(incoming?.nodeId))return;
  setSprinklerNotices(old=>{
   const previous=old[incoming.nodeId];
   if(incoming.ledSprinkler===true)return {...old,[incoming.nodeId]:'MENYALA'};
   if(incoming.ledSprinkler===false&&previous==='MENYALA')return {...old,[incoming.nodeId]:'PADAM'};
   return old;
  });
  setNodes(old=>old.map(n=>n.nodeId!==incoming.nodeId?n:{
   ...n,...incoming,
   // Pertahankan nilai lama bila sensor tidak valid
   temperature:incoming.sensorValid===false?n.temperature:incoming.temperature??n.temperature,
   humidity:incoming.sensorValid===false?n.humidity:incoming.humidity??n.humidity,
   hotspot:levels.includes(incoming.hotspot)?incoming.hotspot:n.hotspot,
   fwi:Number.isFinite(incoming.fwi)?incoming.fwi:n.fwi,
   fwiCategory:incoming.fwiCategory??n.fwiCategory,
   timestamp:incoming.timestamp||new Date().toISOString()
  }));
  if(incoming.loraConnected!==false&&incoming.sensorValid&&Number.isFinite(incoming.temperature)){
   const id=incoming.nodeId;
   setHistory(h=>[...h.slice(-59),{time:fmt(incoming.timestamp||new Date()),[`t_${id}`]:incoming.temperature,[`h_${id}`]:incoming.humidity}]);
  }
 };

 async function sendCmd(nodeId,cmd){
  if(cmd!=='clear'&&!window.confirm(`Kirim perintah ${cmd.toUpperCase()} ke ${nodeId}?`))return;
  setCmdStatus(s=>({...s,[nodeId]:{cmd,status:'mengirim...'}}));
  try{
   const r=await fetch(`${API_URL}/api/nodes/${nodeId}/cmd`,{method:'POST',headers:{'Content-Type':'application/json','x-api-key':import.meta.env.VITE_API_KEY||''},body:JSON.stringify({cmd})});
   if(!r.ok){const e=await r.json().catch(()=>({}));setCmdStatus(s=>({...s,[nodeId]:{cmd,status:`ditolak backend${e.error?` (${e.error})`:''}`}}))}
   else setCmdStatus(s=>({...s,[nodeId]:{cmd,status:'terkirim ke gateway, menunggu ACK node...'}}));
  }catch{setCmdStatus(s=>({...s,[nodeId]:{cmd,status:'backend tidak dapat dihubungi'}}))}
 }

 useEffect(()=>{const socket=io(import.meta.env.VITE_SOCKET_URL||'http://localhost:4000');
  socket.on('connect',()=>setSocketStatus(true));
  socket.on('disconnect',()=>{setSocketStatus(false);setMqttStatus(false)});
  socket.on('system-status',s=>setMqttStatus(!!s.mqttConnected));
  socket.on('telemetry',applyTelemetry);
  socket.on('alert',(a)=>{applyTelemetry(a);addEvent(a.fireState==='NORMAL'?'info':'danger',`[${a.nodeId}] ${a.fireState} — ${a.arahan}`)});
  socket.on('cmd-ack',(a)=>{setCmdStatus(s=>({...s,[a.nodeId]:{cmd:a.cmd,status:a.status==='delivered'?'diterima node ✓':'GAGAL (tidak ada ACK)'}}));addEvent(a.status==='delivered'?'info':'warning',`Perintah ${a.cmd} ke ${a.nodeId}: ${a.status}`)});
  socket.on('gateway-status',(g)=>{setGateway(g.status==='online');addEvent(g.status==='online'?'info':'warning',`Gateway ${g.id||''} ${g.status}`)});
  socket.on('fwi-config-all',setFwiConfigs);
  socket.on('fwi-config',(c)=>setFwiConfigs(o=>({...o,[c.nodeId]:c})));
  socket.on('site-config-all',setSiteConfigs);
  socket.on('site-config',(c)=>setSiteConfigs(o=>({...o,[c.nodeId]:c})));
  return()=>socket.disconnect()},[]);

 useEffect(()=>{const prev=window.__fgPump; if(prev!==undefined&&prev!==pump)addEvent('pump',`Pompa ${pump?'MENYALA — sprinkler aktif dari perangkat':'MATI'}`);window.__fgPump=pump},[pump]);
 useEffect(()=>{const prev=window.__fgRisk;if(prev&&overall&&prev!==overall)addEvent(overall==='SANGAT TINGGI'?'danger':overall==='TINGGI'?'warning':'info',`Risiko keseluruhan berubah menjadi ${overall}${siaga?' — SIAGA, pompa standby':''}`);window.__fgRisk=overall},[overall]);

 const active=nodes.filter(n=>n.loraConnected).length,warning=nodes.filter(n=>levels.indexOf(n.hotspot)>=1).length;
 const selectedNode=nodes.find(n=>n.nodeId===selected);
 const statusOk=socketStatus&&mqttStatus;
 const lastUpdate=nodes.map(n=>n.timestamp).filter(Boolean).sort().pop();
 const mapMarkers=nodes.map(n=>{const site=siteConfigs[n.nodeId]||{};return {
  nodeId:n.nodeId,x:site.map_x,y:site.map_y,risk:n.xgbRisk||n.hotspot||null,
  fwi:n.fwi,ndmi:n.ndmi,ndvi:n.ndvi,selected:false,
  ledSprinkler:!!n.ledSprinkler,sprinklerNotice:sprinklerNotices[n.nodeId],fireState:n.fireState
 };});
 async function saveMapPosition(id,x,y){
  try{
   const r=await fetch(`${API_URL}/api/site/${id}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({map_x:x,map_y:y})});
   const d=await r.json();if(!r.ok)throw new Error(d.error||'Gagal menyimpan posisi');
   setSiteConfigs(o=>({...o,[id]:d}));addEvent('info',`Posisi ${id} diperbarui pada peta.`);
  }catch(e){addEvent('warning',`Gagal menyimpan posisi peta ${id}: ${e.message}`);}
  setPlacingMap(null);
 }

 return <div className="min-h-screen md:flex">
  <aside className="hidden w-[220px] shrink-0 border-r border-white/5 bg-[#081711] p-4 md:flex md:flex-col"><div className="mb-9 flex items-center gap-3 px-2"><div className="rounded-xl bg-emerald-500/15 p-2 text-emerald-300"><TreePine size={23}/></div><div><div className="text-sm font-black tracking-wider">FOREST GUARD</div><div className="smallcaps">Early fire detection</div></div></div><div className="smallcaps mb-3 px-3">Workspace</div>{[[LayoutDashboard,'Dashboard'],[Satellite,'Node monitoring'],[Calculator,'Simulasi FWI'],[Activity,'Analitik'],[History,'Riwayat kejadian'],[Settings,'Pengaturan']].map(([I,n])=><button key={n} className={`navitem ${page===n?'active':''}`} onClick={()=>setPage(n)}><I size={16}/>{n}</button>)}<div className="mt-auto rounded-xl border border-emerald-900/60 bg-emerald-950/40 p-3"><div className="flex items-center gap-2 text-xs text-emerald-200"><ShieldCheck size={15}/> System protected</div><p className="mt-2 text-[10px] leading-4 text-emerald-100/50">Sprinkler adalah mitigasi awal, bukan pengganti petugas pemadam.</p></div></aside>
  <main className="min-w-0 flex-1 p-4 md:p-7">
   <header className="mb-6 flex flex-wrap items-center justify-between gap-4"><div><div className="smallcaps mb-1">Forest surveillance / Indonesia</div><h1 className="text-2xl font-bold tracking-tight">Monitoring Dashboard</h1><p className="mt-1 text-xs muted">Sistem deteksi dini kebakaran hutan berbasis LoRa Gateway</p></div><div className="flex flex-wrap items-center gap-2"><span className="flex items-center gap-2 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs"><span className={`h-2 w-2 rounded-full ${statusOk?'bg-emerald-400':'bg-red-400'}`}/>{!socketStatus?'MENUNGGU BACKEND':mqttStatus?'MQTT TERHUBUNG':'BACKEND OK · MQTT TERPUTUS'}</span><span className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-bold text-emerald-200">REAL-TIME</span></div></header>
   {page==='Dashboard'||page==='Node monitoring'?<>
    {fireNow&&<section className="mb-5 rounded-xl border p-4" style={{borderColor:fc(fireNow.fireState),background:fc(fireNow.fireState)+'18'}}>
     <div className="smallcaps">{fireNow.fireState==='PEMULIHAN'?'PASCAKEJADIAN':'ALARM KEBAKARAN'} · {fireNow.nodeId}{fireNow.stale?' · DATA TERAKHIR (node offline)':''}</div>
     <div className="text-xl font-black" style={{color:fc(fireNow.fireState)}}>{fireNow.fireState}</div>
     <p className="mt-1 text-sm">{fireNow.arahan}</p>
    </section>}
    {!fireNow&&siaga&&<section className="mb-5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4">
     <div className="smallcaps">PERINGATAN RISIKO (bukan alarm api)</div>
     <p className="mt-1 text-sm">Risiko {overall}: siagakan perangkat dan tingkatkan patroli. Pompa tetap standby.</p>
    </section>}
    <section className="mb-5 grid grid-cols-2 gap-3 xl:grid-cols-4">
     <Metric icon={Flame} label="Risiko keseluruhan" value={overall||'—'} color={rc(overall)} sub={overall?'Prediksi kerawanan, bukan bukti api':'Belum ada data sensor'}/>
     <Metric icon={Radio} label="Node sensor aktif" value={`${active} / ${nodes.length}`} color="#55d99a" sub="Koneksi LoRa"/>
     <Metric icon={AlertTriangle} label="Node peringatan" value={warning} color="#f1bd54" sub="Risiko sedang hingga sangat tinggi"/>
     <Metric icon={Power} label="Status pompa air" value={pump?'ON':siaga?'SIAGA':'OFF'} color={pump?'#54d99a':siaga?'#f1bd54':'#91a99a'} sub={pump?'Aktif — kebakaran terkonfirmasi':siaga?'SIAGA — risiko tinggi, pompa standby':'Standby'}/>
    </section>
    <section className="panel mb-5 overflow-hidden"><div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/5 px-5 py-4"><div><div className="font-semibold">Live 3D Forest Digital Twin</div><div className="mt-1 text-[11px] muted">Bola = risiko (FWI) · cincin = status kebakaran · klik node untuk detail</div></div><div className="flex gap-3 text-[10px]">{levels.map(l=><span key={l} className="flex items-center gap-1"><i className="h-2 w-2 rounded-full" style={{background:colors[l]}}/>{l}</span>)}</div></div><ForestScene nodes={nodes} onSelect={setSelected}/><div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-[10px] muted"><span>{NODE_IDS.map(id=>`● ${id} `).join(' ')}&nbsp; ◆ LORA GATEWAY &nbsp; <span style={{color:pump?'#4fc3f7':undefined}}>💧 POMPA {pump?`ON — SPRINKLER ${nodes.filter(n=>n.ledSprinkler).map(n=>n.nodeId).join(', ')}`:'OFF'}</span></span><span>Three.js · Interactive 3D environment</span></div></section>
    {page==='Dashboard'&&<section className="mb-5 grid items-stretch gap-4 xl:grid-cols-2">
     <div className="panel min-w-0 p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2"><div><div className="font-semibold">Hasil FWI & XGBoost</div><p className="mt-1 text-[11px] muted">Ringkasan hasil perhitungan terbaru dari setiap node.</p></div><span className="pill bg-emerald-500/10 text-emerald-300">LIVE</span></div>
      <div className="space-y-3">{nodes.map(n=>{
       const fwiValue=Number.isFinite(n.fwi)?n.fwi.toFixed(2):'—';
       const fwiLabel=n.fwiCategory||'Menunggu data';
       const xgbLabel=n.xgbRisk||'Menunggu hasil XGBoost';
       const xgbColor=colors[n.xgbRisk]||NO_DATA;
       const probabilities=n.xgbProba&&typeof n.xgbProba==='object'?Object.entries(n.xgbProba).map(([k,v])=>`${k}: ${typeof v==='number'?(v*100).toFixed(1)+'%':v}`).join(' · '):'';
       return <div key={n.nodeId} className="rounded-xl border border-white/10 bg-black/20 p-4">
        <div className="mb-3 flex items-center justify-between"><b className="text-sm">{n.nodeId}</b><span className="text-[10px] muted">{n.fwiUpdatedAt?`Update ${fmt(n.fwiUpdatedAt)}`:'Belum ada pembaruan'}</span></div>
        <div className="grid grid-cols-2 gap-3">
         <div className="rounded-lg bg-white/[0.03] p-3"><div className="text-[10px] muted">Fire Weather Index</div><div className="mt-1 text-2xl font-black text-amber-200">{fwiValue}</div><div className="text-[10px] muted">{fwiLabel}</div></div>
         <div className="rounded-lg bg-white/[0.03] p-3"><div className="text-[10px] muted">Prediksi XGBoost</div><div className="mt-1 text-lg font-black" style={{color:xgbColor}}>{xgbLabel}</div><div className="text-[10px] muted">{n.xgbError|| (n.xgbRisk?'Klasifikasi risiko ML':'Menunggu NDVI/NDMI dan komponen FWI')}</div></div>
        </div>
        {probabilities&&<p className="mt-2 text-[10px] muted">Probabilitas: {probabilities}</p>}
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[10px] muted"><span>NDVI: {Number.isFinite(n.ndvi)?n.ndvi.toFixed(3):'—'}</span><span>NDMI: {Number.isFinite(n.ndmi)?n.ndmi.toFixed(3):'—'}</span><span>Suhu: {Number.isFinite(n.temperature)?`${n.temperature} °C`:'—'}</span><span>RH: {Number.isFinite(n.humidity)?`${n.humidity}%`:'—'}</span></div>
       </div>;
      })}</div>
      <p className="mt-3 text-[10px] muted">Untuk mengatur parameter cuaca atau melihat diagram komponen FWI, buka menu Simulasi FWI.</p>
     </div>
     <div className="panel min-w-0 p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
       <div><div className="font-semibold">Peta Hotspot Risiko</div><p className="mt-1 text-[11px] muted">Lokasi node, tingkat risiko, dan status sprinkler real-time.</p></div>
       <div className="flex flex-wrap items-center gap-2">
        <select value={placingMap||''} onChange={e=>setPlacingMap(e.target.value||null)} className="max-w-full rounded-lg border border-white/10 bg-[#10251b] px-2 py-2 text-xs text-white"><option value="">Atur lokasi node</option>{nodes.map(n=><option key={n.nodeId} value={n.nodeId}>{n.nodeId}</option>)}</select>
        {placingMap&&<button onClick={()=>setPlacingMap(null)} className="rounded-lg border border-white/15 px-3 py-2 text-xs">Batal</button>}
       </div>
      </div>
      <FwiMap compact markers={mapMarkers} colors={colors} hasResult={mapMarkers.some(m=>!!m.risk)} placingId={placingMap} onPlace={saveMapPosition}/>
     </div>
    </section>}
    <section className="mb-5 grid gap-4 lg:grid-cols-2">{nodes.map(n=><NodeCard key={n.nodeId} node={n} onClick={()=>setSelected(n.nodeId)}/>)}</section>
    <section className="mb-5 grid gap-4 lg:grid-cols-2">{nodes.map(n=><FireCmdPanel key={n.nodeId} node={n} status={cmdStatus[n.nodeId]} onCmd={sendCmd}/>)}</section>
    <section className="mb-5 grid gap-4 xl:grid-cols-[1.5fr_1fr]"><div className="panel p-5"><div className="mb-4 flex items-center justify-between"><div><div className="font-semibold">Tren kondisi lingkungan</div><div className="text-[11px] muted">Telemetri DHT22 · 60 paket terakhir sesi ini</div></div><span className="pill bg-emerald-500/10 text-emerald-300">LIVE</span></div>{history.length===0?<div className="grid h-[400px] place-items-center text-sm muted">Belum ada telemetri yang diterima.</div>:<><div className="h-[230px]"><ResponsiveContainer width="100%" height="100%"><LineChart data={history}><CartesianGrid stroke="#294438" strokeDasharray="3 3"/><XAxis dataKey="time" tick={{fill:'#8ba494',fontSize:10}}/><YAxis tick={{fill:'#8ba494',fontSize:10}}/><Tooltip contentStyle={{background:'#10251b',border:'1px solid #345441',borderRadius:8}}/><Legend/>{NODE_IDS.map((id,i)=><Line key={id} type="monotone" dataKey={`t_${id}`} name={`Suhu ${id} (°C)`} stroke={LINE_COLORS[i%3][0]} dot={false} connectNulls/>)}</LineChart></ResponsiveContainer></div><div className="mt-3 h-[170px]"><ResponsiveContainer width="100%" height="100%"><AreaChart data={history}><CartesianGrid stroke="#294438" strokeDasharray="3 3"/><XAxis dataKey="time" tick={{fill:'#8ba494',fontSize:10}}/><YAxis domain={[0,100]} tick={{fill:'#8ba494',fontSize:10}}/><Tooltip contentStyle={{background:'#10251b',border:'1px solid #345441',borderRadius:8}}/><Legend/>{NODE_IDS.map((id,i)=><Area key={id} type="monotone" dataKey={`h_${id}`} name={`Kelembapan ${id} (%)`} stroke={LINE_COLORS[i%3][1]} fill={LINE_COLORS[i%3][1]} fillOpacity={.12} connectNulls/>)}</AreaChart></ResponsiveContainer></div></>}</div>
     <div className="flex flex-col gap-4"><div className="panel p-5"><div className="mb-4 flex items-center justify-between"><div className="font-semibold">Komunikasi sistem</div><Satellite size={18} className="text-emerald-300"/></div>{nodes.map(n=><FlowRow key={n.nodeId} label={n.nodeId} state={n.loraConnected}/>)}<FlowRow label="LoRa Gateway" state={gateway}/><FlowRow label="MQTT Broker" state={mqttStatus}/><FlowRow label="Backend" state={socketStatus}/><div className="mt-4 rounded-lg bg-black/20 p-3 text-center text-[10px] font-semibold tracking-widest text-emerald-200">NODE ⇄ LORA ⇄ GATEWAY ⇄ MQTT ⇄ BACKEND ⇄ WEB</div></div>
      <div className="panel p-5"><div className="mb-3 flex items-center justify-between"><div className="font-semibold">Status pompa air</div><Droplets className={pump?'animate-pulse text-sky-300':'text-slate-500'}/></div><div className="flex items-center justify-between"><div><div className="text-3xl font-black" style={{color:pump?'#55c8ed':siaga?'#f1bd54':'#91a99a'}}>{pump?'PUMP ON':siaga?'SIAGA':'PUMP OFF'}</div><div className="mt-1 text-[11px] muted">{pump?'Mengikuti sprinkler perangkat (PB11)':siaga?'Risiko tinggi — pompa standby, belum ada api terkonfirmasi':'Standby'}</div></div><div className={`grid h-14 w-14 place-items-center rounded-full ${pump?'bg-sky-400/15 text-sky-300':'bg-white/5 text-slate-500'}`}><Droplets size={27}/></div></div>{pump&&<div className="mt-4 h-1.5 overflow-hidden rounded-full bg-sky-950"><div className="h-full w-full animate-pulse rounded-full bg-sky-400"/></div>}<p className="mt-4 border-t border-white/5 pt-3 text-[10px] muted">Pompa tidak dapat dinyalakan manual dari web. Pompa hanya aktif saat node melaporkan kebakaran terkonfirmasi (PEMADAMAN/PEMULIHAN).</p></div></div></section>
    <section className="panel p-5"><div className="mb-4 flex items-center justify-between"><div><div className="font-semibold">Notifikasi & riwayat kejadian</div><div className="text-[11px] muted">Aktivitas sistem terbaru</div></div><History size={17} className="muted"/></div><div className="space-y-2">{events.slice(0,6).map((e,i)=><EventRow key={i} e={e}/>)}</div></section>
   </>:page==='Simulasi FWI'?<FwiPanel nodes={nodes} configs={fwiConfigs} sites={siteConfigs}/>:page==='Analitik'?<section className="panel p-6"><h2 className="mb-4 text-lg font-bold">Analitik sensor</h2><p className="muted text-sm">Grafik suhu dan kelembapan pada Dashboard berasal dari telemetri DHT22 node fisik dan disimpan sementara di memori browser selama sesi berjalan. FWI dihitung backend dari suhu/RH DHT22 ditambah parameter cuaca yang diisi operator di menu Simulasi FWI.</p></section>:page==='Riwayat kejadian'?<section className="panel p-5"><h2 className="mb-4 font-bold">Semua kejadian</h2>{events.map((e,i)=><div key={i} className="border-b border-white/5 py-3 text-sm"><div>{e.message}</div><div className="mt-1 text-xs muted">{new Date(e.time).toLocaleString('id-ID')}</div></div>)}</section>:<section className="panel p-5"><h2 className="font-bold">Pengaturan koneksi</h2><p className="mt-2 text-sm muted">Browser terhubung ke backend melalui Socket.IO (<code>VITE_SOCKET_URL</code>) dan REST (<code>VITE_API_URL</code>). Browser tidak terhubung langsung ke broker MQTT. Restart Vite setelah mengubah frontend/.env.</p><p className="mt-3 text-xs">Node fisik: <code>{NODE_IDS.join(', ')}</code></p><ul className="mt-3 space-y-1 text-xs"><li><code>forest/nodes/+/telemetry</code> — telemetri ±15 s</li><li><code>forest/nodes/+/alert</code> — perubahan status kebakaran</li><li><code>forest/nodes/+/cmd</code> — perintah dari backend</li><li><code>forest/nodes/+/cmd/ack</code> — hasil perintah</li><li><code>forest/gateway/+/status</code> — status gateway</li></ul></section>}
   <footer className="mt-6 flex flex-wrap justify-between gap-2 text-[10px] muted"><span>FOREST GUARD · IoT EARLY FIRE DETECTION SYSTEM</span><span>Data real-time · Last update {fmt(lastUpdate)}</span></footer>
  </main>
  {selectedNode&&<div className="fixed inset-0 z-50 flex justify-end bg-black/60" onClick={()=>setSelected(null)}><motion.div initial={{x:400}} animate={{x:0}} className="h-full w-full max-w-md overflow-y-auto border-l border-white/10 bg-[#0b1c14] p-6" onClick={e=>e.stopPropagation()}>
   <div className="mb-6 flex items-center justify-between"><div><div className="smallcaps">Sensor node detail · FISIK</div><h2 className="text-xl font-bold">{selectedNode.nodeId}</h2></div><button onClick={()=>setSelected(null)} className="rounded-lg bg-white/5 px-3 py-2 text-sm">Tutup ✕</button></div>
   {!selectedNode.timestamp?<div className="mb-4 rounded-xl border border-white/10 bg-white/5 p-3 text-sm muted">Belum ada telemetri dari node ini.</div>:!selectedNode.loraConnected&&<div className="mb-4 rounded-xl border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-200">OFFLINE — status lapangan tidak diketahui. Nilai di bawah adalah data terakhir.</div>}
   <div className="mb-3 grid grid-cols-2 gap-3">
    <div className="rounded-xl p-4" style={{background:rc(selectedNode.hotspot)+'18',border:`1px solid ${rc(selectedNode.hotspot)}55`}}><div className="smallcaps">Status kerawanan</div><div className="mt-1 text-xl font-black" style={{color:rc(selectedNode.hotspot)}}>{selectedNode.hotspot||'—'}</div></div>
    <div className="rounded-xl p-4" style={{background:fc(selectedNode.fireState)+'18',border:`1px solid ${fc(selectedNode.fireState)}55`}}><div className="smallcaps">Status kebakaran</div><div className="mt-1 text-xl font-black" style={{color:fc(selectedNode.fireState)}}>{selectedNode.fireState||'—'}</div></div>
   </div>
   <div className="mb-5 panel p-3 text-sm"><div className="smallcaps">Arahan petugas</div><p className="mt-1">{selectedNode.arahan}</p></div>
   <div className="grid grid-cols-2 gap-3"><Detail label="Suhu" value={selectedNode.sensorValid===false?'— (sensor gagal)':selectedNode.temperature!=null?`${selectedNode.temperature} °C`:'—'}/><Detail label="Kelembapan" value={selectedNode.sensorValid===false?'— (sensor gagal)':selectedNode.humidity!=null?`${selectedNode.humidity} %`:'—'}/><Detail label="Komunikasi LoRa" value={selectedNode.loraConnected?'Terhubung':'Terputus'}/><Detail label="Pompa sistem" value={selectedNode.ledSprinkler?'ON':'OFF'}/><Detail label="LED api" value={selectedNode.ledFire?'NYALA':'mati'}/><Detail label="Sumber risiko" value={selectedNode.riskSource==='FWI'?'FWI':selectedNode.source?(selectedNode.source.startsWith('ml')?'ML':'Aturan')+(selectedNode.confidence!=null?` · ${Math.round(selectedNode.confidence*100)}%`:''):'—'}/><Detail label="Sinyal LoRa" value={selectedNode.rssi!=null?`${selectedNode.rssi} dBm · SNR ${selectedNode.snr??'-'}`:'-'}/><Detail label="Jalur" value={selectedNode.hop!=null?`${selectedNode.hop} hop${selectedNode.via&&selectedNode.via!==selectedNode.nodeId?` via ${selectedNode.via}`:''}`:'-'}/></div>
   <div className="mt-5 panel p-4"><div className="smallcaps">Fire Weather Index</div>{Number.isFinite(selectedNode.fwi)?<><p className="mt-2 text-2xl font-black text-amber-200">{selectedNode.fwi.toFixed(2)} <span className="text-sm">{selectedNode.fwiCategory}</span></p>{selectedNode.fwiComponents&&<div className="mt-2 grid grid-cols-3 gap-2 text-xs">{FWI_KEYS.filter(k=>k!=='FWI').map(k=><div key={k} className="rounded bg-black/20 p-2"><div className="muted">{k}</div><b>{Number(selectedNode.fwiComponents[k]).toFixed(2)}</b></div>)}</div>}</>:<p className="mt-2 text-sm muted">{selectedNode.fwiError||'Belum dihitung'}</p>}<div className="mt-3 smallcaps">Pembaruan terakhir</div><p className="mt-1 text-sm">{selectedNode.timestamp?new Date(selectedNode.timestamp).toLocaleString('id-ID'):'—'}</p></div>
   <div className="mt-5"><div className="mb-2 font-semibold">Riwayat sampel sesi</div>{history.filter(h=>h[`t_${selectedNode.nodeId}`]!=null).slice(-8).reverse().map((h,i)=><div key={i} className="flex justify-between border-b border-white/5 py-2 text-xs"><span className="muted">{h.time}</span><span>{h[`t_${selectedNode.nodeId}`]} °C · {h[`h_${selectedNode.nodeId}`]} %</span></div>)}</div>
  </motion.div></div>}
 </div>
}

function FireCmdPanel({node,status,onCmd}){
 return <div className="panel p-5">
  <div className="flex items-center justify-between"><div className="font-semibold">Simulasi kebakaran — {node.nodeId}</div><span className="pill bg-white/5 text-[10px]">KE PERANGKAT</span></div>
  <div className="mt-2 text-2xl font-black" style={{color:fc(node.fireState)}}>{node.fireState||'—'}</div>
  <div className="mt-1 text-[11px] muted">LED api (PB10): {node.ledFire?(node.fireState==='INDIKASI'?'BERKEDIP':'NYALA'):'mati'} · Sprinkler (PB11): {node.ledSprinkler?'NYALA':'mati'}</div>
  <div className="mt-4 grid grid-cols-3 gap-2">
   <button onClick={()=>onCmd(node.nodeId,'fire')} className="rounded-lg bg-red-500/20 py-2 text-xs text-red-200">🔥 Simulasikan api</button>
   <button onClick={()=>onCmd(node.nodeId,'clear')} className="rounded-lg bg-sky-500/20 py-2 text-xs text-sky-200">Api padam</button>
   <button onClick={()=>onCmd(node.nodeId,'reset')} className="rounded-lg bg-white/5 py-2 text-xs">Reset</button>
  </div>
  <p className="mt-2 text-[10px] muted">Perintah dikirim backend → EMQX → gateway → LoRa → STM32. Status di atas berubah hanya setelah node melapor balik.</p>
  {status&&<div className="mt-3 text-[11px] muted">Perintah {status.cmd}: {status.status}</div>}
 </div>;
}

// Masukan operator = parameter fungsi di fwi_model.pkl selain suhu & kelembapan (keduanya dari DHT22)
const FWI_FIELDS=[['wind_speed','Kecepatan angin','km/jam',0,300,0.1],['rainfall','Curah hujan 24 jam','mm',0,1000,0.1],['ffmc_sebelumnya','FFMC hari sebelumnya','',0,101,0.1],['dmc_sebelumnya','DMC hari sebelumnya','',0,500,0.1],['dc_sebelumnya','DC hari sebelumnya','',0,2000,0.1],['latitude','Latitude','derajat',-90,90,0.0001]];
const MONTHS=['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
const blankParams=()=>({wind_speed:'',rainfall:'',ffmc_sebelumnya:'',dmc_sebelumnya:'',dc_sebelumnya:'',latitude:'',month:new Date().getMonth()+1});
const fmtNum=(v,d=3)=>Number.isFinite(v)?v.toFixed(d):'—';

function FwiPanel({nodes,configs,sites}){
 const [target,setTarget]=useState(NODE_IDS[0]);
 const node=nodes.find(n=>n.nodeId===target);
 const [params,setParams]=useState(blankParams);
 const [msg,setMsg]=useState(''),[result,setResult]=useState(null),[error,setError]=useState(''),[loading,setLoading]=useState(false),[health,setHealth]=useState(null),[xgbHealth,setXgbHealth]=useState(null);


 // Muat parameter tersimpan untuk node terpilih
 useEffect(()=>{const c=configs[target];setParams(c?{...blankParams(),...Object.fromEntries(Object.keys(blankParams()).map(k=>[k,c[k]]))}:blankParams());setMsg('')},[target,configs[target]?.updatedAt]);
 useEffect(()=>{setResult(null);setError('')},[target]);
 useEffect(()=>{
  fetch(`${API_URL}/api/fwi/health`).then(r=>r.json()).then(setHealth).catch(()=>setHealth({status:'unavailable'}));
  fetch(`${API_URL}/api/risk/health`).then(r=>r.json()).then(setXgbHealth).catch(()=>setXgbHealth({status:'unavailable'}));
 },[]);

 const set=(k,v)=>setParams(p=>({...p,[k]:v}));
 const numeric=o=>Object.fromEntries(Object.entries(o).map(([k,v])=>[k,Number(v)]));
 const filled=Object.values(params).every(v=>v!==''&&v!=null);
 const sensorOk=node?.sensorValid!==false&&Number.isFinite(node?.temperature)&&Number.isFinite(node?.humidity);
 const liveOk=!!node?.fwiComponents&&FWI_KEYS.every(k=>Number.isFinite(Number(node.fwiComponents[k])));

 async function save(){setMsg('');try{const r=await fetch(`${API_URL}/api/fwi/config/${target}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(numeric(params))});const d=await r.json();if(!r.ok)throw new Error(d.error||'Gagal menyimpan');setMsg(`Tersimpan untuk ${target}. FWI dihitung otomatis setiap telemetri DHT22 berikutnya.`)}catch(e){setMsg(`Gagal: ${e.message}`)}}
 async function calculate(e){
  e.preventDefault();setLoading(true);setError('');setResult(null);
  try{
   if(!sensorOk)throw new Error('Suhu/RH dari sensor DHT22 belum ada. Tunggu telemetri node ini.');
   const inputs={temperature:node.temperature,humidity:node.humidity,...numeric(params)};
   const r=await fetch(`${API_URL}/api/fwi/predict`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(inputs)});
   const d=await r.json();if(!r.ok)throw new Error(typeof d.detail==='string'?d.detail:d.error||'Perhitungan gagal');
   let xgb=null,xgbError=null;
   if(Number.isFinite(node?.ndvi)&&Number.isFinite(node?.ndmi)){
    try{const rr=await fetch(`${API_URL}/api/risk/predict`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...Object.fromEntries(FWI_KEYS.map(k=>[k,d.components[k]])),NDVI:node.ndvi,NDMI:node.ndmi})});const dd=await rr.json();if(rr.ok&&dd.ok)xgb=dd;else xgbError=dd.detail||dd.error||'XGBoost gagal'}catch{xgbError='Layanan XGBoost tidak tersedia'}
   }else xgbError='Menunggu nilai NDVI/NDMI dari proses pengolahan ML.';
   setResult({...d,xgb,xgbError,_in:{temperature:inputs.temperature,humidity:inputs.humidity,wind_speed:inputs.wind_speed,rainfall:inputs.rainfall}});
  }catch(err){setError(err.message)}finally{setLoading(false)}
 }

 // Hasil yang ditampilkan: uji hitung bila ada, selain itu hasil live dari telemetri
 const toView=(label,components,category,xgbRisk,xgbProba,xgbError,inputs)=>({label,components,category,xgbRisk,xgbProba,xgbError,inputs});
 const live=liveOk?toView('LIVE',node.fwiComponents,node.fwiCategory,node.xgbRisk,node.xgbProba,node.xgbError,{temperature:node.temperature,humidity:node.humidity,wind_speed:configs[target]?.wind_speed,rainfall:configs[target]?.rainfall}):null;
 const test=result?toView('UJI HITUNG',result.components,result.category,result.xgb?.risk,result.xgb?.probabilities,result.xgbError,result._in):null;
 const view=test||live;
 const fwiLevel=v=>v?.category?v.category.toUpperCase():null;
 const finalLevel=v=>v?(levels.includes(v.xgbRisk)?v.xgbRisk:fwiLevel(v)):null;
 const usedXgb=!!view&&levels.includes(view.xgbRisk);
 const final=finalLevel(view),fcol=final?colors[final]:NO_DATA;

 const input='w-full rounded-lg border border-white/10 bg-black/20 px-3 py-2 text-sm text-white';
 const Tile=({label,value,sub,color})=><div className="rounded-lg bg-black/20 p-3"><div className="text-[11px] muted">{label}</div><div className="mt-1 text-xl font-bold" style={{color}}>{value}</div>{sub&&<div className="text-[10px] muted">{sub}</div>}</div>;

 return <div className="space-y-5">
  {/* 1. Masukan FWI */}
  <section className="panel p-5">
   <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><div className="flex items-center gap-2"><Calculator size={20} className="text-emerald-300"/><h2 className="text-lg font-bold">Fire Weather Index per node</h2></div>
    <div className="flex flex-wrap gap-2"><span className={`pill text-[10px] ${health?.model_loaded?'bg-emerald-500/15 text-emerald-200':'bg-red-500/15 text-red-200'}`}>Layanan FWI: {health==null?'memeriksa...':health.model_loaded?'siap':'tidak tersedia'}</span><span className={`pill text-[10px] ${xgbHealth?.model_loaded?'bg-emerald-500/15 text-emerald-200':'bg-white/5 text-slate-300'}`}>XGBoost: {xgbHealth==null?'memeriksa...':xgbHealth.model_loaded?'siap':'belum dilatih'}</span></div></div>
   <p className="mb-4 text-sm muted">Suhu dan kelembapan (RH) dibaca otomatis dari sensor DHT22. Sisa masukan model <code>fwi_model.pkl</code> diisi operator dari data cuaca setempat (BMKG/AWS).</p>
   <label className="mb-4 block text-xs muted">Node: <select value={target} onChange={e=>setTarget(e.target.value)} className="ml-2 rounded-lg border border-white/10 bg-[#10251b] px-2 py-2 text-white">{NODE_IDS.map(id=><option key={id}>{id}</option>)}</select>
    <span className="ml-3">{configs[target]?`parameter disimpan ${new Date(configs[target].updatedAt).toLocaleString('id-ID')}`:'parameter belum disimpan'}</span></label>
   <div className="mb-5 grid grid-cols-2 gap-3 sm:max-w-md"><Tile label="Suhu · dari sensor" value={sensorOk?`${node.temperature} °C`:'—'} sub={sensorOk?'DHT22':'menunggu telemetri'}/><Tile label="Kelembapan (RH) · dari sensor" value={sensorOk?`${node.humidity} %`:'—'} sub={sensorOk?'DHT22':'menunggu telemetri'}/></div>
   <form onSubmit={calculate}>
    <div className="smallcaps mb-3">Masukan operator</div>
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{FWI_FIELDS.map(([k,label,unit,min,max,step])=><label key={k} className="block text-xs"><span className="mb-1 block muted">{label}{unit?` (${unit})`:''}</span><input required type="number" min={min} max={max} step={step} value={params[k]} onChange={e=>set(k,e.target.value)} className={input}/></label>)}
     <label className="block text-xs"><span className="mb-1 block muted">Bulan pengamatan</span><select value={params.month} onChange={e=>set('month',Number(e.target.value))} className={input+' bg-[#10251b]'}>{MONTHS.map((m,i)=><option key={i+1} value={i+1}>{m}</option>)}</select></label></div>
    <div className="mt-5 flex flex-wrap items-center gap-2"><button type="button" disabled={!filled} onClick={save} className="rounded-lg border border-emerald-500/40 px-3 py-2 text-xs text-emerald-200 disabled:opacity-40">Simpan parameter {target}</button>
     <button disabled={loading||!filled||!sensorOk} className="rounded-lg bg-emerald-500 px-4 py-2 text-sm font-bold text-[#062013] disabled:opacity-50">{loading?'Menghitung...':'Hitung FWI'}</button></div>
    {msg&&<p className="mt-3 text-xs text-emerald-200">{msg}</p>}
    <p className="mt-2 text-[11px] muted">“Hitung FWI” memakai suhu/RH sensor terakhir dan parameter di atas. Setelah parameter disimpan, FWI juga dihitung otomatis setiap telemetri masuk.</p>
   </form>{error&&<div className="mt-4 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-200">{error}</div>}
  </section>

  {/* 2. Nilai indeks vegetasi dari proses ML */}
  <section className="panel p-5">
   <div className="mb-1 font-semibold">Indeks vegetasi hasil pengolahan ML — {target}</div>
   <p className="mb-4 text-xs muted">NDVI dan NDMI ditampilkan otomatis sebagai data baca-saja dari proses pengolahan citra/ML.</p>
   <div className="grid gap-3 sm:grid-cols-2">
    <div className="rounded-lg bg-black/20 p-4"><div className="text-[11px] muted">NDVI</div><div className="mt-1 text-2xl font-bold">{Number.isFinite(node?.ndvi)?fmtNum(node.ndvi):'Menunggu ML'}</div><div className="text-[10px] muted">Sumber: data hasil pengolahan ML</div></div>
    <div className="rounded-lg bg-black/20 p-4"><div className="text-[11px] muted">NDMI</div><div className="mt-1 text-2xl font-bold">{Number.isFinite(node?.ndmi)?fmtNum(node.ndmi):'Menunggu ML'}</div><div className="text-[10px] muted">Sumber: data hasil pengolahan ML</div></div>
   </div>
   <p className="mt-3 text-[11px] muted">Ketika nilai NDVI dan NDMI diterima dari pipeline pengolahan citra, XGBoost akan menggunakannya bersama komponen FWI. Sebelum data tersedia, kategori risiko FWI tetap ditampilkan.</p>
  </section>

  {/* 4. Diagram FWI */}
  <section className="panel p-5">
   <div className="mb-1 flex flex-wrap items-center justify-between gap-2"><div className="font-semibold">Perhitungan FWI — {target}</div>{live&&!test&&node?.fwiUpdatedAt&&<span className="text-[11px] muted">dihitung {fmt(node.fwiUpdatedAt)}</span>}</div>
   {view?<>
    {!test&&node?.fwiError&&<div className="mb-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2 text-xs text-amber-200">Perhitungan terbaru gagal ({node.fwiError}); menampilkan nilai terakhir.</div>}
    <FwiDiagram components={view.components} category={view.category} inputs={view.inputs}/>
    <FwiFeatureStrip components={view.components} extra={{NDVI:node.ndvi,NDMI:node.ndmi}}/>
   </>:<p className="py-6 text-center text-sm muted">{node?.fwiError||'Belum ada hasil.'}</p>}
  </section>
  <section className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-4 text-xs muted"><b className="text-amber-200">Catatan satuan:</b> kecepatan angin dalam km/jam, curah hujan dalam mm/24 jam. FFMC/DMC/DC sebelumnya adalah nilai kode hari sebelumnya untuk lokasi yang sama.</section>
 </div>;
}

function Metric({icon:Icon,label,value,color,sub}){return <div className="panel p-4"><div className="mb-3 flex items-center justify-between"><span className="text-[11px] muted">{label}</span><Icon size={17} style={{color}}/></div><div className="metric" style={{color}}>{value}</div><div className="mt-1 text-[10px] muted">{sub}</div></div>}
function NodeCard({node,onClick}){
 const bad=node.sensorValid===false,none=!node.timestamp;
 return <button onClick={onClick} className="panel p-4 text-left transition hover:border-emerald-500/40">
  <div className="mb-4 flex items-center justify-between"><div><div className="smallcaps">Sensor station · FISIK</div><div className="font-bold">{node.nodeId}</div></div><div className="flex gap-1.5"><span className="pill" style={{background:fc(node.fireState)+'20',color:fc(node.fireState)}}>{node.fireState||'—'}</span><span className="pill" style={{background:rc(node.hotspot)+'20',color:rc(node.hotspot)}}>Risiko {node.hotspot||'—'}</span></div></div>
  <div className="grid grid-cols-4 gap-2"><div><div className="text-[10px] muted">Suhu</div><div className="text-xl font-bold">{bad||node.temperature==null?'—':node.temperature}<small className="ml-1 text-xs muted">°C</small></div></div><div><div className="text-[10px] muted">Kelembapan</div><div className="text-xl font-bold">{bad||node.humidity==null?'—':node.humidity}<small className="ml-1 text-xs muted">%</small></div></div><div><div className="text-[10px] muted">LoRa</div><div className={`mt-1 text-sm font-bold ${node.loraConnected?'text-emerald-300':'text-red-300'}`}>{node.loraConnected?'ONLINE':'OFFLINE'}</div></div><div><div className="text-[10px] muted">FWI</div><div className="mt-1 text-sm font-bold text-amber-200">{Number.isFinite(node.fwi)?node.fwi.toFixed(2):'—'}</div><div className="text-[9px] muted">{node.fwiCategory||node.fwiError||'menunggu data'}</div></div></div>
  {none&&<div className="mt-2 text-[10px] muted">Belum ada telemetri — pastikan gateway dan node menyala</div>}
  {bad&&<div className="mt-2 text-[10px] text-amber-300">Sensor gagal dibaca — menampilkan status kebakaran saja</div>}
  {!none&&!node.loraConnected&&<div className="mt-2 text-[10px] text-red-300">OFFLINE — status lapangan tidak diketahui</div>}
  <div className="mt-3 text-[10px] muted">RSSI {node.rssi??'-'} dBm · SNR {node.snr??'-'} · {node.hop!=null?`${node.hop} hop`:'- hop'}{node.via&&node.via!==node.nodeId?` via ${node.via}`:''}</div>
  <div className="mt-3 flex justify-between border-t border-white/5 pt-3 text-[10px] muted"><span>Update {fmt(node.timestamp)}</span><span className="text-emerald-300">Lihat detail →</span></div>
 </button>}
function EventRow({e}){return <div className="flex items-start gap-3 rounded-lg bg-black/15 p-3"><span className="mt-1 h-2 w-2 shrink-0 rounded-full" style={{background:e.type==='danger'?'#ff4e4e':e.type==='warning'?'#f39b45':e.type==='pump'?'#57b8dc':'#48d597'}}/><div className="min-w-0 flex-1"><div className="text-xs">{e.message}</div><div className="mt-1 text-[10px] muted">{fmt(e.time)}</div></div></div>}
function FlowRow({label,state}){return <div className="flex items-center justify-between border-b border-white/5 py-2.5"><span className="text-xs">{label}</span><span className={`flex items-center gap-1.5 text-[10px] font-bold ${state?'text-emerald-300':'text-red-300'}`}><i className={`h-1.5 w-1.5 rounded-full ${state?'bg-emerald-400':'bg-red-400'}`}/>{state?'CONNECTED':'DISCONNECTED'}</span></div>}
function Detail({label,value}){return <div className="panel p-3"><div className="smallcaps">{label}</div><div className="mt-1 text-lg font-bold">{value}</div></div>}
export default App;
