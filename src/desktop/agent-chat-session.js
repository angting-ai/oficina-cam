// @ts-check
import {chatMessages} from './agent-chat-messages.js';

export const assistants={
 codex:'Codex',claude:'Claude Code',antigravity:'Antigravity',opencode:'OpenCode',vibe:'Mistral Vibe',
 grok:'Grok',copilot:'GitHub Copilot',qwen:'Qwen Code',gemini:'Gemini CLI',goose:'Goose'
};

const failures=new Set([
 'invalidCommand','modelFailed','wrongKey','vaultUnavailable','invalidModel','invalidAddress',
 'invalidPrompt','closed','busy','unavailable','timeout','notFound','adapterMissing','updateRequired','launchFailed',
 'isolationFailed','incompatible','loginRequired','agentExited','protocolError','agentFailed','queueFull','outputLimit'
]);

function diagnostic(error){
 const code=error instanceof Error?error.message:error;
 return failures.has(code)?code:'unavailable';
}

// Only approved project labels and scalar identifiers enter a prompt. Never serialize a whole summary.
const identifier=value=>typeof value==='string'&&/^[\w.-]{1,128}$/.test(value);
function contextOf(project,summary){
 const {projectId,name,revision}=project;
 if(!identifier(projectId)||!Number.isSafeInteger(revision)||revision<0)throw Error();
 const label=typeof name==='string'&&!/[\\/\u0000-\u001f\u202a-\u202e\u2066-\u2069]/u.test(name)?name.slice(0,255):'';
 const context={projectId,name:label,revision};
 if(summary?.projectId===projectId&&summary.active&&summary.revision===revision&&Array.isArray(summary.operations)){
  const selection=summary.operations.filter(op=>op.selected===true).map(op=>op.id);
  if(selection.every(id=>Number.isSafeInteger(id)||identifier(id)))return {...context,selection};
 }
 return context;
}

/**
 * @typedef {ReturnType<typeof import('./desktop.js').createDesktopBridge>} Bridge
 * @typedef {import('./agent-chat-models.js').Model} Model
 * @typedef {import('./agent-chat-command.js').Command} Command
 * @typedef {{id:string,state:string,isolation:string,profile?:Model,custom?:string}[]} Reports
 * @typedef {{projectId:string,name:string,revision:number,selection?:(string|number)[]}} Project
 * @typedef {{kind:'approval',tool:string,id:string,expiresAt:number,seconds:number,pending?:boolean,status?:string,
 * summary?:{fields:{path:string,value:string|number|boolean|null,list:boolean}[],omitted:boolean},names?:Map<number,string>}} Approval
 * @typedef {{stop:()=>void,finish:()=>void,restore:()=>string,dispose:()=>void}} Ticket
 * @typedef {{kind:'user',project:Project,text:string,ticket?:Ticket,undo?:string}} Message
 * @typedef {Approval|{kind:'tool',tool:string,status:string}|{kind:'stopped'}|
 * Message|{kind:'reply',text:string}} Entry
 * @typedef {{project:Project,agent:string,keepAgent?:boolean,names:Map<number,string>,mode:'read'|'ask'|'edits'|'full',id:string,sequence:number,
 * turn:null|{sent:boolean,cancelled:boolean,ticket?:Ticket},changing:boolean,failed:boolean,error:string,draft:string,
 * entries:Entry[],approvals:Map<string,Approval>}} Chat
 * @typedef {Pick<Bridge,'agentList'|'agentOpen'|'agentClose'|'agentSend'|'agentStop'|'agentSetMode'|
 * 'agentApprove'|'onAgentChat'>&Partial<ReturnType<typeof import('./agent-chat-models.js').modelBridge>>&{
 * getMCPHandlers:()=>{call:Function,undo?:{begin:Function}}|null}} ChatBridge
 * @returns {Chat}
 */
function conversation(project,agent){
 return {
  project,agent,names:new Map(),mode:'read',id:'',sequence:0,turn:null,changing:false,failed:false,error:'',draft:'',
  entries:[],approvals:new Map()
 };
}

/**
 * @param {ChatBridge} desktop
 * @param {(streaming?:boolean)=>void} changed
 * @param {()=>number} now
 */
export function createChatSession(desktop,changed,now=Date.now){
 /** @type {Map<string,Chat>} */
 const tabs=new Map();
 const closing=new Set();
 /** @type {{agents:Reports,command?:Command|null,active:Chat|null,checking:boolean,error:string,limit:string}} */
 const state={agents:[],active:null,checking:false,error:'',limit:''};
 let unsubscribe;
 let generation=0;
 let disposed=false;
 let opening=false;
 function publish(){
  state.limit='';
  const live=[...tabs.values()].filter(chat=>chat.id||chat.turn);
  if(live.length>=2&&state.active&&!live.includes(state.active)){
   state.limit=live.map(chat=>chat.project.name).join(' · ');
  }
  if(!disposed)changed();
 }
 function revoke(chat){
  for(const item of chat.approvals.values())item.status='expired';
  chat.approvals.clear();
 }
 function finish(chat){
  revoke(chat);
  if(chat.turn?.cancelled)chat.entries.push({kind:'stopped'});
  chat.turn?.ticket?.finish();
  chat.turn=null;
  if(chat.agent?.startsWith('model-')){
   let turns=0;
   let size=0;
   let start=chat.entries.length;
   for(let i=chat.entries.length-1;i>=0;i--){
    const item=chat.entries[i];
    size+=item.text?.length??256;
    if(item.kind!=='user')continue;
    if(++turns>24||size>4*1024*1024)break;
    start=i;
   }
   if(start&&start<chat.entries.length){
    for(const entry of chat.entries.splice(0,start))entry.ticket?.dispose();
    chat.entries=chat.entries.slice();
   }
  }
  publish();
 }
 function discard(chat){
  for(const item of chat.entries)item.ticket?.dispose();
  release(chat);
 }
 function release(chat){
  const id=chat.id;
  chat.id='';
  if(!id)return;
  const task=desktop.agentClose(id).catch(error=>{
   if(disposed)return;
   state.error=diagnostic(error);
   publish();
  }).finally(()=>closing.delete(task));
  closing.add(task);
 }
 function fail(chat,error){
  chat.error=diagnostic(error);
  chat.failed=true;
  release(chat);
  finish(chat);
 }
 function needsScan(){
  const chat=state.active;
  return !disposed&&!state.checking&&!opening&&!!chat&&!chat.turn&&!chat.id&&!chat.failed&&
   Object.hasOwn(assistants,chat.agent)&&!state.agents.some(a=>a.id===chat.agent&&a.state==='ready');
 }
 function updateAgents(agents){
  if(disposed||!unsubscribe)return;
  const extra=state.agents.filter(a=>a.custom||a.profile);
  setReports([...agents,...extra]);
  if(state.active&&!state.active.id)state.error='';
  publish();
 }
 async function rescan(){
  if(disposed||state.checking||opening)return;
  if(!state.active||!state.agents.length)return open();
  if(!needsScan())return;
  state.checking=true;
  state.error='';
  publish();
  try{
   updateAgents(await desktop.agentList());
  }catch(error){
   state.error=diagnostic(error);
  }finally{
   state.checking=false;
   publish();
  }
 }
 function reset(){
  const chat=state.active;
  if(!chat)return open();
  const retry=needsScan();
  revoke(chat);
  discard(chat);
  const next=conversation(chat.project,chat.agent);
  next.keepAgent=!!chat.agent;
  if(retry)next.draft=chat.draft;
  tabs.set(chat.project.projectId,next);
  state.active=next;
  if(retry||!state.agents.length)return rescan();
  publish();
 }
 async function stop(chat=state.active){
  const turn=chat?.turn;
  if(!chat||!turn||turn.cancelled)return;
  turn.cancelled=true;
  turn.ticket?.stop();
  revoke(chat);
  publish();
  // During launch or a permission change there is no native turn to cancel yet.
  if(!turn.sent)return;
  try{
   await desktop.agentStop(chat.id);
  }catch(error){
   if(chat.turn===turn)fail(chat,error);
  }
 }
 async function refresh(){
  const ticket=++generation;
  try{
   const call=desktop.getMCPHandlers()?.call;
   if(!call)throw Error();
   const list=await call('list_projects',{});
   const projects=list.structuredContent?.projects;
   if(list.isError||!Array.isArray(projects))throw Error();
   const project=projects.find(p=>p.active);
   let context;
   const names=new Map();
   if(project){
    const {projectId,revision}=project;
    const result=await call('get_project',{projectId,expectedRevision:revision});
    const summary=result.isError?null:result.structuredContent;
    context=contextOf(project,summary);
    if(context.selection){
     for(const op of summary.operations){
      if(Number.isSafeInteger(op.id)&&typeof op.name==='string'&&!/[\\/\u0000-\u001f\u202a-\u202e\u2066-\u2069]/u.test(op.name)){
       names.set(op.id,op.name.slice(0,80));
      }
     }
    }
   }
   if(disposed||ticket!==generation)return false;
   for(const [id,chat] of tabs){
    const current=projects.find(p=>p.projectId===id);
    if(!current){
     revoke(chat);
     discard(chat);
     tabs.delete(id);
    }else if(!current.active){
     chat.project=contextOf(current,null);
     void stop(chat);
    }
   }
   if(context){
    const chat=tabs.get(context.projectId)??conversation(context,state.agents[0]?.id);
    chat.project=context;
    chat.names=names;
    tabs.set(context.projectId,chat);
    state.active=chat;
   }else state.active=null;
   publish();
   return !!context;
  }catch{
   if(ticket===generation&&!disposed){
    void stop();
    state.active=null;
    publish();
   }
   return false;
  }
 }
 function setReports(agents){
  state.agents=agents.filter(a=>Object.hasOwn(assistants,a.id)||a.profile||a.custom)
   .sort((a,b)=>Number(b.state==='ready')-Number(a.state==='ready'));
 }
 /** @param {Command|null} command */
 function setCommand(command,choose=false){
  state.command=command;
  const reports=state.agents.filter(a=>!a.custom);
  if(command)reports.push({id:command.id,custom:command.name,state:'ready',isolation:'unverified'});
  setReports(reports);
  for(const chat of tabs.values()){
   if(chat.agent?.startsWith('custom-')&&chat.agent!==command?.id&&!chat.id&&!chat.turn)chat.agent='';
  }
  if(choose&&command)select(command.id);
  else publish();
 }
 function commandBusy(){
  return [...tabs.values()].some(c=>c.agent?.startsWith('custom-')&&(c.id||c.turn));
 }
 /** @param {Model[]} profiles */
 function setModels(profiles,selected=''){
  const installed=state.agents.filter(a=>!a.profile);
  const reports=profiles.map(profile=>({id:profile.id,profile,state:'ready',isolation:'verified'}));
  // Keep the original identity and privacy notice for other live tabs.
  const retired=state.agents.filter(a=>a.profile&&!reports.some(r=>r.id===a.id)&&
   [...tabs.values()].some(c=>c.agent===a.id&&(c.id||c.turn)));
  setReports([...installed,...reports,...retired.map(a=>({...a,state:'invalidModel'}))]);
  for(const chat of tabs.values()){
   if(chat.id||chat.turn)continue;
   if(!state.agents.some(a=>a.id===chat.agent&&a.state!=='invalidModel'))chat.agent='';
  }
  if(selected)select(selected);
  else publish();
 }
 async function open(){
  if(state.checking||disposed)return;
  if(state.agents.length&&([...tabs.values()].some(c=>c.id||c.turn)||opening)){
   await refresh();
   if(needsScan())await rescan();
   return;
  }
  state.checking=true;
  state.error='';
  publish();
  try{
   if(!unsubscribe)unsubscribe=await desktop.onAgentChat(receive);
   if(disposed)return unsubscribe?.();
   const [agents,profiles,command]=await Promise.all([
    desktop.agentList(),desktop.modelList?.()??[],desktop.commandLoad?.()??null
   ]);
   if(disposed)return;
   setReports(agents);
   setCommand(command);
   setModels(profiles);
   for(const chat of tabs.values()){
    if(!chat.agent&&!chat.turn&&!chat.id)chat.agent=state.agents[0]?.id;
   }
   await refresh();
  }catch(error){
   state.error=diagnostic(error);
  }finally{
   state.checking=false;
   publish();
  }
 }
 function select(id){
  const chat=state.active;
  if(!chat||chat.turn||chat.id||chat.failed||!state.agents.some(a=>a.id===id))return;
  chat.agent=id;
  chat.error='';
  publish();
 }
 async function mode(value){
  return lower(state.active,value);
 }
 async function lower(chat,value){
  const levels=['read','ask','edits','full'];
  if(!chat||chat.failed||chat.mode===value||!levels.includes(value))return;
  if(value==='edits'&&!desktop.getMCPHandlers()?.undo)return;
  if(chat.changing||chat.turn&&!chat.turn.sent){
   if(levels.indexOf(value)>=levels.indexOf(chat.mode))return;
   // A stricter policy must also reach a hidden tab during the native handshake.
   chat.mode=value;
   if(chat.turn)chat.turn.cancelled=true;
   revoke(chat);
   release(chat);
   if(chat.turn?.sent)finish(chat);
   else publish();
   return;
  }
  revoke(chat);
  chat.mode=value;
  if(!chat.id)return publish();
  chat.changing=true;
  publish();
  try{
   await desktop.agentSetMode(chat.id,value);
  }catch(error){
   fail(chat,error);
  }finally{
   chat.changing=false;
   publish();
  }
 }
 function canSend(){
  const chat=state.active;
  return !!chat&&!state.checking&&!state.limit&&!chat.failed&&!chat.turn&&!chat.changing&&
   state.agents.some(a=>a.id===chat.agent&&a.state==='ready');
 }
 async function send(){
  const chat=state.active;
  if(!chat||!canSend()||!chat.draft.trim())return;
  const text=chat.draft;
  /** @type {NonNullable<Chat['turn']>} */
  const turn={sent:false,cancelled:false};
  chat.turn=turn;
  chat.error='';
  const current=()=>!disposed&&chat.turn===turn&&tabs.get(chat.project.projectId)===chat;
  const active=()=>current()&&!turn.cancelled&&state.active===chat;
  publish();
  try{
   if(!chat.id){
    if(opening)throw Error('busy');
    opening=true;
    try{
     await Promise.all(closing);
     if(!active())return finish(chat);
     chat.id=await desktop.agentOpen(chat.agent);
     if(!active()){
      release(chat);
      if(current())finish(chat);
      return;
     }
     if(chat.mode!=='read')await desktop.agentSetMode(chat.id,chat.mode);
    }finally{
     opening=false;
    }
   }
   if(!active()||!await refresh()||!active()){
    if(current())finish(chat);
    return;
   }
   const project=chat.project;
   const prompt=JSON.stringify(project)+'\n\n'+text;
   if(new TextEncoder().encode(prompt).length>65536)throw Error('invalidPrompt');
   /** @type {Message} */
   const item={kind:'user',text,project};
   chat.entries.push(item);
   item.ticket=desktop.getMCPHandlers()?.undo?.begin(chat.id,project.projectId,code=>{
    item.undo=code;
    if(!chat.turn)publish();
   });
   turn.ticket=item.ticket;
   chat.draft='';
   turn.sent=true;
   publish();
   await desktop.agentSend(chat.id,prompt);
  }catch(error){
   if(!current())return;
   const code=diagnostic(error);
   if(['adapterMissing','notFound','updateRequired'].includes(code)&&!chat.id){
    setReports(state.agents.map(a=>a.id===chat.agent?{...a,state:code,isolation:'unverified'}:a));
    finish(chat);
   }else if(!chat.id||turn.sent&&code==='busy'||code==='invalidPrompt'){
    chat.draft=text;
    chat.error=code;
    finish(chat);
   }else fail(chat,error);
  }
 }
 function tick(){
  let pending=false;
  for(const chat of tabs.values()){
   for(const [id,item] of chat.approvals){
    pending=true;
    item.seconds=Math.max(0,Math.ceil((item.expiresAt-now())/1000));
    if(!item.seconds){
     chat.approvals.delete(id);
     item.status='expired';
    }
   }
  }
  if(pending)publish();
 }
 async function answer(item,allow){
  const chat=state.active;
  if(!chat||chat.mode==='read'||chat.approvals.get(item.id)!==item||item.pending)return;
  if(item.expiresAt<=now())return tick();
  item.pending=true;
  publish();
  try{
   const accepted=await desktop.agentApprove(chat.id,item.id,allow);
   if(chat.approvals.get(item.id)!==item)return;
   chat.approvals.delete(item.id);
   item.status=accepted?(allow?'allowed':'denied'):'expired';
   publish();
  }catch(error){
   if(chat.approvals.get(item.id)===item)fail(chat,error);
  }
 }
 function receive(event){
  const chat=[...tabs.values()].find(c=>c.id&&c.id===event.chatId);
  if(!chat||!Number.isSafeInteger(event.sequence)||event.sequence<=chat.sequence)return;
  chat.sequence=event.sequence;
  if(event.type==='error')return fail(chat,event.code);
  if(!chat.turn?.sent)return;
  if(event.type==='turnEnd')return finish(chat);
  if(chat.turn.cancelled)return;
  const last=chat.entries.at(-1);
  if(event.type==='text'){
   if(last?.kind==='reply')last.text+=event.text;
   else chat.entries.push({kind:'reply',text:event.text});
   return changed(true);
  }else if(Object.hasOwn(chatMessages.en.tools,event.tool)){
   const tool=event.tool;
   if(event.type==='tool'&&['running','done','denied','error'].includes(event.state)){
    if(last?.kind==='tool'&&last.tool===tool&&last.status==='running')last.status=event.state;
    else chat.entries.push({kind:'tool',tool,status:event.state});
   }else if(event.type==='approval'&&chat.mode!=='read'&&chat===state.active&&Number.isSafeInteger(event.expiresAt)){
    /** @type {Approval} */
    const item={kind:'approval',tool,id:event.approvalId,expiresAt:event.expiresAt,seconds:0};
    item.summary=event.summary;
    const project=event.summary?.fields.find(field=>field.path==='projectId')?.value;
    const revision=event.summary?.fields.find(field=>field.path==='expectedRevision')?.value;
    if((project==null||project===chat.project.projectId)&&(revision==null||revision===chat.project.revision))item.names=chat.names;
    chat.approvals.set(item.id,item);
    chat.entries.push(item);
    return tick();
   }
  }
  publish();
 }
 /** @param {Message} item */
 function undo(item){
  const chat=state.active;
  if(!chat||chat.turn||!chat.entries.includes(item)||!item.ticket||!item.undo)return;
  item.undo=item.ticket.restore();
  publish();
  if(item.undo==='undone')void refresh();
 }
 function destroy(){
  disposed=true;
  unsubscribe?.();
  for(const chat of tabs.values())discard(chat);
  tabs.clear();
 }
 return {state,sessions:()=>tabs.values(),lower,undo,setCommand,commandBusy,setModels,open,refresh,needsScan,rescan,updateAgents,reset,select,mode,canSend,send,stop,tick,answer,destroy};
}
