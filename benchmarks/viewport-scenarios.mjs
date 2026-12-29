// CAM_BROWSER points to the Chromium-based browser being compared.
// Injected only into the loopback test. No instrumentation in production.
import {createRequire} from 'node:module';
import {once} from 'node:events';
import {createDevServer} from '../scripts/development/serve.mjs';
import {runtimeSource} from '../scripts/build/sources.mjs';
import {referenceCase} from '../tests/helpers/cam-reference.mjs';

async function runScene({input,n}){
 const {model:mesh,p,context}=input;
 setModel(mesh,'Viewport benchmark');
 $('showpath').checked=true;
 for(const key of ['marginX','marginY','top','bottomMargin','diameter'])$(key).value=String(p[key]);
 const time=()=>performance.timeOrigin+performance.now();
 const sample={maxGap:[],packing:[],upload:[],paintJS:[],accept:[],form:[],paint:[],workerPrep:[],transfer:[],receivedToDraw:[],delivery:[],rotation:[],zoom:[],playback:[]};
 const sync=()=>ctx.getImageData(640,360,1,1);
 const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
 const size=()=>{
  if(document.hidden)throw Error('Background benchmark tab');
  if(W!==1280||H!==720){
   W=canvas.width=1280;H=canvas.height=720;ctx.setTransform(1,0,0,1,0,0);
  }
 };
 const calc=new Worker('./worker.js',{type:'module'});
 try{
  for(let i=-1;i<5;i++){
   await frame();size();result=null;
   const preview=asyncPaths?.calculation();
   const reply=await new Promise((resolve,reject)=>{
    calc.onerror=e=>reject(Error(e.message));
    calc.onmessage=({data})=>{
     if(data.error)reject(Error(data.error));
     else if(data.result)resolve({data,received:time()});
    };
    calc.postMessage({model:mesh,p,context:{...context,machine:selectedMachine},workerGeneration:i+2,preview,
     estimatePost:selectedPostProcessor});
   });
   const {data,received}=reply;
   result=data.result;
   const estimate=preview&&asyncPaths.accept(preview,result,data.preview)&&data.estimate;
   prepareSimulation(result,null,estimate);
   if(preview&&(!estimate||sim))throw Error('Expected deferred stock and worker estimate');
   const accepted=time();
   renderProgram();
   const rendered=time();
   draw();
   const drawn=time();
   let last=received,gap=0;
   while(canvas.dataset.pathRenderer==='pending'){
    await frame();
    const now=time();
    gap=Math.max(gap,now-last);
    if(now-received>2500)throw Error('GPU timeout');
    last=now;
   }
   sync();
   const end=time();
   if(i>=0){
    sample.maxGap.push(Math.max(gap,end-last));
    const stats=pathRenderer?.getStats();
    sample.packing.push(stats?.packMs??0);
    sample.upload.push(stats?.uploadMs??0);
    sample.paintJS.push(drawn-rendered);
    if(preview&&pathDisplayCache.get(result)?.source!=='calculation')throw Error('lost sample');
    sample.accept.push(accepted-received);
    sample.form.push(rendered-accepted);
    sample.paint.push(end-rendered);
    const sent=data.timing.sent??data.timing.finished;
    sample.workerPrep.push(sent-data.timing.finished);
    sample.transfer.push(received-sent);
    sample.receivedToDraw.push(end-received);
    sample.delivery.push(end-data.timing.finished);
   }
  }
 }finally{calc.terminate();}
 const sampled=pathDisplayCache.get(result);
 if(!sampled)throw Error('The sample is not ready');
 const backend=canvas.dataset.pathRenderer??'canvas2d';
 const workerFrames=[];
 async function advance(target){
  while(!await step(target)){
   if(sim.safety.paused)throw Error('Collision stop');
  }
 }
 function step(target){
  if(!sim.background){
   sim.safety.beginFrame();
   return sim.advance(target,400,6);
  }
  return new Promise((resolve,reject)=>{
   const fail=()=>reject(Error('Simulation worker fallback'));
   const queued=sim.background.request(target,true,()=>true,reached=>{
    workerFrames.push(sim.time);resolve(reached);
   },fail);
   if(!queued)fail();
  });
 }
 for(const kind of ['rotation','zoom','playback']){
  yaw=-.6;pitch=.65;roll=0;zoom=1;panX=panY=0;
  const playback=kind==='playback';
  if(playback){
   const opened=time();
   $('sim-view').value='stock';
   setSimulationPanelOpen(true);
   if(!sim)throw Error('Simulation did not open');
   sync();
   sample.openToStock=[time()-opened];
   $('sim-show-paths').checked=true;
   draw();
   const resuming=time();
   while(canvas.dataset.pathRenderer==='pending'){
    if(time()-resuming>2500)throw Error('Playback upload timeout');
    await frame();
   }
   sample.resumeOverlay=[time()-resuming];
   for(let step=0;step<1000&&!sim.stock.removed&&sim.time<sim.plan.duration;step++){
    await advance(Math.min(sim.plan.duration,sim.time+.25));
    if(sim.safety.paused)throw Error('Collision before material removal');
   }
   if(!sim.stock.removed)throw Error('No removal during playback');
  }
  for(let i=-4;i<n;i++){
   await frame();size();
   const start=time();
   if(kind==='rotation')yaw=-.6+Math.PI*2*i/n;
   if(kind==='zoom')zoom=1+.4*Math.sin(Math.PI*2*i/n);
   if(playback){
    simTarget=Math.min(sim.plan.duration,sim.time+.04);
    await advance(simTarget);
    if(sim.safety.paused)throw Error('Collision stop');
   }
   if(!playback)markCameraChanged();
   draw({cameraOnly:!playback});sync();
   const moving=!playback&&sampled.segments.length>=16000&&new URLSearchParams(location.search).get('motionDetail')!=='0';
   if(backend==='webgl'&&pathRenderer.getStats().reduced!==moving)throw Error('Unexpected temporary detail in '+kind);
   if((canvas.dataset.pathRenderer??'canvas2d')!==backend)throw Error('Unexpected renderer change in '+kind);
   if(i>=0)sample[kind].push(time()-start);
  }
 }
 const timing={};
 for(const [key,values] of Object.entries(sample)){
  const sorted=values.toSorted((a,b)=>a-b);
  timing[key]=[.5,.95,1].map(q=>Number(sorted[Math.ceil(q*sorted.length)-1].toFixed(2)));
 }
 return {backend,workerFrames:workerFrames.length,segments:sampled.segments.length,removed:sim.stock.removed,time:sim.time,index:sim.index,timing};
}

const {chromium}=createRequire(import.meta.url)('playwright-core');
const n=Number(process.argv[2]??36);
if(!Number.isInteger(n)||n<2||n>240)throw Error('Expected 2–240 frames');
const server=createDevServer().listen(0,'127.0.0.1');
let browser;
try{
 await once(server,'listening');
 browser=await chromium.launch({executablePath:process.env.CAM_BROWSER});
 for(const id of ['face','3d']){
  const input=await referenceCase(id);
  for(const query of process.argv.length>3?process.argv.slice(3):['?motionDetail=0','']){
   const page=await browser.newPage({viewport:{width:1600,height:960},deviceScaleFactor:1});
   try{
    await page.route('**/app.js',route=>route.fulfill({contentType:'text/javascript',
     body:runtimeSource('app.js')+'\nwindow.runScene='+runScene.toString()}));
    await page.goto('http://127.0.0.1:'+server.address().port+'/'+query);
    const row=await page.evaluate(args=>window.runScene(args),{input,n});
    console.log(JSON.stringify({id,query,n,browser:browser.version(),...row}));
   }finally{await page.close();}
  }
 }
}finally{await browser?.close();server.close();}
