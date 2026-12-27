// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import {createDesktopBridge} from '../../../src/desktop/desktop.js';
import {createMCPController} from '../../../src/desktop/mcp-desktop.js';

test('ACP commands are explicit, lazy and ignore stale chat events',async()=>{
 const calls=[];
 let emit;
 const host={__TAURI__:{
  core:{async invoke(name,args){
   calls.push([name,args]);
   if(name==='agent_open')return 'chat';
  }},
  event:{async listen(name,callback){
   assert.equal(name,'agent-chat');
   emit=payload=>callback({payload});
   return ()=>{emit=null;};
  }}
 }};
 const bridge=createDesktopBridge(host);
 const events=[];
 const unsubscribe=await bridge.onAgentChat(event=>events.push(event));
 assert.deepEqual(calls,[]);
 await bridge.agentList();
 const chatId=await bridge.agentOpen('codex','ignored');
 await bridge.agentSetMode(chatId,'ask');
 await bridge.agentSend(chatId,'hello');
 emit({chatId:'old',sequence:8});
 emit({chatId,sequence:2,type:'approval',approvalId:'a'});
 emit({chatId,sequence:1});
 emit({chatId,sequence:2});
 await bridge.agentApprove(chatId,'a',false);
 await bridge.agentStop(chatId);
 emit({chatId,sequence:3,type:'turnEnd'});
 emit({chatId,sequence:4,type:'text',text:'next turn'});
 await bridge.agentClose(chatId);
 emit({chatId,sequence:5});
 assert.deepEqual(events,[
  {chatId,sequence:2,type:'approval',approvalId:'a'},
  {chatId,sequence:3,type:'turnEnd'},
  {chatId,sequence:4,type:'text',text:'next turn'}
 ]);
 assert.deepEqual(calls,[
  ['agent_list',{}],
  ['agent_open',{agentId:'codex'}],
  ['agent_set_mode',{chatId,mode:'ask'}],
  ['agent_send',{chatId,text:'hello'}],
  ['agent_approve',{chatId,approvalId:'a',allow:false}],
  ['agent_stop',{chatId}],
  ['agent_close',{chatId}]
 ]);
 unsubscribe();
 assert.equal(emit,null);
 assert.equal(bridge.storage.length,0);
});

test('panel and external renderer leases expire independently',async()=>{
 const contexts=[];
 const controller=createMCPController({
  claim:async()=>true,
  complete:async()=>true,
  call:async(_name,_args,context)=>{
   contexts.push(context);
   return {content:[]};
  },
  configure:async options=>({...options,token:'',running:false,url:'http://127.0.0.1:49731/mcp'})
 });
 const receive=(requestId,chatId)=>controller.receive({
  requestId,chatId,name:'get_status',arguments:{},allowChanges:false,expiresAt:Date.now()+15000
 });
 await receive('external',undefined);
 await receive('p1','first');
 await receive('p2','second');
 const [external,first,second]=contexts;
 assert.notEqual(first.session,external.session);
 assert.notEqual(first.session,second.session);
 await controller.apply({enabled:false,allowChanges:false,port:49731});
 assert.ok(external.signal.aborted);
 assert.ok(first.isCurrent());
 await controller.receive({revokeChat:'first'});
 assert.ok(first.signal.aborted);
 assert.ok(second.isCurrent());
 await receive('p3','second');
 assert.equal(contexts[3].session,second.session);
 controller.destroy();
 assert.ok(second.signal.aborted);
});
