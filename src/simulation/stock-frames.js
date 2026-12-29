import {Simulation} from './simulation.js';
import {monitorSimulation} from '../safety/simulation-safety.js';

// A patch is an owned copy of touched cells. Never transfer live WASM memory
// or use a reduced display sample to decide what was milled.
function observeSweeps(stock){
 const side=32,cols=Math.ceil(stock.nx/side),tiles=new Set();
 stock.markSweep=(left,right,top,bottom)=>{
  if(left>right||top>bottom)return;
  for(let y=Math.floor(top/side);y<=Math.floor(bottom/side);y++){
   for(let x=Math.floor(left/side);x<=Math.floor(right/side);x++)tiles.add(y*cols+x);
  }
 };
 return (fromRevision,reset)=>{
  const patches=[],transfers=[];
  for(const tile of tiles){
   const x=(tile%cols)*side,y=Math.floor(tile/cols)*side;
   const width=Math.min(stock.nx-x,side),height=Math.min(stock.ny-y,side);
   const values=new Float64Array(width*height),voids=[];
   for(let j=0;j<height;j++){
    const index=(j+y)*stock.nx+x;
    values.set(stock.heights.subarray(index,index+width),j*width);
    if(stock.voidChanges)for(let i=index;i<index+width;i++){
     const revision=stock.voidChanges[i];
     if(revision>fromRevision)voids.push([i,revision,stock.formVoids?.get(i)??null]);
    }
   }
   transfers.push(values.buffer);patches.push({x,y,width,height,values,voids});
  }
  tiles.clear();
  return {patches,transfers,reset};
 };
}

export function playbackService(send){
 let play,collect;
 return message=>{
  const {initial,id,target,playing,resume}=message;
  if(initial){
   play=new Simulation(initial.result,initial.options);
   if(play.plan.duration!==initial.duration||play.plan.segmentCount!==initial.count||
      play.stock.nx!==initial.nx||play.stock.ny!==initial.ny)throw Error('playback mismatch');
   play.stock.revision=initial.revision;
   monitorSimulation(play,initial.machine,initial.fixtures);
   if(initial.snapshot){
    const {heights,formVoids,voidChanges}=initial;
    play.stock.heights.set(heights);
    if(formVoids)play.stock.formVoids=formVoids;
    if(voidChanges)play.stock.voidChanges=voidChanges;
    play.restoreFrame(initial.snapshot);
    if(target>play.time)play.restoreCursor();
   }
   collect=observeSweeps(play.stock);
  }
  if(!play||!Number.isFinite(target))throw Error('playback');
  if(resume)play.safety.resume();
  const revision=play.stock.revision,rewinding=target<play.time-1e-8;
  play.safety.beginFrame();
  const reached=play.advance(target,playing?400:10000,playing?6:8);
  const {patches,transfers,reset}=collect(revision,rewinding);
  send({id,reached,patches,reset,state:play.frameState()},transfers);
 };
}
