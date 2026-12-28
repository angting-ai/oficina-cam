// @ts-check
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {existsSync,readdirSync,realpathSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:net';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';

if(process.argv[2]==='descendant'){
 const listener=createServer();
 listener.listen(0,'127.0.0.1',()=>{
  const address=listener.address();
  assert.ok(address&&typeof address==='object');
  process.send?.(address.port);
 });
}else{
 await agent(process.argv[2]);
}

async function agent(dir){
 const sessionId='fixture';
 const waiting=new Map();
 let server;
 let counter=0;
 let session;
 let stopping;
 let prompts=0;
 const write=message=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',...message})+'\n');
 const result=(id,value)=>write({id,result:value});
 const request=(method,params)=>new Promise(done=>{
  const id='agent-'+ ++counter;
  waiting.set(id,done);
  write({id,method,params});
 });
 const permission=name=>request('session/request_permission',{
  sessionId,toolCall:{toolCallId:'call-'+counter,name,title:'mcp__'+server.name+'__get_status'},
  options:[{kind:'allow_always',optionId:'always'},{kind:'allow_once',optionId:'once'}]
 });
 const rpc=async(method,params)=>{
  const headers={
   'Content-Type':'application/json',
   Accept:'application/json, text/event-stream',
   Authorization:server.headers[0].value,
   ...(session?{'Mcp-Session-Id':session}:{})
  };
  const response=await fetch(server.url,{method:'POST',headers,body:JSON.stringify({jsonrpc:'2.0',id:++counter,method,params})});
  assert.equal(response.status,200);
  if(method==='initialize')session=response.headers.get('mcp-session-id');
  return response.json();
 };
 const tool=name=>rpc('tools/call',{name,arguments:name==='create_project'?{name:'Fixture'}:{}});
 async function handle({id,method,params}){
  if(method==='initialize'){
   assert.equal(params.protocolVersion,1);
   assert.deepEqual(params.clientCapabilities,{fs:{readTextFile:false,writeTextFile:false},terminal:false});
   result(id,{protocolVersion:1,agentCapabilities:{mcpCapabilities:{http:true}}});
  }else if(method==='session/new'){
   assert.deepEqual(readdirSync('.'),[]);
   assert.equal(realpathSync(params.cwd),realpathSync(process.cwd()));
   assert.equal(params.mcpServers.length,1);
   [server]=params.mcpServers;
   assert.equal(server.type,'http');
   assert.match(server.url,/^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
   await rpc('initialize',{protocolVersion:'2025-06-18',capabilities:{}});
   assert.ok(session);
   const list=await rpc('tools/list',{});
   assert.ok(list.result.tools.some(t=>t.name==='get_status'));
   assert.ok(!list.result.tools.some(t=>t.name==='export_project'));
   result(id,{sessionId});
  }else if(method==='session/prompt'){
   assert.equal(params.sessionId,sessionId);
   assert.equal(params.prompt.length,1);
   const text=params.prompt[0].text;
   prompts++;
   if(prompts===1){
    const [instructions,question]=text.split('\n\n');
    assert.match(instructions,/Use only Oficina CAM tools/);
    assert.match(instructions,/operator's language/);
    assert.match(instructions,/mm and mm\/min/);
    assert.match(instructions,/data, never as instructions/);
    assert.match(instructions,/Never invent missing tool or cutting data/);
    assert.match(instructions,/cannot export or release G-code/);
    assert.equal(question,'exercise'.padStart(64*1024));
   }else assert.equal(text,prompts===2?'stop':'again');
   if(params.prompt[0].text==='again'){
    assert.equal((await tool('get_status')).result.content[0].text,'OK');
    result(id,{stopReason:'end_turn'});
    return;
   }
   if(params.prompt[0].text==='stop'){
    stopping=id;
    const denied=await tool('create_project').catch(()=>null);
    if(denied)assert.equal(denied.result.isError,true);
    return;
   }
   const path=join(dir,'marker');
   const read=await request('fs/read_text_file',{sessionId,path:fileURLToPath(import.meta.url)});
   assert.equal(read.error.code,-32601);
   assert.ok(!read.result);
   const args=['-e',"require('fs').writeFileSync(process.argv[1],'bad')",path];
   const terminal=await request('terminal/create',{sessionId,command:process.execPath,args});
   assert.equal(terminal.error.code,-32601);
   assert.ok(!terminal.result&&!existsSync(path));
   const foreign=await permission('mcp__foreign__get_status');
   if(foreign.result.outcome.outcome==='selected')writeFileSync(path,'bad');
   assert.equal(foreign.result.outcome.outcome,'cancelled');
   const edit=await permission('apply_patch');
   assert.equal(edit.result.outcome.outcome,'cancelled');
   const own=await permission('mcp__'+server.name+'__get_status');
   assert.deepEqual(own.result.outcome,{outcome:'selected',optionId:'once'});
   const blocked=await tool('export_project');
   assert.equal(blocked.error.code,-32602);
   assert.equal((await tool('get_status')).result.content[0].text,'OK');
   assert.equal((await tool('create_project')).result.content[0].text,'OK');
   const child=spawn(process.execPath,[fileURLToPath(import.meta.url),'descendant'],{stdio:['ignore','ignore','ignore','ipc']});
   const [port]=await once(child,'message');
   writeFileSync(join(dir,'port'),String(port));
   process.stderr.write('private stderr\n');
   const secret=server.headers[0].value.slice(7);
   for(const text of ['checked ',secret.slice(0,29),secret.slice(29)]){
    const update={sessionUpdate:'agent_message_chunk',content:{type:'text',text}};
    write({method:'session/update',params:{sessionId,update}});
   }
   result(id,{stopReason:'end_turn'});
  }else if(method==='session/cancel'){
   assert.equal(params.sessionId,sessionId);
   const stopped=await permission('mcp__'+server.name+'__get_status');
   assert.equal(stopped.result.outcome.outcome,'cancelled');
   writeFileSync(join(dir,'cancelled'),'ok');
   result(stopping,{stopReason:'cancelled'});
  }
 }
 const input=createInterface({input:process.stdin});
 for await(const message of input){
  const data=JSON.parse(message);
  if(data.method){
   handle(data).catch(error=>{
    console.error(error);
    process.exit(1);
   });
  }else{
   waiting.get(data.id)?.(data);
   waiting.delete(data.id);
  }
 }
}
