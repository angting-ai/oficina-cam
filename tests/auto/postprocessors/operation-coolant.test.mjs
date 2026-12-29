import assert from 'node:assert/strict';
import {test} from 'node:test';
import {generate,gcodeLines} from '../../../src/cam/engine.js';
import {demoFaces} from '../../../src/cam/2d/area.js';
import {createProgram,programGcodeLines,toolFilePrograms} from '../../../src/postprocessors/program.js';
import {setupProgramLines} from '../../../src/postprocessors/setup-program.js';
import {operationCoolantModes,getPostProcessor,postProcessors} from '../../../src/postprocessors/post-processors.js';
import {genericProfile,validateProfile} from '../../../src/postprocessors/custom-profiles.js';
import {customProgramLines} from '../../../src/postprocessors/custom-program.js';
import {renderOperationCoolant} from '../../../src/postprocessors/post-processor-ui.js';
import {localOutputStamp} from '../../../src/application/local-output.js';

const result=generate(demoFaces(),{operation:'face',diameter:4,step:2,resolution:1,feed:800,plunge:150,rpm:10000,
 safe:6,depth:2,flute:25,allowance:0,tool:'flat',direction:'x',faceExtension:1,facePattern:'zigzag',top:0,marginX:0,marginY:0});
const row=(coolant,toolNumber=1)=>({name:'Face',toolNumber,result,...(coolant===undefined?{}:{coolant})});
const aux=lines=>lines.filter(l=>/^M0?[789]$/.test(l));
const write=(entries,postProcessor='linuxcnc',options={})=>[...programGcodeLines(createProgram(entries),{postProcessor,...options})];
const noFluid=lines=>lines.filter(l=>!/^M[789]$/.test(l));
const mixed=[row('mist'),row('off'),row('flood',2),row('mist')];
for(const {id,coolant} of postProcessors){
 test('Operation coolant · '+id+' · unchanged dry export, capabilities and preflight',()=>{
  const old=write([row()],id);
  assert.deepEqual(write([row('off')],id),old);
  assert.deepEqual(aux(old),[]);
  const modes=operationCoolantModes(getPostProcessor(id));
  assert.deepEqual(modes,coolant?['off','flood','mist']:['off']);
  for(const mode of ['flood','mist','air','unknown']){
   const options={postProcessor:id,operationCoolant:mode,language:'en'};
   if(!modes.includes(mode)){
    assert.throws(()=>programGcodeLines(createProgram([row(),row(mode)]),options).next(),/coolant/i);
    assert.throws(()=>gcodeLines(result,options).next(),/coolant/i);
    continue;
   }
   const expected=[mode==='flood'?'M8':'M7','M9'];
   const out=write([row(mode)],id);
   assert.deepEqual(aux(out),expected);
   assert.deepEqual(aux([...gcodeLines(result,options)]),expected);
   assert.deepEqual(noFluid(out),old);
   assert.deepEqual(out,write([row()],id,{coolant:mode}));
   assert.deepEqual(write([row('off')],id,{coolant:mode}),old);
  }
 });
}
test('Operation coolant · tool changes, stops, separate files and work offsets',()=>{
 for(const id of ['linuxcnc','fluidnc','masso']){
  const groups=toolFilePrograms(createProgram(mixed),getPostProcessor(id));
  const streams=groups.map(p=>[...programGcodeLines(p,{postProcessor:id})]);
  assert.deepEqual(streams.map(aux),[['M7','M9'],['M8','M9'],['M7','M9']]);
  for(const options of [{controllerTools:true},...id==='masso'?[]:[{manualPause:true}]]){
   const lines=write(mixed,id,options);
   assert.deepEqual(noFluid(lines),write(mixed.map(e=>row(undefined,e.toolNumber)),id,options));
   assert.deepEqual(aux(lines),['M7','M9','M8','M9','M7','M9']);
   let on=false;
   for(const line of lines){
    if(/^M[78]$/.test(line))on=true;
    if(line==='M9')on=false;
    if(/\bM(?:0|5|6|2|30)\b/.test(line))assert.equal(on,false,line);
   }
  }
 }
 const setups=['mist','flood'].map((m,i)=>({name:'Job',workOffset:'G5'+(4+i),program:createProgram([row(m)])}));
 assert.deepEqual(aux([...setupProgramLines(setups,{postProcessor:'linuxcnc'})]),['M7','M9','M8','M9']);
 const s={id:'cam',postProcessor:'linuxcnc',entries:[row('mist')]};
 const stamp=localOutputStamp(s);
 s.entries[0].coolant='flood';
 assert.notEqual(localOutputStamp(s),stamp);
});
test('Operation coolant · custom commands only from explicit profiles',()=>{
 const p=genericProfile();
 const emit=rows=>[...customProgramLines([{program:createProgram(rows)}],p)];
 assert.throws(()=>emit([row('air')]),/coolant/i);
 for(const invalid of [{flood:'M05'},{coolantOff:'M0'},{coolantOff:'M08'}]){
  const profile={...p,templates:{...p.templates,...invalid}};
  assert.ok(!operationCoolantModes({profile}).includes('flood'));
  assert.throws(()=>[...customProgramLines([{program:createProgram([row('flood')])}],profile)],/coolant/i);
 }
 p.templates.air='M71';
 p.templates.coolantOff='M72';
 p.coolantMode='flood';
 const validated=validateProfile(p);
 assert.deepEqual(operationCoolantModes({profile:validated}),['off','flood','mist','air']);
 assert.deepEqual(emit([row(),row('off'),row('air')]).filter(l=>/^M(?:71|72|8)$/.test(l)),['M8','M72','M71','M72']);
 for(const air of ['M7','M8','M9','G0 Z0','M30','M72']){
  assert.throws(()=>validateProfile({...p,templates:{...p.templates,air}}));
 }
 for(const coolantOff of ['M071','m71','M9\nM071']){
  assert.throws(()=>validateProfile({...p,templates:{...p.templates,coolantOff}}));
 }
 p.templates.coolantOff='';
 assert.throws(()=>emit([row('air')]));
});
test('Operation coolant · one selector with icons, translated labels and preserved unsupported modes',()=>{
 const select={value:'mist',options:['','off','flood','mist','air'].map(value=>({value}))};
 const label={};
 const doc={getElementById:id=>({'operation-coolant':select,'operation-coolant-label':label})[id]};
 const profile=genericProfile();
 profile.templates.air='M71';
 for(const language of ['pt','en','es','de','it','fr','ru','tr','pl']){
  renderOperationCoolant(doc,{profile},language);
  const visible=select.options.filter(x=>!x.hidden);
  assert.equal(visible.length,4);
  assert.equal(new Set(visible.map(x=>x.textContent.split(' ')[0])).size,4);
  for(const item of visible)assert.match(item.textContent,/^\S+ \p{Letter}/u);
  assert.notEqual(label.textContent,'coolantMode');
 }
 renderOperationCoolant(doc,getPostProcessor('mach3'),'en');
 assert.equal(select.value,'mist');
 assert.equal(select.disabled,false);
 assert.match(select.options[3].textContent,/⚠.*Mist/);
 assert.equal(select.options[3].disabled,true);
});
