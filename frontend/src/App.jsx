import React,{useEffect,useMemo,useRef,useState} from 'react';
import {motion} from 'framer-motion';
import {AreaChart,Area,LineChart,Line,XAxis,YAxis,Tooltip,ResponsiveContainer,CartesianGrid,Legend} from 'recharts';
import {Activity,AlertTriangle,Flame,Radio,Droplets,LayoutDashboard,TreePine,Settings,History,ShieldCheck,Power,Satellite,Calculator} from 'lucide-react';
import {io} from 'socket.io-client';
import ForestScene from './components/ForestScene';

const levels=['RENDAH','SEDANG','TINGGI','SANGAT TINGGI'];
const colors={'RENDAH':'#48d597','SEDANG':'#e7c64b','TINGGI':'#f39b45','SANGAT TINGGI':'#ff4e4e'};
const FIRE_STATES=['NORMAL','INDIKASI','TERKONFIRMASI','PEMADAMAN','PEMULIHAN'];
const fireColors={NORMAL:'#48d597',INDIKASI:'#e7c64b',TERKONFIRMASI:'#f39b45',PEMADAMAN:'#ff4e4e',PEMULIHAN:'#4fc3f7'};
const ARAHAN={
 NORMAL:'Kondisi normal. Lanjutkan pemantauan rutin.',
 INDIKASI:'Indikasi api terdeteksi. Lakukan verifikasi lapangan dan siagakan regu patroli/Manggala Agni.',
 TERKONFIRMASI:'Kebakaran terkonfirmasi. Segera laporkan ke BPBD dan Manggala Agni/Damkar setempat.',
 PEMADAMAN:'Mitigasi awal aktif (sprinkler). Tetap kerahkan petugas pemadam; sistem bukan pengganti petugas.',
 PEMULIHAN:'Api tidak lagi terdeteksi. Sprinkler pendinginan; lakukan pemeriksaan pascakejadian.'
};
// Harus sama dengan firmware (VALIDASI_MS, CEK_POMPA_MS, HYSTERESIS_MS)
const VALIDASI_MS=10000,CEK_POMPA_MS=3000,HYSTERESIS_MS=30000;
const API_URL=import.meta.env.VITE_API_URL||'http://localhost:4000';
const physical=(import.meta.env.VITE_PHYSICAL_NODES||'NODE-02').split(',').map(s=>s.trim());
const NODE_IDS=['NODE-01','NODE-02'];

const baseNode=(id,t,h)=>({
 nodeId:id,temperature:t,humidity:h,hotspot:'RENDAH',sensorValid:true,
 fireState:'NORMAL',ledFire:false,ledSprinkler:false,
 rssi:null,snr:null,hop:null,via:null,
 loraConnected:true,stale:false,virtual:!physical.includes(id),
 sim:{windSpeed:2,windDir:90,rain:0,soilMoisture:40,simulated:true},
 arahan:ARAHAN.NORMAL,
 timestamp:new Date().toISOString()
});
const initial=[baseNode('NODE-01',29.4,72),baseNode('NODE-02',32.1,61)];
const fmt=t=>new Date(t).toLocaleTimeString('id-ID',{hour:'2-digit',minute:'2-digit',second:'2-digit'});
const ruleRisk=(t,h)=>t>40&&h<38?'SANGAT TINGGI':t>36&&h<48?'TINGGI':t>32&&h<62?'SEDANG':'RENDAH';
const debounce=(fn,ms)=>{let t;return(...a)=>{clearTimeout(t);t=setTimeout(()=>fn(...a),ms)}};
function risk(nodes){return levels[Math.max(...nodes.map(n=>levels.indexOf(n.hotspot)))];}

function App(){
 const [nodes,setNodes]=useState(initial),[mode,setMode]=useState('DEMO'),[selected,setSelected]=useState(null),[events,setEvents]=useState([{time:new Date().toISOString(),type:'info',message:'Sistem Forest Guard berhasil diinisialisasi.'}]),[history,setHistory]=useState([]),[page,setPage]=useState('Dashboard'),[gateway,setGateway]=useState(true),[socketStatus,setSocketStatus]=useState(false),[mqttStatus,setMqttStatus]=useState(false),[cmdStatus,setCmdStatus]=useState({});
 const overall=risk(nodes);
 // Pompa mengikuti status perangkat (ledSprinkler); risiko tinggi hanya SIAGA
 const pump=nodes.some(n=>n.ledSprinkler);
 const siaga=['TINGGI','SANGAT TINGGI'].includes(overall);
 const fireNow=nodes.find(n=>['INDIKASI','TERKONFIRMASI','PEMADAMAN'].includes(n.fireState))||nodes.find(n=>n.fireState==='PEMULIHAN');
 const addEvent=(type,message)=>setEvents(e=>[{time:new Date().toISOString(),type,message},...e].slice(0,40));
 const nodesRef=useRef(nodes);nodesRef.current=nodes;
 const isLocal=(id)=>mode==='DEMO'||!physical.includes(id); // disimulasikan di browser

 const applyTelemetry=(incoming)=>{
  if(!NODE_IDS.includes(incoming?.nodeId))return;
  setNodes(old=>old.map(n=>n.nodeId!==incoming.nodeId?n:{
   ...n,...incoming,
   // Pertahankan nilai lama bila sensor tidak valid
   temperature:incoming.sensorValid===false?n.temperature:incoming.temperature??n.temperature,
   humidity:incoming.sensorValid===false?n.humidity:incoming.humidity??n.humidity,
   hotspot:levels.includes(incoming.hotspot)?incoming.hotspot:n.hotspot,
   sim:incoming.sim||n.sim,
   virtual:n.virtual,
   timestamp:incoming.timestamp||new Date().toISOString()
  }));
 };

 /* ===== State machine lokal yang meniru firmware (DEMO / node virtual) ===== */
 const timers=useRef({});
 const demoSet=(id,patch)=>setNodes(o=>o.map(n=>n.nodeId===id?{...n,...patch}:n));
 function demoCommand(id,cmd){
  clearTimeout(timers.current[id]);
  const go=(st,led,spr,ms,next)=>{
   demoSet(id,{fireState:st,ledFire:led,ledSprinkler:spr,arahan:ARAHAN[st]});
   addEvent(st==='NORMAL'?'info':'danger',`[${id}] ${st} — ${ARAHAN[st]} (simulasi)`);
   if(next)timers.current[id]=setTimeout(next,ms);
  };
  const cur=nodesRef.current.find(n=>n.nodeId===id)?.fireState;
  if(cmd==='fire'&&cur==='NORMAL')go('INDIKASI',true,false,VALIDASI_MS,()=>go('TERKONFIRMASI',true,false,CEK_POMPA_MS,()=>go('PEMADAMAN',true,true)));
  if(cmd==='fire'&&cur==='PEMULIHAN')go('PEMADAMAN',true,true);          // api muncul lagi (sama dgn firmware)
  if(cmd==='clear'){
   if(cur==='INDIKASI')go('NORMAL',false,false);                       // alarm palsu
   else if(cur==='TERKONFIRMASI'||cur==='PEMADAMAN')go('PEMULIHAN',false,true,HYSTERESIS_MS,()=>go('NORMAL',false,false));
  }
  if(cmd==='reset')go('NORMAL',false,false);
  setCmdStatus(s=>({...s,[id]:{cmd,status:'dijalankan lokal (simulasi)'}}));
 }
 useEffect(()=>()=>Object.values(timers.current).forEach(clearTimeout),[]);

 async function sendCmd(nodeId,cmd){
  if(cmd!=='clear'&&!window.confirm(`Kirim perintah ${cmd.toUpperCase()} ke ${nodeId}?`))return;
  if(isLocal(nodeId))return demoCommand(nodeId,cmd);
  setCmdStatus(s=>({...s,[nodeId]:{cmd,status:'mengirim...'}}));
  try{
   const r=await fetch(`${API_URL}/api/nodes/${nodeId}/cmd`,{method:'POST',headers:{'Content-Type':'application/json','x-api-key':import.meta.env.VITE_API_KEY||''},body:JSON.stringify({cmd})});
   if(!r.ok){const e=await r.json().catch(()=>({}));setCmdStatus(s=>({...s,[nodeId]:{cmd,status:`ditolak backend${e.error?` (${e.error})`:''}`}}))}
   else setCmdStatus(s=>({...s,[nodeId]:{cmd,status:'terkirim ke gateway, menunggu ACK node...'}}));
  }catch{setCmdStatus(s=>({...s,[nodeId]:{cmd,status:'backend tidak dapat dihubungi'}}))}
 }
 function pushSim(nodeId,v){
  if(isLocal(nodeId))return demoSet(nodeId,{sim:{...v,simulated:true}});
  fetch(`${API_URL}/api/sim/${nodeId}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(v)}).catch(()=>addEvent('warning','Gagal mengirim parameter simulasi ke backend'));
 }

 // Generator data sintetis: semua node pada DEMO, hanya node virtual pada REAL-TIME
 useEffect(()=>{const timer=setInterval(()=>{setNodes(old=>old.map(n=>{if(!isLocal(n.nodeId))return n;const temperature=Math.max(24,Math.min(49,n.temperature+(Math.random()-.48)*2.4));const humidity=Math.max(25,Math.min(90,n.humidity+(Math.random()-.52)*4));return {...n,temperature:+temperature.toFixed(1),humidity:Math.round(humidity),hotspot:ruleRisk(temperature,humidity),sensorValid:true,loraConnected:true,stale:false,timestamp:new Date().toISOString()}}));},4000);return()=>clearInterval(timer)},[mode]);

 useEffect(()=>{if(mode!=='REAL-TIME')return;const socket=io(import.meta.env.VITE_SOCKET_URL||'http://localhost:4000');
  socket.on('connect',()=>setSocketStatus(true));
  socket.on('disconnect',()=>{setSocketStatus(false);setMqttStatus(false)});
  socket.on('system-status',s=>setMqttStatus(!!s.mqttConnected));
  socket.on('telemetry',applyTelemetry);
  socket.on('alert',(a)=>{applyTelemetry(a);addEvent(a.fireState==='NORMAL'?'info':'danger',`[${a.nodeId}] ${a.fireState} — ${a.arahan}`)});
  socket.on('cmd-ack',(a)=>{setCmdStatus(s=>({...s,[a.nodeId]:{cmd:a.cmd,status:a.status==='delivered'?'diterima node ✓':'GAGAL (tidak ada ACK)'}}));addEvent(a.status==='delivered'?'info':'warning',`Perintah ${a.cmd} ke ${a.nodeId}: ${a.status}`)});
  socket.on('gateway-status',(g)=>{setGateway(g.status==='online');addEvent(g.status==='online'?'info':'warning',`Gateway ${g.id||''} ${g.status}`)});
  socket.on('sim-params',(p)=>setNodes(o=>o.map(n=>n.nodeId===p.nodeId?{...n,sim:p}:n)));
  socket.on('sim-all',(all)=>setNodes(o=>o.map(n=>all[n.nodeId]?{...n,sim:all[n.nodeId]}:n)));
  return()=>socket.disconnect()},[mode]);

 useEffect(()=>{setHistory(h=>[...h.slice(-29),{time:fmt(new Date()),t1:nodes[0].temperature,t2:nodes[1].temperature,h1:nodes[0].humidity,h2:nodes[1].humidity}])},[nodes]);
 useEffect(()=>{const prev=window.__fgPump; if(prev!==undefined&&prev!==pump)addEvent('pump',`Pompa ${pump?'MENYALA — sprinkler aktif dari perangkat':'MATI'}`);window.__fgPump=pump},[pump]);
 useEffect(()=>{const prev=window.__fgRisk;if(prev&&prev!==overall)addEvent(overall==='SANGAT TINGGI'?'danger':overall==='TINGGI'?'warning':'info',`Risiko keseluruhan berubah menjadi ${overall}${siaga?' — SIAGA, pompa standby':''}`);window.__fgRisk=overall},[overall]);

 const active=nodes.filter(n=>n.loraConnected).length,warning=nodes.filter(n=>levels.indexOf(n.hotspot)>=1).length;
 const selectedNode=nodes.find(n=>n.nodeId===selected);
 const statusOk=mode==='DEMO'||(socketStatus&&mqttStatus);
 return <div className="min-h-screen md:flex">
  <aside className="hidden w-[220px] shrink-0 border-r border-white/5 bg-[#081711] p-4 md:flex md:flex-col"><div className="mb-9 flex items-center gap-3 px-2"><div className="rounded-xl bg-emerald-500/15 p-2 text-emerald-300"><TreePine size={23}/></div><div><div className="text-sm font-black tracking-wider">FOREST GUARD</div><div className="smallcaps">Early fire detection</div></div></div><div className="smallcaps mb-3 px-3">Workspace</div>{[[LayoutDashboard,'Dashboard'],[Satellite,'Node monitoring'],[Calculator,'Simulasi FWI'],[Activity,'Analitik'],[History,'Riwayat kejadian'],[Settings,'Pengaturan']].map(([I,n])=><button key={n} className={`navitem ${page===n?'active':''}`} onClick={()=>setPage(n)}><I size={16}/>{n}</button>)}<div className="mt-auto rounded-xl border border-emerald-900/60 bg-emerald-950/40 p-3"><div className="flex items-center gap-2 text-xs text-emerald-200"><ShieldCheck size={15}/> System protected</div><p className="mt-2 text-[10px] leading-4 text-emerald-100/50">Sprinkler adalah mitigasi awal, bukan pengganti petugas pemadam.</p></div></aside>
  <main className="min-w-0 flex-1 p-4 md:p-7">
   <header className="mb-6 flex flex-wrap items-center justify-between gap-4"><div><div className="smallcaps mb-1">Forest surveillance / Indonesia</div><h1 className="text-2xl font-bold tracking-tight">Monitoring Dashboard</h1><p className="mt-1 text-xs muted">Sistem deteksi dini kebakaran hutan berbasis LoRa Gateway</p></div><div className="flex flex-wrap items-center gap-2"><span className="flex items-center gap-2 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs"><span className={`h-2 w-2 rounded-full ${statusOk?'bg-emerald-400':'bg-red-400'}`}/>{mode==='DEMO'?'SIMULASI AKTIF':!socketStatus?'MENUNGGU BACKEND':mqttStatus?'MQTT TERHUBUNG':'BACKEND OK · MQTT TERPUTUS'}</span><button onClick={()=>{setMode(mode==='DEMO'?'REAL-TIME':'DEMO');addEvent('info',`Mode diubah ke ${mode==='DEMO'?'REAL-TIME':'DEMO'}`)}} className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-bold text-emerald-200">{mode==='DEMO'?'DEMO MODE':'REAL-TIME MODE'}</button></div></header>
   {page==='Dashboard'||page==='Node monitoring'?<>
    {fireNow&&<section className="mb-5 rounded-xl border p-4" style={{borderColor:fireColors[fireNow.fireState],background:fireColors[fireNow.fireState]+'18'}}>
     <div className="smallcaps">{fireNow.fireState==='PEMULIHAN'?'PASCAKEJADIAN':'ALARM KEBAKARAN'} · {fireNow.nodeId}{fireNow.stale?' · DATA TERAKHIR (node offline)':''}</div>
     <div className="text-xl font-black" style={{color:fireColors[fireNow.fireState]}}>{fireNow.fireState}</div>
     <p className="mt-1 text-sm">{fireNow.arahan}</p>
    </section>}
    {!fireNow&&siaga&&<section className="mb-5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4">
     <div className="smallcaps">PERINGATAN RISIKO (bukan alarm api)</div>
     <p className="mt-1 text-sm">Risiko {overall}: siagakan perangkat dan tingkatkan patroli. Pompa tetap standby.</p>
    </section>}
    <section className="mb-5 grid grid-cols-2 gap-3 xl:grid-cols-4">
     <Metric icon={Flame} label="Risiko keseluruhan" value={overall} color={colors[overall]} sub="Prediksi kerawanan, bukan bukti api"/>
     <Metric icon={Radio} label="Node sensor aktif" value={`${active} / ${nodes.length}`} color="#55d99a" sub="Koneksi LoRa"/>
     <Metric icon={AlertTriangle} label="Node peringatan" value={warning} color="#f1bd54" sub="Risiko sedang hingga sangat tinggi"/>
     <Metric icon={Power} label="Status pompa air" value={pump?'ON':siaga?'SIAGA':'OFF'} color={pump?'#54d99a':siaga?'#f1bd54':'#91a99a'} sub={pump?'Aktif — kebakaran terkonfirmasi':siaga?'SIAGA — risiko tinggi, pompa standby':'Standby'}/>
    </section>
    <section className="panel mb-5 overflow-hidden"><div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/5 px-5 py-4"><div><div className="font-semibold">Live 3D Forest Simulation</div><div className="mt-1 text-[11px] muted">Bola = risiko · cincin = status kebakaran · panah = angin (simulasi) · klik node untuk detail</div></div><div className="flex gap-3 text-[10px]">{levels.map(l=><span key={l} className="flex items-center gap-1"><i className="h-2 w-2 rounded-full" style={{background:colors[l]}}/>{l}</span>)}</div></div><ForestScene nodes={nodes} onSelect={setSelected}/><div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-[10px] muted"><span>● NODE 01 (virtual) &nbsp; ● NODE 02 (fisik) &nbsp; ◆ LORA GATEWAY &nbsp; <span style={{color:pump?'#4fc3f7':undefined}}>💧 POMPA {pump?`ON — SPRINKLER ${nodes.filter(n=>n.ledSprinkler).map(n=>n.nodeId).join(', ')}`:'OFF'}</span></span><span>Three.js · Interactive 3D environment</span></div></section>
    <section className="mb-5 grid gap-4 lg:grid-cols-2">{nodes.map(n=><NodeCard key={n.nodeId} node={n} onClick={()=>setSelected(n.nodeId)}/>)}</section>
    <section className="mb-5 grid gap-4 lg:grid-cols-2">{nodes.map(n=><div key={n.nodeId} className="flex flex-col gap-4"><FireSimPanel node={n} status={cmdStatus[n.nodeId]} local={isLocal(n.nodeId)} onCmd={sendCmd}/><SimSliders node={n} onPush={pushSim}/></div>)}</section>
    <section className="mb-5 grid gap-4 xl:grid-cols-[1.5fr_1fr]"><div className="panel p-5"><div className="mb-4 flex items-center justify-between"><div><div className="font-semibold">Tren kondisi lingkungan</div><div className="text-[11px] muted">Pembaruan berkala · 30 titik terakhir</div></div><span className="pill bg-emerald-500/10 text-emerald-300">LIVE</span></div><div className="h-[230px]"><ResponsiveContainer width="100%" height="100%"><LineChart data={history}><CartesianGrid stroke="#294438" strokeDasharray="3 3"/><XAxis dataKey="time" tick={{fill:'#8ba494',fontSize:10}}/><YAxis tick={{fill:'#8ba494',fontSize:10}}/><Tooltip contentStyle={{background:'#10251b',border:'1px solid #345441',borderRadius:8}}/><Legend/><Line type="monotone" dataKey="t1" name="Suhu Node 01 (°C)" stroke="#f39b45" dot={false}/><Line type="monotone" dataKey="t2" name="Suhu Node 02 (°C)" stroke="#e7c64b" dot={false}/></LineChart></ResponsiveContainer></div><div className="mt-3 h-[170px]"><ResponsiveContainer width="100%" height="100%"><AreaChart data={history}><CartesianGrid stroke="#294438" strokeDasharray="3 3"/><XAxis dataKey="time" tick={{fill:'#8ba494',fontSize:10}}/><YAxis domain={[0,100]} tick={{fill:'#8ba494',fontSize:10}}/><Tooltip contentStyle={{background:'#10251b',border:'1px solid #345441',borderRadius:8}}/><Legend/><Area type="monotone" dataKey="h1" name="Kelembapan Node 01 (%)" stroke="#57b8dc" fill="#57b8dc" fillOpacity={.12}/><Area type="monotone" dataKey="h2" name="Kelembapan Node 02 (%)" stroke="#8a9df1" fill="#8a9df1" fillOpacity={.12}/></AreaChart></ResponsiveContainer></div></div>
     <div className="flex flex-col gap-4"><div className="panel p-5"><div className="mb-4 flex items-center justify-between"><div className="font-semibold">Komunikasi sistem</div><Satellite size={18} className="text-emerald-300"/></div><FlowRow label="NODE 01 (virtual)" state={nodes[0].loraConnected}/><FlowRow label="NODE 02" state={nodes[1].loraConnected}/><FlowRow label="LoRa Gateway" state={mode==='DEMO'?true:gateway}/><FlowRow label="MQTT Broker" state={mode==='DEMO'?true:mqttStatus}/><FlowRow label="Backend" state={mode==='DEMO'?true:socketStatus}/><div className="mt-4 rounded-lg bg-black/20 p-3 text-center text-[10px] font-semibold tracking-widest text-emerald-200">NODE ⇄ LORA ⇄ GATEWAY ⇄ MQTT ⇄ BACKEND ⇄ WEB</div></div>
      <div className="panel p-5"><div className="mb-3 flex items-center justify-between"><div className="font-semibold">Status pompa air</div><Droplets className={pump?'animate-pulse text-sky-300':'text-slate-500'}/></div><div className="flex items-center justify-between"><div><div className="text-3xl font-black" style={{color:pump?'#55c8ed':siaga?'#f1bd54':'#91a99a'}}>{pump?'PUMP ON':siaga?'SIAGA':'PUMP OFF'}</div><div className="mt-1 text-[11px] muted">{pump?'Mengikuti sprinkler perangkat (PB11)':siaga?'Risiko tinggi — pompa standby, belum ada api terkonfirmasi':'Standby'}</div></div><div className={`grid h-14 w-14 place-items-center rounded-full ${pump?'bg-sky-400/15 text-sky-300':'bg-white/5 text-slate-500'}`}><Droplets size={27}/></div></div>{pump&&<div className="mt-4 h-1.5 overflow-hidden rounded-full bg-sky-950"><div className="h-full w-full animate-pulse rounded-full bg-sky-400"/></div>}<p className="mt-4 border-t border-white/5 pt-3 text-[10px] muted">Pompa tidak dapat dinyalakan manual dari web. Pompa hanya aktif saat node melaporkan kebakaran terkonfirmasi (PEMADAMAN/PEMULIHAN).</p></div></div></section>
    <section className="panel p-5"><div className="mb-4 flex items-center justify-between"><div><div className="font-semibold">Notifikasi & riwayat kejadian</div><div className="text-[11px] muted">Aktivitas sistem terbaru</div></div><History size={17} className="muted"/></div><div className="space-y-2">{events.slice(0,6).map((e,i)=><EventRow key={i} e={e}/>)}</div></section>
   </>:page==='Simulasi FWI'?<FwiSimulator/>:page==='Analitik'?<section className="panel p-6"><h2 className="mb-4 text-lg font-bold">Analitik sensor</h2><p className="muted text-sm">Grafik suhu dan kelembapan tersedia pada Dashboard. Data historis pada starter ini disimpan sementara di memori browser selama sesi berjalan. Parameter angin, hujan, dan kelembapan tanah adalah nilai simulasi dan tidak dipakai untuk melatih model.</p></section>:page==='Riwayat kejadian'?<section className="panel p-5"><h2 className="mb-4 font-bold">Semua kejadian</h2>{events.map((e,i)=><div key={i} className="border-b border-white/5 py-3 text-sm"><div>{e.message}</div><div className="mt-1 text-xs muted">{new Date(e.time).toLocaleString('id-ID')}</div></div>)}</section>:<section className="panel p-5"><h2 className="font-bold">Pengaturan koneksi</h2><p className="mt-2 text-sm muted">Browser terhubung ke backend melalui Socket.IO (<code>VITE_SOCKET_URL</code>) dan REST (<code>VITE_API_URL</code>). Browser tidak terhubung langsung ke broker MQTT. Restart Vite setelah mengubah frontend/.env.</p><p className="mt-3 text-xs">Node fisik: <code>{physical.join(', ')}</code></p><ul className="mt-3 space-y-1 text-xs"><li><code>forest/nodes/+/telemetry</code> — telemetri ±15 s</li><li><code>forest/nodes/+/alert</code> — perubahan status kebakaran</li><li><code>forest/nodes/+/cmd</code> — perintah dari backend</li><li><code>forest/nodes/+/cmd/ack</code> — hasil perintah</li><li><code>forest/gateway/+/status</code> — status gateway</li></ul></section>}
   <footer className="mt-6 flex flex-wrap justify-between gap-2 text-[10px] muted"><span>FOREST GUARD · IoT EARLY FIRE DETECTION SYSTEM</span><span>Data {mode==='DEMO'?'simulasi':'real-time'} · Last update {fmt(nodes[1].timestamp)}</span></footer>
  </main>
  {selectedNode&&<div className="fixed inset-0 z-50 flex justify-end bg-black/60" onClick={()=>setSelected(null)}><motion.div initial={{x:400}} animate={{x:0}} className="h-full w-full max-w-md overflow-y-auto border-l border-white/10 bg-[#0b1c14] p-6" onClick={e=>e.stopPropagation()}>
   <div className="mb-6 flex items-center justify-between"><div><div className="smallcaps">Sensor node detail · {selectedNode.virtual?'VIRTUAL':'FISIK'}</div><h2 className="text-xl font-bold">{selectedNode.nodeId}</h2></div><button onClick={()=>setSelected(null)} className="rounded-lg bg-white/5 px-3 py-2 text-sm">Tutup ✕</button></div>
   {!selectedNode.loraConnected&&<div className="mb-4 rounded-xl border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-200">OFFLINE — status lapangan tidak diketahui. Nilai di bawah adalah data terakhir.</div>}
   <div className="mb-3 grid grid-cols-2 gap-3">
    <div className="rounded-xl p-4" style={{background:colors[selectedNode.hotspot]+'18',border:`1px solid ${colors[selectedNode.hotspot]}55`}}><div className="smallcaps">Status kerawanan</div><div className="mt-1 text-xl font-black" style={{color:colors[selectedNode.hotspot]}}>{selectedNode.hotspot}</div></div>
    <div className="rounded-xl p-4" style={{background:fireColors[selectedNode.fireState]+'18',border:`1px solid ${fireColors[selectedNode.fireState]}55`}}><div className="smallcaps">Status kebakaran</div><div className="mt-1 text-xl font-black" style={{color:fireColors[selectedNode.fireState]}}>{selectedNode.fireState}</div></div>
   </div>
   <div className="mb-5 panel p-3 text-sm"><div className="smallcaps">Arahan petugas</div><p className="mt-1">{selectedNode.arahan}</p></div>
   <div className="grid grid-cols-2 gap-3"><Detail label="Suhu" value={selectedNode.sensorValid===false?'— (sensor gagal)':`${selectedNode.temperature} °C`}/><Detail label="Kelembapan" value={selectedNode.sensorValid===false?'— (sensor gagal)':`${selectedNode.humidity} %`}/><Detail label="Komunikasi LoRa" value={selectedNode.loraConnected?'Terhubung':'Terputus'}/><Detail label="Pompa sistem" value={selectedNode.ledSprinkler?'ON':'OFF'}/><Detail label="LED api" value={selectedNode.ledFire?'NYALA':'mati'}/><Detail label="Klasifikasi" value={selectedNode.source?(selectedNode.source.startsWith('ml')?'ML':'Aturan')+(selectedNode.confidence!=null?` · ${Math.round(selectedNode.confidence*100)}%`:''):'Simulasi'}/><Detail label="Sinyal LoRa" value={selectedNode.rssi!=null?`${selectedNode.rssi} dBm · SNR ${selectedNode.snr??'-'}`:'-'}/><Detail label="Jalur" value={selectedNode.hop!=null?`${selectedNode.hop} hop${selectedNode.via&&selectedNode.via!==selectedNode.nodeId?` via ${selectedNode.via}`:''}`:'-'}/></div>
   <div className="mt-5 panel p-4"><div className="smallcaps">Parameter lingkungan (simulasi)</div><p className="mt-2 text-sm">Angin {selectedNode.sim?.windSpeed} m/s dari {selectedNode.sim?.windDir}° · Hujan {selectedNode.sim?.rain} mm/hari · Tanah {selectedNode.sim?.soilMoisture}%</p><div className="mt-3 smallcaps">Lokasi simulasi 3D</div><p className="mt-2 text-sm">{selectedNode.nodeId==='NODE-01'?'Area hutan barat · koordinat simulasi (-4.2, 1.4)':'Area hutan timur · koordinat simulasi (4.4, -1.5)'}</p><div className="mt-3 smallcaps">Pembaruan terakhir</div><p className="mt-1 text-sm">{new Date(selectedNode.timestamp).toLocaleString('id-ID')}</p></div>
   <div className="mt-5"><div className="mb-2 font-semibold">Riwayat sampel sesi</div>{history.slice(-8).reverse().map((h,i)=><div key={i} className="flex justify-between border-b border-white/5 py-2 text-xs"><span className="muted">{h.time}</span><span>{selectedNode.nodeId==='NODE-01'?h.t1:h.t2} °C</span></div>)}</div>
  </motion.div></div>}
 </div>
}

function FireSimPanel({node,status,local,onCmd}){
 return <div className="panel p-5">
  <div className="flex items-center justify-between"><div className="font-semibold">Simulasi kebakaran — {node.nodeId}</div><span className="pill bg-white/5 text-[10px]">{local?'LOKAL':'KE PERANGKAT'}</span></div>
  <div className="mt-2 text-2xl font-black" style={{color:fireColors[node.fireState]}}>{node.fireState}</div>
  <div className="mt-1 text-[11px] muted">LED api: {node.ledFire?(node.fireState==='INDIKASI'?'BERKEDIP':'NYALA'):'mati'} · Sprinkler: {node.ledSprinkler?'NYALA':'mati'}</div>
  <div className="mt-4 grid grid-cols-3 gap-2">
   <button onClick={()=>onCmd(node.nodeId,'fire')} className="rounded-lg bg-red-500/20 py-2 text-xs text-red-200">🔥 Simulasikan api</button>
   <button onClick={()=>onCmd(node.nodeId,'clear')} className="rounded-lg bg-sky-500/20 py-2 text-xs text-sky-200">Api padam</button>
   <button onClick={()=>onCmd(node.nodeId,'reset')} className="rounded-lg bg-white/5 py-2 text-xs">Reset</button>
  </div>
  {status&&<div className="mt-3 text-[11px] muted">Perintah {status.cmd}: {status.status}</div>}
 </div>;
}
function SimSliders({node,onPush}){
 const [p,setP]=useState(node.sim);
 useEffect(()=>setP(node.sim),[node.sim]);
 const pushRef=useRef(onPush);pushRef.current=onPush;
 const push=useMemo(()=>debounce((v)=>pushRef.current(node.nodeId,v),400),[node.nodeId]);
 const row=(key,label,min,max,unit)=><label className="block py-1.5 text-xs">
  <div className="flex justify-between"><span>{label}</span><b>{p[key]} {unit}</b></div>
  <input type="range" min={min} max={max} value={p[key]} className="w-full" onChange={e=>{const v={...p,[key]:+e.target.value};setP(v);push(v)}}/>
 </label>;
 return <div className="panel p-5">
  <div className="mb-2 flex items-center justify-between"><span className="font-semibold">Parameter lingkungan — {node.nodeId}</span><span className="pill bg-amber-500/15 text-amber-200">SIMULASI</span></div>
  {row('windSpeed','Kecepatan angin',0,30,'m/s')}
  {row('windDir','Arah angin (dari)',0,359,'°')}
  {row('rain','Curah hujan',0,100,'mm/hari')}
  {row('soilMoisture','Kelembapan tanah',0,100,'%')}
  <p className="mt-2 text-[10px] muted">Suhu dan kelembapan udara berasal dari DHT22{node.virtual?' (node virtual: data sintetis)':' (data nyata)'}. Parameter di atas adalah nilai simulasi.</p>
 </div>;
}
function FwiSimulator(){
 const [form,setForm]=useState({temperature:34.5,humidity:45,wind_speed:12,rainfall:0,ffmc_sebelumnya:85,dmc_sebelumnya:20,dc_sebelumnya:100,latitude:-7.25,month:new Date().getMonth()+1});
 const [targetNode,setTargetNode]=useState('NODE-01'),[configSaved,setConfigSaved]=useState('');
 const [result,setResult]=useState(null),[error,setError]=useState(''),[loading,setLoading]=useState(false);
 const fields=[
  ['temperature','Suhu udara','°C',-40,60,0.1],['humidity','Kelembapan relatif','%',0,100,0.1],['wind_speed','Kecepatan angin','km/jam',0,300,0.1],['rainfall','Curah hujan 24 jam','mm',0,1000,0.1],
  ['ffmc_sebelumnya','FFMC sebelumnya','',0,101,0.1],['dmc_sebelumnya','DMC sebelumnya','',0,500,0.1],['dc_sebelumnya','DC sebelumnya','',0,2000,0.1],['latitude','Latitude','derajat',-90,90,0.0001]
 ];
 const update=(key,value)=>setForm(old=>({...old,[key]:value}));
 async function saveNodeConfig(){setConfigSaved('');try{const r=await fetch(`${API_URL}/api/fwi/config/${targetNode}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({wind_speed:form.wind_speed,rainfall:form.rainfall,ffmc_sebelumnya:form.ffmc_sebelumnya,dmc_sebelumnya:form.dmc_sebelumnya,dc_sebelumnya:form.dc_sebelumnya,latitude:form.latitude,month:form.month})});const d=await r.json();if(!r.ok)throw new Error(d.error||'Gagal menyimpan');setConfigSaved(`Parameter tambahan tersimpan untuk ${targetNode}. FWI akan dihitung saat telemetri DHT22 diterima.`)}catch(e){setConfigSaved(`Gagal: ${e.message}`)}}
 async function calculate(e){e.preventDefault();setLoading(true);setError('');setResult(null);try{const response=await fetch(`${API_URL}/api/fwi/predict`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...form,month:Number(form.month)})});const data=await response.json();if(!response.ok)throw new Error(data.detail||data.error||'Perhitungan gagal');setResult(data)}catch(err){setError(err.message)}finally{setLoading(false)}}
 const categoryColor={Rendah:'#60a5fa',Sedang:'#4ade80',Tinggi:'#facc15','Sangat Tinggi':'#f87171'};
 return <div className="space-y-5">
  <section className="panel p-5"><div className="mb-2 flex items-center gap-2"><Calculator size={20} className="text-emerald-300"/><h2 className="text-lg font-bold">Simulasi perhitungan Fire Weather Index</h2></div><p className="mb-5 text-sm muted">Masukkan data secara manual untuk menguji file <code>fwi_model.pkl</code>. Hasil simulasi ini terpisah dari telemetri sensor asli dan tidak mengendalikan perangkat.</p>
   <form onSubmit={calculate}><div className="mb-3 smallcaps">Data cuaca</div><div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{fields.slice(0,4).map(([key,label,unit,min,max,step])=><label key={key} className="block text-xs"><span className="mb-1 block muted">{label} ({unit})</span><input required type="number" min={min} max={max} step={step} value={form[key]} onChange={e=>update(key,e.target.value)} className="w-full rounded-lg border border-white/10 bg-black/20 px-3 py-2 text-sm text-white"/></label>)}</div>
    <div className="mb-3 mt-6 smallcaps">Kode hari sebelumnya</div><div className="grid gap-4 sm:grid-cols-3">{fields.slice(4,7).map(([key,label,unit,min,max,step])=><label key={key} className="block text-xs"><span className="mb-1 block muted">{label}</span><input required type="number" min={min} max={max} step={step} value={form[key]} onChange={e=>update(key,e.target.value)} className="w-full rounded-lg border border-white/10 bg-black/20 px-3 py-2 text-sm text-white"/></label>)}</div>
    <div className="mb-3 mt-6 smallcaps">Lokasi dan waktu</div><div className="grid gap-4 sm:grid-cols-2"><label className="block text-xs"><span className="mb-1 block muted">Latitude (derajat)</span><input required type="number" min="-90" max="90" step="0.0001" value={form.latitude} onChange={e=>update('latitude',e.target.value)} className="w-full rounded-lg border border-white/10 bg-black/20 px-3 py-2 text-sm text-white"/></label><label className="block text-xs"><span className="mb-1 block muted">Bulan pengamatan</span><select value={form.month} onChange={e=>update('month',Number(e.target.value))} className="w-full rounded-lg border border-white/10 bg-[#10251b] px-3 py-2 text-sm text-white">{Array.from({length:12},(_,i)=><option key={i+1} value={i+1}>{['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'][i]}</option>)}</select></label></div>
    <div className="mt-5 flex flex-wrap items-center gap-2"><label className="text-xs muted">Terapkan parameter non-DHT ke node: <select value={targetNode} onChange={e=>setTargetNode(e.target.value)} className="ml-2 rounded-lg border border-white/10 bg-[#10251b] px-2 py-2 text-white"><option>NODE-01</option><option>NODE-02</option></select></label><button type="button" onClick={saveNodeConfig} className="rounded-lg border border-emerald-500/40 px-3 py-2 text-xs text-emerald-200">Simpan parameter node</button><button disabled={loading} className="rounded-lg bg-emerald-500 px-4 py-2.5 text-sm font-bold text-[#062013] disabled:opacity-50">{loading?'Menghitung...':'Hitung FWI'}</button><button type="button" onClick={()=>{setForm({temperature:34.5,humidity:45,wind_speed:12,rainfall:0,ffmc_sebelumnya:85,dmc_sebelumnya:20,dc_sebelumnya:100,latitude:-7.25,month:new Date().getMonth()+1});setResult(null);setError('')}} className="rounded-lg border border-white/10 px-4 py-2.5 text-sm">Reset input</button></div>{configSaved&&<p className="mt-3 text-xs text-emerald-200">{configSaved}</p>}
   </form>{error&&<div className="mt-4 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-200">{error}</div>}</section>
  {result&&<section className="panel p-5"><div className="smallcaps">Hasil simulasi · sumber: fwi_model.pkl</div><div className="mt-3 grid gap-4 md:grid-cols-[1fr_2fr]"><div className="rounded-xl p-5" style={{background:(categoryColor[result.category]||'#4ade80')+'18',border:`1px solid ${categoryColor[result.category]||'#4ade80'}55`}}><div className="text-xs muted">Fire Weather Index</div><div className="my-2 text-5xl font-black" style={{color:categoryColor[result.category]}}>{Number(result.fwi).toFixed(2)}</div><div className="font-bold" style={{color:categoryColor[result.category]}}>{result.category}</div></div><div><div className="mb-3 font-semibold">Komponen perhitungan</div><div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{Object.entries(result.components||{}).map(([key,value])=><div key={key} className="rounded-lg bg-black/20 p-3"><div className="text-xs muted">{key}</div><div className="mt-1 text-xl font-bold">{Number(value).toFixed(2)}</div></div>)}</div></div></div><p className="mt-4 text-[11px] muted">Simulasi manual — bukan data sensor aktual dan bukan bukti terjadinya kebakaran.</p></section>}
  <section className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-4 text-xs muted"><b className="text-amber-200">Catatan satuan:</b> wind speed pada model ini dimasukkan dalam km/jam dan rainfall dalam mm/24 jam. Pastikan data input dan nilai kode sebelumnya berasal dari periode pengamatan yang sesuai.</section>
 </div>;
}
function Metric({icon:Icon,label,value,color,sub}){return <div className="panel p-4"><div className="mb-3 flex items-center justify-between"><span className="text-[11px] muted">{label}</span><Icon size={17} style={{color}}/></div><div className="metric" style={{color}}>{value}</div><div className="mt-1 text-[10px] muted">{sub}</div></div>}
function NodeCard({node,onClick}){
 const bad=node.sensorValid===false;
 return <button onClick={onClick} className="panel p-4 text-left transition hover:border-emerald-500/40">
  <div className="mb-4 flex items-center justify-between"><div><div className="smallcaps">Sensor station · {node.virtual?'VIRTUAL':'FISIK'}</div><div className="font-bold">{node.nodeId}</div></div><div className="flex gap-1.5"><span className="pill" style={{background:fireColors[node.fireState]+'20',color:fireColors[node.fireState]}}>{node.fireState}</span><span className="pill" style={{background:colors[node.hotspot]+'20',color:colors[node.hotspot]}}>Risiko {node.hotspot}</span></div></div>
  <div className="grid grid-cols-4 gap-2"><div><div className="text-[10px] muted">Suhu</div><div className="text-xl font-bold">{bad?'—':node.temperature}<small className="ml-1 text-xs muted">°C</small></div></div><div><div className="text-[10px] muted">Kelembapan</div><div className="text-xl font-bold">{bad?'—':node.humidity}<small className="ml-1 text-xs muted">%</small></div></div><div><div className="text-[10px] muted">LoRa</div><div className={`mt-1 text-sm font-bold ${node.loraConnected?'text-emerald-300':'text-red-300'}`}>{node.loraConnected?'ONLINE':'OFFLINE'}</div></div><div><div className="text-[10px] muted">FWI</div><div className="mt-1 text-sm font-bold text-amber-200">{Number.isFinite(node.fwi)?node.fwi.toFixed(2):'—'}</div><div className="text-[9px] muted">{node.fwiCategory||'menunggu data'}</div></div></div>
  {bad&&<div className="mt-2 text-[10px] text-amber-300">Sensor gagal dibaca — menampilkan status kebakaran saja</div>}
  {!node.loraConnected&&<div className="mt-2 text-[10px] text-red-300">OFFLINE — status lapangan tidak diketahui</div>}
  <div className="mt-3 text-[10px] muted">RSSI {node.rssi??'-'} dBm · SNR {node.snr??'-'} · {node.hop!=null?`${node.hop} hop`:'- hop'}{node.via&&node.via!==node.nodeId?` via ${node.via}`:''}</div>
  <div className="mt-3 flex justify-between border-t border-white/5 pt-3 text-[10px] muted"><span>Update {fmt(node.timestamp)}</span><span className="text-emerald-300">Lihat detail →</span></div>
 </button>}
function EventRow({e}){return <div className="flex items-start gap-3 rounded-lg bg-black/15 p-3"><span className="mt-1 h-2 w-2 shrink-0 rounded-full" style={{background:e.type==='danger'?'#ff4e4e':e.type==='warning'?'#f39b45':e.type==='pump'?'#57b8dc':'#48d597'}}/><div className="min-w-0 flex-1"><div className="text-xs">{e.message}</div><div className="mt-1 text-[10px] muted">{fmt(e.time)}</div></div></div>}
function FlowRow({label,state}){return <div className="flex items-center justify-between border-b border-white/5 py-2.5"><span className="text-xs">{label}</span><span className={`flex items-center gap-1.5 text-[10px] font-bold ${state?'text-emerald-300':'text-red-300'}`}><i className={`h-1.5 w-1.5 rounded-full ${state?'bg-emerald-400':'bg-red-400'}`}/>{state?'CONNECTED':'DISCONNECTED'}</span></div>}
function Detail({label,value}){return <div className="panel p-3"><div className="smallcaps">{label}</div><div className="mt-1 text-lg font-bold">{value}</div></div>}
export default App;
