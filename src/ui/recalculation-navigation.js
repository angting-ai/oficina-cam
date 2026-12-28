// Manual batches keep camera controls, progress and read-only menus available.
// The allowlist is intentionally small. Rendering can replace rows, so guard
// activation at capture as well as excluding inactive branches from tab order.
export function recalculationNavigation(dialog,onEscape){
 const doc=dialog.ownerDocument,win=doc.defaultView;
 let release=null;
 function stop(){release?.();release=null;}
 function start(chat=false){
  if(!('inert' in doc.body)||typeof dialog.show!=='function')return false;
  stop();
  const panel='#agent-chat, #agent-chat-toggle';
  const allowed=chat?panel+', #recalc-dialog':'#view, .ribbon-split-toggle, #program-list, #tree-context-menu, #recalc-dialog';
  const live=new Set(doc.querySelectorAll(allowed)),parents=new Set();
  for(const item of live)for(let el=item.parentElement;el&&el!==doc.documentElement;el=el.parentElement)parents.add(el);
  const changed=[],events=new AbortController();
  release=()=>{
   events.abort();
   for(const el of changed)el.inert=false;
  };
  try{
   for(const parent of parents)for(const el of parent.children){
    if(live.has(el)||parents.has(el)||el.inert||el.tagName==='DIALOG')continue;
    el.inert=true;changed.push(el);
   }
   const guard=event=>{
    const target=event.target;
    // Keep separate native review/permission dialogs fully modal.
    if(target.closest?.('dialog:modal'))return;
    if(chat){
     const inside=target.closest?.(panel);
     if(event.type==='keydown'){
      if(event.key==='Tab')return;
      if(event.key==='Escape'&&!inside)onEscape();
      else if((inside||target.closest?.('#project-cancel'))&&!event.ctrlKey&&!event.metaKey&&!event.altKey)return;
     }else if(event.type==='click'&&(inside||target.closest?.('#project-cancel')))return;
     else if(inside&&['beforeinput','input','change'].includes(event.type))return;
    }else if(event.type==='keydown'){
     if(event.key==='Escape')onEscape();
     else if(!event.ctrlKey&&!event.metaKey&&!event.altKey)return;
    }else if(event.type==='click'&&target.closest?.('#project-cancel, .ribbon-split-toggle, #view'))return;
    event.preventDefault();event.stopImmediatePropagation();
   };
   for(const type of ['click','keydown','beforeinput','input','change','submit','dragover','drop']){
    win.addEventListener(type,guard,{capture:true,signal:events.signal});
   }
   dialog.setAttribute('aria-modal','false');dialog.show();
   return true;
  }catch{
   stop();return false;
  }
 }
 return {start,stop};
}
