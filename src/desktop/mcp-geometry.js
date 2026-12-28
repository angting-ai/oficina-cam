// Small parametric transport, not a CAD kernel. Independent recessed and through
// features only. Build a conforming mesh by sweeping horizontal strips between
// every contour vertex. Each side/floor uses exactly the same split edges.
import {normalize} from '../cam/engine.js';
import {decodeModelBytes,convertCADMesh,encodeSTEPSource,importCADInWorker} from '../importers/model-import.js';

function requireShape(ok,reason){
 if(!ok)throw Error(reason);
}
const snap=n=>Math.round(n*1e8)/1e8;
const unique=a=>[...new Set(a)].sort((a,b)=>a-b);
function outline(cx,cy,width,height,r,z){
 const dx=width/2-r,dy=height/2-r;
 requireShape(Math.min(dx,dy)>=0,'Corner radius exceeds half the smaller dimension.');
 const segments=r?Math.max(4,Math.ceil(Math.PI/4/Math.acos(1-Math.min(.01/r,1)))):1;
 const points=[];
 for(let i=0;i<=segments;i++){
  const a=i*Math.PI/2/segments;
  points.push([snap(dx+r*Math.cos(a)),snap(dy+r*Math.sin(a))]);
 }
 const ys=unique(points.flatMap(([,y])=>[snap(cy+y),snap(cy-y)]));
 const range=y=>{
  const delta=Math.max(0,Math.abs(y-cy)-dy);
  const half=dx+(delta>=r-1e-7?0:Math.sqrt(Math.max(0,r*r-delta*delta)));
  return [snap(cx-half),snap(cx+half)];
 };
 return {ys,min:ys[0],max:ys.at(-1),range,z,cx,cy,width,height,r};
}
function stripMesh(base,features,bottom){
 const tris=[],ys=unique([base,...features].flatMap(p=>p.ys));
 const edges=y=>unique([base,...features].filter(p=>p.min<=y&&p.max>=y).flatMap(p=>p.range(y)));
 function face(a,b,c){
  if(a.every((v,i)=>v===b[i])||b.every((v,i)=>v===c[i])||a.every((v,i)=>v===c[i]))return;
  tris.push([...a,...b,...c]);
 }
 function quad(a,b,z,h){
  face([...a,z],[...b,z],[...b,h]);
  face([...a,z],[...b,h],[...a,h]);
 }
 for(let i=1;i<ys.length;i++){
  const y=ys[i-1],v=ys[i],lo=edges(y),hi=edges(v);
  const active=features.filter(f=>f.min<=y&&f.max>=v).sort((a,b)=>a.cx-b.cx);
  const spans=p=>[...p.range(y),...p.range(v)];
  const [l,r,L,R]=spans(base);
  quad([l,y],[L,v],0,bottom);
  quad([R,v],[r,y],0,bottom);
  function surface(a,b,c,d,z,down=false){
   const points=[...lo.filter(x=>x>=a&&x<=b).map(x=>[x,y,z]),...hi.filter(x=>x>=c&&x<=d).reverse().map(x=>[x,v,z])];
   const mid=[(a+b+c+d)/4,(y+v)/2,z];
   if(down)points.reverse();
   for(let j=0;j<points.length;j++)face(mid,points[j],points[(j+1)%points.length]);
  }
  let x=l,X=L;
  for(const f of active){
   const [a,b,c,d]=spans(f);
   requireShape(a>x&&c>X&&b<r&&d<R,'Features intersect or touch the outside boundary.');
   surface(x,a,X,c,0);
   quad([c,v],[a,y],0,f.z);
   quad([b,y],[d,v],0,f.z);
   if(f.z>bottom)surface(a,b,c,d,f.z);
   x=b;X=d;
  }
  surface(x,r,X,R,0);
  x=l;X=L;
  for(const f of active.filter(p=>p.z===bottom)){
   const [a,b,c,d]=spans(f);
   surface(x,a,X,c,bottom,true);
   x=b;X=d;
  }
  surface(x,r,X,R,bottom,true);
 }
 for(const p of [base,...features]){
  const h=p===base?bottom:p.z;
  for(const y of [p.min,p.max]){
   const [a,b]=p.range(y);
   const row=edges(y).filter(x=>x>=a&&x<=b);
   if((y===p.min)===(p===base))row.reverse();
   for(let i=1;i<row.length;i++)quad([row[i-1],y],[row[i],y],0,h);
  }
 }
 return normalize(tris);
}
export function buildBlank({width,height,thickness,diameter,pockets=[],holes=[]}){
 const round=diameter!==undefined;
 requireShape(round?width===undefined&&height===undefined:width&&height,'Use width and height or outside diameter.');
 const w=round?diameter:width,h=round?diameter:height;
 const base=outline(w/2,h/2,w,h,round?w/2:0,0),features=[];
 for(const {x,y,width,height,depth,radius=0} of pockets){
  requireShape(depth<thickness,'A pocket must have a floor.');
  features.push(outline(x,y,width,height,radius,-depth));
 }
 for(const {x,y,diameter:d} of holes)features.push(outline(x,y,d,d,d/2,-thickness));
 for(const [i,f] of features.entries()){
  requireShape(f.min>0&&f.max<h&&f.cx>f.width/2&&f.cx+f.width/2<w,'Feature outside blank.');
  for(const p of features.slice(0,i)){
   const dx=Math.max(0,Math.abs(p.cx-f.cx)-(p.width+f.width)/2+p.r+f.r);
   const dy=Math.max(0,Math.abs(p.cy-f.cy)-(p.height+f.height)/2+p.r+f.r);
   requireShape(Math.hypot(dx,dy)>p.r+f.r+.0001,'Overlapping features. Send a single STEP body instead.');
  }
 }
 requireShape(features.reduce((n,p)=>n+p.ys.length,base.ys.length)*(1+features.length)<20000,'Use STEP for complex parts.');
 return stripMesh(base,features,-thickness);
}

export async function incomingModel(args){
 const {name,format,dataBase64,thickness,unit}=args;
 requireShape(!/[\\/:\x00-\x1f]/.test(name),'Provide a filename, never a path.');
 if(format==='blank'){
  requireShape(!dataBase64&&args.blank,'Supply blank dimensions only.');
  return {model:buildBlank(args.blank),size:0,name:name.replace(/\.stl$/i,'')+'.stl'};
 }
 requireShape(!args.blank&&dataBase64&&dataBase64.length%4===0&&/^[A-Za-z0-9+/]+={0,2}$/.test(dataBase64),'Invalid Base64.');
 const bytes=decodeModelBytes(dataBase64),size=bytes.length;
 requireShape(size<=25*1024*1024,'Model exceeds 25 MiB.');
 if(format==='step'){
  requireShape(/\.(step|stp|ste)$/i.test(name),'Use a STEP filename.');
  const converted=convertCADMesh(await importCADInWorker(bytes.buffer,format));
  return {model:converted.model,name,size,source:{format,step:encodeSTEPSource(bytes.buffer,converted.translationMM)}};
 }
 requireShape(size<=8e6&&thickness&&name.toLowerCase().endsWith('.'+format),'Supply drawing thickness and matching filename (8 MB max).');
 const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
 const {readDXF,prepareDXFDrawing,dxfPaths,dxfStockModel}=await import('../importers/dxf.js');
 const parsed=format==='svg'?(await import('../importers/svg-import.js')).readSVG(text,args.scale??1):readDXF(text,unit);
 requireShape(!parsed.ambiguous||args.scale!==undefined,'Specify an explicit SVG scale.');
 requireShape(!Object.keys(parsed.skipped??{}).length,'Drawing contains unsupported entities. Review it locally.');
 const drawing=prepareDXFDrawing(parsed,{unit:unit??parsed.unit,name,thickness});
 dxfPaths(drawing);
 return {model:dxfStockModel(drawing),name,size,drawing};
}
