import assert from 'node:assert/strict';
import {test} from 'node:test';
import {recalculationNavigation} from '../../../src/ui/recalculation-navigation.js';

function fixture(){
 const win=new EventTarget();
 const doc={defaultView:win};
 function node(parentElement,tagName='DIV'){
  const el={tagName,parentElement,children:[],inert:false};
  parentElement?.children.push(el);return el;
 }
 doc.documentElement=node(null,'HTML');doc.body=node(doc.documentElement,'BODY');
 const chat=node(doc.body),chatToggle=node(doc.body);
 const main=node(doc.body),tabs=node(doc.body),viewport=node(main),setup=node(main);
 const view=node(viewport,'CANVAS'),other=node(main),review=node(doc.body,'DIALOG');
 other.inert=true;
 const dialog=node(doc.body,'DIALOG'),toggle=node(main,'BUTTON');
 dialog.ownerDocument=doc;dialog.setAttribute=()=>{};dialog.show=()=>{dialog.open=true;};
 doc.querySelectorAll=rule=>rule.includes('#agent-chat')?[chat,chatToggle,dialog]:[view,dialog,toggle];
 let escapes=0;
 const controls=recalculationNavigation(dialog,()=>escapes++);
 const send=(type,{key,ctrlKey,selector=''}={})=>{
  win.closest=rule=>selector&&rule.split(', ').includes(selector)?win:null;
  return win.dispatchEvent(Object.assign(new Event(type,{cancelable:true}),{key,ctrlKey}));
 };
 return {controls,chat,chatToggle,main,view,dialog,toggle,other,review,setup,tabs,send,escapes:()=>escapes};
}

test('manual recalculation locks setup, tabs and mutations while preserving independent dialogs',()=>{
 const {controls,view,toggle,other,review,setup,tabs,send,escapes}=fixture();
 for(let i=1;i<=2;i++){
  assert.equal(controls.start(),true);
  assert.ok(setup.inert&&other.inert&&tabs.inert);
  assert.ok(!view.inert&&!toggle.inert&&!review.inert);
  for(const type of ['click','dragover','drop','submit','change','beforeinput','input'])assert.equal(send(type),false);
  for(const key of ['o','s','p'])assert.equal(send('keydown',{key,ctrlKey:true}),false);
  assert.equal(send('keydown',{key:'Escape'}),false);assert.equal(escapes(),i);
  for(const selector of ['#project-cancel','.ribbon-split-toggle','#view','dialog:modal'])assert.equal(send('click',{selector}),true);
  assert.equal(send('keydown',{key:'Escape',selector:'dialog:modal'}),true);
  assert.equal(escapes(),i,'a confirmation owns its own Escape key');
  controls.stop();controls.stop();
  assert.ok(!setup.inert&&!tabs.inert&&other.inert);
  assert.equal(send('click'),true);assert.equal(send('keydown',{key:'Escape'}),true);
 }
});

test('unsupported or failed nonmodal presentation leaves no guards, allowing native modal fallback',()=>{
 const {controls,dialog,setup,tabs,send}=fixture();
 dialog.show=()=>{throw Error('not supported');};
 assert.equal(controls.start(),false);
 assert.ok(!setup.inert&&!tabs.inert);assert.equal(send('click'),true);
 delete dialog.show;assert.equal(controls.start(),false);
});

test('chat keeps approvals, Stop, the panel toggle and Cancel live while the editor stays inert',()=>{
 const {controls,chat,chatToggle,main,dialog,tabs,send,escapes}=fixture();
 assert.ok(controls.start(true));
 assert.ok(main.inert&&tabs.inert);
 assert.ok(!chat.inert&&!chatToggle.inert&&!dialog.inert);
 for(const selector of ['#agent-chat','#agent-chat-toggle','#project-cancel']){
  assert.ok(send('click',{selector}));
  for(const key of ['Enter',' ','Tab'])assert.ok(send('keydown',{selector,key}));
  assert.equal(send('keydown',{selector,key:'s',ctrlKey:true}),false);
 }
 assert.ok(send('keydown',{key:'Escape',selector:'#agent-chat'}));
 assert.equal(escapes(),0);
 assert.equal(send('keydown',{key:'Escape',selector:'#project-cancel'}),false);
 assert.equal(escapes(),1);
 assert.ok(send('change',{selector:'#agent-chat'}));
 assert.ok(send('click',{selector:'dialog:modal'}));
 for(const selector of ['#view','.ribbon-split-toggle','#program-list']){
  for(const type of ['click','input','change','drop','keydown'])assert.equal(send(type,{selector,key:'Enter'}),false);
 }
 controls.stop();
 assert.ok(!main.inert&&!tabs.inert);
 assert.ok(controls.start());
 assert.ok(chat.inert&&chatToggle.inert);
 assert.equal(send('click',{selector:'#agent-chat'}),false);
 controls.stop();
});
