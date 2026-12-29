import assert from 'node:assert/strict';
import {buildBlank,incomingModel} from '../../../src/desktop/mcp-geometry.js';
import {MCP_TOOLS,validateMCPInput} from '../../../src/desktop/mcp-schema.js';

const plate={width:80,height:50,thickness:10,pockets:[{x:40,y:25,width:40,height:22,depth:4,radius:4}],
 holes:[10,70].flatMap(x=>[10,40].map(y=>({x,y,diameter:6})))};
const flange={diameter:100,thickness:12,holes:[{x:50,y:50,diameter:30},
 ...Array.from({length:6},(_,i)=>({x:50+37.5*Math.cos(i*Math.PI/3),y:50+37.5*Math.sin(i*Math.PI/3),diameter:6}))]};
function closed(model){
 const edges=new Map();
 let volume=0;
 for(const t of model.triangles){
  const [x,y,z,a,b,c,u,v,w]=t;
  volume+=(x*(b*w-c*v)-y*(a*w-c*u)+z*(a*v-b*u))/6;
  const p=[[x,y,z],[a,b,c],[u,v,w]].map(q=>q.join(','));
  for(let i=0;i<3;i++){
   const edge=p[i]+'|'+p[(i+1)%3];
   assert.ok(!edges.has(edge),'duplicate '+edge);
   edges.set(edge,true);
  }
 }
 for(const pair of edges.keys())assert.ok(edges.has(pair.split('|').reverse().join('|')),'unpaired '+pair);
 return volume;
}
for(const [blank,size,volume] of [[plate,[80,50,10],40000-(40*22-(4-Math.PI)*16)*4-4*9*Math.PI*10],
 [flange,[100,100,12],Math.PI*(2500-225-6*9)*12]]){
 const args={format:'blank',blank,name:'Example',projectId:'p1',expectedRevision:0};
 validateMCPInput(args,MCP_TOOLS.find(t=>t.name==='receive_model').inputSchema);
 const {model}=await incomingModel(args);
 assert.deepEqual(model.size,size);
 assert.ok(Math.abs(closed(model)/volume-1)<.001);
 console.log(size,model.triangles.length,'triangles, closed and outward');
}
assert.throws(()=>buildBlank({...plate,holes:[{x:40,y:25,diameter:8}]}),/Overlapping/);
assert.throws(()=>buildBlank({...plate,holes:[{x:1,y:25,diameter:8}]}),/outside/);
await assert.rejects(incomingModel({format:'step',name:'../local.step'}),/path/);

const {aiLabels}=await import('../../../src/desktop/ai-labels.js');
const {restrictedMode}=await import('../../../src/desktop/ai-agents.js');
for(const lang of ['en','pt','es','fr','de','it','tr','pl','ru']){
 const w=aiLabels(lang);
 for(const key of ['permissions','compact','enable','removeAgent','read','askTitle','fullTitle','history','approveChange','legacy']){
  assert.ok(w[key]?.trim(),lang+' '+key);
 }
}
assert.equal(restrictedMode('ask','edits','full'),'ask');
assert.equal(restrictedMode('full','read','full'),'read');
assert.equal(restrictedMode('edit',null,'full'),'edits');
assert.equal(restrictedMode('invalid',null),'read');
