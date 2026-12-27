// @ts-check
import {originHoles} from './origin-holes.js';
import {stepOriginsForModel,stepSelectionBody,stepVerticesMatch} from '../importers/step-profiles.js';
import {assemblyCAD} from '../assembly/assembly-cad.js';
import {assemblyCamModel} from '../assembly/assembly-cam.js';
import {rotateModel} from '../cam/engine.js';
import {occluded} from '../cam/2d/model-lines.js';

const epsilon=1e-6;
const same=(a,b)=>a.length===b.length&&a.every((v,i)=>Math.abs(v-b[i])<=epsilon);
const xyz=p=>[...p.center,p.z];
const kinds=['point','vertex','endpoint','midpoint','arc','circle','hole'];
export const originReviewMessage='O ponto do zero mudou ou não pôde ser confirmado. Escolha o zero novamente ou edite XY.';

function drawingOrigins(drawing){
 if(drawing.sourceFormat==='bitmap')return [];
 const edges=drawing.segments,skip=new Set(),circles=new Set();
 for(const path of drawing.vectorPaths??[]){
  const {first,count,closed,approximated}=path;
  // Old SVG files retained only a path-level flag for approximated curves.
  if(approximated&&!edges.slice(first,first+count).some(e=>e.approximated)){
   for(let i=first;i<first+count;i++)skip.add(i);
  }
  if(!closed||count!==2)continue;
  const a=edges[first],b=edges[first+1];
  if(a.c&&b.c&&same(a.c,b.c)&&Math.abs(a.r-b.r)<epsilon&&Math.abs(Math.abs(a.s+b.s)-2*Math.PI)<1e-10){
   circles.add(first);
   skip.add(first+1);
  }
 }
 const list=[];
 for(const [i,center] of (drawing.sketchPoints??[]).entries())list.push({kind:'point',key:'p'+i,center,z:0,support:[]});
 for(const [i,edge] of edges.entries()){
  if(skip.has(i)||edge.approximated)continue;
  if(!edge.c&&!edge.native&&drawing.sourceFormat!=='svg')continue;
  const {a,b,c,r,t,s}=edge;
  const support=c?[...c,r,t,s]:[...a,...b];
  const add=(kind,center)=>list.push({kind,key:'d'+i,center,z:0,support});
  if(edge.full||circles.has(i)){
   add('circle',c);
   continue;
  }
  add('endpoint',a);
  add('endpoint',b);
  if(c){
   add('arc',c);
   const angle=t+s/2;
   add('midpoint',[c[0]+r*Math.cos(angle),c[1]+r*Math.sin(angle)]);
  }else add('midpoint',a.map((v,j)=>(v+b[j])/2));
 }
 return list;
}

// Only the chosen instance supplies candidates. The complete model is kept
// for depth tests. A missing or unsupported STEP never falls back to STL edges.
/** @param {{selectedId:string} | null} [layout] */
export function originPoints(source,original,model,layout=null,holes=originHoles(source,original,model,layout)){
 if(model.dxf)return drawingOrigins(model.dxf);
 if(model.assemblyLimited||model.assemblyIssues?.outside.length||model.assemblyIssues?.overlaps.length)return [];
 const instance=layout?.selectedId;
 const owner=instance?{instance}:{};
 const list=holes.map(hole=>Object.assign(hole,{...owner,kind:'hole',key:'rim',support:[hole.radius]}));
 try{
  const view=instance?assemblyCAD(layout,model).partView(instance):null;
  const args=view?.args??[source,original,model];
  const step=args[0]?.step;
  if(step&&(!stepSelectionBody(step)||!stepVerticesMatch(step,args[1])))return [];
  const {min,max}=view?.part??{min:[0,0,-model.size[2]],max:[model.size[0],model.size[1],0]};
  const snaps=stepOriginsForModel(args[0],args[1],args[2]);
  for(const {kind,key,point,support,guide} of snaps){
   if(!point.every(Number.isFinite)||!support.every(Number.isFinite))continue;
   const outside=q=>q.some((v,i)=>v<min[i]-.06||v>max[i]+.06);
   if(kind==='arc'?guide.some(outside):outside(point))continue;
   list.push({...owner,kind,key,center:point.slice(0,2),z:point[2],support,guide});
  }
 }catch{return [];}
 return list;
}

export function originReference(p){
 const {kind,key,instance,support}=p;
 return {kind,key,...(instance?{instance}:{}),point:xyz(p),support:support.slice()};
}

// These are setup inputs, never cutting geometry. Validate the envelope
// before checking the feature against the current source and placement.
export function checkedOriginReference(setup){
 const ref=setup.originGeometry;
 const vector=(a,n)=>Array.isArray(a)&&a.length===n&&a.every(v=>Number.isFinite(v)&&Math.abs(v)<=1e8);
 const sizes={point:[0],vertex:[0],endpoint:[4,5],midpoint:[4,5,6],arc:[4,5],circle:[4,5],hole:[1]};
 if(!ref||!kinds.includes(ref.kind)||!vector(ref.point,3)||!sizes[ref.kind].some(n=>vector(ref.support,n))||
    typeof ref.key!=='string'||!/^(?:rim|[#pd]\d{1,20})$/.test(ref.key)||
    ref.instance!==undefined&&(typeof ref.instance!=='string'||!/^[-a-zA-Z0-9_]{1,80}$/.test(ref.instance))||
    ref.stale!==undefined&&ref.stale!==true||setup.originRef!=='custom'||
    setup.originX!==ref.point[0]||setup.originY!==ref.point[1])throw Error(originReviewMessage);
 const {kind,key,point,support,instance,stale}=ref;
 return {kind,key,point:point.slice(),support:support.slice(),...(instance?{instance}:{}),...(stale?{stale:true}:{})};
}

/** @param {{selectedId:string} | null} [layout] */
export function reviewOrigin(setup,source,original,model,layout=null){
 const ref=setup?.originGeometry;
 if(!ref||ref.stale)return setup;
 const stale=()=>({...setup,originGeometry:{...ref,stale:true}});
 if(!!layout!==!!ref.instance)return stale();
 const owner=layout?{...layout,selectedId:ref.instance}:null;
 const candidates=originPoints(source,original,model,owner);
 const matches=candidates.filter(p=>p.kind===ref.kind&&p.key===ref.key&&p.instance===ref.instance&&
  same(ref.point,xyz(p))&&same(ref.support,p.support));
 return matches.length===1?setup:stale();
}

export function assertOriginReady(setup){
 if(!setup||!Object.hasOwn(setup,'originGeometry'))return;
 const number=v=>typeof v==='string'&&v.trim()?Number(v):v;
 const {originX,originY}=setup;
 const ref=checkedOriginReference({...setup,originX:number(originX),originY:number(originY)});
 if(ref.stale)throw Error(originReviewMessage);
}

// A cached result can predate a valid new choice. Never issue coordinates
// in the old frame, including in a multi-setup file or a detached preview.
export function assertOriginOutput(document,results){
 const {setup,originalModel,source,assembly,rotation}=document;
 assertOriginReady(setup);
 if(!setup?.originGeometry)return;
 const [x,y]=setup.originGeometry.point;
 for(const result of results){
  const {p,origin}=result??{};
  if(p?.originRef!=='custom'||p.originX!==x||p.originY!==y||origin?.position?.[0]!==x||origin.position[1]!==y)
   throw Error(originReviewMessage);
 }
 const model=document.model??(assembly?assemblyCamModel(assembly):originalModel?.dxf?originalModel:rotateModel(originalModel,rotation));
 if(!model||reviewOrigin(setup,source,originalModel,model,assembly).originGeometry.stale)throw Error(originReviewMessage);
}

function nearestRim(points,x,y){
 let nearest;
 for(let i=1;i<points.length;i++){
  const a=points[i-1],b=points[i],dx=b[0]-a[0],dy=b[1]-a[1];
  const t=Math.max(0,Math.min(1,((x-a[0])*dx+(y-a[1])*dy)/(dx*dx+dy*dy||1)));
  const q=a.map((v,j)=>v+t*(b[j]-v)),distance=Math.hypot(q[0]-x,q[1]-y);
  if(!nearest||distance<nearest.distance)nearest={q,distance};
 }
 return nearest;
}

export function originHits(state,x,y){
 if(!Number.isFinite(x)||!Number.isFinite(y)||!state.project)return [];
 const {model,project,rims,points}=state;
 const hidden=state.hidden??(q=>occluded(model.triangles,project,q[0],q[1],q[2]));
 const candidates=[];
 for(const p of points){
  const q=project(xyz(p)),distance=Math.hypot(q[0]-x,q[1]-y);
  if(distance<=8)candidates.push({p,q,distance});
 }
 for(const {hole,points:chain,center,radius} of rims){
  if(Math.hypot(x-center[0],y-center[1])>radius+7)continue;
  const rim=nearestRim(chain,x,y);
  if(rim&&rim.distance<=7)candidates.push({p:hole,...rim,rim:true});
 }
 candidates.sort((a,b)=>a.distance-b.distance||b.q[2]-a.q[2]);
 const hits=[];
 let limit=8;
 let rimHit=false;
 for(const {p,q,distance,rim} of candidates){
  if(distance>limit&&!(rim&&rimHit))continue;
  if(hidden(q)||p.guide&&p.kind!=='midpoint'&&p.guide.every(v=>hidden(project(v))))continue;
  if(hits.some(other=>same(p.center,other.center)))continue;
  rimHit=!!rim;
  hits.push(p);
  if(hits.length===2)break;
  limit=distance+.75;
 }
 return hits;
}
