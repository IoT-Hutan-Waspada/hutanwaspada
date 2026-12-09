import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

export const LEVELS=['RENDAH','SEDANG','TINGGI','SANGAT TINGGI'];
const MODEL_PATH=process.env.MODEL_PATH||path.join(path.dirname(fileURLToPath(import.meta.url)),'model.json');
// Debounce agar pompa tidak berkedip: naik cepat (2 pembacaan), turun lambat (3 pembacaan)
const UP_CONFIRM=Number(process.env.UP_CONFIRM||2), DOWN_CONFIRM=Number(process.env.DOWN_CONFIRM||3);

let model=null;
export function loadModel(){
 try{model=JSON.parse(fs.readFileSync(MODEL_PATH,'utf8'));console.log(`Model ML dimuat: ${model.trees.length} pohon (${MODEL_PATH})`)}
 catch{model=null;console.warn('model.json tidak ditemukan -> memakai klasifikasi ATURAN (fallback). Latih model dengan ml/train.py')}
 return model!==null;
}
export const hasModel=()=>model!==null;

// HARUS identik dengan ml/train.py
export const vpd=(t,rh)=>0.6108*Math.exp(17.27*t/(t+237.3))*(1-rh/100);
export function features(t,h,prevT){return [t,h,vpd(t,h),prevT==null?0:t-prevT]}

export function ruleLevel(t,h){
 return t>40&&h<38?3:t>36&&h<48?2:t>32&&h<62?1:0;
}
function predictProba(x){
 const out=new Array(LEVELS.length).fill(0);
 for(const tr of model.trees){
  let n=0;
  while(tr.left[n]!==-1)n=x[tr.feature[n]]<=tr.threshold[n]?tr.left[n]:tr.right[n];
  tr.value[n].forEach((p,i)=>{out[model.classIndex[i]]+=p/model.trees.length});
 }
 return out;
}

const state=new Map(); // nodeId -> {prevT, stable, pending, count}
export function classify(nodeId,t,h){
 const st=state.get(nodeId)||{prevT:null,stable:null,pending:null,count:0};
 let raw,confidence=null,source='rule';
 if(model){
  const p=predictProba(features(t,h,st.prevT));
  raw=p.indexOf(Math.max(...p));confidence=+p[raw].toFixed(2);source='ml';
 }else raw=ruleLevel(t,h);
 // Batas pengaman mutlak: tidak bergantung pada model
 if(t>=45&&h<=30&&raw<3){raw=3;source+='+safety'}
 // Debounce
 if(st.stable===null)st.stable=raw;
 else if(raw===st.stable){st.pending=null;st.count=0}
 else{
  if(st.pending===raw)st.count++;else{st.pending=raw;st.count=1}
  const need=raw>st.stable?UP_CONFIRM:DOWN_CONFIRM;
  if(st.count>=need){st.stable=raw;st.pending=null;st.count=0}
 }
 st.prevT=t;state.set(nodeId,st);
 return {hotspot:LEVELS[st.stable],riskLevel:LEVELS[st.stable],rawHotspot:LEVELS[raw],confidence,source};
}
export const _reset=()=>state.clear();
