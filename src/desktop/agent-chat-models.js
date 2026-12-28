// @ts-check
import {commandBridge} from './agent-chat-command.js';
/** @typedef {{preset:string,address:string,format:string,auth?:boolean}} Service */
/** @typedef {{id:string,service:Service,model:string,local:boolean}} Model */

// Only the desktop entry point installs this bridge. Keys never enter the settings adapter.
export function modelBridge(host){
 const invoke=(name,args={})=>host.__TAURI__.core.invoke(name,args);
 return {
  ...commandBridge(host),
  /** @returns {Promise<Model[]>} */
  modelList:()=>invoke('model_list'),
  /** @returns {Promise<Model[]>} */
  modelSave:(id,service,model)=>invoke('model_save',{id,service,model}),
  /** @returns {Promise<Model[]>} */
  modelRemove:id=>invoke('model_remove',{id}),
  /** @returns {Promise<string[]>} */
  modelNames:service=>invoke('model_names',{service}),
  /** @returns {Promise<boolean>} */
  hasKey:service=>invoke('model_key',{service,action:'has'}),
  saveKey:(service,key)=>invoke('model_key',{service,action:'save',key}),
  deleteKey:service=>invoke('model_key',{service,action:'delete'})
 };
}

const brands={ollama:'Ollama',studio:'LM Studio',openai:'OpenAI',anthropic:'Anthropic',router:'OpenRouter',gemini:'Google Gemini',deepseek:'DeepSeek'};

export function modelTitle(profile){
 const {model,service}=profile;
 const title=brands[service.preset]??new URL(service.address).host;
 return title+' · '+model;
}

function failure(error,fallback){
 const code=error instanceof Error?error.message:error;
 return ['invalidModel','invalidAddress','vaultUnavailable','wrongKey','busy'].includes(code)?code:fallback;
}

export function modelEditor({desktop,make,button,session,render}){
 const box=make('div','chat-models');
 box.hidden=true;
 const service=make('select');
 const address=make('input');
 const format=make('select');
 const key=make('input');
 const forget=button();
 const model=make('input');
 const names=make('datalist');
 const save=button('chat-allow');
 const remove=button();
 const hint=make('div','chat-detail');
 hint.setAttribute('role','status');
 const labels=new Map();
 function field(control,name){
  const row=make('label');
  const caption=make('span');
  labels.set(name,[caption,control]);
  row.append(caption,control);
  box.append(row);
  return row;
 }
 field(service,'service');
 const addressRow=field(address,'address');
 const formatRow=field(format,'format');
 const keyRow=field(key,'key');
 key.type='password';
 key.autocomplete='new-password';
 key.spellcheck=false;
 key.maxLength=2048;
 address.autocomplete=model.autocomplete='off';
 address.spellcheck=model.spellcheck=false;
 keyRow.append(forget);
 field(model,'model');
 names.id='chat-model-options';
 model.setAttribute('list',names.id);
 const actions=make('div','chat-row');
 actions.append(save,remove);
 box.append(names,hint,actions);
 let owner;
 let editing;
 let words;
 let message='';
 let version=0;
 let saved=false;
 let protectedLocal=false;
 let busy=false;
 function option(value,label){
  const item=make('option');
  item.value=value;
  item.textContent=label;
  return item;
 }
 function draw(){
  if(!words)return;
  const other=service.value==='other';
  addressRow.hidden=formatRow.hidden=!other;
  keyRow.hidden=!protectedLocal&&['ollama','studio'].includes(service.value);
  forget.hidden=!saved;
  key.placeholder=saved?words.keySaved:'';
  remove.hidden=!editing;
  hint.textContent=message?words[message]:'';
  save.textContent=key.value&&!model.value.trim()?words.listNames:words.save;
  for(const control of [service,address,format,key,model,save,remove,forget])control.disabled=busy;
  save.disabled=busy||other&&!address.value.trim()||!key.value&&!model.value.trim();
 }
 function translate(next){
  words=next;
  const preset=service.value;
  const current=format.value;
  const choices=Object.entries(brands).map(([id,label])=>option(id,label));
  service.replaceChildren(...choices,option('other',words.other));
  format.replaceChildren(option('chat',words.classic),option('responses',words.modern),option('messages','Anthropic'));
  service.value=preset||'ollama';
  format.value=current||'chat';
  for(const [name,[caption,control]] of labels){
   caption.textContent=words[name];
   control.setAttribute('aria-label',words[name]);
  }
  forget.textContent=words.forget;
  remove.textContent=words.remove;
  draw();
 }
 function settings(){
  const preset=service.value;
  const auth=saved||protectedLocal&&['ollama','studio'].includes(preset);
  return {preset,address:preset==='other'?address.value.trim():'',format:format.value,auth};
 }
 function invalidate(){
  version++;
  key.value='';
  saved=false;
  message='';
  names.replaceChildren();
  draw();
 }
 async function lookup(){
  invalidate();
  const ticket=version;
  const target=settings();
  if(target.preset==='other'&&!target.address)return;
  try{
   if(!keyRow.hidden){
    const has=await desktop.hasKey(target);
    if(ticket!==version)return;
    saved=has;
    target.auth=has;
    draw();
    if(!has&&target.preset!=='other')return;
   }
   const values=await desktop.modelNames(target);
   if(ticket!==version)return;
   names.replaceChildren(...values.map(name=>option(name,name)));
   message=values.length?'':'typeName';
  }catch(error){
   if(ticket!==version)return;
   message=failure(error,'typeName');
   if(message==='wrongKey'&&keyRow.hidden){
    protectedLocal=true;
    try{
     const has=await desktop.hasKey(target);
     if(ticket!==version)return;
     saved=has;
     if(has)return lookup();
    }catch{
     if(ticket!==version)return;
     message='vaultUnavailable';
    }
   }
  }
  draw();
 }
 function close(){
  box.hidden=true;
  owner=null;
  busy=false;
  invalidate();
 }
 function open(profile){
  owner=session.state.active;
  editing=profile?.id??'';
  protectedLocal=!!profile?.service.auth;
  box.hidden=false;
  service.value=profile?.service.preset??'ollama';
  address.value=service.value==='other'?profile.service.address:'';
  format.value=profile?.service.format??'chat';
  model.value=profile?.model??'';
  render();
  service.focus();
  return lookup();
 }
 async function apply(action){
  if(busy||box.hidden)return;
  const ticket=++version;
  const target=settings();
  const name=model.value.trim();
  const id=editing;
  const secret=key.value;
  key.value='';
  busy=true;
  message='';
  draw();
  try{
   if(action==='forget'){
    await desktop.deleteKey(target);
    if(ticket===version){
     busy=false;
     invalidate();
    }
    return;
   }
   if(action==='save'&&secret){
    await desktop.saveKey(target,secret);
    if(ticket!==version)return;
    saved=true;
    target.auth=true;
    if(!name){
     busy=false;
     await lookup();
     return;
    }
   }
   const profiles=action==='remove'?await desktop.modelRemove(id):await desktop.modelSave(id,target,name);
   const selected=ticket===version&&action==='save'?profiles.at(-1)?.id:'';
   if(ticket===version)close();
   session.setModels(profiles,selected);
  }catch(error){
   if(ticket===version)message=failure(error,'unavailable');
  }finally{
   if(ticket===version){
    busy=false;
    draw();
   }
  }
 }
 service.onchange=()=>{
  address.value=model.value='';
  format.value='chat';
  editing='';
  protectedLocal=false;
  return lookup();
 };
 address.oninput=invalidate;
 address.onchange=format.onchange=lookup;
 model.oninput=key.oninput=draw;
 forget.onclick=()=>apply('forget');
 save.onclick=()=>apply('save');
 remove.onclick=()=>apply('remove');
 return {box,open,translate,close,active(chat){
  if(owner&&owner!==chat)close();
  return !box.hidden;
 }};
}
