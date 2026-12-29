// @ts-check
import test from 'node:test';
import {createDesktopBridge} from '../../../src/desktop/desktop.js';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {modelBridge} from '../../../src/desktop/agent-chat-models.js';
import {approvalValues} from '../../../src/desktop/agent-chat-values.js';
import {chatMessages} from '../../../src/desktop/agent-chat-messages.js';
import {assistants,createChatSession} from '../../../src/desktop/agent-chat-session.js';
import {formatReply,composeKey,installAgentChat} from '../../../src/desktop/agent-chat.js';

function fixture(){
 const calls=[];
 let sequence=0;
 let emit;
 let time=1000;
 const projects=['Base','Flange','Rotor'].map((name,i)=>({projectId:'tab-'+i,name,revision:3,active:i===0,path:'C:\\secret'}));
 const bridge={
  async agentList(){
   calls.push('list');
   return Object.keys(assistants).map(id=>({id,state:id==='claude'?'ready':'notFound',isolation:'unverified'}));
  },
  async onAgentChat(callback){
   calls.push('listen');
   emit=callback;
   return ()=>calls.push('unsubscribe');
  },
  async agentOpen(agent){
   calls.push(['open',agent]);
   return 'id'+calls.length;
  },
  async agentSetMode(...args){calls.push(['mode',...args]);},
  async agentSend(...args){calls.push(['send',...args]);},
  async agentStop(id){calls.push(['stop',id]);},
  async agentApprove(...args){
   calls.push(['approve',...args]);
   return true;
  },
  async agentClose(id){calls.push(['close',id]);},
  getMCPHandlers:()=>({async call(name,args){
   calls.push(name);
   const project=projects.find(p=>p.projectId===args.projectId);
   const operations=[{id:7,name:'Finish',selected:true,path:'/private'},{id:8,selected:false}];
   return {structuredContent:name==='list_projects'?{projects}:{...project,operations}};
  }})
 };
 const session=createChatSession(bridge,()=>{},()=>time);
 const active=()=>session.state.active;
 const event=(type,params={})=>emit({chatId:active().id,sequence:++sequence,type,...params});
 const send=text=>{
  active().draft=text;
  return session.send();
 };
 const tab=i=>{
  projects.forEach((p,index)=>{p.active=i===index;});
  return session.refresh();
 };
 return {bridge,session,active,calls,projects,event,send,tab,advance:ms=>{
  time+=ms;
  session.tick();
 }};
}

test('lazy discovery, ready first, mode before prompt, fresh project selection, stop only one turn',async()=>{
 const {session,active,projects,calls,event,send}=fixture();
 assert.deepEqual(calls,[]);
 await session.open();
 assert.equal(session.state.agents.length,10);
 assert.ok(session.state.agents.some(a=>a.id==='gemini'));
 assert.equal(active().agent,'claude');
 assert.equal(active().mode,'read');
 session.select('codex');
 assert.equal(session.canSend(),false);
 session.select('claude');
 await session.mode('edits');
 assert.equal(active().mode,'read');
 await session.mode('ask');
 assert.deepEqual(calls,['listen','list','list_projects','get_project']);
 projects[0].revision++;
 await send('Check');
 const id=active().id;
 const prompt=JSON.stringify({projectId:'tab-0',name:'Base',revision:4,selection:[7]})+'\n\nCheck';
 assert.deepEqual(calls.slice(4),[['open','claude'],['mode',id,'ask'],'list_projects','get_project',['send',id,prompt]]);
 event('text',{text:'Hi'});
 await session.stop();
 assert.deepEqual(calls.at(-1),['stop',id]);
 assert.equal(session.canSend(),false);
 event('turnEnd');
 projects[0].name='C:\\private\\part';
 await send('Again');
 assert.equal(active().id,id);
 assert.equal(calls.at(-1)[0],'send');
 assert.doesNotMatch(calls.at(-1)[2],/private|secret/);
 event('turnEnd');
 session.reset();
 assert.deepEqual(calls.at(-1),['close',id]);
 assert.equal(active().mode,'read');
 assert.deepEqual(active().entries,[]);
});

test('allow, deny, expired and revoked cards are bound to the chat, turn and mode',async()=>{
 const {session,active,event,send,calls,advance}=fixture();
 await session.open();
 await session.mode('ask');
 await send('Test');
 const id=active().id;
 function card(approvalId){
  event('approval',{approvalId,expiresAt:3000,tool:'remove_operation'});
  return active().entries.at(-1);
 }
 const yes=card('yes');
 assert.equal(yes.seconds,2);
 await Promise.all([session.answer(yes,true),session.answer(yes,true)]);
 assert.equal(yes.status,'allowed');
 const no=card('no');
 await session.answer(no,false);
 assert.equal(no.status,'denied');
 const stale=card('old');
 await session.mode('read');
 await session.answer(stale,true);
 assert.equal(stale.status,'expired');
 await session.mode('ask');
 const expired=card('timeout');
 advance(2000);
 await session.answer(expired,true);
 assert.equal(expired.status,'expired');
 event('approval',{approvalId:'unknown',expiresAt:5000,tool:'run_command'});
 assert.equal(active().approvals.size,0);
 event('approval',{approvalId:'pending',expiresAt:5000,tool:'update_setup'});
 event('turnEnd');
 await session.answer(active().entries.at(-1),true);
 assert.deepEqual(calls.filter(c=>c[0]==='approve'),[['approve',id,'yes',true],['approve',id,'no',false]]);
});

test('rejects stale events, preserves partial replies on failure and can restart',async()=>{
 const {session,active,event,send,bridge}=fixture();
 await session.open();
 await send('Question');
 const chatId=active().id;
 event('text',{text:'One'});
 event('text',{sequence:1,text:'duplicate'});
 event('text',{text:' two'});
 event('error',{code:'agentExited'});
 assert.equal(active().entries.at(-1).text,'One two');
 assert.equal(active().error,'agentExited');
 assert.equal(session.canSend(),false);
 session.reset();
 await send('Next');
 event('error',{chatId,code:'closed'});
 event('text',{chatId,text:'old'});
 assert.equal(active().entries.length,1);
 assert.equal(active().failed,false);
 event('turnEnd');
 session.reset();
 bridge.agentOpen=async()=>{throw Error('C:\\secret');};
 await send('Retry');
 assert.equal(active().error,'unavailable');
 assert.equal(active().draft,'Retry');
 bridge.agentOpen=async()=>'new';
 await send('Retry');
 assert.equal(active().id,'new');
});

test('tab memory, no silent eviction at two chats, close removed tabs and stop background turns',async()=>{
 const {session,active,send,event,calls,tab,projects}=fixture();
 await session.open();
 await send('A');
 const first=active();
 await tab(1);
 assert.deepEqual(calls.at(-1),['stop',first.id]);
 event('turnEnd',{chatId:first.id});
 await send('B');
 event('turnEnd');
 const second=active().id;
 await tab(2);
 assert.match(session.state.limit,/Base.*Flange/);
 assert.equal(session.canSend(),false);
 await tab(0);
 assert.equal(active(),first);
 assert.equal(active().entries[0].text,'A');
 projects.splice(1,1);
 await session.refresh();
 assert.deepEqual(calls.at(-1),['close',second]);
 await tab(1);
 assert.equal(session.canSend(),true);
});

test('discard a late launch and never send after reset or stop during setup',async()=>{
 for(const action of ['reset','stop']){
  const {session,bridge,calls,send}=fixture();
  await session.open();
  const opening=Promise.withResolvers();
  const started=Promise.withResolvers();
  bridge.agentOpen=()=>{
   started.resolve();
   return opening.promise;
  };
  const pending=send('stale');
  await started.promise;
  await session[action]();
  opening.resolve('late');
  await pending;
  assert.ok(!calls.some(call=>call[0]==='send'));
  if(action==='reset')assert.deepEqual(calls.at(-1),['close','late']);
 }
});

test('failed mode change cannot fall through to send and a missing helper disables retry',async()=>{
 const {bridge,session,calls,active,send}=fixture();
 await session.open();
 await session.mode('ask');
 bridge.agentSetMode=async()=>{throw Error('closed');};
 await send('Question');
 assert.equal(active().failed,true);
 assert.equal(active().draft,'Question');
 assert.equal(calls.at(-1)[0],'close');
 session.reset();
 bridge.agentOpen=async()=>{throw Error('adapterMissing');};
 await send('Try again');
 assert.equal(session.state.agents.find(report=>report.id==='claude').state,'adapterMissing');
 assert.equal(session.canSend(),false);
 assert.ok(!calls.some(call=>call[0]==='send'));
});

test('a project switch during launch cannot send a draft to another project',async()=>{
 const {bridge,session,calls,send,tab,active}=fixture();
 await session.open();
 const original=active();
 bridge.agentOpen=async()=>{
  await tab(1);
  return 'not-sent';
 };
 await send('Private question');
 assert.equal(original.draft,'Private question');
 assert.equal(active().draft,'');
 assert.ok(!calls.some(c=>c[0]==='send'));
});

test('each host failure is translated, never displayed as raw diagnostics',async()=>{
 const codes=new Set();
 for(const path of ['agent_chat.rs','agent_chat/agents.rs','agent_chat/protocol.rs','mcp/panel.rs']){
  const file=new URL('../../../src-tauri/src/'+path,import.meta.url);
  const source=readFileSync(file,'utf8').split('#[cfg(test)]')[0];
  for(const match of source.matchAll(/(?:Err\(|ok_or\(|map_err\(\|_\| |\{ )"([a-z]+[A-Za-z]*)"/g)){
   if(match[1]!=='disconnected'&&!['verified','unverified'].includes(match[1]))codes.add(match[1]);
  }
 }
 assert.ok(codes.has('loginRequired')&&codes.has('invalidPrompt')&&codes.has('outputLimit'));
 const {session,event,send,active}=fixture();
 await session.open();
 for(const code of codes){
  await send('Question');
  event('error',{code});
  assert.equal(active().error,code);
  for(const labels of Object.values(chatMessages))assert.ok(labels[code]&&labels[code]!==code);
  session.reset();
 }
});

test('all native tools have plain descriptions and every language has all messages',()=>{
 const source=readFileSync(new URL('../../../src-tauri/src/mcp/panel.rs',import.meta.url),'utf8');
 const body=source.split('fn changes(')[1].split('\n}')[0];
 const tools=[...body.matchAll(/"([^"]+)"/g)].map(match=>match[1]).sort();
 assert.ok(tools.includes('commit_draft'));
 assert.deepEqual(Object.keys(chatMessages).sort(),'pt en es de fr it pl tr ru zh-TW'.split(' ').sort());
 for(const labels of Object.values(chatMessages)){
  assert.deepEqual(Object.keys(labels).sort(),Object.keys(chatMessages.en).sort());
  assert.deepEqual(Object.keys(labels.tools).sort(),tools);
  for(const text of [...Object.values(labels.tools),...Object.values(labels).filter(v=>typeof v==='string')]){
   assert.ok(text.trim());
   assert.doesNotMatch(text,/\b(?:MCP|ACP)\b|\w_\w/);
  }
 }
});

test('Enter sends once, without taking Shift+Enter or IME input',()=>{
 let count=0;
 const press=extra=>composeKey({key:'Enter',preventDefault(){},...extra},()=>count++);
 press({shiftKey:true});
 press({isComposing:true});
 press({keyCode:229});
 press({repeat:true});
 assert.equal(count,0);
 press({});
 assert.equal(count,1);
});

function fakeDocument(){
 const elements=[];
 const doc={
  createElement(tag){
   const node={
    tag,ownerDocument:doc,children:[],textContent:'',dataset:{},value:'',
    set innerHTML(value){assert.fail('HTML sink');},
    setAttribute(key,value){this[key]=value;},
    append(...items){this.children.push(...items);},
    after(item){this.next=item;},
    replaceChildren(...items){this.children=items;},
    focus(){doc.activeElement=this;},
    contains(){return false;},
    remove(){}
   };
   elements.push(node);
   return node;
  },
  querySelector:()=>doc.main,
  getElementById:id=>id==='desktop-update'?doc.anchor:null,
  elements
 };
 doc.head=doc.createElement('head');
 doc.main=doc.createElement('main');
 doc.anchor=doc.createElement('button');
 return doc;
}

test('untrusted reply formatting creates only inert text and formatting nodes',()=>{
 const doc=fakeDocument();
 const target=doc.createElement('div');
 const start=doc.elements.length;
 formatReply(target,'**Hi**\n- <img src=x onerror=alert(1)>\n- [click](javascript:alert(2))\n~~~\n'+'`code`');
 const nodes=doc.elements.slice(start);
 assert.ok(nodes.every(n=>['strong','p','span','ul','li','code'].includes(n.tag)));
 assert.ok(nodes.some(n=>n.tag==='strong'&&n.textContent==='Hi'));
 assert.ok(nodes.some(n=>n.tag==='code'&&n.textContent==='code'));
 assert.ok(nodes.some(n=>n.textContent.includes('<img')));
});

test('mount is inert, close restores focus and reopening preserves the live conversation',async()=>{
 const doc=fakeDocument();
 const {bridge,calls}=fixture();
 const view=installAgentChat(bridge,{doc,language:()=>'en',subscribe:()=>()=>{}});
 assert.deepEqual(calls,[]);
 await view.show();
 const input=doc.elements.find(n=>n.tag==='textarea');
 assert.equal(doc.activeElement,input);
 input.value='Hello';
 input.oninput();
 const send=doc.elements.find(n=>n.className==='chat-send');
 await send.onclick();
 assert.equal(send.textContent,'Stop');
 view.hide();
 assert.equal(doc.activeElement,doc.anchor.next);
 await view.show();
 assert.equal(send.textContent,'Stop');
 assert.equal(calls.filter(c=>c==='list').length,1);
 assert.ok(!calls.some(c=>c[0]==='close'));
 view.destroy();
});

test('model settings are lazy, secrets are write-only and the picker keeps both kinds of chats',async()=>{
 const doc=fakeDocument();
 const {bridge}=fixture();
 const calls=[];
 const local={id:'model-a',service:{preset:'ollama',address:'http://localhost:11434/v1',format:'chat'},model:'First',local:true};
 const remote={id:'model-b',service:{preset:'openai',address:'https://api.openai.com/v1',format:'responses'},model:'Next',local:false};
 const pending=Promise.withResolvers();
 let stored=false;
 const methods=modelBridge({__TAURI__:{core:{async invoke(name,args){
  calls.push([name,args]);
  if(name==='command_load')return null;
  if(name==='model_list')return [local];
  if(name==='model_names')return args.service.preset==='ollama'?pending.promise:['Next'];
  if(name==='model_save')return [local,remote];
  if(name==='model_remove')return [local];
  if(name==='model_key'){
   if(args.action==='save')stored=true;
   if(args.action==='delete')stored=false;
   return stored;
  }
  assert.fail(name);
 }}}});
 assert.equal(Object.hasOwn(methods,'getKey'),false);
 Object.assign(bridge,methods);
 const view=installAgentChat(bridge,{doc,language:()=>'en',subscribe:()=>()=>{}});
 assert.deepEqual(calls,[]);
 await view.show();
 const byLabel=label=>doc.elements.find(node=>node['aria-label']===label);
 const button=label=>doc.elements.find(node=>node.tag==='button'&&node.textContent===label);
 const picker=byLabel('Assistant');
 const privacy=doc.elements.find(node=>node.id==='chat-privacy');
 const choose=value=>{
  picker.value=value;
  return picker.onchange();
 };
 assert.deepEqual(calls,[['model_list',{}],['command_load',{}]]);
 assert.equal(picker.children.at(-1).value,'configure');
 assert.ok(picker.children.some(node=>node.value==='claude'));
 await choose(local.id);
 assert.equal(privacy.textContent,chatMessages.en.local);
 const outdated=choose('configure');
 const service=byLabel('Service');
 const key=byLabel('Service key');
 const model=byLabel('Model');
 const names=doc.elements.find(node=>node.tag==='datalist');
 assert.equal(key.type,'password');
 service.value='openai';
 await service.onchange();
 key.value='only-once';
 key.oninput();
 const save=button(chatMessages.en.listNames).onclick();
 assert.equal(key.value,'');
 await save;
 pending.resolve(['Old']);
 await outdated;
 assert.deepEqual(names.children.map(node=>node.value),['Next']);
 model.value='Next';
 model.oninput();
 await button('Save').onclick();
 assert.equal(picker.value,remote.id);
 assert.equal(privacy.textContent,chatMessages.en.online);
 assert.equal(calls.filter(([,args])=>JSON.stringify(args).includes('only-once')).length,1);
 assert.ok(calls.some(([name,args])=>name==='model_save'&&args.model==='Next'&&!args.key));
 await choose('configure');
 assert.equal(key.value,'');
 assert.equal(key.placeholder,chatMessages.en.keySaved);
 await button('Delete key').onclick();
 assert.equal(stored,false);
 await button('Remove model').onclick();
 assert.ok(!picker.children.some(node=>node.value===remote.id));
 await choose('configure');
 service.value='other';
 await service.onchange();
 const address=byLabel('Address');
 key.value='never-send';
 address.value='https://new.example/v1';
 address.oninput();
 assert.equal(key.value,'');
 key.value='discard';
 view.hide();
 assert.equal(key.value,'');
 view.destroy();
});

test('approval values are inert, localized and match the operation in the current revision',async()=>{
 const doc=fakeDocument();
 const {bridge}=fixture();
 let emit;
 bridge.onAgentChat=async callback=>{
  emit=callback;
  return ()=>{};
 };
 const view=installAgentChat(bridge,{doc,language:()=>'en',subscribe:()=>()=>{}});
 await view.show();
 const access=doc.elements.find(node=>node['aria-label']==='Permission');
 access.value='ask';
 await access.onchange();
 const input=doc.elements.find(node=>node.tag==='textarea');
 input.value='Change feed';
 input.oninput();
 let id;
 bridge.agentOpen=async()=>id='fake';
 await doc.elements.find(node=>node.className==='chat-send').onclick();
 const fields=[
  ['operationId',7],['parameters.feed',250],['parameters.diameter',6],['parameters.rpm',12000],
  ['newField','<b>literal</b>'],['operationIds',9,true],['expectedRevision',3]
 ].map(([path,value,list=false])=>({path,value,list}));
 const summary={fields,omitted:true};
 emit({type:'approval',chatId:id,sequence:1,approvalId:'x',expiresAt:Date.now()+10000,tool:'update_operation',summary});
 const values=doc.elements.find(node=>node.className==='chat-values');
 try{
  assert.match(values.textContent,/Operation  #7 · Finish/);
  assert.match(values.textContent,/Feed  250 mm\/min/);
  assert.match(values.textContent,/Diameter  6 mm/);
  assert.match(values.textContent,/12000 rpm/);
  assert.match(values.textContent,/newField  <b>literal<\/b>/);
  assert.match(values.textContent,/9 items/);
  assert.ok(values.textContent.includes(chatMessages.en.omitted));
  assert.equal(values.children.length,0);
  for(const [lang,words] of Object.entries(chatMessages)){
   const lines=approvalValues({summary},words,lang);
   assert.ok(lines.some(line=>line.includes('250')));
   assert.equal(lines.at(-1),'… '+words.omitted);
  }
 }finally{
  view.destroy();
 }
});

test('model list failure permits typing and vault failure clears the input without saving a profile',async()=>{
 const doc=fakeDocument();
 const {bridge}=fixture();
 const saved=[];
 Object.assign(bridge,{
  modelList:async()=>[],
  modelNames:async()=>{throw Error('private response');},
  hasKey:async()=>false,
  saveKey:async()=>{throw Error('vaultUnavailable');},
  modelSave:async(id,service,model)=>{
   saved.push({id,service,model});
   return [{id:'model-local',service,model,local:true}];
  }
 });
 const view=installAgentChat(bridge,{doc,language:()=>'en',subscribe:()=>()=>{}});
 await view.show();
 const byLabel=label=>doc.elements.find(node=>node['aria-label']===label);
 const button=label=>doc.elements.find(node=>node.tag==='button'&&node.textContent===label);
 const picker=byLabel('Assistant');
 picker.value='configure';
 await picker.onchange();
 const hint=doc.elements.find(node=>node.textContent===chatMessages.en.typeName);
 assert.ok(hint);
 const model=byLabel('Model');
 model.value='Typed';
 model.oninput();
 await button('Save').onclick();
 assert.equal(saved[0].model,'Typed');
 picker.value='configure';
 await picker.onchange();
 const service=byLabel('Service');
 service.value='anthropic';
 await service.onchange();
 const key=byLabel('Service key');
 key.value='erase-now';
 model.value='Typed';
 key.oninput();
 await button('Save').onclick();
 assert.equal(hint.textContent,chatMessages.en.vaultUnavailable);
 assert.equal(saved.length,1);
 assert.equal(key.value,'');
 assert.ok(!doc.elements.some(node=>node.textContent.includes('private response')));
 view.destroy();
});

test('custom assistant is a single unverified picker entry with literal arguments, launched only on send',async()=>{
 const doc=fakeDocument();
 const {bridge,calls}=fixture();
 let saved;
 bridge.commandLoad=async()=>null;
 bridge.commandSave=async(id,value)=>{
  saved=value&&{...value,id:'custom-1'};
  return saved;
 };
 const view=installAgentChat(bridge,{doc,language:()=>'en',subscribe:()=>()=>{}});
 await view.show();
 const byLabel=label=>doc.elements.find(node=>node['aria-label']===label);
 const picker=byLabel('Assistant');
 picker.value='command';
 picker.onchange();
 byLabel('Name').value='Shop';
 byLabel('Program').value='C:/Program Files/Shop/Assistant.exe';
 const args=byLabel('Arguments');
 args.value='--title\nA B\n"literal"\n$HOME';
 byLabel('Name').oninput();
 const save=doc.elements.filter(node=>node.tag==='button'&&node.textContent==='Save').at(-1);
 await save.onclick({isTrusted:false});
 assert.equal(saved,undefined);
 await save.onclick({isTrusted:true});
 assert.deepEqual(saved.args,['--title','A B','"literal"','$HOME']);
 assert.equal(saved.program,'C:/Program Files/Shop/Assistant.exe');
 assert.equal(picker.children.filter(item=>item.value===saved.id).length,1);
 assert.equal(picker.value,saved.id);
 assert.ok(doc.elements.some(item=>item.textContent.includes(chatMessages.en.warning+' '+chatMessages.en.programAccess)));
 assert.ok(!calls.some(call=>call[0]==='open'));
 const input=doc.elements.find(node=>node.tag==='textarea');
 input.value='Hello';
 input.oninput();
 await doc.elements.find(node=>node.className==='chat-send').onclick();
 assert.deepEqual(calls.find(call=>call[0]==='open'),['open',saved.id]);
 view.destroy();
});

test('undo appears once at turn end and only a local click can restore the message',async()=>{
 const doc=fakeDocument();
 const {bridge}=fixture();
 const handlers=bridge.getMCPHandlers();
 let emit;
 let restores=0;
 handlers.undo={begin:(chatId,projectId,notify)=>({
  finish:()=>notify('undo'),
  dispose:()=>{},
  restore(){
   restores++;
   return 'undone';
  }
 })};
 bridge.getMCPHandlers=()=>handlers;
 bridge.onAgentChat=async callback=>{
  emit=callback;
  return ()=>{};
 };
 bridge.agentOpen=async()=> 'panel';
 const view=installAgentChat(bridge,{doc,language:()=>'en',subscribe:()=>()=>{}});
 await view.show();
 const access=doc.elements.find(n=>n['aria-label']==='Permission');
 assert.equal(access.children[2].textContent,chatMessages.en.edits);
 access.value='edits';
 await access.onchange();
 const input=doc.elements.find(n=>n.tag==='textarea');
 input.value='Edit';
 input.oninput();
 await doc.elements.find(n=>n.className==='chat-send').onclick();
 const buttons=()=>doc.elements.filter(n=>n.textContent===chatMessages.en.undo&&!n.hidden);
 assert.equal(buttons().length,0);
 emit({type:'turnEnd',chatId:'panel',sequence:1});
 assert.equal(buttons().length,1);
 buttons()[0].onclick({isTrusted:false,detail:1});
 assert.equal(restores,0);
 buttons()[0].onclick({isTrusted:true,detail:1});
 assert.equal(restores,1);
 assert.equal(buttons().length,0);
 view.destroy();
});

test('approval cards name the catalog fields and preserve machining units in all nine languages',()=>{
 const catalog=JSON.parse(readFileSync(new URL('../../../src/desktop/mcp-tools.json',import.meta.url),'utf8'));
 const paths=new Set();
 function collect(schema,path=''){
  for(const [key,value] of Object.entries(schema.properties??{})){
   if(key==='dataBase64')continue;
   const next=path?path+'.'+key:key;
   paths.add(next);
   collect(value,next);
  }
  if(schema.items)collect(schema.items,path+'[1]');
  for(const variant of schema.anyOf??schema.oneOf??[])collect(variant,path);
 }
 for(const tool of catalog.tools){
  if(!tool.annotations.readOnlyHint&&chatMessages.en.tools[tool.name])collect(tool.inputSchema);
 }
 const extra=['adaptive2dStrategy','adaptive2dMotion','adaptive2dCircular','adaptive2dHelixDiameter','adaptive2dFinish',
  'adaptive2dReserve','optimizeAdaptiveLinks','dxfPocketIslands','dxfProfileIds'];
 for(const key of extra)paths.add('parameters.'+key);
 paths.add('setup.originGeometry.point[1]');
 const fields=[...paths].map(path=>({path,value:2}));
 for(const [lang,words] of Object.entries(chatMessages)){
  const rows=approvalValues({summary:{fields}},words,lang);
  for(const [i,{path}] of fields.entries()){
   const label=rows[i].split('  ')[0].split(' › ').at(-1);
   assert.ok(label&&!label.includes('undefined'),lang+' '+path);
   assert.notEqual(label,path.split('.').at(-1),lang+' '+path);
  }
  const row=path=>rows[fields.findIndex(field=>field.path===path)];
  for(const path of ['parameters.adaptive2dReserve','parameters.adaptive2dHelixDiameter','setup.originGeometry.point[1]',
   'fixtures[1].width','fixtures[1].depth','fixtures[1].clearance','operations[1].parameters.pitch']){
   assert.match(row(path),/  2 (mm|мм)$/,lang+' '+path);
  }
  assert.match(row('parameters.adaptiveRampAngle'),/  2 °$/);
  assert.match(row('setup.originZValue'),/G54 Z  2 mm$/);
  assert.match(row('setup.originPoint'),/  2$/);
  assert.notEqual(row('fixtures[1].depth').split(' › ').at(-1),row('parameters.depth').split(' › ').at(-1));
 }
});

test('New conversation discovers a newly installed Claude adapter without reconnecting or sending a draft',async()=>{
 const {bridge,session,active,calls}=fixture();
 let state='adapterMissing';
 bridge.agentList=async()=>[{id:'claude',state,isolation:'unverified'}];
 await session.open();
 active().draft='Check this sample';
 assert.equal(session.canSend(),false);
 state='ready';
 await session.reset();
 assert.equal(active().agent,'claude');
 assert.equal(active().draft,'Check this sample');
 assert.equal(session.canSend(),true);
 assert.equal(calls.some(c=>['open','send'].includes(c[0])),false);
 session.destroy();
});

test('discovery errors can be retried with a fresh conversation and a settings refresh can unblock chat',async()=>{
 const {bridge,session,active}=fixture();
 const list=bridge.agentList;
 bridge.agentList=async()=>{throw Error('busy');};
 await session.open();
 assert.equal(session.state.error,'busy');
 bridge.agentList=list;
 await session.reset();
 assert.equal(session.canSend(),true);
 session.select('codex');
 active().draft='A';
 const identity=active();
 assert.equal(session.needsScan(),true);
 session.updateAgents([{id:'codex',state:'ready',isolation:'verified'}]);
 assert.equal(session.needsScan(),false);
 assert.equal(session.canSend(),true);
 assert.equal(active(),identity);
 assert.equal(active().draft,'A');
 session.destroy();
});

test('chat and settings share only in-flight desktop discovery, including failed scans',async()=>{
 let count=0;
 const bridge=createDesktopBridge({__TAURI__:{core:{invoke:async command=>{
  assert.equal(command,'agent_list');
  if(++count===1)throw Error('busy');
  return [{id:'claude',state:count===2?'adapterMissing':'ready'}];
 }}}});
 const first=await Promise.allSettled([bridge.agentList(),bridge.agentList()]);
 assert.deepEqual(first.map(s=>s.status),['rejected','rejected']);
 assert.equal(count,1);
 const second=await Promise.all([bridge.agentList(),bridge.agentList()]);
 assert.equal(second[1][0].state,'adapterMissing');
 assert.equal(count,2);
 assert.equal((await bridge.agentList())[0].state,'ready');
});

test('returning from the terminal scans only a blocked chat and leaves the draft for the operator',async()=>{
 const doc=fakeDocument();
 doc.defaultView=new EventTarget();
 const {bridge,calls}=fixture();
 let installed=false;
 let scans=0;
 bridge.agentList=async()=>{
  scans++;
  return [{id:'claude',state:installed?'ready':'adapterMissing',isolation:'unverified'}];
 };
 const view=installAgentChat(bridge,{doc,language:()=>'en',subscribe:()=>()=>{}});
 await view.show();
 const input=doc.elements.find(n=>n.tag==='textarea');
 const send=doc.elements.find(n=>n.className==='chat-send');
 const focus=async()=>{
  doc.defaultView.dispatchEvent(new Event('focus'));
  await new Promise(resolve=>setImmediate(resolve));
 };
 input.value='Check the clamps';
 input.oninput();
 assert.equal(send.disabled,true);
 view.hide();
 installed=true;
 await focus();
 assert.equal(scans,1);
 installed=false;
 await view.show();
 installed=true;
 await focus();
 assert.equal(send.disabled,false);
 assert.equal(input.value,'Check the clamps');
 assert.ok(!calls.some(c=>['open','send'].includes(c[0])));
 await focus();
 assert.equal(scans,3);
 await send.onclick();
 assert.ok(calls.some(c=>c[0]==='open'&&c[1]==='claude'));
 assert.equal(calls.filter(c=>c[0]==='send').length,1);
 view.destroy();
});

test('tightening the policy while connecting cancels a pending prompt and its old grant',async()=>{
 for(const phase of ['open','grant','context']){
  const {session,bridge,active,calls,send}=fixture();
  await session.open();
  await session.mode('full');
  const pending=Promise.withResolvers();
  const started=Promise.withResolvers();
  const block=async()=>{started.resolve();await pending.promise;};
  if(phase==='open')bridge.agentOpen=async()=>{await block();return 'pending';};
  if(phase==='grant')bridge.agentSetMode=block;
  if(phase==='context'){
   const {call}=bridge.getMCPHandlers();
   bridge.getMCPHandlers=()=>({call:async(...args)=>{await block();return call(...args);}});
  }
  const sent=send('Review before applying');
  await started.promise;
  await session.lower(active(),'read');
  pending.resolve();
  await sent;
  assert.equal(active().mode,'read',phase);
  assert.equal(active().id,'',phase);
  assert.equal(active().draft,'Review before applying');
  assert.ok(!calls.some(c=>c[0]==='send'),phase);
  assert.ok(calls.some(c=>c[0]==='close'),phase);
  assert.equal(session.canSend(),true);
  session.destroy();
 }
});
