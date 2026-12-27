// The packaged editions flatten the source modules into classic scripts. A
// module missing from the builder leaves names that nothing declares, and a
// syntax check cannot see it. Resolve every free name in each script instead.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {Linter} from 'eslint';
import globals from 'globals';
import {readPortableWorkers} from '../helpers/portable-workers.mjs';

const linter=new Linter();
function undeclared(source,provided=[]){
 const messages=linter.verify(source,[{
  languageOptions:{ecmaVersion:'latest',sourceType:'script',globals:{
   ...globals.browser,...globals.worker,process:'readonly',...Object.fromEntries(provided.map(name=>[name,'readonly']))}},
  rules:{'no-undef':'error'}
 }]).filter(({ruleId,fatal})=>fatal||ruleId==='no-undef');
 return [...new Set(messages.map(({message,line})=>/^'([^']+)' is not defined/.exec(message)?.[1]??message+' · '+line))].sort();
}
assert.deepEqual(undeclared('const {a}=(()=>{function a(){return missing();}return {a};})();'),['missing']);

const {html,script,calculationSource,fixtureSource}=await readPortableWorkers(undefined,{fixtures:true});
const decode=text=>text.replaceAll('<\\/script','</script');
const vector=html.match(/<script type="text\/plain" id="vector-worker-source">([\s\S]*?)<\/script>/)?.[1];
const packing=script.match(/^const packingWorkerURL=.*?,("(?:[^"\\]|\\.)*")\],\{type:'text\/javascript'\}\)\);$/m)?.[1];
assert.ok(vector&&packing,'every embedded worker is present');
// The page never reaches the desktop bridge. The SpaceMouse driver probes the
// module loaders and sockets of older hosts before it uses them. Workers get
// their custom posts with the job, never from the storage of the page.
const unreachable=['createMCPApplication','createProjectDraft','MozWebSocket','WebKitMutationObserver','ab','module','require'];
const parts={
 application:[script,unreachable],
 calculation:[calculationSource,['appStorage']],
 fixtures:[fixtureSource,['appStorage']],
 // Both receive the kernel bytes from the page when their Blob is created.
 // Vector previews never write the NC comment that names a cutter.
 vectors:[decode(vector),['camBase64','ncToolName','ncTranslator']],
 packing:[JSON.parse(packing),['camBase64']]
};
for(const [name,[source,provided]] of Object.entries(parts))assert.deepEqual(undeclared(source,provided),[],name+' uses undeclared names');
console.log('PASS: every name in the application and its four embedded workers is declared.',
 Object.fromEntries(Object.entries(parts).map(([name,[source]])=>[name,source.length])));
