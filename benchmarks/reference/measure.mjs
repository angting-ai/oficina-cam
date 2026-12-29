// @ts-check
import {normalDistance,silhouette} from './silhouette.mjs';
import {ballContact} from './ball-contact.mjs';
import {at,epsilon,grid,holeDistance,pitch,sweep,target,wallDistance,wallExtrema} from './geometry.mjs';
import {filmRegion,wallProfile} from './wall-profile.mjs';
import {readMotion} from './motion.mjs';

import {reachableStock} from './reachable.mjs';
import {significance} from './significance.mjs';
import {engagement} from './engagement.mjs';
import {roughingIds} from '../../tests/helpers/roughing-reference.mjs';

const legacy={
 face:['face/flat'],p01:['contours2d/flat','drill/drill'],'2d':['contours2d/flat'],
 '3d':['parallel/ball'],heavy:['parallel/ball']
};

export function parametersFor(id,input){
 const params=input.operations?.map(e=>e.parameters)??[input.p];
 for(const obj of [input,input.context,...params]){
  if(!obj)continue;
  if(Object.keys(obj).some(k=>/assembly|index(ed|ing)|rotary|3\+1|restStock|fixtures|models/i.test(k))||
    obj.mode||obj.axisMode)throw Error('Unsupported mode: single part XYZ only, no assembly, 3+1, rotary or fixtures');
 }
 if(roughingIds.includes(id)){
  const {p,drawing,context}=input;
  const supported=p?.operation==='rough'?['flat','ball']:['flat'];
  if(!drawing||params.length!==1||!supported.includes(p.tool)||
   !['contours2d','rough','adaptive2d','adaptive3d'].includes(p.operation)||
   (p.operation==='contours2d'&&!p.contourMultiLayer)||p.restMachining||p.adaptiveFineStep||
   p.top!==0||p.marginX||p.marginY||p.originRef!=='stock'||p.originPoint!==0||p.originZ!=='stock-top'||
   (p.originAxis??'x+')!=='x+'||Object.keys(context).some(k=>!['machine','adaptiveCAD'].includes(k))){
   throw Error('Unsupported roughing operation, tool, origin or context');
  }
  return params;
 }
 if(input.context&&Object.keys(input.context).length)throw Error('Unsupported reference context');
 if(!legacy[id]||params.length!==legacy[id].length||params.some((p,i)=>!p||
  p.operation+'/'+p.tool!==legacy[id][i]||!!p.cadPocket!==(id==='p01'&&i===0)))throw Error('Missing or unsupported operation in '+id);
 return params;
}

function begin(stock,model,p,tolerance,input,moves){
 const part=input.drawing?reachableStock(stock,input,moves):null;
 const ball=p.tool==='ball',drill=p.tool==='drill';
 const floor=part?part.floor:drill?-11.7:p.cadPocket?-4:ball?-model.size[2]:0;
 const vertical=Math.min(p.flute,drill?11.7:ball&&!part?p.flute:p.depth);
 const holder=p.holderDiameter&&p.holderLength&&p.reach;
 const metrics={
  gouge:0,sphere:ball?0:null,wall:p.cadPocket||drill||p.areaMode==='silhouette'?0:null,
  rapidContact:0,depth:0,upper:p.limitTopRef?0:null,vertical:0,
  shank:p.shankDiameter?0:null,holder:holder?0:null,fixtures:null,plungeApproval:null,
  axialMax:null,radialMax:null,fullWidth:drill?null:0,angle:null,seconds:0,cut:0,rapid:0,retracts:0
 };
 const contact=ball?ballContact(model,p.diameter/2):null;
 const load=part||p.cadPocket||p.operation==='face'?new Float64Array(stock.heights.length):null;
 const boundary=p.areaMode==='silhouette'?silhouette(model,p.diameter/2):null;
 const distance=!part&&p.cadPocket?(x,y)=>6-wallDistance(x,y):boundary?normalDistance(model):null;
 if(distance)Object.assign(metrics,{filmThickness:0,filmHeight:0,filmArea:0});
 if(!part&&p.cadPocket)Object.assign(metrics,{filmAxial:0,filmWidth:0,filmLoadArea:0});
 const floorNoise=p.originRef==='custom'?.001:.0005;
 const profile=distance?wallProfile(model,p,floor,floorNoise):null;
 const adaptive=p.operation.startsWith('adaptive');
 const measure={part,adaptive,profile,floorNoise,p,stock,load,contact,boundary,distance,tolerance,metrics,floor,vertical,locations:{},
  required:part?.required??target(stock,model,p),axial:[],radial:[],entry:true};
 if(part){
  measure.input=input;
  measure.peak=(key,value,point)=>peak(measure,key,value,point);
  measure.layers=part.planes.map(z=>({z,axial:0,location:null}));
  Object.assign(metrics,{wall:part.film?0:null,linkCut:0,linkContact:adaptive?0:null,allowanceLoss:0,plunges:0,
   filmThickness:part.film?0:null,filmHeight:0,filmArea:0,unreachable:0,unreachableArea:0,plungeMax:0,missingLayers:0});
  if(adaptive)measure.contactArc=engagement(model,p,measure.peak,metrics);
 }
 return measure;
}

function peak(o,key,value,where){
 if(value>(o.metrics[key]??0)+epsilon){
  o.metrics[key]=value;
  o.locations[key]=where;
 }
}

function violation(o,key,value,where){
 if(value<=epsilon)return;
 peak(o,key,value,where);
}

function bounds(stock,m,r){
 const {x0,y0,nx,ny}=stock;
 const pts=[m.a,m.b];
 if(m.center)for(const pt of wallExtrema(m))pts.push(pt);
 const xs=pts.map(p=>p[0]),ys=pts.map(p=>p[1]);
 return [
  Math.max(0,Math.ceil((Math.min(...xs)-r-x0)/pitch)),
  Math.min(nx-1,Math.floor((Math.max(...xs)+r-x0)/pitch)),
  Math.max(0,Math.ceil((Math.min(...ys)-r-y0)/pitch)),
  Math.min(ny-1,Math.floor((Math.max(...ys)+r-y0)/pitch))
 ];
}

function clearance(o,m,key,radius,height){
 const {stock}=o;
 if(!radius||Math.min(m.a[2],m.b[2])+height>=o.p.top)return;
 const [left,right,bottom,top]=bounds(stock,m,radius);
 const atZ=sweep(m,{tool:'flat'},radius);
 for(let j=bottom;j<=top;j++)for(let i=left;i<=right;i++){
  const x=stock.x0+i*pitch,y=stock.y0+j*pitch,z=atZ(x,y)+height;
  const delta=stock.heights[j*stock.nx+i]-z;
  if(delta>epsilon)violation(o,key,delta,[x,y,z]);
 }
}

function inspect(o,m){
 const {p,metrics:v,stock,required}=o;
 if(m.dwell!==undefined){
  v.seconds+=m.dwell;
  return;
 }
 const {a,b,rapid,length,run}=m;
 const low=a[2]<b[2]?a:b,r=p.diameter/2;
 const ball=p.tool==='ball',drill=p.tool==='drill';
 v.seconds+=60*length/m.feed;
 if(rapid||run||b[2]>=a[2])o.plunged=0;
 if(rapid){
  v.rapid+=length;
  if(b[2]>a[2]&&!o.rising)v.retracts++;
  o.entry=true;
 }else v.cut+=length;
 o.rising=rapid&&b[2]>a[2];
 violation(o,'depth',o.floor-low[2],low);
 if(!rapid&&run&&p.limitTopRef)violation(o,'upper',Math.max(a[2],b[2])-(ball?0:p.top),a[2]>b[2]?a:b);
 if(ball&&m.center&&a[2]!==b[2])throw Error('Unsupported ball helix, constant-Z G17 required');
 if(low[2]>=p.top)return;
 if(ball){
  const hit=o.contact(m);
  if(hit.point)violation(o,'sphere',r-hit.distance,hit.point);
 }
 if(o.boundary){
  const hit=o.boundary(m);
  if(hit)violation(o,'wall',hit.excess,hit.point);
 }
 if(!o.part&&(p.cadPocket||drill)){
  for(const point of wallExtrema(m)){
   const [x,y,z]=point;
   if(z>0)continue;
   const radius=drill?Math.min(r,-z*Math.tan(p.drillAngle*Math.PI/360)):r;
   const excess=drill?holeDistance(x,y)+radius-2.5:wallDistance(x,y)+radius-6;
   violation(o,'wall',excess,point);
  }
 }
 if(drill&&run)throw Error('Lateral drill below stock');
 clearance(o,m,'shank',p.shankDiameter/2,p.flute);
 if(v.holder!==null)clearance(o,m,'holder',p.holderDiameter/2,p.reach);
 const [left,right,bottom,top]=bounds(stock,m,r);
 const height=sweep(m,p,r);
 if(o.part){
  o.part.inspect(m,height,o.peak);
  o.contactArc?.inspect(m);
 }
 if(!rapid)o.profile?.include(m,height);
 const n=Math.max(1,Math.ceil(run/.5));
 const bands=o.adaptive||rapid||drill||!run?null:new Float64Array(n*2).fill(Infinity);
 let axial=0,plunge=0,where=low;
 const ux=run?(b[0]-a[0])/run:0,uy=run?(b[1]-a[1])/run:0;
 for(let j=bottom;j<=top;j++){
  const y=stock.y0+j*pitch;
  for(let i=left;i<=right;i++){
   const x=stock.x0+i*pitch,k=j*stock.nx+i,prior=stock.heights[k];
   if(prior<=low[2]+epsilon)continue;
   const z=Math.max(drill?-10:-Infinity,height(x,y)),delta=prior-z;
   if(delta<=epsilon)continue;
   if(rapid){
    violation(o,'rapidContact',delta,[x,y,z]);
    continue;
   }
   if(required[k]-z>epsilon)violation(o,'gouge',required[k]-z,[x,y,z]);
   if(o.part){
    if(m.link){
     peak(o,'linkCut',delta,[x,y,z]);
     if(o.adaptive)peak(o,'linkContact',delta,[x,y,z]);
    }
    if(required[k]<p.top)peak(o,'allowanceLoss',required[k]+p.allowance-z,[x,y,z]);
   }
   stock.heights[k]=z;
   plunge=Math.max(plunge,delta);
   let layer=delta;
   if(o.load){
    const width=!o.part&&p.cadPocket&&delta>p.depth+epsilon?o.distance(x,y):Infinity;
    if(width>=0&&width<=o.tolerance){
     peak(o,'filmAxial',delta,[x,y,z]);
     peak(o,'filmWidth',width,[x,y,z]);
     v.filmLoadArea+=pitch**2;
     layer=p.depth;
    }
    o.load[k]=Math.max(o.load[k],layer);
   }
   if(layer>axial){
    axial=layer;
    where=[x,y,z];
   }
   if(bands){
    let t=((x-a[0])*ux+(y-a[1])*uy)/run,d=(x-a[0])*uy-(y-a[1])*ux;
    if(m.center){
     const dx=x-m.center[0],dy=y-m.center[1];
     d=Math.hypot(dx,dy)-m.radius;
     const angle=(m.sign*(Math.atan2(dy,dx)-m.start)+2*Math.PI)%(2*Math.PI);
     t=angle>Math.PI+m.sweep/2?0:angle/m.sweep;
    }
    const h=2*Math.max(0,Math.min(n-1,Math.floor(t*n)));
    bands[h]=Math.min(bands[h],d);
    bands[h+1]=Math.min(bands[h+1],-d);
   }
  }
 }
 if(!rapid&&!run&&b[2]<a[2]){
  o.plunged=(o.plunged??0)+plunge;
  if(o.part&&plunge>epsilon){
   if(o.plunged===plunge)v.plunges++;
   peak(o,'plungeMax',o.plunged,where);
  }
  violation(o,'vertical',o.plunged-o.vertical,where);
 }
 if(o.part&&!rapid){
  const level=o.layers.find(l=>low[2]>=l.z-epsilon)??o.layers.at(-1);
  if(axial>level.axial){
   level.axial=axial;
   level.location=where;
  }
  if(run&&b[2]===a[2]&&Math.abs(b[2]-level.z)<epsilon)level.present=true;
 }
 if(axial>epsilon){
  peak(o,'axialMax',axial,where);
  o.axial.push([axial,length]);
  if((o.adaptive||o.entry)&&a[2]>b[2])peak(o,'angle',Math.atan2(a[2]-b[2],run)*180/Math.PI,b);
  if(bands)for(let i=0;i<n;i++){
   const width=Math.min(2*r,pitch-bands[i*2]-bands[i*2+1]);
   if(!(width>0))continue;
   peak(o,'radialMax',width,at(m,(i+.5)/n));
   o.radial.push([width,length/n]);
   if(width>=2*r-epsilon)v.fullWidth+=length/n;
  }
 }
 if(!rapid&&run&&b[2]>=a[2])o.entry=false;
}

function median(rows){
 let half=rows.reduce((sum,[,weight])=>sum+weight,0)/2;
 for(const [value,weight] of rows.sort((a,b)=>a[0]-b[0])){
  half-=weight;
  if(half<=0)return value;
 }
 return null;
}

function finish(o,tolerance){
 const {metrics,locations,stock,required,p}=o;
 if(!metrics.cut)throw Error('Empty NC operation '+p.operation);
 let count=0,cells=0,volume=0,deviation=0,missed=0;
 const {floorNoise}=o;
 const profile=o.part?o.part.finish?.():o.profile?.finish();
 const onWall=profile&&!o.part?filmRegion(profile,p.diameter/2):null;
 const films=profile?new Float64Array(required.length):null;
 metrics.height=0;
 for(let k=0;k<required.length;k++){
  if(Number.isNaN(required[k]))continue;
  count++;
  const actual=stock.heights[k];
  if(o.part){
   const ideal=o.part.reachable[k],loss=ideal-o.part.nominal[k];
   if(loss>epsilon){
    metrics.unreachable+=loss*pitch**2;
    metrics.unreachableArea+=pitch**2;
   }
   if(ideal>=p.top){
    required[k]=NaN;
    count--;
    continue;
   }
   required[k]=ideal;
  }
  const error=actual-required[k]-(o.part?0:p.allowance);
  required[k]=!o.part&&p.tool==='ball'?Math.abs(error):Math.max(0,error);
  const point=()=>[stock.x0+(k%stock.nx)*pitch,stock.y0+Math.floor(k/stock.nx)*pitch,actual];
  if(error>epsilon)volume+=error;
  if(error>floorNoise+epsilon){
   cells++;
   const [x,y]=point();
   const width=o.part?o.part.film?.(k,x,y):o.distance?.(x,y);
   if(films&&(o.part?width!=null:onWall(x,y,width))){
    films[k]=error;
    required[k]=width;
    peak(o,'filmThickness',width,point());
    peak(o,'filmHeight',error,point());
    metrics.filmArea+=pitch**2;
   }else peak(o,'height',error,point());
  }
  if(required[k]>tolerance+epsilon)missed++;
  if(!o.part&&p.tool==='ball'&&Math.abs(error)>deviation){
   deviation=Math.abs(error);
   locations.deviation=point();
  }
 }
 if(!count)throw Error('Missing required region');
 Object.assign(metrics,{area:cells*pitch**2,volume:volume*pitch**2,coverage:100*(count-missed)/count,
  deviation:!o.part&&p.tool==='ball'?deviation:null,axialTypical:median(o.axial),radialTypical:median(o.radial)});
 if(o.part){
  metrics.reachableArea=count*pitch**2;
  metrics.filmShare=100*metrics.filmArea/metrics.reachableArea;
  metrics.axialOverArea=0;
  for(const depth of o.load)if(depth>p.depth+epsilon)metrics.axialOverArea+=pitch**2;
  if(o.part.plan?.missing){
   metrics.missingLayers=o.part.plan.missing;
   locations.missingLayers=[null,null,o.part.plan.location];
  }
  if(o.contactArc){
   metrics.radialTypical=median(o.contactArc.widths);
   metrics.contactTypical=median(o.contactArc.angles);
  }
 }
 for(const [x,y,width,z] of profile??[])peak(o,'filmThickness',width,o.part?[x,y,z]:[x,y]);
 const goal=o.part?.plan?o.part.plan.goal:o.part?.planes.at(-1);
 const thresholds=o.part?significance(o.input,goal,metrics.reachableArea):undefined;
 return {operation:p.operation,layers:o.layers,thresholds,profile,metrics,locations,step:p.step,load:o.load,field:required,films,floorNoise,
  actual:o.part?stock.heights:null,nx:stock.nx,x0:stock.x0,y0:stock.y0};
}

export function measure(id,input,nc,limits,stream,offset){
 const params=parametersFor(id,input),stock=grid(input.model,params[0],offset);
 const operations=[];
 const motion=readMotion(nc,params,stream);
 const moves=input.drawing?.regions?[...motion]:motion;
 let current=begin(stock,input.model,params[0],limits.height,input,moves);
 for(const move of moves){
  if(move.operation!==operations.length){
   operations.push(finish(current,limits.height));
   current=begin(stock,input.model,params[move.operation],limits.height,input);
  }
  inspect(current,move);
 }
 operations.push(finish(current,limits.height));
 if(operations.length!==params.length)throw Error('Missing NC operation');
 return operations;
}
