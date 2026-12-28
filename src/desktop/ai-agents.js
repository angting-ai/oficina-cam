import {aiLabels} from './ai-labels.js';
import {modelTitle} from './agent-chat-models.js';
const key='oficina-cam.agent-choices.v1';
const levels=['read','ask','edits','full'];
export function restrictedMode(global,agent,requested){
 const top=levels.indexOf(global==='edit'?'edits':global);
 const cap=agent?levels.indexOf(agent):top;
 return levels[Math.min(top,cap,requested?levels.indexOf(requested):top)]??'read';
}

// The only probe that counts as ready is a completed text turn. Never include
// the project in the probe. Fail closed on requests to run tools.
export async function probeAgent(desktop,agent,timeout=45000){
 let id,unsubscribe,timer,closed=false;
 const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('timeout')),timeout);});
 const run=async()=>{
  let reply='';
  const response=new Promise((resolve,reject)=>{
   unsubscribe=Promise.resolve(desktop.onAgentChat(event=>{
    if(!id||event.chatId!==id)return;
    if(event.type==='error')reject(Error(event.code));
    if(event.type==='text')reply+=event.text;
    if(event.type==='approval'||event.type==='tool')reject(Error('protocolError'));
    if(event.type==='turnEnd')reply.trim()?resolve('ready'):reject(Error('agentFailed'));
   }));
  });
  response.catch(()=>{});
  await unsubscribe;
  if(closed)return;
  id=await desktop.agentOpen(agent);
  if(closed)return desktop.agentClose(id);
  await desktop.agentSetMode(id,'read');
  if(!closed)await desktop.agentSend(id,'Connection test only. Do not call any tools. Reply with OK.');
  return response;
 };
 try{return await Promise.race([run(),deadline]);}
 catch(error){return String(error.message||'agentFailed');}
 finally{
  closed=true;
  clearTimeout(timer);
  if(id)await desktop.agentClose(id).catch(()=>{});
  if(unsubscribe)(await unsubscribe.catch(()=>null))?.();
 }
}
export function agentManager({ai,desktop,doc,session,assistants,helpers,configure}){
 let prefs;
 try{prefs=JSON.parse(localStorage.getItem(key));}catch{}
 if(!Array.isArray(prefs?.ids)||!prefs.limits)prefs={ids:[],limits:{},names:{}};
 prefs.names??={};
 const host=ai.agents,root=doc.createElement('div'),results=new Map();
 host.append(root);
 let checking='',available=[],initial=false;
 const current=()=>aiLabels();
 const text=a=>prefs.names[a.id]||a.custom||(a.profile?modelTitle(a.profile):assistants[a.id]??a.id);
 const limit=id=>restrictedMode(ai.mode,prefs.limits[id]);
 const save=()=>{
  localStorage.setItem(key,JSON.stringify(prefs));
  doc.dispatchEvent(new CustomEvent('oficina-ai-policy'));
  draw();
 };
 const el=(parent,tag,caption='',cls='')=>{
  const node=doc.createElement(tag);
  node.textContent=caption;
  node.className=cls;
  parent.append(node);
  return node;
 };
 function button(parent,caption,fn){
  const b=el(parent,'button',caption);
  b.type='button';
  b.onclick=fn;
  b.disabled=!!checking;
  return b;
 }
 function add(id){
  if(!prefs.ids.includes(id))prefs.ids.push(id);
  prefs.primary??=id;
  save();
 }
 async function refresh(){
  if(checking)return;
  checking='list';
  draw();
  try{
   const agents=await desktop.agentList(),profiles=await desktop.modelList(),cmd=await desktop.commandLoad();
   session.updateAgents(agents);
   available=[...agents,...profiles.map(p=>({id:p.id,state:'ready',profile:p}))];
   if(cmd)available.push({id:cmd.id,state:'ready',custom:cmd.name});
   for(const agent of available)if((agent.custom||agent.profile)&&!prefs.hidden?.includes(agent.id)&&!prefs.ids.includes(agent.id)){
    prefs.ids.push(agent.id);
   }
   initial=true;
   results.clear();
  }catch{results.set('list','unavailable');}
  finally{checking='';draw();}
 }
 function picker(){
  const w=current(),d=el(doc.body,'dialog','','ai-chooser');
  d.setAttribute('data-i18n-skip','');
  d.onclose=()=>d.remove();
  const choose=fn=>()=>{d.close();fn();};
  el(d,'h3',w.add);
  el(d,'strong',w.installed);
  for(const a of available.filter(a=>!prefs.ids.includes(a.id))){
   const row=el(d,'div','','ai-actions');
   button(row,'＋ '+text(a),choose(()=>add(a.id)));
   el(row,'small',a.state==='ready'?w.untested:w[a.state]);
   if(a.state==='adapterMissing'&&helpers[a.id])el(row,'code',helpers[a.id]);
  }
  button(d,w.models,choose(()=>configure('model')));
  button(d,w.custom,choose(()=>configure('command')));
  button(d,w.close,()=>d.close());
  d.showModal();
 }
 function draw(){
  const w=current();
  root.replaceChildren();
  for(const id of prefs.ids){
   const a=available.find(a=>a.id===id);
   if(!a)continue;
   const box=el(root,'section','','ai-agent');
   el(box,'strong',(a.profile?'◉ ':'◈ ')+text(a));
   const actions=el(box,'div','','ai-actions');
   button(actions,w.primary,()=>{prefs.primary=id;save();}).classList.toggle('primary',prefs.primary===id);
   button(actions,w.test,async()=>{
    checking=id;
    draw();
    results.set(id,await probeAgent(desktop,id));
    checking='';
    draw();
   }).disabled=!!checking||a.state!=='ready';
   button(actions,w.edit,()=>{
    if(a.custom||a.profile)return configure(a.custom?'command':'model',a.profile);
    const name=el(box,'input');
    name.value=text(a);
    name.maxLength=60;
    name.setAttribute('aria-label',w.name);
    button(box,w.save,()=>{prefs.names[id]=name.value.trim();save();});
    name.focus();
   });
   button(actions,w.removeAgent,()=>{
    prefs.ids=prefs.ids.filter(x=>x!==id);
    prefs.hidden=[...new Set([...(prefs.hidden??[]),id])];
    if(prefs.primary===id)prefs.primary=prefs.ids[0];
    save();
   });
   const status=checking===id?'checking':results.get(id)??(a.state==='ready'?'untested':a.state);
   el(box,'small',w[status]??w.agentFailed);
   if(status==='adapterMissing'&&helpers[id])el(box,'code',helpers[id]);
   const controls=el(box,'div','','ai-actions');
   const select=el(controls,'select');
   select.setAttribute('aria-label',w.permissions);
   for(const [i,value] of ['',...levels.slice(0,3)].entries()){
    const opt=el(select,'option',[w.inherit,w.read,w.askTitle,w.editTitle][i]);
    opt.value=value;
    opt.disabled=!!value&&restrictedMode(ai.mode,value)!==value;
   }
   select.value=prefs.limits[id]??'';
   select.onchange=()=>{prefs.limits[id]=select.value;save();};
   const models=el(controls,'select');
   models.setAttribute('aria-label',w.model);
   const peers=available.filter(p=>p.profile&&a.profile&&JSON.stringify(p.profile.service)===JSON.stringify(a.profile.service));
   for(const peer of peers.length?peers:[a])el(models,'option',peer.profile?.model??w.all).value=peer.id;
   models.value=id;
   models.disabled=peers.length<2;
   models.onchange=()=>{add(models.value);prefs.primary=models.value;save();};
  }
  const actions=el(root,'div','','ai-actions');
  button(actions,'＋ '+w.add,async()=>{if(!initial)await refresh();picker();});
  button(actions,'↻ '+(checking?w.checking:ai.refreshCaption()),refresh);
  if(results.has('list'))el(root,'p',w.unavailable);
 }
 const observer=new MutationObserver(()=>{if(!doc.getElementById('panel-ai').hidden)void refresh();});
 observer.observe(doc.getElementById('panel-ai'),{attributes:true,attributeFilter:['hidden']});
 const api={limit,get primary(){return prefs.primary;},text,translate:draw,refresh,
  allowed:a=>!prefs.hidden?.includes(a.id)||prefs.ids.includes(a.id),
  destroy(){observer.disconnect();}};
 ai.attach(api);
 draw();
 return api;
}
