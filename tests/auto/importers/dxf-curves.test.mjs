import assert from 'node:assert/strict';
import test from 'node:test';
import {readDXF,prepareDXFDrawing,dxfDimensions,dxfPaths} from '../../../src/importers/dxf.js';
import {splinePoints} from '../../../src/importers/dxf-curves.js';
import {importFormDxf} from '../../../src/tools/form-dxf.js';

const wrap=(entities,{unit=4,blocks=[]}={})=>[0,'SECTION',2,'HEADER',...(unit===null?[]:[9,'$INSUNITS',70,unit]),0,'ENDSEC',
 0,'SECTION',2,'BLOCKS',...blocks,0,'ENDSEC',0,'SECTION',2,'ENTITIES',...entities,0,'ENDSEC',0,'EOF',''].join('\n');
const line=(x,y,u,v,z=0)=>[0,'LINE',10,x,20,y,30,z,11,u,21,v,31,z];
const block=(name,entities,base=[0,0])=>[0,'BLOCK',2,name,10,base[0],20,base[1],30,0,...entities,0,'ENDBLK'];
const insert=(name,x,y,extra=[])=>[0,'INSERT',2,name,10,x,20,y,...extra];
const spline=({degree,knots,points,weights=[],flags=8})=>[0,'SPLINE',70,flags,71,degree,72,knots.length,73,points.length,74,0,
 ...knots.flatMap(v=>[40,v]),...weights.flatMap(v=>[41,v]),...points.flatMap(([x,y,z=0])=>[10,x,20,y,30,z])];
const drawing=(text,unit='mm')=>prepareDXFDrawing(readDXF(text,unit),{unit,thickness:3,name:'curve.dxf'});

// Reference evaluation, independent of the knot insertion under test.
function deBoor({degree,knots,points,weights=[]},u){
 const basis=(i,p)=>{
  if(!p)return knots[i]<=u&&(u<knots[i+1]||u===knots[points.length]&&knots[i]<u&&knots[i+1]===u)?1:0;
  const a=knots[i+p]-knots[i],b=knots[i+p+1]-knots[i+1];
  return (a?(u-knots[i])/a*basis(i,p-1):0)+(b?(knots[i+p+1]-u)/b*basis(i+1,p-1):0);
 };
 let x=0,y=0,w=0;
 points.forEach(([px,py],i)=>{const n=basis(i,degree)*(weights[i]??1);x+=px*n;y+=py*n;w+=n;});
 return [x/w,y/w];
}
function chordGap(point,chain){
 let best=Infinity;
 for(let i=1;i<chain.length;i++){
  const [a,b]=[chain[i-1],chain[i]],dx=b[0]-a[0],dy=b[1]-a[1],n=dx*dx+dy*dy;
  const t=n?Math.min(1,Math.max(0,((point[0]-a[0])*dx+(point[1]-a[1])*dy)/n)):0;
  best=Math.min(best,Math.hypot(point[0]-a[0]-t*dx,point[1]-a[1]-t*dy));
 }
 return best;
}
const curves={
 cubic:{degree:3,knots:[0,0,0,0,1,2,3,3,3,3],points:[[0,0],[10,30],[25,-10],[40,20],[55,25],[60,0]]},
 quadratic:{degree:2,knots:[0,0,0,1,1,2,2,2],points:[[0,0],[5,10],[10,0],[15,-10],[20,0]]},
 unclamped:{degree:3,knots:[0,1,2,3,4,5,6,7,8,9],points:[[0,0],[10,20],[30,20],[40,0],[30,-20],[10,-20]]},
 quintic:{degree:5,knots:[0,0,0,0,0,0,1,1,1,1,1,1],points:[[0,0],[5,20],[15,20],[20,-20],[30,-20],[35,0]]},
 linear:{degree:1,knots:[0,0,1,2,2],points:[[0,0],[10,5],[20,0]]}
};
test('B-splines stay within the tolerance of an independent evaluation',()=>{
 for(const [name,curve] of Object.entries(curves)){
  const chain=splinePoints(curve,.002),from=curve.knots[curve.degree],to=curve.knots[curve.points.length];
  for(let i=0;i<=600;i++)assert.ok(chordGap(deBoor(curve,from+(to-from)*i/600),chain)<=.002+1e-9,name+' '+i);
  for(const [end,u] of [[chain[0],from],[chain.at(-1),to]])assert.ok(Math.hypot(...deBoor(curve,u).map((v,k)=>v-end[k]))<1e-9,name+' end');
 }
});
test('a rational circle imports as a closed contour of the exact radius',()=>{
 const w=Math.SQRT1_2,circle={degree:2,knots:[0,0,0,1,1,2,2,3,3,4,4,4],
  points:[[30,20],[30,30],[20,30],[10,30],[10,20],[10,10],[20,10],[30,10],[30,20]],weights:[1,w,1,w,1,w,1,w,1]};
 const parsed=readDXF(wrap(spline({...circle,flags:13})));
 assert.equal(parsed.curves,1);assert.deepEqual(parsed.skipped,{});
 for(const {a,b} of parsed.segments)for(const p of [a,b,[(a[0]+b[0])/2,(a[1]+b[1])/2]])assert.ok(Math.abs(Math.hypot(p[0]-20,p[1]-20)-10)<=.002+1e-9);
 const paths=dxfPaths(prepareDXFDrawing(parsed,{unit:'mm',thickness:3,name:'circle.dxf'}));
 assert.deepEqual(paths.map(path=>path.kind),['closed']);
});
test('ellipses close, keep their axes and join the neighboring line',()=>{
 const full=drawing(wrap([0,'ELLIPSE',10,50,20,40,11,30,21,0,40,.5,41,0,42,2*Math.PI]));
 assert.deepEqual(dxfPaths(full).map(path=>path.kind),['closed']);
 for(const {a} of full.segments)assert.ok(Math.abs(((a[0]-30)/30)**2+((a[1]-15)/15)**2-1)<1e-9);
 const half=drawing(wrap([0,'ELLIPSE',10,0,20,0,11,20,21,0,40,.25,41,0,42,Math.PI,...line(-20,0,20,0)]));
 assert.deepEqual(dxfPaths(half).map(path=>path.kind),['closed']);
 // A reversed normal draws the same half on the other side of the axis.
 const below=readDXF(wrap([0,'ELLIPSE',10,0,20,0,11,20,21,0,40,.25,41,0,42,Math.PI,210,0,220,0,230,-1]));
 assert.ok(below.segments.every(({a})=>a[1]<=1e-9)&&below.segments.some(({a})=>a[1]<-4.9));
 const round=readDXF(wrap([0,'ELLIPSE',10,5,20,5,11,0,21,7,40,1,41,0,42,2*Math.PI]));
 assert.equal(round.segments.length,1);assert.equal(round.segments[0].full,true);assert.equal(round.segments[0].r,7);assert.equal(round.curves,undefined);
});
test('the tolerance follows the declared or the chosen unit',()=>{
 const shape=[0,'ELLIPSE',10,2,20,2,11,1,21,0,40,.5];
 const worst=text=>{
  const drawn=drawing(text,'in');let error=0;
  for(const {a,b} of drawn.segments){
   const [x,y]=[(a[0]+b[0])/2-25.4,(a[1]+b[1])/2-12.7],k=Math.hypot(x/25.4,y/12.7);
   error=Math.max(error,Math.hypot(x,y)*(1/k-1));
  }
  return error;
 };
 for(const text of [wrap(shape,{unit:1}),wrap(shape,{unit:null})])assert.ok(worst(text)<=.002+1e-9);
});
test('block references apply base, rotation, mirror, nesting and arrays',()=>{
 const plate=block('PLATE',[...line(1,1,11,1),0,'CIRCLE',10,6,20,6,40,2],[1,1]);
 const turned=readDXF(wrap(insert('plate',100,50,[41,2,42,2,50,90]),{blocks:plate}));
 const [edge,hole]=turned.segments;
 assert.ok(Math.hypot(edge.a[0]-100,edge.a[1]-50)<1e-9&&Math.hypot(edge.b[0]-100,edge.b[1]-70)<1e-9);
 assert.ok(hole.full&&Math.abs(hole.r-4)<1e-12&&Math.hypot(hole.c[0]-90,hole.c[1]-60)<1e-9);
 const arc=block('ARC',[0,'ARC',10,0,20,0,40,5,50,0,51,90]);
 const mirrored=readDXF(wrap(insert('ARC',0,0,[41,-1]),{blocks:arc})).segments[0];
 assert.ok(mirrored.s<0&&mirrored.a[0]<-4.9&&Math.hypot(mirrored.b[0],mirrored.b[1]-5)<1e-9);
 drawing(wrap(insert('ARC',0,0,[41,-1]),{blocks:arc}));
 const nested=[...block('A',[0,'CIRCLE',10,0,20,0,40,1]),...block('B',insert('A',10,0,[50,30]))];
 const grid=readDXF(wrap(insert('B',5,5,[70,3,71,2,44,20,45,30]),{blocks:nested}));
 assert.deepEqual(grid.segments.map(({c})=>c.map(v=>Math.round(v*1e6)/1e6)),[[15,5],[35,5],[55,5],[15,35],[35,35],[55,35]]);
 const stretched=dxfPaths(drawing(wrap(insert('A',0,0,[41,3,42,1]),{blocks:nested})));
 assert.deepEqual(stretched.map(path=>path.kind),['closed']);
 assert.deepEqual(dxfDimensions(readDXF(wrap(insert('A',0,0,[41,3,42,1]),{blocks:nested})),'mm').map(v=>Math.round(v*1000)/1000),[6,2]);
});
test('unsupported or conflicting references never discard the native drawing',()=>{
 const outline=line(0,0,10,0);
 const loop=block('LOOP',insert('LOOP',1,0)),deep=block('HIGH',line(0,0,5,0,9)),broken=block('BROKEN',[0,'POLYLINE',70,1,0,'VERTEX',10,0,20,0]);
 const text=wrap([...insert('HIGH',0,0),...outline,...insert('MISSING',0,0),...insert('BROKEN',0,0),...insert('LOOP',0,0),
  0,'SPLINE',70,8,71,3,73,0,74,2,11,0,21,0,11,5,21,5,0,'SPLINE',70,8,71,3,72,2,73,2,40,0,40,1,10,0,20,0,10,1,20,1],{blocks:[...loop,...deep,...broken]});
 const parsed=readDXF(text);
 assert.deepEqual(parsed.segments,[{a:[0,0],b:[10,0]}]);
 assert.deepEqual(parsed.skipped,{INSERT:4,SPLINE:2});
 // An unused broken definition is not interpreted at all.
 assert.deepEqual(readDXF(wrap(outline,{blocks:broken})).skipped,{});
 const flood=['A','B','C','D'].flatMap((name,i)=>block(name,i<3?insert('BCD'[i],0,0,[70,60,71,60,44,1,45,1]):line(0,0,1,0)));
 assert.throws(()=>readDXF(wrap(insert('A',0,0),{blocks:flood})),/limite de segmentos/);
 const attributes=readDXF(wrap([...insert('ONE',0,0,[66,1]),0,'ATTRIB',1,'text',0,'SEQEND',...outline],{blocks:block('ONE',line(0,5,10,5))}));
 assert.equal(attributes.segments.length,2);assert.deepEqual(attributes.skipped,{ATTRIB:1});
});
test('a custom cutter still refuses curves reduced to chords',()=>{
 const profile=[0,'ELLIPSE',10,0,20,5,11,5,21,0,40,.5,41,-Math.PI/2,42,Math.PI/2];
 assert.throws(()=>importFormDxf(wrap(profile),'mm'),/linhas e arcos/);
});
