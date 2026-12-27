import assert from 'node:assert/strict';
import test from 'node:test';
import * as i18n from '../../../src/i18n/i18n.js';
import {bindLanguageSelect} from '../../../src/i18n/language-ui.js';
import {languageMissing} from '../../../src/i18n/language-files.js';

// The web edition lists its separate languages here. Other editions do not.
const pending=[];
function separate(...languages){
 globalThis.oficinaLanguages={rows:{},files:Object.fromEntries(languages.map(language=>[language,'language-'+language+'.js']))};
 globalThis.document={createElement:()=>({dataset:{},remove(){}}),head:{append:script=>pending.push(script)}};
}
function answer(arrived){
 const script=pending.shift();
 if(arrived)globalThis.oficinaLanguages.rows[script.dataset.language]={Cancelar:'downloaded '+script.dataset.language};
 script[arrived?'onload':'onerror']();
}
const settle=()=>new Promise(resolve=>{setImmediate(resolve);});
test.beforeEach(()=>i18n.setLanguage('pt',{persist:false}));
test.after(()=>{delete globalThis.oficinaLanguages;delete globalThis.document;});

test('an edition with every language changes at once',()=>{
 assert.equal(languageMissing('de'),false);
 void i18n.changeLanguage('de',{persist:false});
 assert.equal(i18n.getLanguage(),'de');
});
test('a separate language is used only after its file arrives',async()=>{
 separate('fr');
 const change=i18n.changeLanguage('fr',{persist:false});
 assert.equal(i18n.getLanguage(),'pt');
 answer(true);
 assert.equal(await change,true);
 assert.equal(i18n.getLanguage(),'fr');
 assert.equal(i18n.translateText('Cancelar'),'downloaded fr');
 assert.equal(await i18n.changeLanguage('fr',{persist:false}),true);
 assert.equal(pending.length,0,'each file is downloaded once');
});
test('the last choice wins over a slower download',async()=>{
 separate('it');
 const change=i18n.changeLanguage('it',{persist:false});
 void i18n.changeLanguage('en',{persist:false});
 answer(true);await change;
 assert.equal(i18n.getLanguage(),'en');
});
test('a failed download keeps the language and tells the user in the same field',async()=>{
 separate('pl');
 const messages=[],select={value:'',setCustomValidity:text=>messages.push(text),reportValidity:()=>messages.push('shown')};
 const unbind=bindLanguageSelect(select);
 select.value='pl';const change=select.onchange();
 answer(false);await change;await settle();
 assert.equal(select.value,'pt');assert.equal(i18n.getLanguage(),'pt');
 assert.deepEqual(messages,['','Não foi possível baixar este idioma. Confira a conexão e tente novamente.','shown']);
 unbind();
});
test('a saved language without its file opens the interface in English',()=>{
 separate('ru');
 i18n.initI18n({root:null,storage:{getItem:()=>'ru',setItem(){throw Error('the saved choice must stay');}}});
 assert.equal(i18n.getLanguage(),'en');
});
