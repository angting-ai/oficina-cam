import {test} from 'node:test';
import assert from 'node:assert/strict';
import {verifiedOpenEnds} from '../../../src/cam/2d/open-ends.js';
import {createSelectionGeometry} from '../../../src/geometry/selection-geometry.js';
import {open39Case} from '../../helpers/open39-cases.mjs';

function setup(id='both'){
 const {model,p}=open39Case(id);
 const boundary=createSelectionGeometry(model,p);
 return {model,p,boundary,z:-2.8};
}

test('Verified outlets require a descending face, a full planar floor and no stock margin',()=>{
 const both=setup(),slot=verifiedOpenEnds(both);
 assert.deepEqual(slot.ends,[{edge:0,sign:-1},{edge:30,sign:1}]);
 assert.equal(slot.floor,-3);
 assert.deepEqual(verifiedOpenEnds(setup('one')).ends,[{edge:0,sign:-1}]);
 for(const id of ['closed','missing','margin','boss','irregular','multi'])
  assert.equal(verifiedOpenEnds(setup(id)),null,id);
 const {model,p,boundary}=both;
 const segments=boundary.boundarySegments;
 for(const edges of [segments.slice(1),[...segments,segments[0]]])
  assert.equal(verifiedOpenEnds({...both,boundary:{boundarySegments:edges}}),null);
 const duplicate=model.triangles[p.areaFaces[0]];
 const cad={...both,p:{...p,areaMode:'cad-pocket',cadPocket:{planeZ:-3}}};
 assert.equal(verifiedOpenEnds(cad).ends.length,2);
 assert.equal(verifiedOpenEnds({...cad,model:{...model,triangles:[...model.triangles,duplicate]}}),null);
 const short=model.triangles.filter((t,i)=>i!==p.areaFaces[1]);
 assert.equal(verifiedOpenEnds({...cad,model:{...model,triangles:short}}),null);
});

test('Depth, reach, workholding and machine reference limit the shared open corridor',()=>{
 const job=setup(),{p}=job;
 for(const override of [{z:-2.801},{hasFixtures:true},{model:{...job.model,assemblyParts:[{}]}},
  {machine:{retractReference:{parkXY:{minX:-50,maxX:50,minY:-10,maxY:50,x:0,y:0}}}}])
  assert.equal(verifiedOpenEnds({...job,...override}),null);
 for(const option of [{tool:'ball'},{reach:2.8},{flute:2.8},{leads:{enabled:true}},{restMachining:true},
  {top:11},{rotaryAngle:0},{assemblyIds:['part']},{marginX:.001}])
  assert.equal(verifiedOpenEnds({...job,p:{...p,...option}}),null);
 const rotated={size:[20,30,10],triangles:job.model.triangles.map(t=>[0,3,6].flatMap(k=>[20-t[k+1],t[k],t[k+2]]))};
 const slot=verifiedOpenEnds({...job,model:rotated,boundary:createSelectionGeometry(rotated,p)});
 assert.equal(slot.axis,1);
 assert.deepEqual(slot.ends,[{edge:0,sign:-1},{edge:30,sign:1}]);
});
