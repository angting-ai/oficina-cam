// @ts-check
/** @typedef {{id:string,name:string,program:string,args:string[]}} Command */

export function commandBridge(host){
 const invoke=(name,args={})=>host.__TAURI__.core.invoke(name,args);
 return {
  /** @returns {Promise<Command|null>} */
  commandLoad:()=>invoke('command_load'),
  /** @returns {Promise<Command|null>} */
  commandSave:(id,profile)=>invoke('command_save',{id,profile})
 };
}

export function commandEditor({desktop,make,button,session,render}){
 const box=make('div','chat-models');
 box.hidden=true;
 const labels=new Map();
 function field(key,tag='input'){
  const row=make('label');
  const caption=make('span');
  const input=make(tag);
  input.autocomplete='off';
  input.spellcheck=false;
  labels.set(key,[caption,input]);
  row.append(caption,input);
  box.append(row);
  return input;
 }
 const name=field('name');
 const program=field('program');
 const args=field('arguments','textarea');
 args.rows=4;
 const warning=make('div','chat-detail');
 const status=make('div','chat-status');
 status.setAttribute('role','status');
 const save=button('chat-allow');
 const remove=button();
 const actions=make('div','chat-row');
 actions.append(save,remove);
 box.append(warning,status,actions);
 let owner;
 let words;
 let error='';
 let busy=false;
 function draw(){
  for(const input of [name,program,args,save,remove])input.disabled=busy;
  save.disabled=busy||!name.value.trim()||!program.value.trim();
  remove.hidden=!session.state.command;
  status.textContent=error?words[error]:'';
 }
 function close(){
  box.hidden=true;
  owner=null;
  error='';
  args.value=program.value=name.value='';
 }
 function open(){
  owner=session.state.active;
  const current=session.state.command;
  name.value=current?.name??'';
  program.value=current?.program??'';
  args.value=current?.args.join('\n')??'';
  box.hidden=false;
  draw();
  render();
  name.focus();
 }
 async function apply(deleting){
  if(busy||box.hidden)return;
  const id=session.state.command?.id??'';
  const profile=deleting?null:{
   id,name:name.value.trim(),program:program.value.trim(),args:args.value?args.value.split(/\r?\n/):[]
  };
  busy=true;
  error='';
  draw();
  const chat=owner;
  try{
   const saved=await desktop.commandSave(id,profile);
   const select=owner===chat;
   close();
   session.setCommand(saved,select);
  }catch(reason){
   const code=reason instanceof Error?reason.message:reason;
   error=code==='notFound'?'missingProgram':code==='invalidCommand'?'invalidCommand':'unavailable';
  }finally{
   busy=false;
   draw();
  }
 }
 name.oninput=program.oninput=draw;
 save.onclick=event=>event.isTrusted&&apply(false);
 remove.onclick=event=>event.isTrusted&&apply(true);
 return {box,open,close,active(chat){
  if(owner&&owner!==chat)close();
  return !box.hidden;
 },translate(next){
  words=next;
  for(const [key,[caption,input]] of labels){
   caption.textContent=words[key];
   input.setAttribute('aria-label',words[key]);
  }
  warning.textContent=words.programAccess+' '+words.argumentHint;
  save.textContent=words.save;
  remove.textContent=words.removeProgram;
  draw();
 }};
}
