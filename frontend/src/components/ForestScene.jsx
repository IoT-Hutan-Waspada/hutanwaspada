import React, {createContext, useContext, useEffect, useMemo, useRef, useState} from 'react';
import {Canvas, useFrame} from '@react-three/fiber';
import {OrbitControls, Html, Sparkles} from '@react-three/drei';
import * as THREE from 'three';
import {Pause, Play} from 'lucide-react';
import {RISK, FIRE, COLOR} from '../lib/risk';
import {useReducedMotion} from '../lib/useReducedMotion';

const palette=Object.fromEntries(RISK.map(r=>[r.key,r.color]));
const labelOf=Object.fromEntries(RISK.map(r=>[r.key,r.label]));
/* Animasi dekoratif hanya berjalan bila play (bawaan: dijeda, 1.md bagian 9); reduce = prefers-reduced-motion */
const Anim=createContext({play:false,reduce:false});
function Tree({position,scale=1}){return <group position={position} scale={scale}><mesh position={[0,.55,0]}><cylinderGeometry args={[.09,.14,1.1,6]}/><meshStandardMaterial color="#62452c"/></mesh>{[0,0.45,.85].map((y,i)=><mesh key={i} position={[0,1.1+y*.65,0]}><coneGeometry args={[.72-i*.13,1.15,7]}/><meshStandardMaterial color={i===0?'#245b3d':i===1?'#1b4b34':'#153c2b'}/></mesh>)}</group>}
const firePalette=FIRE;
export const NODE_POS={'NODE-01':[-4.2,0,1.4],'NODE-02':[7.0,0,-0.9]};
const GATEWAY=[0,0,0];
/* Relay virtual: HANYA ilustrasi jalur LoRa multi-hop (alat asli baru NODE-02, langsung ke gateway).
   Tidak punya sensor dan tidak menampilkan data. */
const RELAYS={'RELAY-V1':[6.2,0,-5.6],'RELAY-V2':[1.6,0,-5.0]};
const ROUTES={'NODE-02':['RELAY-V1','RELAY-V2']};
const S=1.25;                                  // skala model stasiun
const tip=(p)=>[p[0],2.45*S,p[2]];            // ujung antena LoRa
const routeOf=(id)=>[NODE_POS[id],...(ROUTES[id]||[]).map(r=>RELAYS[r]),GATEWAY].map(tip);

/* ===== Model stasiun (mengikuti ilustrasi alat) ===== */
const Ghost=createContext(false);
function Mat({color,metal=.2,rough=.6,...rest}){const g=useContext(Ghost);return <meshStandardMaterial color={color} metalness={metal} roughness={rough} transparent={g} opacity={g?.4:1} depthWrite={!g} {...rest}/>}
function Anemometer(){const r=useRef(),{play}=useContext(Anim);useFrame((_,dt)=>{if(play&&r.current)r.current.rotation.y+=dt*4});return <group position={[-.3,1.95,.05]}>
 <mesh position={[0,.15,0]}><cylinderGeometry args={[.012,.012,.3,6]}/><Mat color="#9aa4a8" metal={.7}/></mesh>
 <group ref={r} position={[0,.32,0]}>{[0,1,2].map(i=><group key={i} rotation={[0,i*2.094,0]}><mesh position={[.07,0,0]} rotation={[0,0,Math.PI/2]}><cylinderGeometry args={[.007,.007,.14,5]}/><Mat color="#9aa4a8" metal={.7}/></mesh><mesh position={[.14,0,0]}><sphereGeometry args={[.035,10,8]}/><Mat color="#3a4246"/></mesh></group>)}</group>
</group>}
function WindVane(){const r=useRef(),{play}=useContext(Anim);useFrame(({clock})=>{if(play&&r.current)r.current.rotation.y=Math.sin(clock.elapsedTime*.4)*.6});return <group position={[.42,1.55,.05]}>
 <mesh position={[-.1,0,0]} rotation={[0,0,Math.PI/2]}><cylinderGeometry args={[.02,.02,.2,8]}/><Mat color="#b7bfc3" metal={.7}/></mesh>
 <group ref={r} position={[.02,.06,0]}><mesh position={[0,.05,0]} rotation={[0,0,Math.PI/2]}><cylinderGeometry args={[.008,.008,.34,5]}/><Mat color="#9aa4a8"/></mesh><mesh position={[-.19,.05,0]} rotation={[0,0,Math.PI/2]}><coneGeometry args={[.03,.07,8]}/><Mat color="#9aa4a8"/></mesh><mesh position={[.16,.08,0]}><boxGeometry args={[.1,.1,.01]}/><Mat color="#b7bfc3"/></mesh></group>
</group>}
function RadiationShield(){return <group position={[-.42,1.05,0]}>
 <mesh position={[.16,.1,0]}><boxGeometry args={[.2,.035,.035]}/><Mat color="#b7bfc3" metal={.7}/></mesh>
 {Array.from({length:7},(_,i)=><mesh key={i} position={[0,i*.04,0]}><cylinderGeometry args={[.12,.12,.022,20]}/><Mat color="#efeee8"/></mesh>)}
 <mesh position={[0,.29,0]}><sphereGeometry args={[.12,16,8,0,Math.PI*2,0,Math.PI/2]}/><Mat color="#f4f3ee"/></mesh>
</group>}
function RainGauge(){return <group position={[.38,.82,.14]}>
 <mesh position={[-.14,.1,0]}><boxGeometry args={[.12,.05,.05]}/><Mat color="#b7bfc3" metal={.7}/></mesh>
 <mesh><cylinderGeometry args={[.1,.1,.3,20]}/><Mat color="#2b2f31" rough={.4}/></mesh>
 <mesh position={[0,.2,0]}><cylinderGeometry args={[.14,.1,.1,20,1,true]}/><Mat color="#33383a" side={THREE.DoubleSide}/></mesh>
</group>}
/** Tiang + dudukan + kotak kontrol + panel surya + antena; sensor hanya pada node asli. */
function StationModel({led='#6b7d73',ledRef,sensors=true}){return <group scale={S}>
 <mesh position={[0,.025,0]}><cylinderGeometry args={[.32,.34,.05,24]}/><Mat color="#aab3b7" metal={.7} rough={.35}/></mesh>
 <mesh position={[0,.65,0]}><cylinderGeometry args={[.045,.05,1.25,12]}/><Mat color="#c3cacd" metal={.75} rough={.3}/></mesh>
 <mesh position={[0,.62,0]}><cylinderGeometry args={[.07,.07,.07,12]}/><Mat color="#8e989c" metal={.7}/></mesh>
 <mesh position={[0,1.5,0]}><boxGeometry args={[.46,.6,.3]}/><Mat color="#e6e2d4" rough={.7}/></mesh>
 <mesh ref={ledRef} position={[.12,1.66,.155]}><sphereGeometry args={[.035,12,12]}/><meshStandardMaterial color={led} emissive={led} emissiveIntensity={1.4}/></mesh>
 <group position={[0,1.92,-.02]} rotation={[-.6,0,0]}>
  <mesh><boxGeometry args={[.66,.02,.52]}/><Mat color="#cfd5d8" metal={.6}/></mesh>
  <mesh position={[0,.012,0]}><boxGeometry args={[.6,.012,.46]}/><Mat color="#1f3f7a" metal={.5} rough={.25}/></mesh>
 </group>
 <mesh position={[-.17,2.12,-.13]}><cylinderGeometry args={[.012,.016,.5,8]}/><Mat color="#202426"/></mesh>
 <mesh position={[-.17,2.4,-.13]}><sphereGeometry args={[.025,8,8]}/><Mat color="#202426"/></mesh>
 {sensors&&<><Anemometer/><WindVane/><RadiationShield/><RainGauge/></>}
</group>}

/* Node asli: LED kotak = risiko (hotspot XGBoost), cincin tanah = status kebakaran */
function Sensor({node,position}){
 const led=useRef(),ring=useRef(),{play,reduce}=useContext(Anim);
 const offline=!node.loraConnected;
 const color=palette[node.hotspot]||COLOR.unknown,fireColor=offline?COLOR.unknown:firePalette[node.fireState]||firePalette.NORMAL;
 const burning=['TERKONFIRMASI','PEMADAMAN'].includes(node.fireState);
 useFrame(({clock})=>{
  const t=clock.elapsedTime;
  if(led.current)led.current.material.emissiveIntensity=offline?0:play?1.2+Math.sin(t*(node.hotspot==='SANGAT TINGGI'?10:3))*.8:1.4;
  // kedip INDIKASI = status (tetap jalan), kecuali reduced motion: kuning statis
  if(ring.current){if(play)ring.current.rotation.z=t*.8;ring.current.material.opacity=node.fireState==='INDIKASI'&&!reduce?(Math.sin(t*8)>0?1:.15):node.fireState==='NORMAL'||offline?.35:.95}
 });
 return <group position={position}>
  <StationModel led={offline?COLOR.unknown:color} ledRef={led}/>
  <mesh ref={ring} position={[0,.04,0]} rotation={[Math.PI/2,0,0]}><torusGeometry args={[.55,.03,10,48]}/><meshBasicMaterial color={fireColor} transparent/></mesh>
  <Html center position={[0,3.25*S,0]}><div className="flex items-center gap-1.5 whitespace-nowrap rounded-md border border-line bg-surface px-2 py-1 text-xs font-semibold text-ink shadow-sm"><i className="h-2 w-2 rounded-full" style={{background:offline?COLOR.unknown:color}}/>{node.nodeId}<span style={{color:offline?COLOR.unknown:color}}>{offline?'tidak diketahui':labelOf[node.hotspot]||'-'}</span></div></Html>
  {burning&&!offline&&<><Sparkles count={45} scale={[2.2,2.2,2.2]} position={[0,1,0]} size={6} speed={play?1.6:0} color={COLOR.danger}/><pointLight position={[0,.8,0]} color="#ff5a2a" intensity={5} distance={4}/></>}
 </group>}
/* Relay virtual: transparan, LED menyala saat paket ilustrasi lewat */
function Relay({id,position,index,progress}){
 const led=useRef();
 useFrame(()=>{if(led.current){const on=Math.abs(progress.current-index)<.3;led.current.material.emissiveIntensity=on?3:.25;led.current.scale.setScalar(on?1.8:1)}});
 return <group position={position}><Ghost.Provider value={true}><StationModel led={COLOR.info} ledRef={led} sensors={false}/></Ghost.Provider>
  <Html center position={[0,2.75*S,0]}><div className="whitespace-nowrap rounded border border-dashed border-control bg-bg px-1.5 py-0.5 text-xs text-muted" title="Relay virtual: ilustrasi jalur multi-hop, bukan alat">{id} · virtual</div></Html>
 </group>}
function Gateway({progress,hops}){
 const led=useRef(),{play}=useContext(Anim);
 useFrame(({clock})=>{if(led.current){const on=Math.abs(progress.current-hops)<.35;led.current.material.emissiveIntensity=on?3.5:play?1.2+Math.sin(clock.elapsedTime*2)*.3:1.2}});
 return <group position={GATEWAY}><StationModel led={COLOR.ok} ledRef={led} sensors={false}/><Html center position={[0,2.75*S,0]}><div className="whitespace-nowrap rounded border border-line bg-bg px-1.5 py-0.5 text-xs font-semibold text-ink">Gateway · NODE-03</div></Html></group>}
/* Paket telemetri: melompat per hop setiap kali data asli diterima (trigger = seq/timestamp) */
const HOP_SEC=.9;
function HopPacket({points,trigger,progress}){
 const ref=useRef(),light=useRef(),start=useRef(null),{play}=useContext(Anim);
 const v=useMemo(()=>points.map(p=>new THREE.Vector3(...p)),[JSON.stringify(points)]);
 useEffect(()=>{if(trigger!=null)start.current=null},[trigger]);
 useFrame(({clock})=>{
  if(!ref.current)return;
  if(!play){progress.current=-1;ref.current.visible=light.current.visible=false;return}
  if(start.current===null)start.current=trigger==null?-1e9:clock.elapsedTime;
  const hops=v.length-1,p=(clock.elapsedTime-start.current)/HOP_SEC;
  const live=p>=0&&p<=hops;progress.current=live?p:-1;
  ref.current.visible=light.current.visible=live;
  if(!live)return;
  const k=Math.min(hops-1,Math.floor(p)),f=p-k;
  ref.current.position.lerpVectors(v[k],v[k+1],f).setY(ref.current.position.y+Math.sin(f*Math.PI)*.6);
  light.current.position.copy(ref.current.position);
 });
 return <><mesh ref={ref}><sphereGeometry args={[.11,16,16]}/><meshBasicMaterial color={COLOR.info}/></mesh><pointLight ref={light} color={COLOR.info} intensity={4} distance={3}/></>}

/* ===== Sistem pompa air: sprinkler per zona mengikuti node.ledSprinkler ===== */
const PUMP_POS=[1.3,0,2.1];
const SPRINKLERS={'NODE-01':[-3.2,0,2.3],'NODE-02':[5.6,0,0.6]};
const WATER=COLOR.info;
const pipePath=(to)=>[[PUMP_POS[0],.22,PUMP_POS[2]],[to[0],.22,PUMP_POS[2]],[to[0],.22,to[2]],[to[0],.9,to[2]]];
function Pipe({from,to,radius=.045}){
 const {pos,quat,len}=useMemo(()=>{const a=new THREE.Vector3(...from),b=new THREE.Vector3(...to);const d=b.clone().sub(a);const len=d.length();return {pos:a.clone().add(b).multiplyScalar(.5),len,quat:new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0),d.normalize())}},[from,to]);
 return <mesh position={pos} quaternion={quat}><cylinderGeometry args={[radius,radius,len,10]}/><meshStandardMaterial color="#7f8f99" metalness={.7} roughness={.35}/></mesh>
}
function PipeLine({points}){return <>{points.slice(1).map((p,i)=><Pipe key={i} from={points[i]} to={p}/>)}{points.slice(1,-1).map((p,i)=><mesh key={'j'+i} position={p}><sphereGeometry args={[.06,10,10]}/><meshStandardMaterial color="#6d7d87" metalness={.7} roughness={.35}/></mesh>)}</>}
function FlowDots({points,active,count=9}){
 const ref=useRef();const dummy=useMemo(()=>new THREE.Object3D(),[]);
 const path=useMemo(()=>{const v=points.map(p=>new THREE.Vector3(...p));const seg=[];let total=0;for(let i=1;i<v.length;i++){const l=v[i].distanceTo(v[i-1]);seg.push(l);total+=l}return {v,seg,total}},[points]);
 const phase=useRef(0);const vis=useRef(0),{play}=useContext(Anim);
 useFrame((_,dt)=>{
  if(!ref.current)return;
  vis.current+=((active?1:0)-vis.current)*Math.min(1,dt*5);
  if(active&&play)phase.current=(phase.current+dt*.35)%1;
  for(let i=0;i<count;i++){
   let d=((i/count+phase.current)%1)*path.total,k=0;
   while(k<path.seg.length-1&&d>path.seg[k]){d-=path.seg[k];k++}
   dummy.position.lerpVectors(path.v[k],path.v[k+1],Math.min(1,d/path.seg[k]));
   dummy.scale.setScalar(vis.current);dummy.updateMatrix();ref.current.setMatrixAt(i,dummy.matrix);
  }
  ref.current.instanceMatrix.needsUpdate=true;
 });
 return <instancedMesh ref={ref} args={[null,null,count]}><sphereGeometry args={[.055,8,8]}/><meshBasicMaterial color={WATER}/></instancedMesh>
}
function Spray({position,active,count=80}){
 const wetOn=active;
 const ref=useRef();const dummy=useMemo(()=>new THREE.Object3D(),[]);
 const seeds=useMemo(()=>Array.from({length:count},()=>({a:Math.random()*Math.PI*2,sp:.7+Math.random()*1.5,up:3+Math.random()*1.8,t:Math.random()*1.2,life:.8+Math.random()*.5})),[count]);
 const wet=useRef();const wetLevel=useRef(0),{reduce}=useContext(Anim);
 active=active&&!reduce;// semprotan = status, tetapi diam saat reduced motion (genangan biru tetap tampil)
 useFrame((_,dt)=>{
  if(!ref.current)return;dt=Math.min(dt,.05);
  seeds.forEach((s,i)=>{
   s.t+=dt;
   if(s.t>=s.life){if(active){s.t=0;s.a=Math.random()*Math.PI*2}else{dummy.scale.setScalar(0);dummy.updateMatrix();ref.current.setMatrixAt(i,dummy.matrix);return}}
   const x=Math.cos(s.a)*s.sp*s.t,z=Math.sin(s.a)*s.sp*s.t,y=s.up*s.t-6*s.t*s.t;
   dummy.position.set(position[0]+x,Math.max(.02,position[1]+y),position[2]+z);
   dummy.scale.setScalar(.7+Math.random()*.0);dummy.updateMatrix();ref.current.setMatrixAt(i,dummy.matrix);
  });
  ref.current.instanceMatrix.needsUpdate=true;
  wetLevel.current+=((active||wetOn?1:0)-wetLevel.current)*Math.min(1,dt*1.8);
  if(wet.current){wet.current.material.opacity=.22*wetLevel.current;wet.current.scale.setScalar(.6+wetLevel.current*.5)}
 });
 return <>
  <instancedMesh ref={ref} visible={active} args={[null,null,count]}><sphereGeometry args={[.075,6,6]}/><meshBasicMaterial color="#9be3ff" transparent opacity={.85}/></instancedMesh>
  <mesh ref={wet} rotation={[-Math.PI/2,0,0]} position={[position[0],.02,position[2]]}><circleGeometry args={[1.9,40]}/><meshBasicMaterial color={WATER} transparent opacity={0} depthWrite={false}/></mesh>
 </>
}
function Sprinkler({position,active}){
 return <group position={position}>
  <mesh position={[0,.45,0]}><cylinderGeometry args={[.035,.045,.9,8]}/><meshStandardMaterial color="#7f8f99" metalness={.7}/></mesh>
  <mesh position={[0,.95,0]}><cylinderGeometry args={[.09,.07,.12,10]}/><meshStandardMaterial color={active?WATER:'#5c6a72'} emissive={active?WATER:'#000'} emissiveIntensity={active?.8:0}/></mesh>
  <Spray position={[0,.98,0]} active={active}/>
 </group>
}
function PumpStation({active,water}){
 const impeller=useRef(),body=useRef(),led=useRef(),spin=useRef(0),vib=useRef(0),waterRef=useRef(),{play}=useContext(Anim);
 useFrame(({clock},dt)=>{
  const target=active&&play?1:0;vib.current+=(target-vib.current)*Math.min(1,dt*4);
  spin.current+=dt*vib.current*18;
  if(impeller.current)impeller.current.rotation.z=spin.current;
  if(body.current)body.current.position.y=Math.sin(clock.elapsedTime*60)*.006*vib.current;
  if(led.current)led.current.material.emissiveIntensity=active?(play?1.2+Math.sin(clock.elapsedTime*8)*.8:1.4):.1;
  // level air tidak diukur (null): tangki tampil kosong, label "-"
  if(waterRef.current){const lv=Math.max(.001,(water??0)/100);waterRef.current.scale.y+=(lv-waterRef.current.scale.y)*Math.min(1,dt*2);waterRef.current.position.y=.05-(1-waterRef.current.scale.y)*.55}
 });
 return <group position={PUMP_POS}>
  {/* tangki air */}
  <group position={[-.95,0,.35]}>
   <mesh position={[0,.6,0]}><cylinderGeometry args={[.55,.55,1.2,24]}/><meshStandardMaterial color="#cfd8dc" transparent opacity={.45} metalness={.2} roughness={.2}/></mesh>
   <mesh ref={waterRef} position={[0,.05,0]} scale={[1,.8,1]}><cylinderGeometry args={[.5,.5,1.1,24]}/><meshStandardMaterial color={WATER} transparent opacity={.7}/></mesh>
   <mesh position={[.55,.22,-.2]} rotation={[0,0,Math.PI/2]}><cylinderGeometry args={[.05,.05,.35,8]}/><meshStandardMaterial color="#7f8f99" metalness={.7}/></mesh>
  </group>
  {/* rumah pompa */}
  <group ref={body}>
   <mesh position={[0,.18,0]}><boxGeometry args={[.9,.36,.55]}/><meshStandardMaterial color="#37474f" metalness={.5} roughness={.5}/></mesh>
   <mesh position={[-.18,.55,0]} rotation={[0,0,Math.PI/2]}><cylinderGeometry args={[.22,.22,.5,20]}/><meshStandardMaterial color="#1e88e5" metalness={.45} roughness={.35}/></mesh>
   <mesh position={[.3,.5,0]}><cylinderGeometry args={[.27,.27,.22,24]}/><meshStandardMaterial color="#546e7a" metalness={.7} roughness={.3}/></mesh>
   <group ref={impeller} position={[.3,.5,.12]}>{[0,1,2,3].map(i=><mesh key={i} rotation={[0,0,i*Math.PI/2]}><boxGeometry args={[.42,.05,.03]}/><meshStandardMaterial color="#cfd8dc" metalness={.8}/></mesh>)}</group>
   <mesh ref={led} position={[-.38,.9,0]}><sphereGeometry args={[.06,10,10]}/><meshStandardMaterial color={active?WATER:'#6b3b3b'} emissive={active?WATER:'#ff5252'} emissiveIntensity={.1}/></mesh>
  </group>
  <mesh position={[-.62,.18,.2]} rotation={[0,0,Math.PI/2]}><cylinderGeometry args={[.045,.045,.3,8]}/><meshStandardMaterial color="#7f8f99" metalness={.7}/></mesh>
  <Html center position={[0,2.1,0]}><div className="whitespace-nowrap rounded border border-line bg-bg px-2 py-1 text-xs font-semibold" style={{color:active?COLOR.info:COLOR.muted}}>Sprinkler: {active?'menyiram':'siaga'}<div className="font-normal text-muted">Tadah hujan {water==null?'-':water<=0?'habis (simulasi)':`${water}% (simulasi)`}</div>{active&&water!=null&&water<=0&&<div style={{color:COLOR.danger}}>Sprinkler tidak bisa menyemprot</div>}</div></Html>
 </group>
}
function WaterSystem({nodes,water}){
 const active=nodes.some(n=>n.ledSprinkler);
 return <>
  <PumpStation active={active} water={water}/>
  {Object.entries(SPRINKLERS).filter(([id])=>nodes.some(n=>n.nodeId===id)).map(([id,s])=>{const on=!!nodes.find(n=>n.nodeId===id)?.ledSprinkler&&!(water!=null&&water<=0);const pts=pipePath(s);return <group key={id}><PipeLine points={pts}/><FlowDots points={pts} active={on}/><Sprinkler position={s} active={on}/></group>})}
  {active&&<pointLight position={[PUMP_POS[0],1.5,PUMP_POS[2]]} color={WATER} intensity={6} distance={6}/>}
 </>
}

const STATIONS=[GATEWAY,...Object.values(NODE_POS),...Object.values(RELAYS)];
function Forest({nodes,water}){const progress=useRef(-1);const hops=(ROUTES['NODE-02']||[]).length+1;const trees=useMemo(()=>Array.from({length:70},(_,i)=>{let a=i*2.399,r=2.5+(i%9)*.62;return [Math.cos(a)*r,0,Math.sin(a)*r]}).filter(([x,,z])=>Math.hypot(x-(PUMP_POS[0]-.5),z-(PUMP_POS[2]+.2))>2.1&&Object.values(SPRINKLERS).every(s=>Math.hypot(x-s[0],z-s[2])>1.4)&&STATIONS.every(s=>Math.hypot(x-s[0],z-s[2])>1.1)),[]);return <><ambientLight intensity={1.2}/><directionalLight position={[8,12,5]} intensity={2}/><color attach="background" args={['#E8EFE9']}/><fog attach="fog" args={['#E8EFE9',16,34]}/><mesh rotation={[-Math.PI/2,0,0]} position={[0,-.08,0]}><circleGeometry args={[16,64]}/><meshStandardMaterial color="#A9C9A2"/></mesh>{trees.map((p,i)=><Tree key={i} position={p} scale={.65+(i%4)*.13}/>)}<mesh rotation={[-Math.PI/2,0,0]} position={[0,-.045,0]}><ringGeometry args={[2.2,2.28,64]}/><meshBasicMaterial color="#7FA383"/></mesh>{/* shortcut: Html drei pertama di scene selalu tampil kosong (bug mount); penampung ini menyerapnya */}<Html/><Gateway progress={progress} hops={hops}/>{Object.entries(RELAYS).map(([id,p])=><Relay key={id} id={id} position={p} index={1+(ROUTES['NODE-02']||[]).indexOf(id)} progress={progress}/>)}<WaterSystem nodes={nodes} water={water}/>{nodes.map(n=>NODE_POS[n.nodeId]&&<Sensor key={n.nodeId} node={n} position={NODE_POS[n.nodeId]}/>)}{nodes.map(n=>NODE_POS[n.nodeId]&&<LoraLink key={'l'+n.nodeId} node={n}/>)}{nodes.filter(n=>n.nodeId==='NODE-02').map(n=><HopPacket key={'p'+n.nodeId} points={routeOf(n.nodeId)} trigger={n.loraConnected?(n.seq??n.timestamp):null} progress={progress}/>)}<OrbitControls makeDefault target={[3,1,-1.2]} minDistance={4} maxDistance={24} maxPolarAngle={Math.PI/2.05}/></>}
const rssiColor=(r)=>r==null||r>-90?COLOR.ok:r>=-110?COLOR.warn:COLOR.danger;
/* Garis LoRa node -> relay -> gateway (rute ROUTES; relay virtual = ilustrasi) */
function LoraLink({node}){
 const pts=routeOf(node.nodeId);
 return <Transmission points={pts} color={node.loraConnected?rssiColor(node.rssi):COLOR.unknown} active={node.loraConnected}/>
}
function Transmission({points,color,active=true}){
 const ref=useRef(),{play}=useContext(Anim);const key=JSON.stringify(points);
 const geometry=useMemo(()=>new THREE.BufferGeometry().setFromPoints(points.map(p=>new THREE.Vector3(...p))),[key]);
 useEffect(()=>{ref.current?.computeLineDistances()},[geometry]);
 useFrame(({clock})=>{if(ref.current&&active&&play)ref.current.material.dashOffset=-clock.elapsedTime*1.4});
 return <line ref={ref} geometry={geometry}><lineDashedMaterial color={color} dashSize={.22} gapSize={.16} transparent opacity={active?.9:.35}/></line>}
export default function ForestScene({nodes,water=null}){
 const reduce=useReducedMotion();
 const [play,setPlay]=useState(false);   // bawaan: dijeda; tombol tetap bisa memutar walau reduced motion
 const narrow=typeof window!=='undefined'&&window.innerWidth<640;
 return <div className="relative min-h-[360px] w-full flex-1 bg-surface-2 lg:min-h-[520px]">
  <button type="button" className="btn absolute right-3 top-3 z-10 inline-flex items-center gap-2 bg-surface" aria-pressed={play} onClick={()=>setPlay(p=>!p)}>{play?<Pause size={16} aria-hidden="true"/>:<Play size={16} aria-hidden="true"/>}{play?'Jeda animasi':'Putar animasi'}</button>
  <div role="img" aria-label="Digital twin hutan. Ringkasan status ada di panel Status saat ini." className="absolute inset-0"><Canvas camera={narrow?{position:[11,8,10],fov:48}:{position:[10,6.5,7.5],fov:40}}><Anim.Provider value={{play,reduce}}><Forest nodes={nodes} water={water}/></Anim.Provider></Canvas></div>
 </div>}
