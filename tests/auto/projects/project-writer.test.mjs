import assert from 'node:assert/strict';
import test from 'node:test';
import {createProjectWriter,savedProjectMessage} from '../../../src/projects/project-writer.js';
import {sameSTLGeometry,stlFingerprint} from '../../../src/projects/model-identity.js';

const record=(name,extra={})=>({raw:'{"name":"'+name+'"}',name,projectHandle:null,...extra});
function ports(overrides={}){
 const log=[];
 return {log,writer:createProjectWriter({
  async writeFile(handle,raw,{interactive}){log.push(['file',handle,raw,interactive]);},
  async saveRecovery(value){log.push(['recovery',value.name,value.projectHandle]);},
  onRecovery(value){log.push(['shown',value.name]);},
  onInteractive(){log.push(['interactive']);},
  ...overrides
 })};
}

test('writes finish in the order they were requested, even after a failure',async()=>{
 const order=[];let release;
 const gate=new Promise(resolve=>{release=resolve;});
 const {writer}=ports({async saveRecovery({name}){
  if(name==='slow')await gate;
  if(name==='broken')throw Error('disk full');
  order.push(name);
 }});
 const slow=writer.persist(record('slow')),broken=writer.persist(record('broken')),last=writer.persist(record('last'));
 const rejected=assert.rejects(broken,/disk full/);
 await new Promise(resolve=>{setTimeout(resolve,5);});
 assert.deepEqual(order,[]);
 release();await Promise.all([slow,rejected,last]);
 assert.deepEqual(order,['slow','last']);
});
test('a failed Save As keeps the previous file in the recovery copy',async()=>{
 const {log,writer}=ports({async writeFile(){throw Error('denied');}});
 const outcome=await writer.persist(record('new',{projectHandle:'new-file',fallbackProjectHandle:'old-file',
  fallbackDocument:{raw:'old',name:'old'}}),{interactive:true});
 assert.equal(outcome.fileSaved,false);assert.equal(outcome.recoverySaved,true);assert.match(outcome.fileError.message,/denied/);
 assert.deepEqual(log,[['interactive'],['recovery','old','old-file'],['shown','old']]);
});
test('a snapshot that is no longer current writes nothing',async()=>{
 const {log,writer}=ports();
 assert.equal(await writer.persist(record('stale',{projectHandle:'file'}),{isCurrent:()=>false}),null);
 assert.deepEqual(log,[]);
 let current=true;
 const changed=ports({async writeFile(){current=false;}});
 const outcome=await changed.writer.persist(record('changed',{projectHandle:'file'}),{isCurrent:()=>current});
 assert.deepEqual([outcome.fileSaved,outcome.recoverySaved],[true,false]);
 assert.deepEqual(changed.log,[],'an older project never replaces the recovery copy of the new one');
});
test('the saved message tells the user where the project is',()=>{
 assert.match(savedProjectMessage({fileSaved:true},true),/^Salvo automaticamente no arquivo · /);
 assert.match(savedProjectMessage({fileSaved:true,recoveryError:Error('x')},false),/^Projeto salvo no arquivo .*cópia no navegador indisponível\.$/);
 assert.match(savedProjectMessage({fileSaved:false},true),/^Recuperação salva neste navegador .*ao clicar em Salvar projeto\.$/);
 assert.match(savedProjectMessage({fileSaved:false,fileError:Error('x')},true),/O arquivo não foi atualizado/);
});
test('a linked model matches only the same bytes and the same vertices',async()=>{
 const mesh={size:[1,1,0],triangles:[[0,0,0,1,0,0,0,1,0]]},moved=structuredClone(mesh);
 moved.triangles[0][3]=1+Number.EPSILON;
 assert.equal(sameSTLGeometry(mesh,structuredClone(mesh)),true);
 assert.equal(sameSTLGeometry(mesh,moved),false);
 assert.equal(sameSTLGeometry(mesh,null),false);
 assert.equal(await stlFingerprint(new TextEncoder().encode('abc').buffer),
  'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});
