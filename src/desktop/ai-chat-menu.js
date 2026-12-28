import {aiLabels} from './ai-labels.js';
import {restrictedMode} from './ai-agents.js';

export function bindChatMenu({doc,manager,bar,picker,access,button,session}){
 const header=doc.createElement('div'),model=doc.createElement('select');
 const history=button(),manage=button();
 header.className='chat-row';
 bar.after(header);
 header.append(model,history,manage);
 const full=doc.createElement('option');
 full.value='full';
 access.append(full);
 const {state}=session,archives=[],initialized=new WeakSet();
 const keys=['read','ask','edits','full'];
 let updating=false;
 function archive(){
  const c=state.active;
  if(!c)return;
  const entries=c.entries.filter(e=>['reply','user'].includes(e.kind)).map(e=>e.text.slice(0,8000));
  if(entries.length)archives.unshift({id:c.project.projectId,entries:entries.slice(-40)});
  archives.splice(8);
 }
 history.onclick=()=>{
  const d=doc.createElement('dialog');
  d.className='ai-chooser';
  d.setAttribute('data-i18n-skip','');
  for(const a of archives.filter(a=>a.id===state.active?.project.projectId)){
   const block=doc.createElement('details'),summary=doc.createElement('summary');
   summary.textContent=a.entries[0].slice(0,75);
   block.append(summary);
   for(const text of a.entries){
    const p=doc.createElement('p');
    p.textContent=text;
    block.append(p);
   }
   d.append(block);
  }
  const close=button();
  close.textContent=aiLabels().close;
  close.onclick=()=>d.close();
  d.append(close);
  doc.body.append(d);
  d.onclose=()=>d.remove();
  d.showModal();
 };
 manage.onclick=()=>{
  if(!doc.getElementById('tab-ai'))doc.getElementById('app-settings-button')?.click();
  doc.getElementById('tab-ai')?.click();
  void manager.refresh();
 };
 function select(id){
  session.select(id);
  if(state.active?.agent===id)void session.mode(manager.limit(id));
 }
 model.onchange=()=>select(model.value);
 function sync(){
  const c=state.active;
  if(!c||state.checking||updating)return;
  updating=true;
  try{
   if(!initialized.has(c)){
    initialized.add(c);
    if(!c.id&&!c.turn){
     const preferred=c.keepAgent?c.agent:manager.primary;
     const primary=state.agents.find(a=>a.id===preferred&&manager.allowed(a));
     select(primary?.id??state.agents.find(a=>manager.allowed(a))?.id??'');
    }
   }
   const w=aiLabels(),id=c.agent,cap=manager.limit(id);
   const selected=state.agents.find(a=>a.id===id);
   for(const option of access.options)option.disabled=keys.indexOf(option.value)>keys.indexOf(cap);
   full.textContent='⚠ '+w.fullTitle;
   if(keys.indexOf(c.mode)>keys.indexOf(cap))void session.mode(cap);
   const peers=state.agents.filter(a=>a.profile&&selected?.profile&&manager.allowed(a)&&
    JSON.stringify(a.profile.service)===JSON.stringify(selected.profile.service));
   model.replaceChildren(...(peers.length?peers:[selected]).map(a=>{
    const option=doc.createElement('option');
    option.value=a?.id??'';
    option.textContent=a?.profile?.model??w.all;
    return option;
   }));
   model.value=id;
   model.setAttribute('aria-label',w.model);
   model.disabled=picker.disabled||peers.length<2;
   manage.textContent='⚙ '+w.agents;
   history.textContent=w.history;
   history.disabled=!archives.some(a=>a.id===c.project.projectId);
  }finally{updating=false;}
 }
 const policy=()=>{
  for(const chat of session.sessions()){
   const cap=manager.limit(chat.agent);
   if(restrictedMode(cap,null,chat.mode)!==chat.mode)void session.lower(chat,cap);
  }
  sync();
 };
 doc.addEventListener('oficina-ai-policy',policy);
 return {archive,sync,select,destroy(){doc.removeEventListener('oficina-ai-policy',policy);}};
}
