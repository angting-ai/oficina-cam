import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import {preferredLanguage,INTERFACE_LANGUAGES,DEFAULT_LANGUAGE} from '../../../src/i18n/browser-language.js';
import * as i18n from '../../../src/i18n/i18n.js';
import {keepLocalData} from '../../../src/projects/storage-persistence.js';

const browser=(...languages)=>({window:{navigator:{languages,language:languages[0]}}});

test('desktop starts in English and retains the saved language',()=>{
 const host=browser('pt-BR');
 host.window.__TAURI__={core:{}};
 assert.equal(preferredLanguage(null,host),'en');
 assert.equal(preferredLanguage('tr',host),'tr');
});

test('a saved language wins over the browser, which wins over English',()=>{
 assert.equal(preferredLanguage('tr',browser('pt-BR')),'tr');
 assert.equal(preferredLanguage(null,browser('pt-BR','en-US')),'pt');
 assert.equal(preferredLanguage('klingon',browser('PL')),'pl');
 assert.equal(preferredLanguage(null,browser('ja-JP','fr-CA')),'fr');
 assert.equal(preferredLanguage(null,browser('ja-JP')),DEFAULT_LANGUAGE);
 assert.equal(preferredLanguage(null,{window:{navigator:{language:'es-MX'}}}),'es');
 assert.equal(preferredLanguage(undefined,{}),'en','a process without a window stays in English');
 assert.equal(i18n.INTERFACE_LANGUAGES,INTERFACE_LANGUAGES);
 assert.equal(i18n.DEFAULT_LANGUAGE,DEFAULT_LANGUAGE);
});
test('the early screen chooses the same language as the application',()=>{
 const source=fs.readFileSync(new URL('../../../src/app/boot.js',import.meta.url),'utf8').replaceAll('\r\n','\n');
 const start=source.indexOf(' function preferred('),code=source.slice(start,source.indexOf('\n }\n',start)+3);
 const messages=Object.fromEntries(INTERFACE_LANGUAGES.map(language=>[language,[]]));
 for(const [saved,languages] of [['de',['pt-BR']],[null,['pt-BR']],[undefined,['ja-JP','it-IT']],[null,['zh-Hant-TW']],[null,['zh-Hans','de-DE']],['xx',['ja-JP']],[null,[]]]){
  const early=vm.runInNewContext(code+'\npreferred(saved)',{saved,messages,navigator:{languages,language:languages[0]}});
  assert.equal(early,preferredLanguage(saved,browser(...languages)),String(saved)+' '+languages);
  const environment={saved,messages,navigator:{languages},__TAURI__:{core:{}}};
  const desktop=vm.runInNewContext(code+'\npreferred(saved)',environment);
  assert.equal(desktop,preferredLanguage(saved,environment));
 }
});
test('local data is protected once, only in a browser that supports it',async()=>{
 let asked=0;
 const storage=answer=>({persisted:async()=>false,async persist(){asked++;return answer;}});
 const granted={navigator:{storage:storage(true)}},denied={navigator:{storage:storage(false)}};
 assert.deepEqual(await Promise.all([keepLocalData(granted),keepLocalData(granted)]),[true,true]);
 assert.equal(asked,1);
 assert.equal(await keepLocalData(denied),false);
 assert.equal(await keepLocalData({navigator:{storage:{persisted:async()=>true,persist(){throw Error('unneeded');}}}}),true);
 assert.equal(await keepLocalData({navigator:{storage:{persist:async()=>{throw Error('blocked');}}}}),false);
 asked=0;
 assert.equal(await keepLocalData({__TAURI__:{},navigator:{storage:storage(true)}}),false);
 assert.equal(await keepLocalData({navigator:{}}),false);
 assert.equal(asked,0);
});
