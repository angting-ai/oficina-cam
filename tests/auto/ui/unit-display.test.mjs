import {test} from 'node:test';
import assert from 'node:assert/strict';
import {pointAtOrigin} from '../../../src/ui/origin-picker.js';
import {translateDOM,translateText,getLanguage,setLanguage,INTERFACE_LANGUAGES} from '../../../src/i18n/i18n.js';
import {setProjectUnit} from '../../../src/ui/units.js';
import {CAM_HELP,CAM_COMMAND_HELP} from '../../../src/ui/help-content.js';
import {installUnitDisplay,refreshUnitDisplay,setMeasureReadout,displayLength,drawingLength,reportMillimeters} from '../../../src/ui/unit-display.js';

function display(text,{id='',tag='span',parent,scope='',skip=false,value=''}={}){
 const el={nodeType:1,id,tagName:tag,value,parentElement:parent,
  hasAttribute:k=>k==='data-i18n-skip'&&skip,
  closest:selectors=>selectors.split(',').includes(scope)?el:null};
 const node={nodeType:3,parentElement:el,nodeValue:text};
 return {el,node,read(){translateDOM(node);return node.nodeValue;}};
}
const read=(text,options)=>display(text,options).read();
const change=unit=>{setProjectUnit(unit);refreshUnitDisplay();};
setProjectUnit('in');installUnitDisplay();
setLanguage('pt',{persist:false});

test('zero picker translates the final preview and converts its exact XY only once',()=>{
 const before=getLanguage(),point={kind:'midpoint',center:[35,8],z:0,key:'#12',support:[30,8,40,8]};
 try{
  for(const lang of INTERFACE_LANGUAGES){
   setLanguage(lang,{persist:false});change('in');
   const live=display('',{id:'zero-pick-message'});
   Object.defineProperty(live.el,'textContent',{set(value){live.node.nodeValue=value;}});
   const state={},fields={'zero-pick-message':live.el,originX:{},originY:{},originRef:{},'pick-zero':{focus(){}}};
   const ui={get:id=>fields[id],resolve(){},draw(){},accept(){}};
   pointAtOrigin(state,[point],false,ui);
   const label=translateText('Ponto médio da aresta'),hint=translateText('Confira os eixos e clique para confirmar XY.');
   const decimal=n=>n.toLocaleString(lang,{maximumFractionDigits:6});
   const expected=label+' · X '+decimal(35/25.4)+' / Y '+decimal(8/25.4)+' in · '+hint;
   assert.equal(live.read(),expected,lang);
   assert.equal(live.read(),expected,lang+' repeated translation');
   change('mm');assert.match(live.read(),/· X 35 \/ Y 8 (?:mm|мм) ·/u,lang);
   change('in');assert.equal(live.read(),expected,lang+' unit switch');
   pointAtOrigin(state,[point],true,ui);
   assert.deepEqual([fields.originX.value,fields.originY.value],['35','8']);
  }
 }finally{setLanguage(before,{persist:false});change('in');}
});

test('calculation reports keep exact 0.001 inch and sub-micron tolerances across language and unit switches',()=>{
 const before=getLanguage();
 try{
  for(const lang of INTERFACE_LANGUAGES){
   setLanguage(lang,{persist:false});change('in');
   const title=display('Resolução por tolerância · '+reportMillimeters(.0254)+' mm');
   assert.match(title.read(),/0[.,]001 in/);
   change('mm');assert.match(title.read(),/0[.,]0254 (?:mm|мм)/);
   change('in');assert.match(title.read(),/0[.,]001 in/);
  }
  assert.equal(reportMillimeters(.01),'0.010');
  assert.equal(reportMillimeters(.000254),'0.000254');
 }finally{setLanguage(before,{persist:false});change('in');}
});
test('continuous ramp labels, limits and help follow project units and language',()=>{
 const previous=getLanguage();
 try{
  const step=display('Descida máxima por volta · mm'),feed=display('Avanço da rampa · mm/min');
  const error=display('Não foi possível calcular: Informe a descida máxima por volta entre 0,001 mm e 10000 mm.');
  for(const lang of INTERFACE_LANGUAGES){
   setLanguage(lang,{persist:false});change('in');
   assert.match(step.read(),/· in$/);
   assert.match(feed.read(),/· in\//);
   assert.match(error.read(),/0[.,]00003937 in.*393[.,]700787 in/);
   if(lang!=='pt'){
    assert.doesNotMatch(error.read(),/Informe|descida máxima/);
    for(const key of ['profilePassMode','profileRampAngle','profileRampStep','profileRampFeed','profileFinishTurns']){
     assert.notEqual(read(CAM_HELP[key].text),CAM_HELP[key].text);
    }
   }
   change('mm');
   assert.match(step.read(),/· (?:mm|мм)$/);
   assert.match(feed.read(),/· (?:mm|мм)\//);
  }
 }finally{setLanguage(previous,{persist:false});change('in');}
});
test('display sizes, ranges, feeds, densities and areas with their own scale',()=>{
 assert.equal(read('25,4 × 12,7 × 3,175 mm'),'1 × 0.5 × 0.125 in');
 assert.equal(read('T4 – 25.4 mm · T1 · Ø3.175 · 90° · 12%'),'T4 – 1 in · T1 · Ø0.125 · 90° · 12%');
 assert.equal(read('G54 Z-12.7 · X+25.4 Y−6.35 · A90°'),'G54 Z-0.5 · X+1 Y-0.25 · A90°');
 assert.equal(read('25.4–50.8 mm/min · 25.4 mm/s² · 30.48 m/min'),'1–2 in/min · 1 in/s² · 100 ft/min');
 assert.equal(read('0,254 mm/dente · 2,54 mm/rev'),'0.01 in/dente · 0.1 in/rev');
 assert.equal(read('645.16 mm² · 16.387064 cm³ · 16387.064 mm³'),'1 in² · 1 in³ · 1 in³');
 assert.equal(read('2 px/mm · 5 sulcos/mm'),'50.8 px/in · 127 sulcos/in');
 assert.equal(read('2.54e-4 mm'),'0.00001 in');
});

test('translation and display unit changes always start from the same source',()=>{
 const label=display('Passo lateral · mm'),dimensions=display('25.4 × 12.7 mm');
 for(const lang of INTERFACE_LANGUAGES){
  setLanguage(lang,{persist:false});
  assert.match(label.read(),/· in$/);
  assert.equal(dimensions.read(),'1 × 0.5 in');
  assert.equal(dimensions.read(),'1 × 0.5 in');
  change('mm');assert.equal(dimensions.read(),'25.4 × 12.7 mm');
  change('in');assert.equal(dimensions.read(),'1 × 0.5 in');
 }
 setLanguage('pt',{persist:false});change('mm');
 assert.equal(label.read(),'Passo lateral · mm');
 dimensions.node.nodeValue='50.8 mm';change('in');assert.equal(dimensions.read(),'2 in');
});

test('filenames, custom names, source unit selectors and NC sections stay independent',()=>{
 for(const opts of [{id:'filename'},{tag:'option',value:'mm'},{scope:'.export-panel'},{tag:'pre'},{tag:'code'},{skip:true},{scope:'[data-unit-skip]'}]){
  assert.equal(read('X25.4 Z-12.7 · 25.4 mm',opts),'X25.4 Z-12.7 · 25.4 mm');
 }
 assert.equal(read('“X25.4 · 25.4 mm” · X25.4.step · 25.4 mm'),'“X25.4 · 25.4 mm” · X25.4.step · 1 in');
 const tool={tag:'option',value:'user',parent:{id:'library-list'}};
 assert.equal(read('T1 · 4 mm · Ø3.175',tool),'T1 · 4 mm · Ø0.125');
});

test('tooltips keep the surface speed formula and G-code help consistent',()=>{
 const scope='#cam-context-help';
 for(const lang of INTERFACE_LANGUAGES){
  setLanguage(lang,{persist:false});
  assert.match(read(CAM_HELP.cuttingSpeed.text,{scope}),/Vc \[ft\/min\].*RPM ÷ 12\./);
  const code=read((CAM_HELP.code??CAM_COMMAND_HELP.code).text,{scope});
  assert.match(code,/G54/);
  assert.doesNotMatch(code,/\bmm\b|mil[ií]metr|millim[èe]tr|миллиметр/iu);
 }
 setLanguage('pt',{persist:false});
});

test('simulation and viewport use the original numbers, never rounded metric labels',()=>{
 for(const [id,text,values,result] of [
  ['viewport-stock-dimensions','25.40 × 3.18 × 12.70',[25.4,3.175,12.7],'1 × 0.125 × 0.5'],
  ['rotation-summary','Aplicado: X 0.0° / Y 90.0° / Z -90.0°. Bloco: 25.4 × 3.2 × 12.7 mm.',[25.4,3.175,12.7],'Aplicado: X 0.0° / Y 90.0° / Z -90.0°. Bloco: 1 × 0.125 × 0.5 in.'],
  ['stock-summary','Bloco: 25.4 × 3.2 × 12.7 mm. Topo: Z0.000 · base: Z-12.700 mm',[25.4,3.175,12.7,0,-12.7],'Bloco: 1 × 0.125 × 0.5 in. Topo: Z0 · base: Z-0.5 in'],
  ['sim-position','X 3.18   Y 0.00   Z -12.70',[3.175,0,-12.7],'X 0.125   Y 0   Z -0.5'],
  ['sim-volume','Removido ≈ 16.39 cm³',[25.4**3],'Removido ≈ 1 in³']
 ]){
  const live=display(text,{id});setMeasureReadout(live.el,text,values);
  assert.equal(live.read(),result);change('mm');assert.equal(live.read(),text);change('in');
 }
 assert.equal(displayLength(3.175),'0.125');
 assert.equal(drawingLength(3.175,'en'),'0.125 in');
});

test('Traditional Chinese converts both tolerance limits and tooltips for inch projects',()=>{
 const before=getLanguage(),scope='#cam-context-help';
 try{
  setLanguage('zh-TW',{persist:false});
  change('in');
  const range=read('Use uma tolerância de percurso entre 0,005 e 1 mm para a Crista Constante.');
  assert.match(range,/0\.00019685\s*–\s*0\.03937 in/u);
  assert.match(read(CAM_HELP.feedPerTooth.text,{scope}),/英吋/u);
  assert.match(read(CAM_HELP.plunge.text,{scope}),/in\/min/u);
  assert.doesNotMatch(read(CAM_HELP.plunge.text,{scope}),/公釐/u);
  assert.match(read(CAM_HELP.cuttingSpeed.text,{scope}),/Vc \[ft\/min\].*RPM ÷ 12\./);
  change('mm');
  assert.match(read(CAM_HELP.plunge.text,{scope}),/公釐/u);
 }finally{setLanguage(before,{persist:false});change('in');}
});
