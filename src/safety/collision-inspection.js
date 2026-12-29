// @ts-check
// The worker returns this drawing on the error channel. It has no paths,
// machining parameters, previous stock, post or executable result.
export function collisionDrawing(hits,segments,angle){
 if(!hits?.length)return;
 const blocks=[];
 let count=0;
 for(const {a,b} of segments){
  if(count>=3000000||!a||!b)return;
  if(count%1024===0)blocks.push(new Float32Array(6144));
  const block=blocks.at(-1),offset=count%1024*6;
  for(let j=0;j<3;j++){
   if(!Number.isFinite(a[j])||!Number.isFinite(b[j]))return;
   block[offset+j]=a[j];
   block[offset+j+3]=b[j];
  }
  count++;
 }
 if(!count)return;
 if(count%1024)blocks.push(blocks.pop().slice(0,count%1024*6));
 return {state:'blocked-collision',hits,blocks,angle};
}

// A collision on the indexed verifier is in spindle coordinates. Move the
// reported segment back into the frame used by the stationary stock view.
export function indexedInspection(hit,result,segments){
 if(hit?.kind!=='collision'||!hit.from||!hit.to||!result?.origin||hit.from.length!==3)return;
 const world=p=>p.map((v,i)=>v+result.origin.position[i]);
 const contact={...hit,component:hit.tool,a:world(hit.from),b:world(hit.to)};
 return collisionDrawing([contact],segments(result),hit.angle);
}

export function paintCollisionDrawing(ctx,project,drawing){
 if(drawing?.state!=='blocked-collision')return;
 ctx.save();
 ctx.setLineDash([]);
 ctx.lineWidth=1.35;
 ctx.strokeStyle='#ffba55ce';
 for(const block of drawing.blocks){
  ctx.beginPath();
  for(let i=0;i<block.length;i+=6){
   const a=project(block.subarray(i,i+3)),b=project(block.subarray(i+3,i+6));
   ctx.moveTo(a[0],a[1]);
   ctx.lineTo(b[0],b[1]);
  }
  ctx.stroke();
 }
 for(const hit of drawing.hits){
  const a=project(hit.a),b=project(hit.b);
  const [x,y]=project(hit.point??hit.a.map((v,i)=>(v+hit.b[i])/2));
  for(const [width,color] of [[6,'#341319'],[3.5,'#ff4048']]){
   ctx.beginPath();
   ctx.moveTo(a[0],a[1]);
   ctx.lineTo(b[0],b[1]);
   ctx.moveTo(x+8,y);
   ctx.arc(x,y,8,0,2*Math.PI);
   ctx.lineWidth=width;
   ctx.strokeStyle=color;
   ctx.stroke();
  }
 }
 ctx.restore();
}

// Display in the workpiece frame at the angle of the reported contact.
// Each subsegment follows the wrap instead of cutting through the cylinder.
export function cylindricalInspection(hit,plan){
 if(hit?.kind!=='collision'||hit.from?.length!==4||!hit.to)return;
 const {config}=plan;
 const sign=(config.reverse?-1:1)*Math.PI/180;
 const at=(a,b,f)=>{
  const theta=(a[3]+(b[3]-a[3])*f-hit.angle)*sign;
  const h=a[2]+(b[2]-a[2])*f;
  return [a[0]+(b[0]-a[0])*f,h*Math.sin(theta),h*Math.cos(theta)];
 };
 function* wrapped(){
  for(const {a,b} of plan.moves){
   const steps=Math.max(1,Math.ceil(Math.abs(a[3]-b[3])/3));
   let previous=at(a,b,0);
   for(let i=1;i<=steps;i++){
    const next=at(a,b,i/steps);
    yield {a:previous,b:next};
    previous=next;
   }
  }
 }
 const {from,to,angle}=hit;
 const fraction=to[3]===from[3]?.5:Math.max(0,Math.min(1,(angle-from[3])/(to[3]-from[3])));
 const contact={...hit,component:hit.tool,point:at(from,to,fraction),a:at(from,to,0),b:at(from,to,1)};
 if(Math.abs(to[3]-from[3])>3)contact.a=contact.b=contact.point;
 const drawing=collisionDrawing([contact],wrapped(),undefined);
 return drawing&&{...drawing,cylinder:{angle,config,safeZ:plan.safeZ}};
}
