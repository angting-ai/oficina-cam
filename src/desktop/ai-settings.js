import {aiLabels} from './ai-labels.js';

export const aiPanels=new WeakMap();
export function aiSettings({doc,make,desktop,panel,manual,clients,enabled,port,portText,enabledText,field,
 address,stateLabel,detail,refresh,last,controller,handlers}){
 const nodes=[];
 const label=(tag,key)=>{
  const el=make(tag);
  nodes.push([el,key]);
  return el;
 };
 const section=(key,open=true)=>{
  const el=make('details','ai-'+key);
  el.open=open;
  el.append(label('summary',key));
  panel.append(el);
  return el;
 };
 const words=()=>aiLabels();
 const previous=panel.querySelector('h3');
 const header=make('div');
 header.className='ai-header';
 panel.replaceChildren(header);
 const server=section('server'),permissions=section('permissions'),agents=section('agents');
 const diagnostics=section('connections',false),advanced=section('advanced',false);
 const compact=make('input','ai-compact'),read=make('input','ai-read');
 compact.type=read.type='checkbox';
 const badge=make('span','ai-listener'),restriction=label('p','legacy');
 const toggle=field(enabledText,enabled,true),pack=field(label('span','compact'),compact,true);
 const portRow=field(portText,port);
 portRow.className='ai-port';
 server.append(toggle,badge,portRow,pack,restriction,detail);
 if(clients)advanced.append(clients.progress,clients.block);
 advanced.append(manual);
 const cards=make('div'),buttons=[],history=make('ol'),sessions=make('p');
 cards.className='ai-cards';
 const undo=label('button','undo'),message=make('p');
 undo.type='button';
 undo.onclick=()=>{const key=handlers()?.restoreExternal?.();message.textContent=words()[key]??words().undoExpired;};
 diagnostics.append(sessions,stateLabel,last,refresh,undo,message,history);
 const access=()=>controller().getState().native?.access??(controller().getState().native?.allowChanges?'ask':'read');
 const apply=async(mode=access(),activation=false)=>{
  const saved=controller().getState().native;
  if(!saved)return;
  if(!port.checkValidity()||!port.value){port.reportValidity();port.value=String(saved.port);return;}
  const universal=activation&&enabled.checked||saved.universal===true;
  const ok=await controller().apply({enabled:enabled.checked,universal,port:Number(port.value),
   compact:compact.checked,access:mode,allowChanges:mode!=='read'});
  if(!ok)await controller().refresh();
  doc.dispatchEvent(new CustomEvent('oficina-ai-policy'));
 };
 for(const key of ['ask','edit','full']){
  const b=make('button','ai-mode-'+key);
  b.type='button';
  b.dataset.mode=key;
  b.append(label('strong',key+'Title'),label('small',key+'Info'));
  b.onclick=()=>apply(key);
  buttons.push(b);
  cards.append(b);
 }
 permissions.append(cards,field(label('span','read'),read,true),label('small','scope'));
 read.onchange=()=>apply(read.checked?'read':'ask');
 enabled.onchange=()=>apply(access(),true);
 port.onchange=()=>apply();
 port.oninput=()=>{};
 compact.onchange=()=>apply();
 panel.classList.add('ai-config');
 const style=make('link');
 style.rel='stylesheet';
 style.href=new URL('./ai-settings.css',import.meta.url).href;
 doc.head.append(style);
 const page=doc.getElementById('panel-ai');
 const title=()=>{
  const tab=doc.getElementById('tab-ai');
  if(tab){tab.setAttribute('data-i18n-skip','');tab.textContent=words().tab;}
  page.setAttribute('aria-label',words().tab);
 };
 const observer=new MutationObserver(()=>{
  title();
  if(!page.hidden)void controller()?.refresh();
 });
 observer.observe(page,{attributes:true,attributeFilter:['hidden']});
 diagnostics.ontoggle=()=>{if(diagnostics.open)void controller()?.refresh();};
 let activity,manager;
 const api={
  get mode(){return access();},
  agents,words,desktop,refreshCaption:()=>refresh.textContent,
  render(state,available){
   const w=words(),saved=state.native,mode=saved?.access??(saved?.allowChanges?'ask':'read');
   for(const [node,key] of nodes)node.textContent=w[key];
   title();
   enabledText.textContent=w.enable;
   toggle.title=w.hint;
   pack.title=w.compactHint;
   for(const el of [toggle,pack])el.lastElementChild.textContent+=' ⓘ';
   badge.textContent=saved?.running?'● 127.0.0.1:'+saved.port:stateLabel.textContent;
   badge.dataset.active=String(!!saved?.running);
   badge.title=address.value;
   restriction.hidden=!saved?.enabled||!!saved?.universal;
   sessions.textContent=w.connections+' · '+(saved?.sessions??0);
   read.checked=mode==='read';
   compact.checked=!!saved?.compact;
   enabled.checked=!!saved?.enabled;
   if(doc.activeElement!==port&&saved)port.value=String(saved.port);
   for(const b of buttons)b.setAttribute('aria-pressed',String(mode===b.dataset.mode));
   for(const b of [read,compact,...buttons])b.disabled=!available||state.busy||!saved;
   if(state.lastCall&&activity!==state.lastCall){
    activity=state.lastCall;
    const item=make('li');
    item.textContent=new Date().toLocaleTimeString()+' · '+last.textContent;
    history.prepend(item);
    if(history.children.length>30)history.lastElementChild.remove();
   }
   if(manager&&panel.lang!==document.documentElement.lang)manager.translate();
   panel.lang=document.documentElement.lang;
  },
  attach(value){manager=value;},
  destroy(){manager?.destroy();observer.disconnect();style.remove();aiPanels.delete(desktop.agentOpen);}
 };
 aiPanels.set(desktop.agentOpen,api);
 header.append(previous);
 previous.hidden=true;
 return api;
}
