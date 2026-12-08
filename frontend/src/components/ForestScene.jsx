import React, {useEffect, useMemo, useRef} from 'react';
import {Canvas, useFrame} from '@react-three/fiber';
import {OrbitControls, Html, Sparkles} from '@react-three/drei';
import * as THREE from 'three';

const palette={RENDAH:'#48d597',SEDANG:'#e7c64b',TINGGI:'#f39b45','SANGAT TINGGI':'#ff4e4e'};
function Tree({position,scale=1}){return <group position={position} scale={scale}><mesh position={[0,.55,0]}><cylinderGeometry args={[.09,.14,1.1,6]}/><meshStandardMaterial color="#62452c"/></mesh>{[0,0.45,.85].map((y,i)=><mesh key={i} position={[0,1.1+y*.65,0]}><coneGeometry args={[.72-i*.13,1.15,7]}/><meshStandardMaterial color={i===0?'#245b3d':i===1?'#1b4b34':'#153c2b'}/></mesh>)}</group>}
const firePalette={NORMAL:'#48d597',INDIKASI:'#e7c64b',TERKONFIRMASI:'#f39b45',PEMADAMAN:'#ff4e4e',PEMULIHAN:'#4fc3f7'};
export const NODE_POS={'NODE-01':[-4.2,0,1.4],'NODE-02':[4.4,0,-1.5]};
const GATEWAY_POS=[0,1.1,0];
/* Bola = risiko (hotspot), cincin luar = status kebakaran (fireState) */
function Sensor({node,position,onSelect}){
 const ref=useRef(),ring=useRef();
 const color=palette[node.hotspot]||palette.RENDAH,fireColor=firePalette[node.fireState]||firePalette.NORMAL;
 const burning=['TERKONFIRMASI','PEMADAMAN'].includes(node.fireState),offline=!node.loraConnected;
 useFrame(({clock})=>{
  const t=clock.elapsedTime;
  if(ref.current)ref.current.scale.setScalar(1+Math.sin(t*3)*.07);
  if(ring.current){ring.current.rotation.z=t*.8;ring.current.material.opacity=node.fireState==='INDIKASI'?(Math.sin(t*8)>0?1:.15):node.fireState==='NORMAL'?.35:.95}
 });
 return <group position={position} onClick={(e)=>{e.stopPropagation();onSelect(node.nodeId)}}>
  <mesh ref={ref} position={[0,.45,0]}><sphereGeometry args={[.23,20,20]}/><meshStandardMaterial color={offline?'#5f6b66':color} emissive={offline?'#000':color} emissiveIntensity={node.hotspot==='SANGAT TINGGI'?2:0.8}/></mesh>
  <mesh ref={ring} position={[0,.45,0]} rotation={[Math.PI/2,0,0]}><torusGeometry args={[.38,.035,10,40]}/><meshBasicMaterial color={fireColor} transparent/></mesh>
  <mesh position={[0,.1,0]}><cylinderGeometry args={[.06,.1,.5,8]}/><meshStandardMaterial color="#b8c9bb" metalness={.6}/></mesh>
  <Html distanceFactor={12} position={[0,1,0]}><div className="whitespace-nowrap rounded-md border border-white/15 bg-[#07130f]/90 px-2 py-1 text-[10px] font-bold text-white shadow-lg">{node.nodeId}{node.virtual?' · virtual':''}<div style={{color}}>Risiko {node.hotspot}</div>{Number.isFinite(node.fwi)&&<div style={{color:'#fbbf24'}}>FWI {node.fwi.toFixed(2)} · {node.fwiCategory||'terhitung'}</div>}{node.fireState!=='NORMAL'&&<div style={{color:fireColor}}>{node.fireState}</div>}{offline&&<div style={{color:'#ff8a8a'}}>OFFLINE</div>}</div></Html>
  {burning&&<><Sparkles count={45} scale={[2.2,2.2,2.2]} position={[0,1,0]} size={6} speed={1.6} color="#ff633d"/><pointLight position={[0,.8,0]} color="#ff5a2a" intensity={5} distance={4}/></>}
  {node.sim&&<WindArrow sim={node.sim}/>}
 </group>}
/* Panah angin: arah datang angin (meteorologi, 0° = utara = -z), panah menunjuk ke arah tiupan */
function WindArrow({sim}){
 if(!sim.windSpeed)return null;
 const len=.3+Math.min(30,sim.windSpeed)/30*1.5;
 const rot=-((sim.windDir+90)*Math.PI/180);
 return <group position={[0,1.75,0]} rotation={[0,rot,0]}>
  <mesh rotation={[0,0,-Math.PI/2]}><cylinderGeometry args={[.03,.03,len,8]}/><meshBasicMaterial color="#cfe8ff" transparent opacity={.85}/></mesh>
  <mesh position={[len/2+.1,0,0]} rotation={[0,0,-Math.PI/2]}><coneGeometry args={[.09,.22,10]}/><meshBasicMaterial color="#cfe8ff"/></mesh>
  <Html position={[-len/2,.2,0]} distanceFactor={14}><div className="whitespace-nowrap rounded bg-[#07130f]/80 px-1.5 py-0.5 text-[9px] text-sky-100">angin {sim.windSpeed} m/s · simulasi</div></Html>
 </group>}
function Gateway(){return <group position={[0,0,0]}><mesh position={[0,.65,0]}><boxGeometry args={[.55,.9,.45]}/><meshStandardMaterial color="#a7b8a9" metalness={.65} roughness={.3}/></mesh><mesh position={[0,1.35,0]}><cylinderGeometry args={[.035,.035,.55,8]}/><meshStandardMaterial color="#b6d3bd"/></mesh><mesh position={[0,1.65,0]}><sphereGeometry args={[.1,12,12]}/><meshStandardMaterial color="#6de5a7" emissive="#32c77e" emissiveIntensity={1.5}/></mesh><Html position={[0,2,0]} distanceFactor={12}><div className="whitespace-nowrap rounded bg-[#07130f]/90 px-2 py-1 text-[10px] font-bold text-emerald-200">LORA GATEWAY</div></Html></group>}

/* ===== Sistem pompa air: sprinkler per zona mengikuti node.ledSprinkler ===== */
const PUMP_POS=[1.3,0,2.1];
const SPRINKLERS={'NODE-01':[-3.2,0,2.3],'NODE-02':[3.4,0,-0.6]};
const WATER='#4fc3f7';
const pipePath=(to)=>[[PUMP_POS[0],.22,PUMP_POS[2]],[to[0],.22,PUMP_POS[2]],[to[0],.22,to[2]],[to[0],.9,to[2]]];
function Pipe({from,to,radius=.045}){
 const {pos,quat,len}=useMemo(()=>{const a=new THREE.Vector3(...from),b=new THREE.Vector3(...to);const d=b.clone().sub(a);const len=d.length();return {pos:a.clone().add(b).multiplyScalar(.5),len,quat:new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0),d.normalize())}},[from,to]);
 return <mesh position={pos} quaternion={quat}><cylinderGeometry args={[radius,radius,len,10]}/><meshStandardMaterial color="#7f8f99" metalness={.7} roughness={.35}/></mesh>
}
function PipeLine({points}){return <>{points.slice(1).map((p,i)=><Pipe key={i} from={points[i]} to={p}/>)}{points.slice(1,-1).map((p,i)=><mesh key={'j'+i} position={p}><sphereGeometry args={[.06,10,10]}/><meshStandardMaterial color="#6d7d87" metalness={.7} roughness={.35}/></mesh>)}</>}
function FlowDots({points,active,count=9}){
 const ref=useRef();const dummy=useMemo(()=>new THREE.Object3D(),[]);
 const path=useMemo(()=>{const v=points.map(p=>new THREE.Vector3(...p));const seg=[];let total=0;for(let i=1;i<v.length;i++){const l=v[i].distanceTo(v[i-1]);seg.push(l);total+=l}return {v,seg,total}},[points]);
 const phase=useRef(0);const vis=useRef(0);
 useFrame((_,dt)=>{
  if(!ref.current)return;
  vis.current+=((active?1:0)-vis.current)*Math.min(1,dt*5);
  if(active)phase.current=(phase.current+dt*.35)%1;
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
 const ref=useRef();const dummy=useMemo(()=>new THREE.Object3D(),[]);
 const seeds=useMemo(()=>Array.from({length:count},()=>({a:Math.random()*Math.PI*2,sp:.7+Math.random()*1.5,up:3+Math.random()*1.8,t:Math.random()*1.2,life:.8+Math.random()*.5})),[count]);
 const wet=useRef();const wetLevel=useRef(0);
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
  wetLevel.current+=((active?1:0)-wetLevel.current)*Math.min(1,dt*1.8);
  if(wet.current){wet.current.material.opacity=.22*wetLevel.current*(.8+Math.sin(performance.now()/300)*.2);wet.current.scale.setScalar(.6+wetLevel.current*.5)}
 });
 return <>
  <instancedMesh ref={ref} args={[null,null,count]}><sphereGeometry args={[.075,6,6]}/><meshBasicMaterial color="#9be3ff" transparent opacity={.85}/></instancedMesh>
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
function PumpStation({active}){
 const impeller=useRef(),body=useRef(),led=useRef(),spin=useRef(0),vib=useRef(0),waterRef=useRef();
 useFrame(({clock},dt)=>{
  const target=active?1:0;vib.current+=(target-vib.current)*Math.min(1,dt*4);
  spin.current+=dt*vib.current*18;
  if(impeller.current)impeller.current.rotation.z=spin.current;
  if(body.current)body.current.position.y=Math.sin(clock.elapsedTime*60)*.006*vib.current;
  if(led.current)led.current.material.emissiveIntensity=active?1.2+Math.sin(clock.elapsedTime*8)*.8:.1;
  if(waterRef.current){const lv=active?.55:.8;waterRef.current.scale.y+=(lv-waterRef.current.scale.y)*Math.min(1,dt*.8)}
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
  <Html position={[0,2.1,0]} distanceFactor={12}><div className="whitespace-nowrap rounded-md border px-2 py-1 text-[10px] font-bold shadow-lg" style={{background:'#07130fe6',borderColor:active?'#4fc3f799':'#ffffff26',color:active?'#8fdcff':'#9fb3a8'}}>POMPA AIR · {active?'ON':'OFF'}{active&&<div style={{color:'#ff7a7a'}}>Kebakaran terkonfirmasi</div>}</div></Html>
 </group>
}
function WaterSystem({nodes}){
 const active=nodes.some(n=>n.ledSprinkler);
 return <>
  <PumpStation active={active}/>
  {Object.entries(SPRINKLERS).map(([id,s])=>{const on=!!nodes.find(n=>n.nodeId===id)?.ledSprinkler;const pts=pipePath(s);return <group key={id}><PipeLine points={pts}/><FlowDots points={pts} active={on}/><Sprinkler position={s} active={on}/></group>})}
  {active&&<pointLight position={[PUMP_POS[0],1.5,PUMP_POS[2]]} color={WATER} intensity={6} distance={6}/>}
 </>
}

function Forest({nodes,onSelect}){const trees=useMemo(()=>Array.from({length:70},(_,i)=>{let a=i*2.399,r=2.5+(i%9)*.62;return [Math.cos(a)*r,0,Math.sin(a)*r]}).filter(([x,,z])=>Math.hypot(x-(PUMP_POS[0]-.5),z-(PUMP_POS[2]+.2))>2.1&&Object.values(SPRINKLERS).every(s=>Math.hypot(x-s[0],z-s[2])>1.4)),[]);return <><ambientLight intensity={1.2}/><directionalLight position={[8,12,5]} intensity={2}/><fog attach="fog" args={['#0a1d15',13,29]}/><mesh rotation={[-Math.PI/2,0,0]} position={[0,-.08,0]}><circleGeometry args={[16,64]}/><meshStandardMaterial color="#183c2b"/></mesh>{trees.map((p,i)=><Tree key={i} position={p} scale={.65+(i%4)*.13}/>)}<mesh rotation={[-Math.PI/2,0,0]} position={[0,-.045,0]}><ringGeometry args={[2.2,2.28,64]}/><meshBasicMaterial color="#547d5d"/></mesh><Gateway/><WaterSystem nodes={nodes}/>{nodes.map(n=>NODE_POS[n.nodeId]&&<Sensor key={n.nodeId} node={n} position={NODE_POS[n.nodeId]} onSelect={onSelect}/>)}{nodes.map(n=>NODE_POS[n.nodeId]&&<LoraLink key={'l'+n.nodeId} node={n}/>)}<OrbitControls makeDefault minDistance={7} maxDistance={24} maxPolarAngle={Math.PI/2.05}/></>}
const rssiColor=(r)=>r==null?'#6be6a2':r>-90?'#48d597':r>=-110?'#e7c64b':'#ff4e4e';
const up=(p)=>[p[0],.7,p[2]];
/* Garis LoRa node -> gateway; lewat node "via" jika multi-hop */
function LoraLink({node}){
 const via=node.hop>1&&node.via&&node.via!==node.nodeId&&NODE_POS[node.via];
 const pts=via?[up(NODE_POS[node.nodeId]),up(via),GATEWAY_POS]:[up(NODE_POS[node.nodeId]),GATEWAY_POS];
 return <Transmission points={pts} color={node.loraConnected?rssiColor(node.rssi):'#55615c'} active={node.loraConnected}/>
}
function Transmission({points,color,active=true}){
 const ref=useRef();const key=JSON.stringify(points);
 const geometry=useMemo(()=>new THREE.BufferGeometry().setFromPoints(points.map(p=>new THREE.Vector3(...p))),[key]);
 useEffect(()=>{ref.current?.computeLineDistances()},[geometry]);
 useFrame(({clock})=>{if(ref.current&&active)ref.current.material.dashOffset=-clock.elapsedTime*1.4});
 return <line ref={ref} geometry={geometry}><lineDashedMaterial color={color} dashSize={.22} gapSize={.16} transparent opacity={active?.9:.35}/></line>}
export default function ForestScene({nodes,onSelect}){return <div className="h-[390px] w-full overflow-hidden rounded-xl bg-[#0b2118]"><Canvas camera={{position:[10,10,13],fov:42}}><Forest nodes={nodes} onSelect={onSelect}/></Canvas></div>}
