// @ts-check
import {originPoints,originReference,originReviewMessage} from '../geometry/origin-geometry.js';
import {projectedOriginRims} from '../geometry/origin-holes.js';
import {dxfPaths} from '../importers/dxf.js';
import {fixturePolygons} from '../safety/fixtures-view.js';
import {occluded} from '../cam/2d/model-lines.js';
import {originPointLabel,setMeasureReadout} from './unit-display.js';

const names={
 vertex:'Vértice STEP',midpoint:'Ponto médio da aresta',endpoint:'Extremidade do segmento',point:'Ponto do desenho',
 hole:'Centro do furo',circle:'Centro do círculo',arc:'Centro do arco'
};
const xyz=p=>[...p.center,p.z];
const hint='Escolha o bloco para XYZ ou aponte para uma extremidade, um ponto médio ou um centro para definir só XY.';
const stockHint='Escolha o zero no topo (●) ou na base (◆) do bloco. XY e Z serão atualizados.';

export function startOriginPicker(source,original,model,layout,holes,enabled){
 const points=enabled?originPoints(source,original,model,layout,holes):[];
 const rims=points.filter(p=>p.kind==='hole');
 return {model,holes:rims,points,rims:[],preview:null,instance:layout?.selectedId,hint:points.length?hint:stockHint};
}

export function pointAtOrigin(state,hits,confirm,{get,resolve,accept,draw}){
 const message=get('zero-pick-message'),point=hits.length===1?hits[0]:null;
 if(point){
  try{resolve(point);}
  catch(error){
   message.textContent=error instanceof Error?error.message:String(error);
   if(state.preview){
    state.preview=null;
    draw();
   }
   return;
  }
  if(confirm&&state.preview===point){
   get('originRef').value='custom';
   get('originRef').geometry=originReference(point);
   get('originX').value=String(point.center[0]);
   get('originY').value=String(point.center[1]);
   accept();
   message.hidden=false;
   message.textContent='Zero XY definido. Referência Z mantida. Recalcule os percursos.';
   get('pick-zero').focus({preventScroll:true});
   return;
  }
  const text=names[point.kind]+' · '+originPointLabel(point.center,'mm')+' · Confira os eixos e clique para confirmar XY.';
  setMeasureReadout(message,text,point.center);
 }else if(hits.length>1)message.textContent='Seleção imprecisa. Aproxime a vista ou gire a peça na tela para separar os pontos.';
 else message.textContent=confirm?'Nenhum ponto visível. Use Posição personalizada para informar XY.':state.hint;
 if(state.preview!==point){
  state.preview=point;
  draw();
 }
}

export function showOriginReview(get){
 const review=get('originRef').geometry?.stale;
 if(!review)return;
 get('origin-summary').textContent=originReviewMessage;
 get('zero-pick-message').hidden=false;
 get('zero-pick-message').textContent=originReviewMessage;
}

// Index the projected scene once per camera position. Bins only filter
// candidates. Each hit still needs an exact triangle depth comparison.
function visibility(model,fixtures,project){
 const bins=new Map(),large=[];
 const cell=x=>Math.floor(x/24);
 function add(t){
  const a=project(t.slice(0,3)),b=project(t.slice(3,6)),c=project(t.slice(6));
  const left=cell(Math.min(a[0],b[0],c[0])),right=cell(Math.max(a[0],b[0],c[0]));
  const top=cell(Math.min(a[1],b[1],c[1])),bottom=cell(Math.max(a[1],b[1],c[1]));
  if((right-left+1)*(bottom-top+1)>128){
   large.push(t);
   return;
  }
  for(let i=left;i<=right;i++)for(let j=top;j<=bottom;j++){
   const key=i+','+j;
   if(!bins.has(key))bins.set(key,[]);
   bins.get(key).push(t);
  }
 }
 for(const t of model.triangles)add(t);
 for(const fixture of fixtures)for(const polygon of fixturePolygons(fixture)){
  for(let i=2;i<polygon.length;i++)add([...polygon[0],...polygon[i-1],...polygon[i]]);
 }
 return ([x,y,z])=>occluded(bins.get(cell(x)+','+cell(y))??[],project,x,y,z)||occluded(large,project,x,y,z);
}

function strokeVisible(ctx,chain,hidden,color,width){
 ctx.beginPath();
 let previous;
 for(const q of chain){
  if(previous){
   const d=Math.hypot(previous[0]-q[0],previous[1]-q[1]);
   const n=Math.min(512,Math.max(1,Math.ceil(d/6)));
   let a=previous;
   for(let i=1;i<=n;i++){
    const b=i===n?q:previous.map((v,j)=>v+(q[j]-v)*i/n);
    if(!hidden(a)&&!hidden(b)){
     ctx.moveTo(a[0],a[1]);
     ctx.lineTo(b[0],b[1]);
    }
    a=b;
   }
  }
  previous=q;
 }
 ctx.strokeStyle=color;
 ctx.lineWidth=width;
 ctx.stroke();
}

export function paintOriginGeometry(state,ctx,project,scale,pitch,fixtures){
 const {model,points,holes}=state;
 if(!points.length&&!model.dxf)return;
 const frame=JSON.stringify([[0,0,0],[1,0,0],[0,1,0],[0,0,1]].map(project).concat(fixtures));
 if(frame!==state.frame){
  state.preview=null;
  state.frame=frame;
  state.hidden=visibility(model,fixtures,project);
  state.rims=projectedOriginRims(holes,project,scale,pitch);
  state.markers=[];
  for(const p of points){
   const q=project(xyz(p));
   if(!state.hidden(q)&&(!p.guide||p.kind==='midpoint'||p.guide.some(v=>!state.hidden(project(v)))))state.markers.push({p,q});
  }
 }
 state.project=project;
 if(model.dxf)for(const path of dxfPaths(model.dxf))for(const chain of path.chains)
  strokeVisible(ctx,chain.map(p=>project([...p,0])),state.hidden,'#79b9e6',1.5);
 for(const p of points)if(p.guide)strokeVisible(ctx,p.guide.map(project),state.hidden,'#36748e',1.5);
 for(const rim of state.rims){
  const active=state.preview===rim.hole;
  strokeVisible(ctx,rim.points,state.hidden,active?'#ffdc75':'#49e8ff',active?4:2);
 }
 for(const {p,q:[x,y]} of state.markers){
  const size=p.kind==='point'?5:3;
  ctx.beginPath();
  ctx.moveTo(x-size,y);
  ctx.lineTo(x,y-size);
  ctx.lineTo(x+size,y);
  ctx.lineTo(x,y+size);
  ctx.lineTo(x-size,y);
  ctx.strokeStyle='#006880';
  ctx.lineWidth=2;
  ctx.stroke();
  ctx.strokeStyle='#76f4ff';
  ctx.lineWidth=1;
  ctx.stroke();
 }
 if(state.preview){
  const [x,y]=project(xyz(state.preview));
  ctx.beginPath();
  ctx.moveTo(x-9,y);
  ctx.lineTo(x+9,y);
  ctx.moveTo(x,y-9);
  ctx.lineTo(x,y+9);
  ctx.lineWidth=3;
  ctx.strokeStyle='#ffdc75';
  ctx.stroke();
 }
}

export function paintStockHandles(state,project,box,top,bottom,{ctx,get,buttons,width,height,rimDistance}){
 const [w,d]=state.model.size,mx=Number(get('marginX').value)||0,my=Number(get('marginY').value)||0;
 for(const [z,color] of [[bottom,'#8bc9ff'],[top,'#b9ed83']]){
  const plane=box.map(p=>project([...p,z]));
  ctx.beginPath();
  plane.forEach((p,i)=>i?ctx.lineTo(p[0],p[1]):ctx.moveTo(p[0],p[1]));
  ctx.closePath();
  ctx.fillStyle=color+'15';
  ctx.fill();
  ctx.strokeStyle=color+'bb';
  ctx.lineWidth=1.5;
  ctx.stroke();
 }
 const occupied=[];
 function obstructed(x,y){
  if(state.markers?.some(({q})=>Math.hypot(x-q[0],y-q[1])<23))return true;
  return state.rims.some(rim=>{
   const d=Math.hypot(x-rim.center[0],y-rim.center[1]);
   return d<23||d<rim.radius+23&&rimDistance(rim,x,y)<23;
  });
 }
 for(const b of buttons){
  const point=Number(b.dataset.zeroPoint),zRef=b.dataset.zeroPlane,isTop=zRef==='stock-top';
  const x=-mx+(w+2*mx)*(point%3)/2,y=-my+(d+2*my)*Math.floor(point/3)/2;
  const q=project([x,y,isTop?top:bottom]),other=project([x,y,isTop?bottom:top]);
  let sx=q[0],sy=q[1];
  if(Math.hypot(q[0]-other[0],q[1]-other[1])<34)sx+=isTop?-19:19;
  if(obstructed(sx,sy)){
   const shifts=[36,72].flatMap(d=>[[0,-d],[0,d],[-d,0],[d,0]]);
   const free=shifts.map(([dx,dy])=>[sx+dx,sy+dy]).find(([x,y])=>
    x>=16&&x<=width-16&&y>=16&&y<=height-16&&!obstructed(x,y)&&occupied.every(([u,v])=>Math.hypot(x-u,y-v)>=32));
   if(free)[sx,sy]=free;
  }
  occupied.push([sx,sy]);
  if(sx!==q[0]||sy!==q[1]){
   ctx.beginPath();
   ctx.moveTo(q[0],q[1]);
   ctx.lineTo(sx,sy);
   ctx.strokeStyle=isTop?'#b9ed83':'#8bcfff';
   ctx.lineWidth=1.5;
   ctx.stroke();
  }
  b.style.left=sx+'px';
  b.style.top=sy+'px';
  b.hidden=sx<16||sx>width-16||sy<16||sy>height-16;
  const selected=get('originRef').value==='stock'&&Number(get('originPoint').value)===point&&get('originZ').value===zRef;
  b.setAttribute('aria-pressed',String(selected));
 }
}

export function applyStockOrigin(get,buttons,point,zRef){
 delete get('originRef').geometry;
 get('originRef').value='stock';
 get('originPoint').value=String(point);
 get('originZ').value=zRef;
 for(const b of buttons){
  const selected=Number(b.dataset.originPoint)===point;
  b.classList.toggle('selected',selected);
  b.setAttribute('aria-pressed',String(selected));
 }
}
