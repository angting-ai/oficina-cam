// @ts-check
import {bindChatMenu} from './ai-chat-menu.js';
import {aiPanels} from './ai-settings.js';
import {agentManager} from './ai-agents.js';
import {getLanguage,subscribeLanguage} from '../i18n/i18n.js';
import {commandEditor} from './agent-chat-command.js';
import {modelEditor,modelTitle} from './agent-chat-models.js';
import {approvalValues} from './agent-chat-values.js';
import {chatMessages} from './agent-chat-messages.js';
import {assistants,createChatSession} from './agent-chat-session.js';

const helpers={
 codex:'npm install -g @agentclientprotocol/codex-acp',
 claude:'npm install -g @agentclientprotocol/claude-agent-acp'
};

/** @param {HTMLElement} target @param {string} text */
export function formatReply(target,text){
 const doc=target.ownerDocument;
 // Keep large or deliberately fragmented replies bounded. No link, image or HTML parser.
 if(text.length>32768){
  target.textContent=text;
  return;
 }
 target.replaceChildren();
 let list;
 let block;
 for(const line of text.split(/\r?\n/)){
  if(line.startsWith('```')){
   if(block)block=null;
   else{
    list=null;
    block=doc.createElement('pre');
    target.append(block);
   }
   continue;
  }
  if(block){
   const code=doc.createElement('code');
   code.textContent=line+'\n';
   block.append(code);
   continue;
  }
  const bullet=/^\s*(?:[-*]|\d+\.)\s+/.exec(line);
  if(!bullet)list=null;
  if(bullet&&!list){
   list=doc.createElement(/\d/.test(bullet[0])?'ol':'ul');
   target.append(list);
  }
  if(!line.trim())continue;
  const row=doc.createElement(list?'li':'p');
  (list??target).append(row);
  for(const part of line.slice(bullet?.[0].length??0).split(/(\*\*[^*]+\*\*|`[^`]+`)/g)){
   if(!part)continue;
   const n=part.startsWith('**')&&part.endsWith('**')&&part.length>4?2:
    part.startsWith('`')&&part.endsWith('`')&&part.length>2?1:0;
   const span=doc.createElement(n===2?'strong':n===1?'code':'span');
   span.textContent=n?part.slice(n,-n):part;
   row.append(span);
  }
 }
}

export function composeKey(event,send){
 if(event.key!=='Enter'||event.shiftKey||event.isComposing||event.keyCode===229)return;
 event.preventDefault();
 if(!event.repeat)send();
}

/**
 * @param {Parameters<typeof createChatSession>[0]} desktop
 * @param {{doc?:Document,language?:()=>string,subscribe?:typeof subscribeLanguage}} options
 */
export function installAgentChat(desktop,{doc=document,language=getLanguage,subscribe=subscribeLanguage}={}){
 const anchor=doc.getElementById('desktop-update');
 const main=doc.querySelector('main');
 if(!anchor||!main||!desktop?.agentList)return null;
 /** @template {keyof HTMLElementTagNameMap} T @param {T} tag */
 function make(tag,cls=''){
  const node=doc.createElement(tag);
  if(cls)node.className=cls;
  return node;
 }
 function button(cls=''){
  const node=make('button',cls);
  node.type='button';
  return node;
 }
 const style=make('link');
 style.rel='stylesheet';
 style.href=new URL('./agent-chat.css',import.meta.url).href;
 doc.head.append(style);
 const toggle=button();
 toggle.id='agent-chat-toggle';
 toggle.setAttribute('data-i18n-skip','');
 toggle.setAttribute('aria-controls','agent-chat');
 toggle.setAttribute('aria-expanded','false');
 anchor.after(toggle);
 const panel=make('div');
 panel.id='agent-chat';
 panel.hidden=true;
 panel.setAttribute('role','complementary');
 panel.setAttribute('data-i18n-skip','');
 const top=make('div','chat-top');
 const bar=make('div','chat-row');
 const picker=make('select');
 const fresh=button();
 const close=button();
 close.textContent='×';
 bar.append(picker,fresh,close);
 const notice=make('div','chat-detail');
 const command=make('code','chat-install');
 const retry=button('chat-recheck');
 const warning=make('div','chat-detail');
 const access=make('select');
 const read=make('option');
 const ask=make('option');
 read.value='read';
 ask.value='ask';
 const edits=make('option');
 edits.value='edits';
 if(desktop.getMCPHandlers()?.undo)access.append(read,ask,edits);
 else access.append(read,ask);
 const scope=make('div','chat-detail');
 top.append(bar,notice,command,retry,warning,access,scope);
 const history=make('div','chat-history');
 history.tabIndex=0;
 const live=make('div','chat-live');
 live.setAttribute('aria-live','polite');
 live.setAttribute('aria-atomic','true');
 const bottom=make('div','chat-bottom');
 const status=make('div','chat-status');
 status.setAttribute('role','status');
 const context=make('div','chat-detail');
 const privacy=make('div','chat-detail');
 context.id='chat-attachment';
 privacy.id='chat-privacy';
 const compose=make('div','chat-row');
 const input=make('textarea');
 input.rows=2;
 input.setAttribute('aria-describedby','chat-attachment chat-privacy');
 const send=button('chat-send');
 compose.append(input,send);
 bottom.append(status,context,privacy,compose);
 panel.append(top,history,live,bottom);
 main.append(panel);
 const session=createChatSession(desktop,changed);
 const {state}=session;
 const editor=modelEditor({desktop,make,button,session,render});
 const custom=commandEditor({desktop,make,button,session,render});
 const ai=aiPanels.get(desktop.agentOpen);
 const manager=ai?agentManager({ai,desktop,doc,session,assistants,helpers,configure:async(kind,profile)=>{
  await show();
  if(kind==='command')return custom.open();
  await editor.open(profile);
 }}):null;
 const menu=manager?bindChatMenu({doc,manager,bar,picker,access,button,session}):null;
 const configure=make('option');
 configure.value='command';
 top.append(editor.box,custom.box);
 let labels=chatMessages.en;
 let displayed;
 let visibleEntries;
 let reports;
 let observer;
 let timer;
 let lastTurn;
 let opened=false;
 let frame;
 let shown=0;
 const updates=new Map();
 function changed(streaming=false){
  if(panel.hidden)return;
  if(!streaming||!doc.defaultView?.requestAnimationFrame)return render();
  if(frame)return;
  frame=doc.defaultView.requestAnimationFrame(()=>{
   frame=null;
   if(!panel.hidden)transcript(state.active);
  });
 }
 function attachment(project){
  const {name,selection}=project;
  const selected=selection?.length?' · '+labels.selection+': '+selection.length:'';
  return labels.attach+': '+name+selected;
 }
 function approval(item,box){
  const heading=make('strong');
  heading.textContent=labels.tools[item.tool];
  const remaining=make('div','chat-detail');
  const actions=make('div','chat-row');
  const deny=button();
  const allow=button('chat-allow');
  deny.textContent=labels.deny;
  allow.textContent=labels.allow;
  actions.append(deny,allow);
  const values=make('div','chat-values');
  values.textContent=approvalValues(item,labels,language()).join('\n');
  box.append(heading,values,remaining,actions);
  deny.onclick=()=>session.answer(item,false);
  allow.onclick=event=>{
   if(event.isTrusted&&event.detail<=1)void session.answer(item,true);
  };
  box.setAttribute('role','group');
  box.setAttribute('aria-label',heading.textContent);
  live.textContent=heading.textContent+' · '+labels.deny+' / '+labels.allow;
  return ()=>{
   remaining.textContent=item.status?labels[item.status]:labels.expires+' '+item.seconds+' s';
   if(item.status&&actions.contains(doc.activeElement))input.focus();
   actions.hidden=!!item.status;
   allow.disabled=deny.disabled=!!item.pending||!!item.status;
  };
 }
 function rowFor(item,agent){
  const box=make('div','chat-'+item.kind);
  history.append(box);
  if(item.kind==='approval')return approval(item,box);
  if(item.kind==='tool')return ()=>{
   box.textContent=labels.tools[item.tool]+' · '+labels[item.status];
  };
  if(item.kind==='stopped'){
   box.textContent=labels.stopped;
   return;
  }
  const author=make('strong','chat-author');
  const body=make('div','chat-body');
  box.append(author,body);
  if(item.kind==='user'){
   author.textContent=labels.you;
   body.textContent=item.text;
   const attached=make('div','chat-detail');
   attached.textContent=attachment(item.project);
   const undo=button();
   const reason=make('div','chat-detail');
   reason.setAttribute('role','status');
   undo.textContent=labels.undo;
   undo.onclick=event=>{
    if(event.isTrusted&&event.detail<=1)session.undo(item);
   };
   box.append(attached,undo,reason);
   return ()=>{
    undo.hidden=!item.undo||['undone','undoExpired'].includes(item.undo);
    undo.disabled=!!state.active?.turn;
    reason.textContent=item.undo&&item.undo!=='undo'?labels[item.undo]:'';
   };
  }
  const report=state.agents.find(a=>a.id===agent);
  author.textContent=report?.profile?modelTitle(report.profile):report?.custom??assistants[agent];
  let formatted=false;
  return streaming=>{
   if(formatted)return;
   if(streaming)body.textContent=item.text;
   else{
    formatReply(body,item.text);
    formatted=true;
   }
  };
 }
 function transcript(chat){
  const switched=displayed!==chat||visibleEntries!==chat?.entries;
  const follow=switched||history.scrollHeight-history.scrollTop-history.clientHeight<48;
  if(switched){
   displayed=chat;
   visibleEntries=chat?.entries;
   updates.clear();
   shown=0;
   history.replaceChildren();
   input.value=chat?.draft??'';
   lastTurn=null;
   live.textContent='';
  }
  if(!chat)return;
  const entries=chat.entries;
  const last=entries.at(-1);
  while(shown<entries.length){
   const item=entries[shown++];
   const update=rowFor(item,chat.agent);
   if(update)updates.set(item,update);
  }
  for(const [item,update] of updates){
   const streaming=!!chat.turn&&item===last;
   update(streaming);
   if(item.kind==='user'&&item.ticket)continue;
   if(item.kind==='approval'?item.status:!streaming)updates.delete(item);
  }
  if(lastTurn&&!chat.turn){
   const start=entries.findLastIndex(item=>item.kind==='user');
   live.textContent=entries.slice(start+1).filter(item=>item.kind==='reply').map(item=>item.text).join('\n');
  }
  lastTurn=chat.turn;
  if(follow)history.scrollTop=history.scrollHeight;
 }
 function render(){
  if(panel.hidden)return;
  const chat=state.active;
  const agent=state.agents.find(a=>a.id===chat?.agent);
  const editingCommand=custom.active(chat);
  const editing=editor.active(chat)||editingCommand;
  configure.disabled=session.commandBusy();
  if(reports!==state.agents){
   reports=state.agents;
   picker.replaceChildren(...state.agents.filter(a=>a.id===chat?.agent||!manager||manager.allowed(a)).map(a=>{
    const option=make('option');
    option.value=a.id;
    option.textContent=manager?manager.text(a):a.profile?modelTitle(a.profile):(a.custom??assistants[a.id])+' · '+labels[a.state];
    return option;
   }));
   if(desktop.commandLoad)picker.append(configure);
   if(desktop.modelList){
    const more=make('option');
    more.value='configure';
    more.textContent=labels.configure;
    picker.append(more);
   }
  }
  picker.value=editingCommand?'command':editing?'configure':agent?.id??'';
  notice.hidden=command.hidden=warning.hidden=access.hidden=bottom.hidden=history.hidden=editing;
  picker.disabled=!chat||!!chat.id||!!chat.turn||chat.failed||state.checking;
  fresh.disabled=state.checking;
  retry.hidden=editing||!ai||state.checking||!session.needsScan()&&!!chat;
  retry.textContent=ai?.refreshCaption()??'';
  notice.textContent=agent&&agent.state!=='ready'?labels[agent.state]:'';
  if(agent?.state==='notFound'&&agent.id==='antigravity')notice.textContent=labels.needCLI;
  if(agent?.state==='notFound'&&agent.custom)notice.textContent=labels.missingProgram;
  command.textContent=agent?.state==='adapterMissing'?helpers[agent.id]:'';
  warning.textContent=agent?.isolation==='unverified'?labels.warning:'';
  if(agent?.custom)warning.textContent+=' '+labels.programAccess;
  scope.textContent=editing||chat?.mode==='read'||!chat?'':labels.undoScope;
  access.value=chat?.mode??'read';
  access.disabled=!chat||chat.failed||chat.changing||!!chat.turn&&!chat.turn.sent;
  context.textContent=chat?attachment(chat.project):'';
  privacy.textContent=agent?.profile?(agent.profile.local?labels.local:labels.online):labels.privacy;
  privacy.hidden=!!chat?.entries.some(item=>item.kind==='user');
  menu?.sync();
  transcript(chat);
  if(chat&&input.value!==chat.draft)input.value=chat.draft;
  const code=state.error||chat?.error;
  const message=code?labels[code]:state.checking?labels.checking:!chat?labels.projectError:
   state.limit?labels.limit+' · '+state.limit:chat.turn&&!chat.approvals.size?labels.waiting:'';
  if(status.textContent!==message)status.textContent=message;
  status.dataset.error=String(!!code);
  input.disabled=!chat||chat.failed;
  input.readOnly=!!chat?.turn;
  send.textContent=chat?.turn?labels.stop:labels.send;
  send.disabled=chat?.turn?chat.turn.cancelled:!session.canSend()||!input.value.trim();
  if(chat?.approvals.size&&!timer)timer=setInterval(session.tick,500);
  if(!chat?.approvals.size&&timer){
   clearInterval(timer);
   timer=null;
  }
 }
 function translate(){
  labels=chatMessages[language()]??chatMessages.en;
  toggle.textContent=labels.toggle;
  panel.setAttribute('aria-label',labels.toggle);
  picker.setAttribute('aria-label',labels.title);
  access.setAttribute('aria-label',labels.access);
  close.setAttribute('aria-label',labels.close);
  fresh.textContent=labels.fresh;
  history.setAttribute('aria-label',labels.toggle);
  read.textContent=labels.read;
  ask.textContent=labels.ask;
  edits.textContent=labels.edits;
  input.placeholder=labels.compose;
  input.setAttribute('aria-label',labels.compose);
  configure.textContent=labels.configureProgram;
  custom.translate(labels);
  editor.translate(labels);
  displayed=reports=undefined;
  render();
 }
 function hide(){
  custom.close();
  editor.close();
  panel.hidden=true;
  toggle.setAttribute('aria-expanded','false');
  toggle.focus();
 }
 async function show(){
  panel.hidden=false;
  toggle.setAttribute('aria-expanded','true');
  close.focus();
  if(!opened){
   opened=true;
   const tabs=doc.getElementById('project-tabs');
   const Observer=doc.defaultView?.MutationObserver;
   if(tabs&&Observer){
    // The strip is a change signal only. The adapter owns all project identities.
    observer=new Observer(()=>void session.refresh());
    observer.observe(tabs,{subtree:true,childList:true,attributeFilter:['aria-selected']});
   }
  }
  render();
  await session.open();
  session.tick();
  if(!panel.hidden&&doc.activeElement===close){
   if(session.canSend())input.focus();
   else if(!picker.disabled)picker.focus();
  }
 }
 function checkInstall(){
  if(!panel.hidden&&session.needsScan()&&!editor.active(state.active)&&!custom.active(state.active))void session.rescan();
 }
 doc.defaultView?.addEventListener?.('focus',checkInstall);
 retry.onclick=()=>session.rescan();
 toggle.onclick=()=>panel.hidden?show():hide();
 close.onclick=hide;
 fresh.onclick=()=>{
  custom.close();
  editor.close();
  menu?.archive();
  session.reset();
  input.focus();
 };
 picker.onchange=()=>{
  if(picker.value==='command'&&!session.commandBusy()){
   editor.close();
   return custom.open();
  }
  if(picker.value==='configure'){
   custom.close();
   const selected=state.agents.find(a=>a.id===state.active?.agent);
   return editor.open(selected?.profile);
  }
  custom.close();
  editor.close();
  if(menu)menu.select(picker.value);
  else session.select(picker.value);
 };
 access.onchange=()=>session.mode(access.value);
 input.oninput=()=>{
  if(state.active)state.active.draft=input.value;
  send.disabled=!session.canSend()||!input.value.trim();
 };
 input.onkeydown=event=>composeKey(event,()=>session.send());
 panel.onkeydown=event=>{
  event.stopPropagation();
  if(event.key==='Escape'&&!event.isComposing&&event.target!==picker&&event.target!==access)hide();
 };
 send.onclick=()=>state.active?.turn?session.stop():session.send();
 const unsubscribe=subscribe(translate);
 translate();
 return {show,hide,destroy(){
  custom.close();
  editor.close();
  unsubscribe();
  observer?.disconnect();
  doc.defaultView?.removeEventListener?.('focus',checkInstall);
  if(frame)doc.defaultView?.cancelAnimationFrame(frame);
  clearInterval(timer);
  menu?.destroy();
  session.destroy();
  panel.remove();
  toggle.remove();
  style.remove();
 }};
}
