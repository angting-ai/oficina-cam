import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {parseExternalNC,readExternalNC} from '../../../src/cam/rotary/rotary-external-nc.js';
import {externalNCPlayback,externalNCText,externalNCDefaults} from '../../../src/cam/rotary/rotary-external-nc-view.js';
import {createCylindricalSimulation} from '../../../src/cam/rotary/rotary-trace-simulation.js';
import {createRotaryVolume} from '../../../src/cam/rotary/rotary-volume.js';
import {rotaryViewPoint,indexedFrame} from '../../../src/cam/rotary/rotary-simulation.js';
import {cutterProfile} from '../../../src/tools/cutter.js';
const kit={createCylindricalSimulation,createRotaryVolume,rotaryViewPoint,indexedFrame};
const source=readFileSync(new URL('../../fixtures/rotary-hi.ngc',import.meta.url),'utf8');
const tool={tool:'flat',toolNumber:1,diameter:1,flute:5};
const setup={orientation:'A',length:30,diameter:20,reverse:false,zOrigin:'surface',axialOrigin:'center',tool};
const basic='G21 G90 G94\nG0 X0 A0 Z2\nG1 Z-1 F100\nA90 F200\nG0 Z3\nM30';
const play=plan=>externalNCPlayback(plan,kit,{cutterProfile});
function finish(sim){
 let n=0;
 while(!sim.advance(sim.plan.duration,500,100))assert.ok(++n<20);
 return sim.stock;
}
function occupied(stock,x,angle,r=9.6){
 const theta=angle*Math.PI/180;
 const at=(v,start,step)=>Math.floor((v-start)/step);
 const i=at(x,stock.x0,stock.dx),j=at(r*Math.sin(theta),stock.y0,stock.dy),k=at(r*Math.cos(theta),stock.z0,stock.dz);
 return stock.cells[(k*stock.ny+j)*stock.nx+i]!==0;
}
test('Wrapped HI · same material coordinates in A/X and B/Y, without creating a program',()=>{
 const a=parseExternalNC(source,setup);
 const b=parseExternalNC(source.replaceAll('Y0','X0').replace(/X(?=-?[1-9])/g,'Y').replace(/A(?=\d)/g,'B'),
  {...setup,orientation:'B'});
 assert.deepEqual(a.moves,b.moves);
 assert.equal(a.moves[0].kind,'plunge');
 assert.equal(a.moves[0].feed,120);
 assert.deepEqual(a.moves[1].b,[-8,0,9,45]);
 const x=play(a),y=play(b);
 assert.deepEqual(x.machinePoint([5,2,7]),[5,2,7]);
 assert.deepEqual(y.machinePoint([5,2,7]),[-2,5,7]);
 assert.equal(x.source.rotaryNC.lines,undefined);
 assert.equal(x.result.operations[0].result.paths,undefined);
 const left=finish(x),right=finish(y);
 assert.deepEqual(left.cells,right.cells);
 assert.ok(left.removed>10);
 for(const [u,angle] of [[-8,15],[-3,34],[-6,22.5],[5,30]])assert.equal(occupied(left,u,angle),false);
 for(const [u,angle] of [[-6,10],[1,20],[5,-30],[-8,60]])assert.equal(occupied(left,u,angle),true);
 assert.equal(occupied(left,5,30,8.5),true);
 const snapshot=left.cells.slice();
 x.reset();
 assert.equal(x.stock.removed,0);
 assert.deepEqual(finish(x).cells,snapshot);
});
test('Direction, G91, inch units, origin conversion, G93 and simultaneous XYZ/rotary feeds',()=>{
 const s={...setup,axialOrigin:'min',zOrigin:'axis',reverse:true};
 const plan=parseExternalNC('G20G90\nN1G0X.5A0Z.5\nG91 G1 Z-.15 F10\nG93 A90 X.25 F10\nG94 G1 Z.2 F2',s);
 const [first,turn,up]=plan.moves;
 assert.ok(Math.abs(first.b[0]+2.3)<1e-10);
 assert.equal(first.feed,254);
 const air=parseExternalNC('G20 G90 G0 X0 A0 Z.1\nG1 A90 F40\nZ-.04\nA180\nZ.1',setup);
 assert.deepEqual(air.moves.map(m=>m.kind),['transfer','plunge','cut','retract']);
 assert.equal(air.moves[0].feed,40);
 assert.equal(air.moves[0].feedUnit,'°/min');
 assert.equal(air.moves[1].feed,1016);
 assert.ok(Math.abs(turn.b[0]-4.05)<1e-10);
 assert.equal(turn.b[3],90);
 assert.equal(turn.feedMode,93);
 assert.equal(turn.feed,10);
 assert.equal(up.feed,50.8);
 const sim=play(plan);
 const stock=finish(sim);
 assert.equal(occupied(stock,.875,-45),false);
 assert.equal(occupied(stock,.875,45),true);
 const mapped=parseExternalNC(basic.replaceAll('A','B'),{...setup,letter:'B'});
 assert.deepEqual(mapped.moves,parseExternalNC(basic,setup).moves);
 for(const cutter of ['flat','ball']){
  const slope=parseExternalNC(basic.replace('A90','X4 A450 Z-1.5'),{...setup,tool:{...tool,tool:cutter}});
  assert.equal(slope.moves[1].b[3],450);
  assert.ok(finish(play(slope)).removed>0);
 }
 const vbit={...tool,tool:'vbit',vAngle:60,tipDiameter:.1};
 assert.ok(finish(play(parseExternalNC(basic,{...setup,tool:vbit}))).removed>0);
 assert.throws(()=>parseExternalNC(basic.replace('A90','A90 Z-2'),{...setup,tool:vbit}),{code:'ramp'});
});
test('Read-only validation · reject unknown commands, incomplete setup, rapid through stock and unbounded input',async()=>{
 for(const key of Object.keys(setup))assert.throws(()=>parseExternalNC(basic,{...setup,[key]:undefined}));
 const miniature={...setup,diameter:.1};
 const huge=basic.replace('Z-1','Z-.01').replace('A90','A10000000');
 assert.throws(()=>parseExternalNC(huge,miniature),{code:'size'});
 for(const bad of ['M98 P4','M101','(bad','G91.1','G02 I1 J2','G53','G28','G55','G10','G92','G81','G43 H1',
  'T2 M6','M6','Y1','B10','A20 A-40','F0','G0 G1','G1 F#3','G93 A60','A5000000','G0 X3','M5','G20','G1 Z-8']){
  assert.throws(()=>parseExternalNC(basic.replace('A90',bad+'\nA90'),setup),error=>error.line>=4,bad);
 }
 for(const bad of ['G0 X1 Z5 A4','G21 G91 G0 X0 Z1 A0','G21 G90 G1 X1 F10','G21 G90 G0 X0 A20 Z-1',
  'G21 G90 G0 X0 Z1','G21 G90 G0 A0 Z1'])assert.throws(()=>parseExternalNC(bad+'\nG1 Z-1 F1\nA90',setup));
 assert.throws(()=>parseExternalNC(basic+'\nG0 X3',setup),{code:'end'});
 assert.throws(()=>parseExternalNC('N1\n'.repeat(120001),setup),{code:'size'});
 assert.throws(()=>parseExternalNC('G21 G90 G0 X0 A0 Z2\nG1 F20 Z-1\n'+'G91 A.001\n'.repeat(60000),setup),{code:'size'});
 await assert.rejects(readExternalNC({size:8388608,arrayBuffer:()=>assert.fail()}),{code:'size'});
 await assert.rejects(readExternalNC(new Blob([new Uint8Array([255])])),{code:'syntax'});
 const file=new Blob([source]);
 assert.equal(await readExternalNC(file),source);
 assert.equal(await file.text(),source);
});
test('Blank dimensions never come from inferred stock or NC extents. Explicit settings match library and physical mounting.',()=>{
 const base={entries:[],tools:[tool]};
 const empty=externalNCDefaults(base);
 assert.equal(empty.length,undefined);
 assert.equal(empty.toolIndex,-1);
 assert.equal(empty.zOrigin,'');
 const p={...tool,cylinderTrace:{length:30,diameter:20,reverse:true}};
 const state={...base,entries:[{id:1,parameters:p,toolNumber:1}],machine:{rotaryA:{orientation:'B',outputAxis:'A'}}};
 const before=structuredClone(state),prefill=externalNCDefaults(state);
 assert.deepEqual(state,before);
 assert.equal(prefill.toolIndex,0);
 assert.equal(prefill.letter,'A');
 assert.equal(prefill.orientation,'B');
 assert.equal(prefill.reverse,true);
 assert.equal(prefill.zOrigin,'axis');
 for(const lang of ['pt','en','es','de','it','fr','ru','tr','pl']){
  const text=externalNCText(lang);
  for(const k of ['setup','file','title','bounds','rapid','note','close','tool'])assert.ok(text(k)&&text(k)!==text('syntax'));
 }
});