import assert from 'node:assert/strict';
import {readdirSync} from 'node:fs';
import {test} from 'node:test';
import {I18N_TR} from '../../../src/i18n/i18n-tr.js';
import {I18N_ZH_TW} from '../../../src/i18n/i18n-zh-tw.js';
import {translateText,selectedOperationsLabel,INTERFACE_LANGUAGES} from '../../../src/i18n/i18n.js';

test('Traditional Chinese (Taiwan) covers the core and operation catalogs including multiline tips and NC tokens',async()=>{
 const directory=new URL('../../../src/i18n/',import.meta.url);
 const phrases=new Set();
 for(const file of readdirSync(directory)){
  if(!file.endsWith('.js')||['i18n-zh-tw.js','i18n-tr.js','i18n-pl.js','i18n-ru.js','i18n-europe.js'].includes(file))continue;
  for(const [name,rows] of Object.entries(await import(new URL(file,directory)))){
   if(name.startsWith('I18N_'))for(const phrase of Object.keys(rows))phrases.add(phrase);
  }
 }
 assert.ok(phrases.size>=4000);
 assert.deepEqual(new Set(Object.keys(I18N_ZH_TW)),phrases);
 const tokens=text=>(text.match(/\b[GMT]\d+(?:\.\d+)?\b|\{\w+\}|%[sd]/g)??[]).sort();
 for(const key of phrases){
  const zh=I18N_ZH_TW[key];
  assert.ok(zh.trim(),key);
  if(/[a-z]{4}/iu.test(I18N_TR[key]))assert.notEqual(zh,I18N_TR[key],key);
  assert.deepEqual(tokens(key),tokens(zh),key);
  assert.equal(zh.split('\n\n').length,key.split('\n\n').length,key);
  if(key===key.trim())assert.equal(translateText(key,'zh-TW'),zh,key);
 }
});

test('Traditional Chinese keeps user text, file names and work coordinates intact',()=>{
 assert.ok(INTERFACE_LANGUAGES.includes('zh-TW'));
 for(const s of ['工件 Madeira.step','“Madeira”','G54 G1 X1.25 F300','C:\\範例\\Madeira.stl'])assert.equal(translateText(s,'zh-TW'),s);
 assert.equal(translateText('3Dconnexion','zh-TW'),'3Dconnexion');
});

test('Traditional Chinese operation counters',()=>{
 assert.equal(translateText(selectedOperationsLabel(1,3),'zh-TW'),'已選取作業 1/3');
 assert.equal(translateText('2 de 3 operações processadas','zh-TW'),'已處理作業 2/3');
 assert.equal(translateText(selectedOperationsLabel(1),'zh-TW'),'已選取 1 個作業');
 assert.equal(translateText(selectedOperationsLabel(2),'zh-TW'),'已選取 2 個作業');
});

test('Traditional Chinese browsers pick zh-TW; Simplified Chinese browsers do not',async()=>{
 const {preferredLanguage}=await import('../../../src/i18n/browser-language.js');
 const browser=(...languages)=>({window:{navigator:{languages,language:languages[0]}}});
 for(const tag of ['zh-TW','zh-tw','zh-Hant','zh-Hant-TW','zh-HK','zh-MO'])assert.equal(preferredLanguage(null,browser(tag)),'zh-TW',tag);
 for(const tag of ['zh','zh-CN','zh-Hans','zh-SG'])assert.equal(preferredLanguage(null,browser(tag)),'en',tag);
 assert.equal(preferredLanguage('zh-TW',browser('pt-BR')),'zh-TW');
 assert.equal(preferredLanguage(null,browser('zh-CN','zh-TW')),'zh-TW');
});

test('Traditional Chinese preserves safety warnings and explicit AI permissions in current builds',async()=>{
 const {collisionLabel}=await import('../../../src/safety/simulation-alerts.js');
 const {externalNCText}=await import('../../../src/cam/rotary/rotary-external-nc-view.js');
 const {aiLabels}=await import('../../../src/desktop/ai-labels.js');
 const lang='zh-TW';
 const collision=collisionLabel({hits:[{component:'holder',fixtureName:'M8-1'}]},lang);
 assert.match(collision,/已禁止輸出 G-code.*刀把.*M8-1/u);
 assert.match(externalNCText(lang)('note'),/不包含碰撞或機台檢查/u);
 assert.match(externalNCText(lang)('rapid'),/快速移動/u);
 const ai=aiLabels(lang);
 assert.match(ai.hint,/無需金鑰/u);
 assert.match(ai.tools.update_workholding,/夾治具/u);
 assert.match(ai.tools.save_project_as,/另存新檔/u);
});
