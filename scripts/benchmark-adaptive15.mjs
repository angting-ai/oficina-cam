// Run at the repository root. Optional positional arguments restrict the fixtures.
// The historical engine is unpacked privately: never switch the operator's branch.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
import {adaptive15Cases} from '../tests/helpers/adaptive15-cases.mjs';
import {replay15} from '../tests/helpers/adaptive15-replay.mjs';

const ref='28991ee245d740e3d84bb092524c881ccdc63099',out='artifacts/qa15';
const selected=process.argv.slice(2);
mkdirSync(out,{recursive:true});
async function load(dir){
 const {generate,gcode}=await import(pathToFileURL(join(dir,'src/cam/engine.js')));
 const {motionPlan}=await import(pathToFileURL(join(dir,'src/simulation/simulation.js')));
 return {generate,gcode,motionPlan};
}
const tmp=mkdtempSync(join(out,'baseline-'));
let before;
try{
 const tar=execFileSync('git',['archive','--format=tar',ref,'package.json','src'],{maxBuffer:64*1024*1024});
 execFileSync('tar',['-xf','-','-C',tmp],{input:tar});
 before=await load(tmp);
}finally{rmSync(tmp,{recursive:true,force:true});}
const after=await load('.');
const hash=s=>createHash('sha256').update(s).digest('hex');

function run(api,f){
 const generate=()=>api.generate(f.model,f.p,()=>{},f.options);
 generate();
 let r;
 const times=[];
 for(let i=0;i<3;i++){
  const start=performance.now();r=generate();times.push(performance.now()-start);
 }
 const nc=api.gcode(r,f.options),plan=api.motionPlan(r,f.options.machine);
 const nominal=api.motionPlan(r).duration;
 assert.deepEqual(r.adaptive2d.layers,[-2.5,-4.5]);
 assert.equal(r.adaptive2d.remainingBeyondTolerance,0);
 assert.match(nc,f.p.adaptive2dMotion==='hybrid'?/^G54 G61$/m:/^G54 G64$/m);
 return {r,nc,plan,nominal,times};
}
function report(run,replay){
 const {r,nc,plan,times,nominal}=run,{commands,...proof}=replay,a=r.adaptive2d;
 const byKind={},summarize=rows=>rows.reduce((t,c)=>({mm:t.mm+c.mm,seconds:t.seconds+c.seconds,count:t.count+1}),{mm:0,seconds:0,count:0});
 for(const kind of ['cut','link','helix','plunge','rapid','retract'])byKind[kind]=summarize(commands.filter(c=>c.kind===kind));
 const feeds=commands.filter(c=>c.feed===r.p.feed),short=feeds.filter(c=>c.mm<=1);
 const low=feeds.filter(c=>c.kind==='cut'&&c.area<c.mm*r.p.step*.1);
 const rapids=byKind.rapid.mm+byKind.retract.mm;
 assert.ok(Math.abs(commands.reduce((s,c)=>s+c.nominalSeconds,0)-nominal)<1e-6);
 return {layout:a.layout,byKind,commands:feeds.length,short:summarize(short),stops:feeds.filter(c=>c.stop).length,
  reversals:summarize(feeds.filter(c=>c.turn>=135)),low:summarize(low),
  generationMS:[...times].sort((a,b)=>a-b)[1],samplesMS:times,nominal,cycle:plan.duration,
  blocks:nc.split(/\r?\n/).filter(s=>s.trim()&&!s.startsWith('(')).length,ncSHA256:hash(nc),
  feedMM:summarize(commands).mm-rapids,rapidMM:rapids,retracts:byKind.retract.count,
  plannedResidual:a.remainingArea,hybrid:a.hybrid,proof};
}

// One chart per level. Use the same viewport and thresholds for both paths.
function map(f,mode,a,b){
 const {outer,islands}=f.pockets[0],circle=!Array.isArray(outer);
 const xs=circle?[outer.x-outer.r,outer.x+outer.r]:outer.map(v=>v.x);
 const ys=circle?[outer.y-outer.r,outer.y+outer.r]:outer.map(v=>v.y);
 const x=Math.min(...xs),y=Math.max(...ys),w=Math.max(...xs)-x,h=y-Math.min(...ys);
 const scale=Math.min(530/w,288/h),height=Math.ceil(h*scale)+60;
 const outline=o=>o.r?'<circle cx="'+o.x+'" cy="'+o.y+'" r="'+o.r+'"/>':'<polygon points="'+o.map(q=>q.x+','+q.y).join(' ')+'"/>';
 const result=['<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="'+(height*4+90)+'" style="background:#f5f7f8;font:15px sans-serif;fill:#183448">',
  '<text x="28" y="25" font-size="18" font-weight="bold">'+f.id+' · '+mode+' · #15</text>',
  '<text x="28" y="51">Engajamento: verde abaixo de 50°, azul até o alvo, vermelho acima. Rendimento: laranja abaixo de 10% do passo. Cinza = ligação. Roxo = hélice.</text>'];
 for(const [col,replay] of [a,b].entries())for(const [level,z] of [-2.5,-4.5].entries())for(const [view,label] of ['Engajamento','Área nova por mm'].entries()){
  const top=70+(2*level+view)*height;
  result.push('<g transform="translate('+(30+600*col)+' '+top+')"><text y="16">'+(col?'Candidato':'Base')+' · Z '+z+' mm · '+label+'</text>',
   '<g transform="translate(0 32) scale('+scale+' '+(-scale)+') translate('+(-x)+' '+(-y)+')" fill="none" stroke="#415565" stroke-width="'+(1.1/scale)+'">',
   outline(outer),...islands.map(outline));
  for(const c of replay.commands){
   if(c.z!==z||c.mm===0||!['cut','link','helix'].includes(c.kind))continue;
   const color=c.kind==='helix'?'#963ec1':c.kind==='link'?'#a9b1b9':view?(c.area<c.mm*f.p.step*.1?'#de6d0a':'#17749e'):
    c.angle>replay.targetDeg?'#d12b29':c.angle<50?'#109574':'#2469be';
   result.push('<path stroke="'+color+'" d="M'+c.a[0]+' '+c.a[1]+'L'+c.x+' '+c.y+'"/>');
  }
  result.push('</g></g>');
 }
 writeFileSync(join(out,f.id+'-'+mode+'.svg'),result.join('')+'</svg>');
}

const rows=[];
for(const fixture of await adaptive15Cases()){
 if(selected.length&&!selected.includes(fixture.id))continue;
 for(const mode of ['hybrid','continuous']){
  const f={...fixture,p:{...fixture.p,adaptive2dMotion:mode}};
  const a=run(before,f),b=run(after,f);
  const check=(s,base)=>replay15(f,s.r,s.nc,s.plan,base);
  const original=check(a),trial=a.nc===b.nc?original:check(b,original);
  const baseline=report(a,original),current=report(b,trial);
  if(f.id==='slot'&&mode==='hybrid'){
   assert.equal(baseline.stops,888);
   assert.equal(baseline.commands,1574);
   assert.ok(Math.abs(baseline.cycle-225.927)<.01);
  }
  if(a.nc!==b.nc){
   assert.ok(current.cycle<baseline.cycle);
   assert.ok(trial.clearing.peakDeg<=trial.targetDeg);
   assert.equal(trial.rapidRemovalMM2,0);
   assert.equal(trial.linkRemovalMM2,0);
   assert.equal(trial.plungeRemovalMM2,0);
   assert.equal(trial.linkPeakDeg,0);
   assert.equal(trial.unverifiedVerticals,0);
   assert.ok(trial.radialMinMM>=f.p.allowance&&trial.axialMinMM>=f.p.allowance);
   for(const [i,l] of trial.levels.entries()){
    assert.equal(l.beyondMM2,0);
    assert.equal(l.newBeyondSamples,0);
    assert.ok(l.residualMM2<=original.levels[i].residualMM2+1e-9);
   }
  }
  map(f,mode,original,trial);
  rows.push({id:f.id,mode,baseline,current});
  writeFileSync(join(out,'adaptive15-'+(selected.join('-')||'all')+'.json'),JSON.stringify({ref,rows},null,2));
  console.log(f.id,mode,baseline.cycle,current.cycle,current.proof.clearing.peakDeg,current.proof.levels[0].residualMM2);
 }
}
assert.ok(rows.length);
