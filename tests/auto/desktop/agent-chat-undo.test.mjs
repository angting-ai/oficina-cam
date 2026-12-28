// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import {parseSTL} from '../../../src/cam/engine.js';
import {createChatUndo} from '../../../src/desktop/agent-chat-undo.js';
import {createChatSession} from '../../../src/desktop/agent-chat-session.js';
import {createMCPController} from '../../../src/desktop/mcp-desktop.js';

function fixture(model={}){
 const project={id:'A',revision:1,name:'Base',model,originalModel:model,active:true};
 const tab={id:'A',configurationBook:{items:[{id:1}]}};
 const operation={id:1,selected:true,parameters:{tool:'ball',feed:300}};
 let active=tab;
 let captures=0;
 let busy=false;
 let restored;
 const ports={
  activeProjectId:()=>active?.id,
  state:()=>({...project,identity:active.configurationBook}),
  busy:()=>busy,
  commitSetup(name){
   project.name=name;
   project.revision++;
  },
  publishDraft({newProject}){
   if(newProject)return 'new';
   tab.configurationBook.assisted=true;
   ports.commitSetup('Draft');
  }
 };
 const tabs={
  activeProjectTab:()=>active,
  captureProjectTabState(){
   captures++;
   return {
    model,document:{originalModel:model,name:project.name,operations:[structuredClone(operation)]},
    entries:[{...operation,result:{paths:[]}}],sim:{time:2},projectAutosaveEnabled:true,
    fields:Object.fromEntries(Array.from({length:180},(_,i)=>['field'+i,{value:String(i)}]))
   };
  },
  restoreProjectTabState(saved){
   restored=saved;
   project.name=saved.document.name;
   project.revision=saved.projectRevision;
  }
 };
 const journal=createChatUndo(ports,tabs);
 const begin=(id='chat')=>{
  const changes=[];
  const ticket=journal.local.begin(id,project.id,code=>changes.push(code));
  const scoped=journal.forRequest({chatId:id});
  return {changes,ticket,scoped};
 };
 function edit(name,id='chat'){
  const {ticket,scoped,changes}=begin(id);
  scoped.commitSetup(name);
  ticket.finish();
  return {ticket,changes};
 }
 return {ports,tabs,tab,project,journal,begin,edit,activate:value=>{active=value;},busy:value=>{busy=value;},
  captures:()=>captures,restored:()=>restored};
}

test('lazy checkpoint, one restore per turn and revision-safe reverse order',()=>{
 const h=fixture();
 const {ticket,scoped,changes}=h.begin();
 assert.equal(h.captures(),0);
 scoped.commitSetup('First');
 scoped.commitSetup('Second');
 assert.equal(h.captures(),1);
 ticket.finish();
 assert.deepEqual(changes,['undo']);
 const next=h.edit('Third');
 assert.equal(ticket.restore(),'undoChanged');
 assert.equal(h.project.name,'Third');
 assert.equal(next.ticket.restore(),'undone');
 assert.equal(h.project.name,'Second');
 assert.equal(ticket.restore(),'undone');
 assert.equal(h.project.name,'Base');
 assert.equal(h.project.revision,6);
 assert.equal(ticket.restore(),'undoExpired');
});

test('another client, chat, manual change, recalculation or intervening edit cannot be overwritten',()=>{
 for(const action of ['manual','chat','recalculate','client']){
  const h=fixture();
  const {ticket}=h.edit('AI');
  if(action==='chat')h.edit('Other','other');
  else if(action==='recalculate')h.project.revision++;
  else if(action==='client')h.journal.forRequest({}).commitSetup('Client');
  else h.ports.commitSetup('Manual');
  assert.equal(ticket.restore(),'undoChanged');
  assert.equal(h.restored(),undefined);
 }
 const h=fixture();
 const {ticket,scoped}=h.begin();
 scoped.commitSetup('First');
 h.ports.commitSetup('Manual');
 assert.throws(()=>scoped.commitSetup('Second'),{code:'REVISION_CONFLICT'});
 ticket.finish();
 assert.equal(ticket.restore(),'undoChanged');
 assert.equal(h.project.name,'Manual');
});

test('busy, inactive, closed, replaced and reloaded tabs',()=>{
 const h=fixture();
 const {ticket}=h.edit('Changed');
 h.busy(true);
 assert.equal(ticket.restore(),'undoBusy');
 h.busy(false);
 h.activate({id:'B'});
 assert.equal(ticket.restore(),'undoTab');
 h.activate(null);
 assert.equal(ticket.restore(),'undoTab');
 h.activate({...h.tab});
 assert.equal(ticket.restore(),'undoChanged');
 h.activate(h.tab);
 assert.equal(ticket.restore(),'undone');
 const reloaded=h.edit('Changed');
 h.tab.configurationBook={...h.tab.configurationBook};
 assert.equal(reloaded.ticket.restore(),'undoChanged');
});

test('in-place draft publication restores the original book, a new tab is never closed',()=>{
 for(const newProject of [false,true]){
  const h=fixture();
  const {ticket,scoped,changes}=h.begin();
  scoped.publishDraft({newProject});
  ticket.finish();
  assert.equal(changes.length,newProject?0:1);
  if(!newProject){
   assert.equal(h.tab.configurationBook.assisted,true);
   assert.equal(ticket.restore(),'undone');
   assert.equal(h.tab.configurationBook.assisted,undefined);
  }
  assert.equal(h.project.name,'Base');
 }
});

test('ask and edits bind claimed changes to their message even on stop or error',async()=>{
 for(const mode of ['ask','edits'])for(const end of ['error','stop','turnEnd']){
  const h=fixture();
  let emit;
  let permission;
  const handlers={undo:h.journal.local,async call(name){
   const project={projectId:'A',...h.project};
   return {structuredContent:name==='list_projects'?{projects:[project]}:{...project,operations:[]}};
  }};
  const bridge={
   getMCPHandlers:()=>handlers,agentList:async()=>[{id:'codex',state:'ready',isolation:'verified'}],
   onAgentChat:async fn=>{emit=fn;},agentOpen:async()=> 'chat',agentSend:async()=>{},agentStop:async()=>{},agentClose:async()=>{},
   agentSetMode:async(id,value)=>{permission=value;},agentApprove:async()=>true
  };
  const session=createChatSession(bridge,()=>{});
  await session.open();
  await session.mode(mode);
  const chat=session.state.active;
  chat.draft='Rename';
  await session.send();
  assert.equal(permission,mode);
  emit({chatId:'chat',sequence:1,type:'approval',tool:'create_project',approvalId:'review',expiresAt:Date.now()+10000});
  const card=chat.entries.at(-1);
  await session.answer(card,false);
  assert.equal(card.status,'denied');
  const controller=createMCPController({
   claim:async()=>true,complete:async()=>true,call:async(name,args,context)=>{
    h.journal.forRequest(context).commitSetup('Edited');
    return {content:[]};
   }
  });
  await controller.receive({chatId:'chat',requestId:'1',expiresAt:Date.now()+10000,name:'update_setup',allowChanges:true});
  const item=chat.entries[0];
  assert.equal(item.undo,undefined);
  if(end==='stop')await session.stop();
  emit({chatId:'chat',sequence:2,type:end==='error'?'error':'turnEnd',code:'agentExited'});
  assert.equal(item.undo,'undo');
  session.undo(item);
  assert.equal(item.undo,'undone');
  assert.equal(h.project.name,'Base');
  session.reset();
  assert.equal(session.state.active.mode,'read');
  controller.destroy();
  session.destroy();
 }
});

test('a delayed native claim cannot be assigned to the next message',async()=>{
 const h=fixture();
 const gate=Promise.withResolvers();
 const controller=createMCPController({
  claim:()=>gate.promise,turnForChat:h.journal.local.token,call:()=>h.ports.commitSetup('Late')
 });
 const first=h.begin();
 const pending=controller.receive({
  chatId:'chat',requestId:'1',expiresAt:Date.now()+10000,name:'update_setup',allowChanges:true
 });
 first.ticket.finish();
 const second=h.begin();
 gate.resolve(true);
 await pending;
 second.ticket.finish();
 assert.equal(h.project.name,'Base');
 controller.destroy();
});

test('eight checkpoints share the STL, evict old entries and drop calculated data',()=>{
 const count=globalThis.gc?250000:5000;
 const bytes=new ArrayBuffer(84+count*50);
 const data=new DataView(bytes);
 data.setUint32(80,count,true);
 for(let i=0;i<count;i++){
  const offset=96+i*50;
  data.setFloat32(offset+12,10,true);
  data.setFloat32(offset+28,10,true);
  data.setFloat32(offset+32,i%10,true);
 }
 const model=parseSTL(bytes);
 const h=fixture(model);
 const first=h.edit('warmup');
 first.ticket.dispose();
 assert.equal(first.ticket.restore(),'undoExpired');
 globalThis.gc?.();
 const before=process.memoryUsage().heapUsed;
 const tickets=Array.from({length:8},(_,i)=>h.edit('Name '+i).ticket);
 globalThis.gc?.();
 const delta=process.memoryUsage().heapUsed-before;
 if(globalThis.gc)console.log({triangles:model.triangles.length,fileBytes:bytes.byteLength,delta});
 const extra=h.edit('extra');
 assert.equal(tickets.shift().restore(),'undoExpired');
 tickets.push(extra.ticket);
 for(const ticket of tickets.reverse()){
  assert.equal(ticket.restore(),'undone');
  const saved=h.restored();
  assert.equal(saved.document.originalModel,model);
  assert.equal(saved.model,model);
  assert.equal(saved.entries[0].result,null);
  assert.equal(saved.sim,null);
 }
});

test('undo preserves pocket islands, wall finish, helix and inactive setup inputs without reusing paths',()=>{
 const h=fixture();
 const islands=[{id:4,islands:[7]}];
 const parameters={adaptive2dFinish:true,adaptive2dReserve:0.25,adaptive2dHelixDiameter:2,dxfPocketIslands:islands};
 const snapshot=h.tabs.captureProjectTabState();
 snapshot.roughing2dDraft={dxfPocketIslands:islands};
 snapshot.document.operations[0].parameters=structuredClone(parameters);
 snapshot.document.draft={parameters:structuredClone(parameters)};
 h.tab.configurationBook.items.push({id:2,session:snapshot});
 const {ticket}=h.edit('Edited');
 islands[0].islands.length=0;
 assert.equal(ticket.restore(),'undone');
 const saved=h.tab.configurationBook.items[1].session;
 assert.deepEqual(saved.roughing2dDraft.dxfPocketIslands,[{id:4,islands:[7]}]);
 assert.deepEqual(saved.entries[0].parameters,saved.document.draft.parameters);
 assert.equal(saved.entries[0].parameters.adaptive2dReserve,0.25);
 assert.equal(saved.entries[0].parameters.adaptive2dHelixDiameter,2);
 assert.equal(saved.entries[0].parameters.adaptive2dFinish,true);
 assert.equal(saved.entries[0].result,null);
 assert.equal(saved.projectAutosaveEnabled,false);
});

test('a later geometric origin review cannot be removed by undo even if the revision is unchanged',()=>{
 const h=fixture();
 h.project.setup={originGeometry:{point:[1,2,3]}};
 const {ticket}=h.edit('Rename');
 h.project.setup.originGeometry.stale=true;
 assert.equal(ticket.restore(),'undoChanged');
});
