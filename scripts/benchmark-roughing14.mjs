// Run from the repository root. No flags tests the working tree.
// --baseline runs the 8fb2aa3 engine. --compare checks both against identical
// inputs, including the independent NC replay. Both flags require Git and tar.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {roughingCases} from '../tests/helpers/roughing14-cases.mjs';
import {replayRoughing14} from '../tests/helpers/roughing14-replay.mjs';
import {ncDuration} from '../tests/helpers/nc-test-parser.mjs';

const ref='8fb2aa32af68130a7bc731a63748c839e811993b';
const root=fileURLToPath(new URL('../',import.meta.url)),output=join(root,'artifacts','qa14');
const [mode='--current',...extra]=process.argv.slice(2);
assert.ok(['--baseline','--current','--compare'].includes(mode)&&!extra.length,'Expected --baseline, --current or --compare');
mkdirSync(output,{recursive:true});
const sha256=value=>createHash('sha256').update(value).digest('hex');

async function apiAt(dir){
 const {generate,gcode}=await import(pathToFileURL(join(dir,'src/cam/engine.js')));
 const {motionPlan}=await import(pathToFileURL(join(dir,'src/simulation/simulation.js')));
 return {generate,gcode,motionPlan};
}

async function archivedEngine(){
 // A private copy under artifacts resolves the same node_modules as the live
 // code. No checkout, worktree, build or changes to the Git index are needed.
 const tmp=mkdtempSync(join(output,'reference-'));
 try{
  const tar=execFileSync('git',['archive','--format=tar',ref,'package.json','src'],{cwd:root,maxBuffer:64*1024*1024});
  execFileSync('tar',['-xf','-','-C',tmp],{input:tar});
  return await apiAt(tmp);
 }finally{
  rmSync(tmp,{recursive:true,force:true});
 }
}

function measure(fixture,api,baseline){
 const {id,model,p,options}=fixture;
 const run=()=>api.generate(model,p,()=>{},options);
 run(); // warm module caches and the geometry lookup before timing
 const times=[];
 let result;
 for(let i=0;i<5;i++){
  const start=performance.now();
  result=run();
  times.push(performance.now()-start);
 }
 assert.deepEqual(result.origin.position,[0,0,0]);
 assert.deepEqual(result.contours.zs,[-2.5,-4.5]);
 for(const key of Object.keys(p))assert.deepEqual(result.p[key],p[key],id+' '+key);
 const nc=api.gcode(result,options);
 assert.match(nc,/^G54 G64$/m);
 const plan=api.motionPlan(result,options.machine);
 let feedMM=0,rapidMM=0,plungeMM=0,feedLinkMM=0,rapidXYMM=0,retracts=0,rapidTransfers=0,feedLinks=0;
 let wallMM=Infinity;
 const transfers=[];
 for(const {a,b,kind,link,feed,motion} of plan.segments){
  if(kind==='dwell')continue;
  if(kind==='rapid'){
   assert.equal(feed,options.machine.rapidFeed);
   rapidMM+=motion.length;
   if(b[2]>a[2])retracts++;
   if(a[0]!==b[0]||a[1]!==b[1]){
    rapidTransfers++;
    rapidXYMM+=motion.length;
    transfers.push({from:a,to:b});
   }
  }else{
   assert.equal(feed,kind==='plunge'?p.plunge:p.feed);
   feedMM+=motion.length;
   if(kind==='plunge')plungeMM+=motion.length;
   if(link){feedLinks++;feedLinkMM+=motion.length;}
   if(id==='step')wallMM=Math.min(wallMM,b[0]-8,62-b[0],b[1]-8,46-b[1]);
  }
 }
 const nominalSeconds=ncDuration(nc.split(/\r?\n/),undefined,options.machine.rapidFeed);
 assert.ok(Math.abs(nominalSeconds-api.motionPlan(result,options.machine.rapidFeed).duration)<1e-6);
 const replay=replayRoughing14(fixture,result,baseline?.replay,api);
 const returns=result.contours.optimization.levelReturns??[];
 return {levelReturns:returns.length,levelReturnMM:returns.reduce((s,r)=>s+r.span,0),
  ncSHA256:sha256(nc),feedMM,rapidMM,totalMM:feedMM+rapidMM,plungeMM,feedLinkMM,rapidXYMM,
  feedLinks,rapidTransfers,retracts,transfers,nominalSeconds,cycleSeconds:plan.duration,
  ...(id==='step'?{straightWallStockMM:wallMM-p.diameter/2}:{}),
  generationMedianMS:[...times].sort((a,b)=>a-b)[2],generationSamplesMS:times,replay};
}

const before=mode==='--current'?null:await archivedEngine();
const after=mode==='--baseline'?null:await apiAt(root);
const rows=[];
for(const fixture of await roughingCases()){
 const {id,p,model,options,pockets}=fixture;
 const inputs=JSON.stringify({p,model,options,pockets});
 const baseline=before&&measure(fixture,before);
 if(baseline&&id==='step'){
  assert.deepEqual([baseline.feedMM,baseline.rapidMM,baseline.totalMM,baseline.nominalSeconds].map(v=>v.toFixed(2)),
   ['1845.63','75.72','1921.35','114.41']);
  assert.equal(baseline.retracts,4);
  assert.equal(Math.round(baseline.cycleSeconds),127);
  assert.equal(baseline.straightWallStockMM.toFixed(3),'0.554');
 }
 const current=after&&measure(fixture,after,baseline);
 assert.equal(sha256(JSON.stringify({p,model,options,pockets})),sha256(inputs),'CAM modified fixture inputs');
 const {cadPocket,areaCavities,...parameters}=p;
 const row={id,size:model.size,pockets,parameters,options,inputSHA256:sha256(inputs),baseline,current};
 if(before&&after){
  row.savedSeconds=baseline.cycleSeconds-current.cycleSeconds;
  assert.equal(current.replay.stockDigest,baseline.replay.stockDigest,id+' changed stock');
  assert.equal(current.replay.fringeDigest,baseline.replay.fringeDigest,id+' changed local depth');
  assert.equal(current.replay.returnMaxBiteMM,0,id+' return cuts new stock');
 }
 rows.push(row);
}
const filename=join(output,'roughing14-'+mode.slice(2)+'.json');
writeFileSync(filename,JSON.stringify({reference:before?ref:null,node:process.version,rows},null,2)+'\n');
console.table(rows.flatMap(({id,baseline,current})=>Object.entries({baseline,current}).filter(([,v])=>v).map(([version,m])=>({
 id,version,feedMM:m.feedMM.toFixed(2),rapidMM:m.rapidMM.toFixed(2),totalMM:m.totalMM.toFixed(2),
 feedLinks:m.feedLinks,rapidTransfers:m.rapidTransfers,retracts:m.retracts,nominalS:m.nominalSeconds.toFixed(3),
 cycleS:m.cycleSeconds.toFixed(3),generationMS:m.generationMedianMS.toFixed(2),coveragePct:m.replay.coveragePct.toFixed(3)
}))));
console.log(filename);
if(before&&after)for(const {id,savedSeconds} of rows)assert.ok(savedSeconds>=-1e-7,id+' cycle regressed');
