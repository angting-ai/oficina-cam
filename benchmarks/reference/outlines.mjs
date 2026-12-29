// @ts-check
import {at,epsilon,pitch} from './geometry.mjs';

const tau=2*Math.PI;
function edges(points,open){
 const area=points.reduce((s,a,i)=>{
  const b=points[(i+1)%points.length];
  return s+a.x*b.y-a.y*b.x;
 },0);
 if(area<=0)throw Error('Expected CCW reference loop');
 return points.map(({x,y},i)=>{
  const b=points[(i+1)%points.length],length=Math.hypot(b.x-x,b.y-y);
  const dx=(b.x-x)/length,dy=(b.y-y)/length;
  return {x,y,dx,dy,length,open:open?.includes(i)};
 });
}

function distance(e,x,y){
 const u=x-e.x,v=y-e.y,t=Math.min(e.length,Math.max(0,u*e.dx+v*e.dy));
 return Math.sqrt((u-t*e.dx)**2+(v-t*e.dy)**2);
}

function loop(shape,sign,open){
 if(!Array.isArray(shape)){
  const {x,y,r}=shape;
  return {circle:shape,sign,signed:(u,v)=>sign*(r-Math.hypot(x-u,y-v))};
 }
 const sides=edges(shape,open);
 function signed(x,y){
  let inside=false,best=Infinity,outlet=false;
  for(const e of sides){
   if(e.open){
    const t=(x-e.x)*e.dx+(y-e.y)*e.dy;
    if(t>=0&&t<=e.length&&e.dx*(y-e.y)<e.dy*(x-e.x))outlet=true;
   }else best=Math.min(best,distance(e,x,y));
   if((e.y>y)!==(e.y+e.dy*e.length>y)&&x<e.x+(y-e.y)*e.dx/e.dy)inside=!inside;
  }
  return sign*(inside||outlet?best:-best);
 }
 return {sides,signed,sign};
}

// Minimum distance to each finite edge. Include crossings, projections
// of vertices and extrema along an arc, even between adjacent stock probes.
function candidates(m,side,visit){
 const {x,y,dx,dy,length}=side;
 const u=x+dx*length,v=y+dy*length;
 if(m.center){
  const [cx,cy]=m.center;
  function angle(theta){
   const a=((theta-m.start)*m.sign%tau+tau)%tau;
   if(a<=m.sweep)visit(a/m.sweep);
  }
  for(const [i,j] of [[x,y],[u,v]]){
   const theta=Math.atan2(j-cy,i-cx);
   angle(theta);
   angle(theta+Math.PI);
  }
  const normal=Math.atan2(dx,-dy);
  angle(normal);
  angle(normal+Math.PI);
  const q=(dx*(y-cy)-dy*(x-cx))/m.radius;
  if(Math.abs(q)<=1){
   angle(normal+Math.acos(q));
   angle(normal-Math.acos(q));
  }
 }else if(m.run){
  const a=m.b[0]-m.a[0],b=m.b[1]-m.a[1];
  const t=(i,j)=>((i-m.a[0])*a+(j-m.a[1])*b)/(m.run*m.run);
  visit(t(x,y));
  visit(t(u,v));
  visit((dx*(y-m.a[1])-dy*(x-m.a[0]))/(dx*b-dy*a));
 }
}

export function outline(region){
 const loops=[loop(region.outer,1,region.open),...region.islands.map(h=>loop(h,-1))];
 const gap=(x,y)=>{
  let d=Infinity;
  for(const l of loops)d=Math.min(d,l.signed(x,y));
  return d;
 };
 function closest(m,start=0,end=1){
  let point=at(m,start),d=gap(...point);
  const test=pt=>{
   const value=gap(...pt);
   if(value<d||value===d&&pt[2]<point[2]){
    d=value;
    point=pt;
   }
  };
  test(at(m,end));
  if(start===0)test(m.a);
  if(end===1)test(m.b);
  for(const l of loops){
   for(const edge of l.sides??[{...l.circle,dx:0,dy:0,length:0}]){
    if(edge.open)continue;
    candidates(m,edge,t=>{
     if(!(t>start&&t<end))return;
     const pt=at(m,t);
     const q=l.circle?l.signed(...pt):distance(edge,...pt);
     if(q<d){
      d=q;
      point=pt;
     }
    });
   }
  }
  return {d,point};
 }

 // Boundary of disk erosion. Straight offsets meet at a mitre on
 // convex corners. Concave vertices and islands generate circular fans.
 function rays(r,allowance){
  const guard=r+allowance,rows=[];
  function emit(x,y,dx,dy){
   const u=x+r*dx,v=y+r*dy;
   if(gap(u,v)>=guard-epsilon)rows.push([x,y,dx,dy]);
  }
  function sample(length,fn){
   const n=Math.max(1,Math.ceil(length/(pitch/4)));
   for(let i=0;i<=n;i++)fn(i/n);
  }
  for(const {circle,sign,sides} of loops){
   if(circle){
    const {x,y,r:radius}=circle;
    sample(tau*(radius+guard),t=>{
     const dx=-sign*Math.cos(tau*t),dy=-sign*Math.sin(tau*t);
     emit(x+(allowance-sign*radius)*dx,y+(allowance-sign*radius)*dy,dx,dy);
    });
    continue;
   }
   for(const [i,e] of sides.entries()){
    if(e.open)continue;
    const prev=sides[(i+sides.length-1)%sides.length],next=sides[(i+1)%sides.length];
    const {x,y,dx,dy,length}=e,nx=-sign*dy,ny=sign*dx;
    const turn=(a,b)=>Math.atan2(a.dx*b.dy-a.dy*b.dx,a.dx*b.dx+a.dy*b.dy);
    const a=prev.open?0:turn(prev,e),b=next.open?0:turn(e,next);
    const trim=t=>Math.max(0,sign*guard*Math.tan(t/2));
    const lo=trim(a),hi=length-trim(b);
    if(hi>=lo)sample(hi-lo,t=>{
     const s=lo+(hi-lo)*t;
     emit(x+dx*s+allowance*nx,y+dy*s+allowance*ny,nx,ny);
    });
    if(!a)continue;
    const corner=sign*a>0;
    const cx=x+dx*lo+guard*nx,cy=y+dy*lo+guard*ny;
    sample(Math.abs(a)*guard,t=>{
     const theta=Math.atan2(ny,nx)-a*t,u=Math.cos(theta),v=Math.sin(theta);
     if(corner)emit(cx-r*u,cy-r*v,u,v);
     else emit(x+allowance*u,y+allowance*v,u,v);
    });
   }
  }
  return rows;
 }
 return {gap,closest,rays,z:region.z};
}
