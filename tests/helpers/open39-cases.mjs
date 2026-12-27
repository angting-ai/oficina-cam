import {defaultMachineProfile} from '../../src/machines/machine-profile.js';

export const open39IDs=['both','one','closed','margin','missing','boss','clamp','irregular','multi'];
export const open39Modes=['2d-pure','2d-auto','2d-trochoidal','3d-regular','3d-pure','3d-auto','3d-trochoidal'];

// Synthetic #21 section with real end caps, including the blind variants.
// Build a watertight height field except where a negative test requests a hole.
// regions describe the physical floor independently of its tessellation.
export function open39Case(id='both',mode='2d-pure'){
 if(!open39IDs.includes(id)||!open39Modes.includes(mode))throw Error('Unknown #39 case');
 const left=id==='closed'?5:0,right=left+30;
 const w=right+(['one','closed'].includes(id)?5:0),h=id==='multi'?34:20;
 const regions=[{x0:left,x1:right,y0:6,y1:14,z:-3}];
 if(id==='multi')regions.push({...regions[0],y0:20,y1:28});
 if(id==='irregular'){
  regions[0].x1=16;
  regions.push({x0:16,x1:30,y0:6,y1:11,z:-2.2});
 }
 const axis=(name,end)=>[...new Set([0,end,...regions.flatMap(q=>[q[name+'0'],q[name+'1']])])].sort((a,b)=>a-b);
 const xs=axis('x',w),ys=axis('y',h),triangles=[],areaFaces=[];
 const quad=(a,b,c,d)=>triangles.push([...a,...b,...c],[...a,...c,...d]);
 const height=(i,j)=>i<0||j<0||i>=xs.length-1||j>=ys.length-1?-10:
  regions.find(q=>xs[i]>=q.x0&&xs[i+1]<=q.x1&&ys[j]>=q.y0&&ys[j+1]<=q.y1)?.z??0;
 for(let i=0;i<xs.length-1;i++)for(let j=0;j<ys.length-1;j++){
  const z=height(i,j),tile=t=>[[xs[i],ys[j],t],[xs[i+1],ys[j],t],[xs[i+1],ys[j+1],t],[xs[i],ys[j+1],t]];
  if(z<0)areaFaces.push(triangles.length,triangles.length+1);
  const top=tile(z);
  quad(...top);
  quad(...tile(-10).reverse());
  for(const [k,low] of [height(i,j-1),height(i+1,j),height(i,j+1),height(i-1,j)].entries()){
   if(low>=z||id==='missing'&&z<0&&low===-10)continue;
   const bottom=tile(low),n=(k+1)%4;
   quad(bottom[k],bottom[n],top[n],top[k]);
  }
 }
 if(id==='boss')quad([1,8,0],[2,8,0],[2,12,0],[1,12,0]);
 const fixtures=id==='clamp'?[{id:'clamp',type:'cylinder',name:'Clamp',x:-2.5,y:10,z:-4,height:5,diameter:1,clearance:.1}]:[];
 const [dimension,strategy]=mode.split('-');
 const p={operation:'adaptive'+dimension,tool:'flat',diameter:4,flute:12,reach:25,shankDiameter:4,step:1.2,depth:1.5,safe:10,
  meshMode:'adaptive',meshTolerance:.1,resolution:.25,feed:1200,plunge:300,rpm:15000,
  allowance:.2,marginX:id==='margin'?.5:0,marginY:0,top:0,direction:'x',originRef:'stock',originZ:'stock-top',originPoint:0,
  limitTopRef:'stock-top',limitBottomRef:'custom',limitBottomOffset:-3,areaMode:'faces',areaFaces,
  ...dimension==='2d'?{adaptive2dStrategy:strategy==='pure'?'engagement':strategy,adaptive2dMotion:'hybrid',
   adaptive2dHelixDiameter:2,adaptive2dRampAngle:3}:
   {...(strategy==='regular'?{}:{adaptiveEngagement:true,adaptiveMotion:'hybrid'}),adaptiveLoad:1.2,adaptiveFineStep:0,
    adaptiveHelixDiameter:2,adaptiveRampAngle:3,...['auto','trochoidal'].includes(strategy)?{adaptiveStrategy:strategy}:{}}};
 return {id,mode,model:{size:[w,h,10],triangles},p,regions,options:{fixtures,machine:defaultMachineProfile(),postProcessor:'mach3'}};
}
