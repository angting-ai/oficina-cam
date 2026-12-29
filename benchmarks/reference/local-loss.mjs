// @ts-check
import {epsilon,pitch} from './geometry.mjs';

// A normal is shared by both programs. Two independently rounded XY endpoints
// can differ by one NC unit on each axis, plus the two profile searches.
export const normalNoise=Math.SQRT2*.001+.00002;

function nearby(field,nx,k,radius){
 const x=k%nx;
 let high=0;
 for(let j=k-radius*nx;j<=k+radius*nx;j+=nx){
  if(j<0||j>=field.length)continue;
  for(let i=Math.max(-x,-radius);i<=Math.min(nx-1-x,radius);i++){
   if(field[j+i]>high)high=field[j+i];
  }
 }
 return high;
}

export function localLoss(a,b,op,tolerance,load=false){
 const field=load?'load':'field',base=a[field],next=b[field];
 if(!base||!next||base.length!==next.length||a.nx!==b.nx)throw Error('Missing or changed stock grid '+field);
 const shifted=a.x0!==b.x0||a.y0!==b.y0;
 if(Math.max(Math.abs(a.x0-b.x0),Math.abs(a.y0-b.y0))>=pitch)throw Error('Incompatible grid origins');
 const ball=!load&&a.operation==='parallel';
 const reach=ball&&a.step?Math.ceil(a.step/(2*pitch)):1;
 const floor=a.floorNoise??.0005;
 const noise=load?0:ball?op.noise.column??0:floor;
 const bound=load?null:op.approved['local residual']?.bound;
 let worst=epsilon,hit=null;
 function record(before,after,limit,location,detail){
  if(after-limit<=epsilon)return;
  const covered=value=>bound!=null&&value<=bound+epsilon;
  if(hit&&covered(after)!==covered(hit.after)){
   if(covered(after))return;
  }else if(after-limit<=worst)return;
  worst=after-limit;
  hit={group:load?'cutting':'quality',key:load?'local axial':'local residual',before,after,delta:after-before,
   limit,result:'failed',location,detail};
 }
 if(!load&&(a.profile||b.profile)){
  if(!a.profile||a.profile.length!==b.profile?.length)throw Error('Missing or changed wall probes');
  for(let i=0;i<a.profile.length;i++){
   const [x,y,before]=a.profile[i],[u,v,after]=b.profile[i];
   if(x!==u||y!==v)throw Error('Changed wall normal');
   record(before,after,Math.max(tolerance,before+normalNoise),[x,y],'wall normal');
  }
 }
 for(let k=0;k<base.length;k++){
  const after=next[k],before=base[k];
  if(!shifted&&Number.isNaN(before)!==Number.isNaN(after))throw Error('Changed required region');
  if(Number.isNaN(after))continue;
  if(!Number.isFinite(after))throw Error('Invalid local measurement');
  if(!load&&b.films?.[k])continue; // Compared on fixed normals, independently of grid phase.
  if(after<=(load?tolerance:floor)+epsilon||!load&&after<=before+epsilon)continue;
  const adjacent=nearby(base,a.nx,k,1);
  const clean=adjacent<=floor;
  const high=ball&&!clean?nearby(base,a.nx,k,reach):adjacent;
  const limit=load?tolerance:clean?floor:Math.max(ball?tolerance:0,high+noise);
  if(after>limit+epsilon){
   const location=[b.x0+k%b.nx*pitch,b.y0+Math.floor(k/b.nx)*pitch];
   record(high,after,limit,location,clean?'new region':'nearby maximum');
  }
 }
 return hit;
}
