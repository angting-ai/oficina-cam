// @ts-check
// Proposed minimum meaningful change in roughing stock, in mm. Independent
// of the measured path, the grid phase and the allowance consumption limit.
export const dimensionalStep=.01;

function perimeter(loop,open=[]){
 if(!Array.isArray(loop))return 2*Math.PI*loop.r;
 return loop.reduce((length,a,i)=>{
  if(open.includes(i))return length;
  const b=loop[(i+1)%loop.length];
  return length+Math.hypot(a.x-b.x,a.y-b.y);
 },0);
}

export function significance({model,drawing,p},goal,reachableArea){
 const [w,h]=model.size;
 // Sum section perimeters (including bosses, excluding open ends). For an
 // extruded relief use the perimeter of its plan view. A uniform boundary
 // shift through the full cutting depth gives a conservative volume scale.
 const length=drawing.section?2*(w+h):drawing.regions.reduce((sum,{outer,islands,open})=>{
  return sum+perimeter(outer,open)+islands.reduce((n,loop)=>n+perimeter(loop),0);
 },0);
 const area=length*dimensionalStep;
 return {filmThickness:dimensionalStep,height:dimensionalStep,area,volume:area*(p.top-goal),coverage:100*area/reachableArea};
}
