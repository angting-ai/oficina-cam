import assert from 'node:assert/strict';
import test from 'node:test';
import {generate,validatedHybridStops} from '../../../src/cam/engine.js';
import {createCavityGeometry} from '../../../src/cam/3d/cavity.js';
import {planPlanarRoughing} from '../../../src/cam/adaptive/adaptive-2d-roughing.js';
import {sweptStock,certifyTransferEngagement,sweepAlreadyClear} from '../../../src/cam/adaptive/adaptive-2d.js';
import {adaptiveLinkSweepIsClear} from '../../../src/cam/adaptive/adaptive-2d-links.js';
import {createOpenEndCoverage,openEndsCovered} from '../../../src/cam/adaptive/adaptive-open-coverage.js';
import {open39Case} from '../../helpers/open39-cases.mjs';

const run=({model,p,options})=>generate(model,p,undefined,options);
const floor={planeZ:-3,matchKey:'slot',bounds:{min:[0,6],max:[30,14]},seed:[15,10],
 loops:[[[0,6],[30,6],[30,14],[0,14]]]};

for(const mode of ['2d-pure','2d-auto','2d-trochoidal'])for(const id of ['one','both']){
 test('#39 '+mode+' starts outside and checks each cut with '+id+' open end(s)',()=>{
  const f=open39Case(id,mode),result=run(f);
  const {p,paths,pathRampEnds,hybridLinks,adaptive2d:stats}=result;
  assert.equal(stats.entryMode,'stock-edge');
  assert.equal(stats.entryOrbitDiameter,0);
  assert.ok(pathRampEnds.every(n=>n===0));
  assert.equal(stats.remainingBeyondTolerance,0);
  assert.equal(validatedHybridStops(result),result.pathExactStops);
  assert.deepEqual(stats.layers,[-1.5,-2.8]);
  if(mode==='2d-trochoidal')assert.ok(stats.trochoidal.cycles>0);
  const r=p.diameter/2,bounds={min:[0,0],max:f.model.size.slice(0,2)};
  const links=new Set(hybridLinks.map(pair=>pair.join(','))),planes=[];
  let stock;
  for(const [i,row] of paths.entries()){
   const [x,,z]=row[0];
   if(z!==planes.at(-1)){
    planes.push(z);
    stock=sweptStock(r,{stockBounds:bounds},bounds);
    assert.ok(x<-r||id==='both'&&x>30+r);
   }else assert.ok(x<-r||id==='both'&&x>30+r||stock.coversAxis(row[0],row[0])||sweepAlreadyClear(stock,row[0],row[0],r));
   for(const [u,v,h] of row){
    assert.equal(h,z);
    assert.ok(Math.min(v-6,14-v)>=r+p.allowance-1e-9);
    if(id==='one')assert.ok(u<=30-r-p.allowance+1e-9);
   }
   for(let j=1;j<row.length;j++){
    const a=row[j-1],b=row[j];
    if(links.has(i+','+j))assert.ok(adaptiveLinkSweepIsClear(stock,a,b,r));
    else{
     assert.ok(certifyTransferEngagement(stock,a,b,r,stats.engagementLimitDegrees,p.step)||adaptiveLinkSweepIsClear(stock,a,b,r));
     stock.accept(a,b);
    }
   }
  }
  assert.deepEqual(planes,stats.layers);
 });
}

test('#39 uses the same verified slot for a CAD floor and supports rotated G54 and Y channels',()=>{
 const f=open39Case();
 const obstacleTriangles=f.model.triangles.filter(t=>[2,5,8].every(i=>t[i]===0));
 const cad=run({...f,p:{...f.p,areaMode:'cad-pocket',areaFaces:undefined,cadPocket:floor},
  options:{...f.options,adaptiveCAD:{floor,obstacleTriangles}}});
 assert.equal(cad.adaptive2d.geometrySource,'step');
 assert.equal(cad.adaptive2d.entryMode,'stock-edge');
 assert.deepEqual(cad.paths,run(f).paths);
 const rotate=t=>[0,3,6].flatMap(k=>[20-t[k+1],t[k],t[k+2]]);
 const turned=run({...f,model:{size:[20,30,10],triangles:f.model.triangles.map(rotate)},
  p:{...f.p,originRef:'custom',originX:.1234,originY:-.2345,originAxis:'y-'}});
 assert.equal(turned.adaptive2d.entryMode,'stock-edge');
 assert.ok(turned.paths.flat().every(([x])=>Math.min(x-6,14-x)>=2.2));
 assert.ok(turned.paths.flat().some(([,y])=>y<0));
 assert.ok(turned.paths.flat().some(([,y])=>y>30));
});

test('#39 keeps separate stock and openings for multiple selected floors',()=>{
 const result=run(open39Case('multi'));
 assert.equal(result.adaptive2d.regionCount,2);
 assert.equal(result.adaptive2d.remainingBeyondTolerance,0);
 for(const y of [6,20])for(const z of result.adaptive2d.layers)
  assert.ok(result.paths.some(row=>row[0][2]===z&&row.every(([,v])=>v>=y+2.2&&v<=y+5.8)&&Math.abs(row[0][0]-15)>17));
});

test('#39 uncertain or obstructed selections keep the contained entry',()=>{
 for(const id of ['closed','margin','missing','boss','clamp','irregular']){
  const f=open39Case(id),result=run(f);
  assert.equal(result.adaptive2d.entryMode,undefined,id);
  assert.ok(result.pathRampEnds[0]>0,id);
  assert.ok(result.paths.flat().every(([x])=>x>=2.2&&x<=f.model.size[0]-2.2),id);
 }
 const f=open39Case(),leads={enabled:true,in:{length:.05},match:true};
 const manual=run({...f,p:{...f.p,leads}});
 assert.equal(manual.adaptive2d.entryMode,undefined);
 assert.ok(manual.pathRampEnds.some(n=>n>0));
});

test('#39 a verified side entry can fit when the requested orbit cannot',()=>{
 const f=open39Case('both','2d-trochoidal');
 const result=run({...f,p:{...f.p,diameter:6.35,step:2,adaptive2dMotion:'exact'}});
 assert.equal(result.adaptive2d.entryMode,'stock-edge');
 assert.equal(result.adaptive2d.selectedStrategy,'engagement');
 assert.equal(result.adaptive2d.trochoidal.cycles,0);
 assert.equal(result.adaptive2d.remainingBeyondTolerance,0);
 assert.ok(result.paths.flat().every(([,y])=>Math.min(y-6,14-y)>=6.35/2+.2));
});

test('#39 rejected exterior strokes leave the original helical plan intact',()=>{
 const {model,p,options:{machine}}=open39Case();
 const boundary=createCavityGeometry(model,{areaCavity:floor});
 const region={...floor,outer:floor.loops[0],islands:[],floorZ:-3,source:'faces',boundary};
 // A separate bottom-projection guard forbids every external landing.
 const opts={model,p,origin:{position:[0,0,0]},limits:{},region,protect:boundary,
  bounds:{min:[0,0],max:[30,20]},top:0,bottom:-2.8,safe:10,stepdown:1.5,tolerance:.1,
  linkTiming:{machine,lowerBound:()=>Infinity,cut:()=>1,retract:()=>1},progress:()=>{}};
 const fallback=planPlanarRoughing(opts),contained=planPlanarRoughing({...opts,hasFixtures:true});
 assert.ok(fallback.pathRampEnds[0]>0);
 assert.deepEqual(fallback.paths,contained.paths);
 assert.deepEqual(fallback.pathExactStops,contained.pathExactStops);
});

test('#39 checks the full mouth, including gaps between swept corners at the actual Z',()=>{
 const slot={axis:0,across:1,lo:0,hi:8,ends:[{edge:0}]};
 const proof=createOpenEndCoverage(slot,1,0,.1);
 proof.accept([-4,1],[4,1]);proof.accept([-4,7],[4,7]);
 assert.equal(proof.complete(),false);
 proof.accept([0,2],[0,6]);
 assert.equal(proof.complete(),true);
 const rows=[[[0,1,-1],[0,7,-1]],[[0,1,-1],[0,7,-2]]];
 assert.ok(openEndsCovered(slot,rows,1,0,.1,-1));
 assert.ok(!openEndsCovered(slot,rows,1,0,.1,-2));
});
