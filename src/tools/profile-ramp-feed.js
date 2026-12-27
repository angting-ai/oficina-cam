// @ts-check

export function usesProfileRamp(p){
 return p.operation==='profile2d'&&p.profilePassMode==='continuous';
}

export function scaledRampFeed(feed,ramp,nextFeed){
 return ramp*(nextFeed/feed);
}

// The same inputs are reused across tabs and operations. A refresh (changed=null)
// or a direct edit ends the series. Never derive a new ratio from rounded output.
const edits=new WeakMap();
export function syncProfileRampFeed(fields,changed,previousFeed){
 const {feed,profileRampFeed:ramp}=fields;
 if(changed==='diameter')return;
 if(!usesProfileRamp(fields)||!ramp||!['rpm','flutes','tooth','vc'].includes(changed)){
  edits.delete(feed);
  return;
 }
 let base=edits.get(feed);
 if(!base||base.lastFeed!==previousFeed||base.lastRamp!==ramp.value){
  const start=Number(previousFeed);
  const rate=Number(ramp.value);
  if(!Number.isFinite(start)||start<=0||!Number.isFinite(rate)||rate<=0){
   edits.delete(feed);
   return;
  }
  base={feed:start,ramp:rate};
  edits.set(feed,base);
 }
 const next=Number(feed.value);
 if(Number.isFinite(next)&&next>0){
  // The chip load display has 12 significant digits. Restore both original
  // rates when the reverse calculation differs only by that rounding.
  if(Math.abs(next-base.feed)<=base.feed*1e-11){
   feed.value=String(base.feed);
   ramp.value=String(base.ramp);
  }else{
   ramp.value=String(Number(scaledRampFeed(base.feed,base.ramp,next).toPrecision(12)));
  }
 }
 base.lastFeed=feed.value;
 base.lastRamp=ramp.value;
}
