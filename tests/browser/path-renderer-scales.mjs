// Browser-only check. Serve with the same module URLs as the web app.
export async function comparePathLayers(){
 const {createPathRenderer,paintPathSegments}=await import('./path-renderer.js');
 const {cylindricalFrame}=await import('./rotary-trace-simulation.js');
 const rows=[];
 for(const scale of [1,1.5,2]){
  const width=400,height=240;
  function target(){
   const canvas=document.createElement('canvas');
   canvas.width=scale*width;canvas.height=scale*height;
   const ctx=canvas.getContext('2d',{willReadFrequently:true});
   ctx.setTransform(scale,0,0,scale,0,0);
   return ctx;
  }
  const gpu=target(),reference=target(),layer=document.createElement('canvas');
  const renderer=createPathRenderer({canvas:layer});
  const project=([x,y,z])=>[x+200,y+120,z];
  const sample={segments:[
   {kind:'cut',a:[-183,10,0],b:[-43,10,0]},
   {kind:'cut',a:[43,10,0],b:[183,10,0]},
   {kind:'entry',a:[-180,-86,3],b:[163,76,-9]},
   {kind:'travel',a:[170,-90,2],b:[-138,79,6]}
  ]};
  function compare(scene,backend){
   const w=gpu.canvas.width,h=gpu.canvas.height;
   const pixels=ctx=>ctx.getImageData(0,0,w,h).data;
   const left=pixels(reference),right=pixels(gpu);
   function unmatched(a,b){
    let hits=0,missed=0;
    for(let i=0;i<a.length;i+=4)if(a[i+3]>=100){
     hits++;
     let found=false;
     for(let y=-1;y<=1&&!found;y++)for(let x=-1;x<=1&&!found;x++){
      const j=i+4*(y*w+x);
      if(b[j+3]>20&&Math.max(...[0,1,2].map(k=>Math.abs(a[i+k]-b[j+k])))<35)found=true;
     }
     if(!found)missed++;
    }
    if(!hits||missed>Math.max(4,.005*hits))throw Error(JSON.stringify({scene,backend,scale,missed,hits}));
    return {hits,missed};
   }
   rows.push({scene,backend,scale,canvas:unmatched(left,right),actual:unmatched(right,left)});
   for(const ctx of [reference,gpu])ctx.clearRect(0,0,width,height);
  }
  paintPathSegments(reference,sample,project,width,height);
  compare('XYZ',paintPathSegments(gpu,sample,project,width,height,renderer));
  for(const reverse of [false,true])for(const finish of [false,true]){
   const moves=[[-186,0,186,0],[-165,-110,165,145],[-180,150,180,150],[-182,40,182,40]]
    .map(([x,a,u,b])=>({kind:'cut',operationIndex:0,a:[x,0,80,a],b:[u,0,80,b]}));
   const sim={angle:0,rotaryFinish:finish,config:{width:160,reverse},source:{rotaryNC:{moves}},
    frame:(_,view,render,host)=>host.paths(null,project)};
   cylindricalFrame(sim,null,{showPaths:true,ctx:reference});
   const used=renderer.cylinder(gpu,sim,project,width,height);
   if(!used)cylindricalFrame(sim,null,{showPaths:true,ctx:gpu});
   // A sub-pixel finish line can split its opacity across two rows.
   // At x=30 the curved line has not started and the rear cut is isolated.
   for(const ctx of [reference,gpu]){
    const hasInk=y=>ctx.getImageData(30*scale,Math.round(y*scale)-2,1,5).data
     .some((v,index)=>index%4===3&&v>20);
    if(!hasInk(120))throw Error('Missing thin front pass');
    if(hasInk(120+(reverse?-40:40)))throw Error('Visible rear pass');
   }
   compare('cylinder-'+(finish?'finish':'trace')+'-'+reverse,used?'webgl':'canvas2d');
  }
  const gl=layer.getContext('webgl2'),loss=gl?.getExtension('WEBGL_lose_context');
  if(loss&&rows.at(-1).backend==='webgl'){
   const waitFor=type=>new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error(type+' timeout')),5000);
    layer.addEventListener(type,()=>{clearTimeout(timer);resolve();},{once:true});
   });
   const lost=waitFor('webglcontextlost');
   loss.loseContext();await lost;
   const repaint=()=>paintPathSegments(gpu,sample,project,width,height,renderer);
   if(repaint()!=='canvas2d'||renderer.getStats().gpuBytes)throw Error('GPU loss left stale paths');
   const restored=waitFor('webglcontextrestored');
   // Browsers commit preventDefault after dispatch completes.
   await new Promise(resolve=>setTimeout(resolve,0));
   loss.restoreContext();await restored;
   if(repaint()!=='webgl')throw Error('GPU restoration did not redraw paths');
   for(let i=0;i<32;i++){
    renderer.beginFrame();
    repaint();
    renderer.endFrame();
    if(renderer.getStats().gpuBytes!==32+24*sample.segments.length)throw Error('Stale GPU buffer');
    renderer.clear();
   }
  }
  renderer.dispose();
  let notify;
  const redraw=new Promise(resolve=>{notify=resolve;});
  const active=createPathRenderer({onChange:notify,retain:true,motionScale:.75});
  const outside={kind:'cut',a:[-255,0,0],b:[-250,0,0]};
  const dense={segments:[...sample.segments,...Array(16000).fill(outside)]};
  function render(motion){
   gpu.clearRect(0,0,width,height);
   active.beginFrame(motion);
   const backend=paintPathSegments(gpu,dense,project,width,height,active);
   active.endFrame();
   if(backend!=='webgl'||active.getStats().reduced!==motion)throw Error('Motion detail');
   return gpu.getImageData(0,0,gpu.canvas.width,gpu.canvas.height).data;
  }
  const original=render(false);
  const moving=render(true);
  function includesPixel(x,y,channel){
   const cx=Math.round((x+200)*scale),cy=Math.round((y+120)*scale);
   for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++){
    const index=4*((cy+dy)*gpu.canvas.width+cx+dx);
    if(moving[index+3]<18)continue;
    if(channel==null)return true;
    const [r,g,b]=moving.subarray(index,index+3);
    if(channel==='travel'?r>b+50&&g>b+50:channel==='entry'?r>g+80:g>r+60)return true;
   }
   return false;
  }
  if(!includesPixel(-115,10,'cut')||!includesPixel(110,10,'cut')||includesPixel(0,10,null)||
     !includesPixel(-111.4,-53.6,'entry')||!includesPixel(93,-47.75,'travel'))throw Error('Moving colors or gaps at '+scale);
  await Promise.race([redraw,new Promise((_,reject)=>setTimeout(()=>reject(Error('No final redraw')),3000))]);
  const full=render(false);
  if(!original.some(x=>x)||full.some((x,i)=>x!==original[i]))throw Error('Full detail differs after motion');
  active.dispose();
 }
 return rows;
}

if(import.meta.main){
 const {createRequire}=await import('node:module');
 const {once}=await import('node:events');
 const {createDevServer}=await import('../../scripts/development/serve.mjs');
 const {chromium}=createRequire(import.meta.url)('playwright-core');
 const server=createDevServer().listen(0,'127.0.0.1');
 let browser;
 try{
  await once(server,'listening');
  browser=await chromium.launch({executablePath:process.env.CAM_BROWSER});
  const page=await browser.newPage();
  await page.route('**/app.js',route=>route.fulfill({contentType:'text/javascript',
   body:'window.comparePathLayers='+comparePathLayers.toString()}));
  await page.goto('http://127.0.0.1:'+server.address().port+'/');
  const rows=await page.evaluate(()=>window.comparePathLayers());
  console.log(JSON.stringify(rows));
  if(rows.some(row=>row.backend!=='webgl'))throw Error('No GPU comparison available on this adapter');
 }finally{await browser?.close();server.close();}
}
