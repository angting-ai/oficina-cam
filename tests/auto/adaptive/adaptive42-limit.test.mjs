// @ts-check
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {generate} from '../../../src/cam/engine.js';
import {pocket42} from '../../helpers/adaptive42.mjs';

// Necessary condition for the existing one-degree certificate, D8 ae=1.
// Microns from (4.203,4.203). Even granting ALL prior tool axes in this
// convex upper set, no first rounded cut can enter its complement.
const hull=[[0,64],[1,62],[7,53],[10,49],[49,10],[53,7],[62,1],[64,0]];
const allowed=(x,y)=>hull.every(([a,b],i)=>!i||(x-a)*(hull[i-1][1]-b)+(y-b)*(a-hull[i-1][0])>=0);
const rad=Math.PI/180;
const margin=8000*Math.sin(rad/4);

test('D8 at 1 mm cannot certify the first chord crossing the corner barrier',()=>{
 assert.equal(Math.floor(Math.acos(.75)/rad),41);
 // Symmetry lets us write the incoming direction as (-dx,dy), with
 // dx>0, dy>=-dx. Outward normals visible to the cutter range from
 // alpha-180 to alpha, alpha=atan2(dx,dy) <=135 degrees.
 // For alpha>=65.5 there are >=42 sector centres in [23.5,66.5].
 // Every excluded endpoint has x+y<=63, every prior axis has x+y>=59.
 // Projection alone puts those bins too close to the stock, even at
 // the endpoint (moving back half an interval adds at most that margin).
 assert.ok(63*Math.cos(23.5*rad)-59*Math.sin(23.5*rad)<margin);
 for(let x=0;x<64;x++)for(let y=0;y<64;y++){
  if(allowed(x,y))continue;
  assert.ok(x+y<=63);
  // For smaller alpha enumerate every possible lattice predecessor.
  for(let dy=1;dy<=y;dy++)for(let dx=1;dx<dy*Math.tan(65.5*rad);dx++){
   if(!allowed(x+dx,y-dy))continue;
   const alpha=Math.atan2(dx,dy);
   const length=Math.hypot(dx,dy);
   const f=.5/Math.ceil(length/27);
   const u=x+dx*f;
   const v=y-dy*f;
   const remaining=4000-margin-f*length;
   // Test the last travel interval. Even the nearest possible prior
   // capsule cannot contain the required disk in these 42 sectors.
   for(let j=41;j>=0;j--){
    const angle=alpha-(j+.5)*rad;
    if(angle>=23.5*rad)break;
    const c=Math.cos(angle);
    const s=Math.sin(angle);
    if(s<0){
     assert.ok(4000*c-u>remaining);
     continue;
    }
    const px=u-4000*c;
    const py=v-4000*s;
    // Distance to any supporting half plane is a lower bound.
    if(hull.every(([a,b])=>(a-px)*c+(b-py)*s>remaining))continue;
    // Close to a vertex use the separating normal to that vertex.
    assert.ok(hull.some(([a,b])=>{
     const d=Math.hypot(a-px,b-py);
     return d>remaining&&hull.every(([i,k])=>(i-a)*(a-px)+(k-b)*(b-py)>=0);
    }));
   }
  }
 }
});

for(const [h,hx,hy,i,j] of [[30,34,34,78,88],[60,34,35,84,80]]){
 test('40x'+h+' D8 retains a reachable sample outside the default tolerance certificate',()=>{
  const x=hx*i;
  const y=hy*j;
  const d=Math.hypot(x,y);
  assert.ok(d<=4000);
  const reach=4050-.4*Math.max(hx,hy);
  assert.ok(hull.every(([a,b])=>d+(x*a+y*b)/d>reach));
  const {model,p}=pocket42({h});
  assert.throws(()=>generate(model,p),/não limpou a cavidade dentro da tolerância/);
 });
}
