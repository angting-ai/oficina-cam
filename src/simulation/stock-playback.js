export function playbackTarget(play,target,playing,dt,speed){
 if(!playing||Math.abs(target-play.time)>=1e-7)return target;
 const delta=dt*speed;
 return play.indexed?play.playTarget(delta):Math.min(play.plan.duration,target+delta);
}

// The main viewport owns the last acknowledged frame. Only a worker that
// still owns this specific playhead can publish the next frame.
export function attachPlayback(play,machine,fixtures,createWorker){
 if(play.indexed||play.cylindrical||String(play.result.motionPost).startsWith('custom-'))return;
 let worker=null,pending=null,generation=0,unavailable=false;
 function cancel(){
  if(pending)clearTimeout(pending.timer);
  pending=null;generation++;
  worker?.terminate();worker=null;
 }
 function publish(frame){
  const {state,patches,reset}=frame,{stock}=play;
  if(reset){
   stock.heights.set(stock.initialHeights);stock.formVoids?.clear();
   stock.voidChanges?.fill(stock.revision+1);
  }
  for(const {x,y,width,height,values,voids} of patches){
   for(let j=0;j<height;j++){
    stock.heights.set(values.subarray(j*width,(j+1)*width),(j+y)*stock.nx+x);
   }
   for(const [index,revision,bands] of voids){
    (stock.voidChanges??=new Float64Array(stock.heights.length))[index]=revision;
    if(bands)(stock.formVoids??=new Map()).set(index,bands);
    else stock.formVoids?.delete(index);
   }
  }
  play.restoreFrame(state);
 }
 function request(target,playing,current,ready,retry){
  if(unavailable)return false;
  if(pending){
   if(pending.current())return true;
   cancel();
  }
  const id=++generation;
  function fail(){
   if(pending?.id!==id)return;
   cancel();unavailable=true;retry();
  }
  pending={id,current,timer:setTimeout(fail,30000)};
  try{
   let initial;
   const transfer=[];
   if(!worker){
    worker=createWorker();
    initial={result:play.result,options:play.options,machine,fixtures,revision:play.stock.revision,
     duration:play.plan.duration,count:play.plan.segmentCount,nx:play.stock.nx,ny:play.stock.ny};
    if(play.time||play.index||play.safety.event||play.safety.checkpoint().acknowledged){
     const {heights,formVoids,voidChanges}=play.stock;
     initial.snapshot=play.frameState();
     initial.heights=heights.slice();initial.formVoids=formVoids;initial.voidChanges=voidChanges?.slice();
     transfer.push(initial.heights.buffer);
     if(initial.voidChanges)transfer.push(initial.voidChanges.buffer);
    }
   }
   worker.onerror=worker.onmessageerror=fail;
   worker.onmessage=({data})=>{
    if(pending?.id!==id)return;
    if(!current()){cancel();retry();return;}
    if(data?.id!==id||!data.state||!Array.isArray(data.patches)){fail();return;}
    clearTimeout(pending.timer);pending=null;
    publish(data);
    if(data.reached&&play.time>=play.plan.duration-1e-7)cancel();
    ready(data.reached);
   };
   worker.postMessage({task:'stock-frame',initial,id,target,playing,resume:!play.safety.paused},transfer);
   return true;
  }catch{cancel();unavailable=true;return false;}
 }
 play.background={request,cancel,pause(){if(pending)cancel();}};
}
