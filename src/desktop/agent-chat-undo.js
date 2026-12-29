// @ts-check
import {chatMessages} from './agent-chat-messages.js';

const limit=8;

// captureProjectTabState already detaches editable parameters. Meshes and source
// files are immutable. Never retain paths, simulation buffers or recovery JSON.
function inputs(saved){
 const {document}=saved;
 return {
  ...saved,draftInspection:null,roughing2dDraft:structuredClone(saved.roughing2dDraft),workspace:saved.workspace?.panel==='simulation'?null:saved.workspace,
  entries:document.operations.map(op=>({...op,result:null})),
  plungeChoices:saved.plungeChoices?.copy(),result:null,sim:null,simTarget:0,simActive:false,
  simulationPanelOpen:false,simulationViewBefore:null,recalculationProgress:null,reachAnalysis:null,
  projectRecovery:null,projectDirty:true,projectAutosaveEnabled:false,labels:{}
 };
}

function configurations(book){
 if(!book)return book;
 const items=book.items.map(row=>row.session?{...row,session:inputs(row.session)}:{...row});
 return {...book,items};
}

function conflict(){
 throw Object.assign(Error('Refresh the project.'),{code:'REVISION_CONFLICT'});
}

// The panel owns opaque tickets. Only the bounded journal holds snapshots.
// Requests bind to a turn before yielding, including jobs published after turnEnd.
export function createChatUndo(ports,{activeProjectTab,captureProjectTabState,restoreProjectTabState}){
 const identities=new WeakMap();
 function identity(value){
  if(!value||typeof value!=='object')return value;
  if(!identities.has(value))identities.set(value,Symbol());
  return identities.get(value);
 }
 const pending=new Map();
 const history=new Map();
 function stamp(id){
  const tab=activeProjectTab();
  const state=ports.state(id);
  if(!state?.active||tab?.id!==id||!Number.isSafeInteger(state.revision))conflict();
  const {revision,originalModel,model,source,name}=state;
  // Never pin an old book (including its inactive simulation caches) through a guard.
  return {revision,name,origin:JSON.stringify(state.setup?.originGeometry),tab:identity(tab),book:identity(state.identity),
   original:identity(originalModel),model:identity(model),source:identity(source)};
 }
 function same(a,b){
  return Object.keys(a).every(key=>a[key]===b[key]);
 }
 function forget(key){
  history.delete(key);
  key.disposed=true;
 }
 function commit(key,action){
  if(!key||key.disposed)conflict();
  const before=stamp(key.id);
  const record=history.get(key);
  if(record&&!same(record.after,before))conflict();
  const saved=record??{
   snapshot:inputs(captureProjectTabState()),book:configurations(activeProjectTab().configurationBook),
   previous:[...history.keys()].find(k=>k.chatId===key.chatId&&same(history.get(k).after,before))
  };
  try{
   return action();
  }finally{
   const after=stamp(key.id);
   if(!same(before,after)){
    saved.after=after;
    history.set(key,saved);
    if(history.size>limit){
     const oldest=history.keys().next().value;
     forget(oldest);
     oldest.notify('undoExpired');
    }
    if(key.finished)key.notify('undo');
   }
  }
 }
 function restore(key){
  const record=history.get(key);
  if(!record)return 'undoExpired';
  if(!key.finished||pending.has(key.chatId))return 'undoBusy';
  if(ports.activeProjectId()!==key.id)return 'undoTab';
  try{
   const current=stamp(key.id);
   if(!same(record.after,current))return 'undoChanged';
   if(ports.busy()||!Number.isSafeInteger(current.revision+1))return 'undoBusy';
   const tab=activeProjectTab();
   const rollback=captureProjectTabState();
   const book=tab.configurationBook;
   const {projectFileHandle,filename,projectRecovery}=rollback;
   const words=chatMessages[ports.getLanguage?.()]??chatMessages.en;
   const restored={...record.snapshot,projectRevision:current.revision+1,projectFileHandle,filename,projectRecovery,
    projectSaveMessage:words.undone};
   try{
    tab.configurationBook=record.book;
    restoreProjectTabState(restored);
    tab.snapshot=restored;
   }catch{
    tab.configurationBook=book;
    restoreProjectTabState({...rollback,projectAutosaveEnabled:false});
    return 'undoFailed';
   }
   forget(key);
   const previous=history.get(record.previous);
   if(previous)previous.after=stamp(key.id);
   return 'undone';
  }catch{
   return 'undoChanged';
  }
 }
 function begin(chatId,id,notify){
  const key={chatId,id,notify,token:Symbol(),finished:false,disposed:false};
  pending.set(chatId,key);
  return {
   stop(){
    key.stopped=true;
    key.cancel?.();
   },
   finish(){
    if(pending.get(chatId)===key)pending.delete(chatId);
    key.finished=true;
    if(history.has(key))notify('undo');
   },
   restore:()=>restore(key),
   dispose(){
    if(pending.get(chatId)===key)pending.delete(chatId);
    forget(key);
   }
  };
 }
 function forRequest(context){
  if(!context.chatId)return ports;
  const key=pending.get(context.chatId);
  const wrap=fn=>(...args)=>commit(key,()=>fn(...args));
  return {
   ...ports,
   commitSetup:wrap(ports.commitSetup),
   commitSelection:wrap(ports.commitSelection),
   commitOperations:wrap(ports.commitOperations),
   importModel:wrap(ports.importModel),
   publishDraft:value=>value.newProject?ports.publishDraft(value):commit(key,()=>ports.publishDraft(value)),
   calculate(id,control){
    // Stop can race the native acknowledgement or the end of the prompt.
    if(!key||key.disposed||key.stopped)conflict();
    const job=ports.calculate(id,{
     ...control,...(context.external?{}:{chat:true}),publish:(impact,apply)=>control.publish(impact,wrap(apply))
    });
    key.cancel=control.cancel;
    const clear=()=>{
     if(key.cancel===control.cancel)delete key.cancel;
    };
    job.completion.then(clear,clear);
    return job;
   }
  };
 }
 return {forRequest,local:activeProjectTab?{begin,token:id=>pending.get(id)?.token}:undefined};
}
