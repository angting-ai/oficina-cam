// Test-side modal interpreter, independent of the post-processor. Expand only
// motion/feed words so older geometric checks also see compact Mach3 blocks.
export function* expandModalNC(lines){
 let motion=null,feed=null,position=[null,null,null],incrementalIJ=null,plane=17;
 for(const line of lines){
  const clean=line.replace(/\([^)]*\)/g,'').trim();
  if(!clean){yield line;continue;}
  const words=[...clean.matchAll(/([A-Z])\s*([-+]?\d+(?:\.\d*)?)/gi)];
  for(const [,letter,value] of words)if(letter.toUpperCase()==='G'){
   const code=Number(value);if([0,1,2,3].includes(code))motion='G'+code;
   else if(code===91.1)incrementalIJ=true;else if(code===90.1)incrementalIJ=false;else if([17,18,19].includes(code))plane=code;
   else if(code===80)motion=null;
  }else if(letter.toUpperCase()==='F')feed=Number(value);
  const axes=words.some(([,letter])=>'XYZ'.includes(letter.toUpperCase()));
  if(!axes||!motion){yield line;continue;}
  const next=position.slice();for(const [,letter,value] of words)if('XYZ'.includes(letter.toUpperCase()))next['XYZ'.indexOf(letter.toUpperCase())]=Number(value);
  if(motion==='G2'||motion==='G3'){
   if(!position.every(Number.isFinite)||!next.every(Number.isFinite)||incrementalIJ===null)throw Error('Arc lacks a complete start or explicit IJ mode');
   const [u,v,w]=plane===18?[2,0,1]:plane===19?[1,2,0]:[0,1,2],offset=letter=>Number(words.find(([,word])=>word.toUpperCase()===letter)?.[2]??0),cx=offset('IJK'[u])+(incrementalIJ?position[u]:0),cy=offset('IJK'[v])+(incrementalIJ?position[v]:0),radius=Math.hypot(position[u]-cx,position[v]-cy);
   const theta=Math.atan2(position[v]-cy,position[u]-cx),end=Math.atan2(next[v]-cy,next[u]-cx),sign=motion==='G2'?-1:1;
   let sweep=sign*(end-theta);while(sweep<=0)sweep+=2*Math.PI;while(sweep>2*Math.PI)sweep-=2*Math.PI;
   const count=Math.max(2,Math.ceil(sweep/Math.max(2*Math.acos(Math.max(-1,Math.min(1,1-.001/radius))),1e-6)));
   for(let i=1;i<=count;i++){const a=theta+sign*sweep*i/count,point=next.slice();if(i!==count){point[u]=cx+radius*Math.cos(a);point[v]=cy+radius*Math.sin(a);point[w]=position[w]+(next[w]-position[w])*i/count;}yield `G1 X${point[0].toFixed(12)} Y${point[1].toFixed(12)} Z${point[2].toFixed(12)} F${feed.toFixed(3)}`;}
   position=next;continue;
  }
  const hasMotion=words.some(([,letter,value])=>letter.toUpperCase()==='G'&&[0,1].includes(Number(value)));
  const hasFeed=words.some(([,letter])=>letter.toUpperCase()==='F');
  yield (hasMotion?'':motion+' ')+line+(motion==='G1'&&!hasFeed&&feed!==null?' F'+feed.toFixed(3):'');
  position=next;
 }
}

// Stable geometric snapshots for formatting changes in the post-processor.
// Decode rounded machine coordinates and modal feed before comparing. The
// initial machine approach has unknown XY until the first complete position;
// thereafter a repeated endpoint is not a physical movement.
export function ncMotionRecords(lines){
 let mode=null,feed=0,position=[null,null,null],start=null;const moves=[];
 for(const raw of expandModalNC(lines)){
  const line=raw.replace(/\([^)]*\)/g,'').trim();if(!line)continue;
  const gc=line.match(/\bG0?([01])(?=\s|$)/);if(gc)mode='G'+gc[1];
  const ff=line.match(/\bF(-?\d+(?:\.\d+)?)/);if(ff)feed=+ff[1];
  const xyz=[...line.matchAll(/\b([XYZ])(-?\d+(?:\.\d+)?)/g)];if(!xyz.length||!mode)continue;
  const next=position.slice();for(const [,a,v] of xyz)next['XYZ'.indexOf(a)]=+v;
  if(next.every(Number.isFinite)){
   if(!start)start=next.slice();
   else if(Math.hypot(...next.map((v,i)=>v-position[i]))>1e-9)moves.push([mode,...next,mode==='G0'?3000:feed]);
  }
  position=next;
 }
 return {start,moves};
}

// Analytic duration from controller words, independent of simulation and the
// fitting module. A tessellated arc has a shorter chord sum, so geometry tests
// must not use that chord sum as the NC's commanded feed distance.
export function ncDuration(lines,start=[null,null,null],rapidFeed=3000){
 let position=start.slice(),motion=null,feed=null,ijMode=null,plane=17,total=0;
 for(const raw of lines){
  const words=[...raw.replace(/\([^)]*\)/g,'').matchAll(/([A-Z])\s*([-+]?\d+(?:\.\d*)?)/gi)],next=position.slice(),ij=[0,0,0];let axes=false;
  for(const [,letter,value] of words){const key=letter.toUpperCase(),n=Number(value);if(key==='G'){if([0,1,2,3].includes(n))motion=n;else if(n===80)motion=null;else if(n===91.1)ijMode=true;else if(n===90.1)ijMode=false;else if([17,18,19].includes(n))plane=n;}else if(key==='F')feed=n;else if('XYZ'.includes(key)){next['XYZ'.indexOf(key)]=n;axes=true;}else if('IJK'.includes(key))ij['IJK'.indexOf(key)]=n;}
  if(!axes)continue;
  if(position.every(Number.isFinite)&&next.every(Number.isFinite)){
   if(motion===null)throw Error('Coordinate words lack an active motion mode');
   let length=Math.hypot(...next.map((v,i)=>v-position[i]));
   if(motion===2||motion===3){if(ijMode===null)throw Error('Arc lacks an explicit IJ mode');const [u,v,w]=plane===18?[2,0,1]:plane===19?[1,2,0]:[0,1,2],center=ij.map((value,i)=>value+(ijMode?position[i]:0)),radius=Math.hypot(position[u]-center[u],position[v]-center[v]),startAngle=Math.atan2(position[v]-center[v],position[u]-center[u]),endAngle=Math.atan2(next[v]-center[v],next[u]-center[u]);let sweep=(motion===2?-1:1)*(endAngle-startAngle);while(sweep<=0)sweep+=2*Math.PI;while(sweep>2*Math.PI)sweep-=2*Math.PI;length=Math.hypot(radius*sweep,next[w]-position[w]);}
   const speed=motion===0?rapidFeed:feed;if(length>1e-9&&!(speed>0))throw Error('Motion lacks a positive feed');if(length>1e-9)total+=60*length/speed;
  }
  position=next;
 }
 return total;
}

// Strict subset used by the five Mach3 references. Keep native circles for metrology.
export function* referenceBlocks(nc){
 let mode=null,feed=0,ij=null,operation=0,ended=false;
 let pos=[null,null,null];
 const word=/([A-Z])([-+]?(?:\d+\.?\d*|\.\d+))/g;
 for(const [i,raw] of nc.split('\n').entries()){
  const line=raw.replace(/\([^)]*\)/g,'').trim().toUpperCase();
  if(!line)continue;
  const fail=()=>{throw Error('Unsupported or invalid Mach3 block '+(i+1)+': '+line);};
  if(ended||line.replace(word,'').trim())fail();
  const w={};
  for(const [,key,value] of line.matchAll(word)){
   const n=Number(value);
   if(!Number.isFinite(n))fail();
   if(key==='G'){
    if([0,1,2,3].includes(n))mode=n;
    else if(n===80)mode=null;
    else if(n===91.1||n===90.1)ij=n===91.1;
    else if(![4,17,21,40,49,54,61,64,90,94].includes(n))fail();
    if(n===4)w.dwell=true;
   }else{
    if(!'XYZIJFMSTP'.includes(key)||key in w)fail();
    w[key]=n;
   }
  }
  if(w.M===6){
   operation++;
   if(operation!==1||w.T!==2)fail();
  }else if(w.M===30)ended=true;
  else if(w.M!==undefined&&![3,5].includes(w.M))fail();
  if(w.F!==undefined)feed=w.F;
  if(w.dwell){
   if(!(w.P>=0))fail();
   yield {operation,dwell:w.P};
  }
  if(!['X','Y','Z','I','J'].some(k=>k in w))continue;
  if(mode===null||ended||w.dwell||mode!==0&&!(feed>0))fail();
  const a=pos,b=[w.X??a[0],w.Y??a[1],w.Z??a[2]];
  pos=b;
  if(!a.every(Number.isFinite)){
   if(mode!==0||b[2]===null)fail();
   if(b.every(Number.isFinite))yield {operation,start:b};
   continue;
  }
  const move={a,b,operation,line:i+1,rapid:mode===0,feed:mode===0?3000:feed};
  const rise=b[2]-a[2];
  let run=Math.hypot(b[0]-a[0],b[1]-a[1]);
  if(mode>=2){
   if(ij===null||!('I' in w||'J' in w))fail();
   const x=(w.I??0)+(ij?a[0]:0),y=(w.J??0)+(ij?a[1]:0);
   const radius=Math.hypot(a[0]-x,a[1]-y);
   if(!(radius>0)||Math.abs(Math.hypot(b[0]-x,b[1]-y)-radius)>.00001)fail();
   const start=Math.atan2(a[1]-y,a[0]-x),sign=mode===2?-1:1;
   let sweep=sign*(Math.atan2(b[1]-y,b[0]-x)-start);
   if(sweep<=0)sweep+=2*Math.PI;
   Object.assign(move,{center:[x,y],radius,start,sign,sweep});
   run=radius*sweep;
  }else if('I' in w||'J' in w)fail();
  const length=Math.hypot(run,rise);
  if(length>0)yield {...move,length,run};
 }
 if(!ended||!pos.every(Number.isFinite))throw Error('Incomplete NC, missing position or M30');
}
