// @ts-check
import {pocketContains,vectorPocketAt,vectorPocketRings,toggleVectorPocket} from '../geometry/vector-pockets.js';
import {pointOnFixturePlane} from '../safety/fixtures-view.js';
import {vcarvePick,vcarveRegions} from '../cam/2d/vector-vcarve.js';
import {displayLength} from './unit-display.js';
import {measureSuffix} from './units.js';
import {dxfPaths,dxfTracePaths} from '../importers/dxf.js';
import {resolveProfileGeometry} from '../cam/2d/profile-2d.js';
import {cavitySectionOpenings} from '../cam/3d/cavity.js';
import {adaptive2DPlanarFloor} from '../cam/adaptive/adaptive-2d-floor.js';

const openings=new WeakMap();
const floors=new WeakMap();

export function meshPocketOutlines(model,z=undefined){
 const cached=openings.get(model);
 if(cached&&Object.is(cached.z,z))return cached.items;
 let items;
 try{items=cavitySectionOpenings(model,z);}
 catch{items=[];}
 openings.set(model,{z,items});
 return items;
}

export function meshPocketFloor(model,cavity){
 const cached=floors.get(cavity);
 if(cached?.model===model)return cached.z;
 let z=null;
 try{z=adaptive2DPlanarFloor(model,cavity,-Infinity);}
 catch{/* A closed opening does not prove it has a planar floor. */}
 floors.set(cavity,{model,z});
 return z;
}

const pointers=new WeakMap();

/** @param {{clientX:number,clientY:number}|null} [event] */
export function pocketPointer(canvas,event=null){
 if(!event)return pointers.delete(canvas);
 const bounds=canvas.getBoundingClientRect();
 pointers.set(canvas,[event.clientX-bounds.left,event.clientY-bounds.top]);
 return true;
}

function drawingHits(paths,project,nearest,x,y){
 const hits=[];
 for(const path of paths){
  const screen=path.chains.map(chain=>chain.map(point=>project([...point,0])));
  const {distance}=nearest([x,y],screen);
  if(distance<=10)hits.push({path,distance});
 }
 return hits.sort((a,b)=>a.distance-b.distance);
}

function pickVRegion(model,hits,project,x,y){
 if(hits[0]?.distance<1){
  if(hits[1]?.distance<1)throw Error('Os contornos se cruzam, se tocam ou são ambíguos.');
  const id=hits[0].path.id;
  vcarveRegions(model.dxf,[id]);
  return id;
 }
 const xy=pointOnFixturePlane(project,x,y,0);
 if(!xy)throw Error('Selecione uma região fechada do desenho.');
 return vcarvePick(model.dxf,xy);
}

export function pickDrawingPath({model,operation,ids,project,nearest,x,y,segments,loopOnly,readParameters}){
 const traces=operation==='trace'||operation==='chamfer';
 const candidates=traces&&segments?dxfTracePaths(model.dxf).segments:dxfPaths(model.dxf);
 const hits=drawingHits(candidates,project,nearest,x,y);
 if(operation==='vcarve'){
  const id=pickVRegion(model,hits,project,x,y);
  return ids.includes(id)?ids.filter(value=>value!==id):[...ids,id];
 }
 const hit=hits[0];
 if(!hit)return null;
 if(hits[1]&&hits[1].distance-hit.distance<.5)throw Error('Há mais de um caminho neste ponto. Clique em um segmento exclusivo.');
 const {id,kind}=hit.path;
 if(loopOnly&&kind==='open')throw Error('A cadeia está aberta. Escolha Cadeia para selecionar um trecho aberto.');
 if(kind!=='closed'&&(kind!=='open'||!traces))
  throw Error(kind==='open'?'O caminho está aberto. Use Trace para gravá-lo.':'O caminho está ramificado.');
 if(!traces)resolveProfileGeometry(model,{...readParameters(),dxfProfileIds:[id],profileOffsetEnabled:false},undefined);
 if(ids.includes(id))return ids.filter(value=>value!==id);
 if(!traces)return [...ids,id];
 const {byId}=dxfTracePaths(model.dxf);
 const kept=ids.filter(value=>value!==hit.path.parentId&&byId.get(value)?.parentId!==id);
 return [...kept,id];
}

function drawingHit(model,project,nearest,x,y){
 const hits=drawingHits(dxfPaths(model.dxf),project,nearest,x,y);
 if(hits[0]?.distance<=1.5){
  if(hits[1]&&hits[1].distance-hits[0].distance<.5)
   throw Error('Há mais de um caminho neste ponto. Clique em um segmento exclusivo.');
  return hits[0].path.id;
 }
 return vectorPocketAt(model,pointOnFixturePlane(project,x,y,0));
}

export function pickDrawingPocket(model,p,project,nearest,x,y){
 const id=drawingHit(model,project,nearest,x,y);
 const selection=toggleVectorPocket(model,p,id);
 if(!p.dxfProfileIds.includes(id)){
  const islands=selection.dxfPocketIslands?.find(group=>group.id===id)?.islands??[];
  resolveProfileGeometry(model,{...p,dxfProfileIds:[id,...islands],profileOffsetEnabled:false},undefined);
 }
 return selection;
}

function paintRegion(ctx,project,loops,z,selected,hovered){
 const outline=loop=>{
  ctx.beginPath();
  trace(loop);
 };
 const trace=loop=>{
  loop.forEach((pt,index)=>{
   const [x,y]=project([pt[0],pt[1],z]);
   if(index)ctx.lineTo(x,y);
   else ctx.moveTo(x,y);
  });
  ctx.closePath();
 };
 if(selected||hovered){
  ctx.beginPath();
  for(const loop of loops)trace(loop);
  ctx.fillStyle=selected?'rgba(239,97,186,.29)':'rgba(255,202,62,.23)';
  ctx.fill('evenodd');
 }
 outline(loops[0]);
 ctx.lineWidth=hovered?3.5:selected?2.8:1.7;
 ctx.strokeStyle=hovered?'#ffd24c':selected?'#ffb6f2':'#71d5ff';
 ctx.stroke();
 if(!hovered&&!selected&&loops.length===1)return;
 ctx.setLineDash([5,3]);
 ctx.strokeStyle='#60f2aa';
 ctx.lineWidth=2.5;
 for(const loop of loops.slice(1)){
  outline(loop);
  ctx.stroke();
 }
 ctx.setLineDash([]);
}

function paintDrawing(ctx,model,project,p,point,nearest){
 const rings=vectorPocketRings(model);
 const selected=new Set(p.dxfProfileIds);
 const preserved=new Map((p.dxfPocketIslands??[]).map(group=>[group.id,group.islands]));
 let hover;
 if(point)try{
  const id=drawingHit(model,project,nearest,point[0],point[1]);
  toggleVectorPocket(model,p,id);
  hover=id;
 }catch{/* A click reports ambiguous geometry. */}
 for(const ring of rings.values()){
  if(ring.invalid&&!selected.has(ring.id)){
   ctx.beginPath();
   ring.points.forEach(([x,y],i)=>{
    const point=project([x,y,0]);
    if(i)ctx.lineTo(point[0],point[1]);
    else ctx.moveTo(point[0],point[1]);
   });
   ctx.lineWidth=1.5;
   ctx.strokeStyle='#e4a552';
   ctx.stroke();
   continue;
  }
  if(!selected.has(ring.id)&&hover!==ring.id)continue;
  const holes=selected.has(ring.id)?preserved.get(ring.id)??[]:ring.islands;
  const loops=[ring.points,...holes.map(id=>rings.get(id).points)];
  paintRegion(ctx,project,loops,0,selected.has(ring.id),hover===ring.id);
 }
}

export function paintPocketSelection({canvas,ctx,project,model,p,picking,getFloors,hitFloor,nearest,sameCavity,topView}){
 const point=picking?pointers.get(canvas):null;
 ctx.save();
 try{
  if(p.areaMode==='dxf-profile'){
   paintDrawing(ctx,model,project,p,point,nearest);
   return;
  }
  const cad=p.areaMode==='cad-pocket';
  const chosen=cad?p.cadPockets??(p.cadPocket?[p.cadPocket]:[]):p.areaCavities??[];
  const height=p.cavityHeightMode==='manual'?p.cavityHeight:undefined;
  const available=picking?(cad?getFloors():meshPocketOutlines(model,height)):[];
  const xy=point&&topView&&!cad?pointOnFixturePlane(project,point[0],point[1],0):null;
  const floor=point&&cad?hitFloor(point[0],point[1],true):null;
  const same=(a,b)=>cad?a.matchKey===b.matchKey:sameCavity(a,b);
  const hovered=item=>cad?floor?.matchKey===item.matchKey:
   xy&&pocketContains(item.loops[0],xy)&&!item.loops.slice(1).some(loop=>pocketContains(loop,xy));
  for(const item of available){
   if(!chosen.some(other=>same(item,other)))paintRegion(ctx,project,item.loops,item.planeZ,false,hovered(item));
  }
  for(const item of chosen)paintRegion(ctx,project,item.loops,item.planeZ,true,hovered(item));
 }catch{/* Keep the existing selection. The actual picker reports geometry errors. */}
 finally{ctx.restore();}
}

export function showPocketSelection({$,document,operation,model,mode,step,origin,selected,cadCavity,remove,groups}){
 const hint=$('pocket-usage-hint');
 const message=$('area-message');
 hint.textContent=model.dxf?
  'Em Selecionar perfis vetoriais, clique dentro do perfil fechado. Os contornos internos viram ilhas.':
  step?'Use Limitar por faces e clique no fundo plano visível do bolsão.':
  'Use Limitar por cavidade e clique dentro da abertura na vista superior.';
 if(mode==='dxf-profile'){
  hint.hidden=!message.hidden;
  message.textContent=hint.textContent;
 }
 if(!['cad-pocket','cavity','dxf-profile'].includes(mode))return;
 const cad=mode==='cad-pocket';
 if(cad){
  message.textContent=operation==='contours2d'?
   'Clique nos fundos planos para adicionar ou remover bolsões. Conclua a seleção quando terminar.':
   cadCavity?'Clique no fundo plano do bolsão na vista superior.':'Clique no fundo plano visível do bolsão.';
 }
 const summary=$('area-summary');
 const z=origin?.position?.[2];
 const levels=new Set();
 const islands=mode==='dxf-profile'?(groups??[]).reduce((n,g)=>n+g.islands.length,0):
  selected.reduce((n,item)=>n+item.loops.length-1,0);
 const list=$('cavity-list');
 if(cad)list.hidden=operation!=='contours2d'||!selected.length;
 if(mode!=='dxf-profile')selected.forEach((item,index)=>{
  const floor=cad?item.planeZ:meshPocketFloor(model,item);
  const label=Number.isFinite(floor)&&Number.isFinite(z)?'Z'+displayLength(floor-z)+' '+measureSuffix():'';
  if(label)levels.add(label);
  if(!cad||list.hidden)return;
  const row=document.createElement('div');
  const info=document.createElement('span');
  const button=document.createElement('button');
  row.className='cavity-item';
  const size=item.bounds.max.map((v,i)=>displayLength(v-item.bounds.min[i],2)).join(' × ');
  info.textContent=(index+1)+' · '+size+' '+measureSuffix()+(label?' · '+label:'');
  button.type='button';
  button.textContent='×';
  button.title='Remover cavidade '+(index+1);
  button.setAttribute('aria-label',button.title);
  button.onclick=()=>remove(item);
  row.append(info,button);
  list.append(row);
 });
 const count='Bolsões selecionados · '+selected.length+' / Ilhas preservadas · '+islands;
 summary.textContent=count+(levels.size?' / Z do fundo · '+[...levels].join(' / '):'');
}
