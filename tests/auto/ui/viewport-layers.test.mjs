import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createViewportLayers,readViewportInputs,paintViewportPaths,viewportBounds} from '../../../src/ui/viewport-layers.js';

function view(){
 const handlers={};
 return {handlers,layers:createViewportLayers({addEventListener(key,fn){handlers[key]=fn;}})};
}
test('only camera-only frames with the same owner reuse reads. Form changes and tab release discard them',()=>{
 const {layers,handlers}=view();
 const model={},result={};
 let reads=0;
 const render=(camera=true,id=result)=>layers.begin(camera,[model,id]).read('origin',()=>++reads);
 assert.equal(render(false),1);
 assert.equal(render(),1);
 for(const event of ['input','change']){
  handlers[event]();
  const before=reads;
  assert.equal(render(),before+1);
  assert.equal(render(),before+1);
 }
 assert.equal(render(true,{}),4);
 assert.equal(render(false),5);
 layers.clear();
 assert.equal(render(),6);
 const values={marginX:1,marginY:2,top:3,bottomMargin:4,diameter:6,faceExtension:4,areaMode:'stock'};
 const form=readViewportInputs(key=>({value:values[key],checked:key==='showlimits'}),'face');
 assert.deepEqual(form,{mx:1,my:2,top:3,bottom:4,overrun:7.01,showLimits:true,areaMode:'stock'});
});
test('grid, stock, regional bounds and origin extents have independent invalidation',()=>{
 const {layers}=view();
 const size=[10,20,3],region={x0:4,x1:7,y0:0,y1:6};
 const first=layers.guides(size,1,2,3,-4);
 assert.equal(first.grid.length,42);
 assert.deepEqual(first.grid[0],[[-13,-8,-3],[-13,28,-3]]);
 assert.equal(first.edges.length,12);
 assert.deepEqual(first.box,[[-1,-2],[11,-2],[11,22],[-1,22]]);
 const next=layers.guides(size,1,2,3,-4,region);
 assert.equal(first.grid,next.grid);
 assert.notEqual(first.edges,next.edges);
 assert.equal(next.edges,layers.guides(size,1,2,3,-4,region).edges);
 assert.deepEqual(next.edges[2],[[4,0,-4],[4,0,3],'#a3b8ac45']);
 const args={size,upper:3,bottom:-4,extent:2,zero:{position:[1,2,3]},axes:()=>[[0,1,0]],fixtures:[[40,1,6]]};
 assert.deepEqual(viewportBounds(args).slice(0,3),[[1,2,3],[1,5.2,3],[40,1,6]]);
 assert.equal(viewportBounds({...args,region}).length,8);
 region.x0=1;
 assert.notEqual(next.box,layers.guides(size,1,2,3,-4,region).box);
 size[2]=7;
 assert.notEqual(first.grid,layers.guides(size,1,2,3,-4).grid);
});
test('draw preserves path ownership, layer order, missed points and notices',()=>{
 const a={scallop:{missed:[[1,1,1]]}},b={},cache=new WeakMap(),events=[];
 cache.set(a,{simplified:true});cache.set(b,{});
 const ctx={canvas:{dataset:{}},fillRect(){events.push('dot');},fillText(){events.push('notice');}};
 const renderer={beginFrame(){events.push('begin');},draw(_,sample){events.push(sample===cache.get(a)?'a':'b');return true;},
  endFrame(){events.push('end');}};
 paintViewportPaths([a,b],{renderer,ctx,cache,project:v=>v,showMissed:()=>events.push('legend')});
 assert.deepEqual(events,['begin','dot','legend','a','notice','b','end']);
});

test('synchronous Canvas capture leaves the GPU frame attached',()=>{
 const target={},cache=new WeakMap([[target,{segments:[]}]]);
 const events=[];
 const ctx={canvas:{dataset:{}},beginPath(){},stroke(){events.push('stroke');}};
 const renderer={beginFrame(){assert.fail('changed GPU frame');},endFrame(){assert.fail('evicted GPU frame');}};
 paintViewportPaths([target],{ctx,cache,renderer,capture:true});
 assert.deepEqual(events,['stroke','stroke','stroke']);
 assert.equal(ctx.canvas.dataset.pathRenderer,'canvas2d');
});
