import {appStorage} from '../desktop/desktop.js';
import {INTERFACE_LANGUAGES,DEFAULT_LANGUAGE,preferredLanguage} from './browser-language.js';
export {INTERFACE_LANGUAGES,DEFAULT_LANGUAGE} from './browser-language.js';
import {I18N_CATALOG} from './i18n-catalog.js';
import {languageMissing,languageRows,loadLanguage} from './language-files.js';

export const LANGUAGE_STORAGE_KEY='oficina-cam.language.v1';
const i18nLanguages=new Set(INTERFACE_LANGUAGES),i18nSubscribers=new Set(),i18nRoots=new Set(),i18nTextSources=new WeakMap(),i18nAttributeSources=new WeakMap();
let i18nLanguage=DEFAULT_LANGUAGE,i18nLoaded=false,i18nStorageProvider=appStorage;
// A language whose file did not arrive starts in English and stays selected.
const i18nNormalizeLanguage=value=>{const language=preferredLanguage(value);return languageMissing(language)?DEFAULT_LANGUAGE:language;};
const i18nExact=new Map(Object.entries(I18N_CATALOG).map(([source,value])=>[source.normalize('NFC'),value]));
function i18nMergeRows(language){
 for(const [source,text] of Object.entries(languageRows(language)??{})){
  const row=i18nExact.get(source.normalize('NFC'));
  if(row)row[language]=text;
 }
}
for(const language of INTERFACE_LANGUAGES)i18nMergeRows(language);
const i18nFragments=Object.entries(I18N_CATALOG).filter(([source])=>source.length>=3).sort((a,b)=>b[0].length-a[0].length);
const i18nEscaped=value=>value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const i18nFragmentPattern=new RegExp(i18nFragments.map(([source])=>i18nEscaped(source)).join('|'),'gu');
// Some legacy diagnostics originate in English, including within longer error messages.
const i18nPortugueseDiagnostics=Object.entries(I18N_CATALOG).filter(([,row])=>row.pt);
const i18nWordChar=char=>!!char&&/[\p{L}\p{N}_]/u.test(char);
export function getLanguage(){if(!i18nLoaded){i18nLoaded=true;i18nLanguage=i18nNormalizeLanguage(null);try{i18nLanguage=i18nNormalizeLanguage(i18nStorageProvider().getItem(LANGUAGE_STORAGE_KEY));}catch{}}return i18nLanguage;}
// Return the Portuguese source so a language change can translate an existing view again.
export function selectedOperationsLabel(count,total){
 const quantity=total==null?count:count+' de '+total;
 return quantity+((total??count)===1?' operação selecionada':' operações selecionadas');
}
export function translateText(value,target=getLanguage()){
 if(typeof value!=='string'||!i18nLanguages.has(target)||!value)return value;
 if(target==='pt'){
  for(const [source,row] of i18nPortugueseDiagnostics){
   if(value===source)return row.pt;
   if(value.endsWith(': '+source))return value.slice(0,-source.length)+row.pt;
  }
  return value;
 }
 if(target==='tr'){
  const counter=/^(\d+)(?:(?: de |\/)(\d+))? opera(?:ção|ções) (selecionad|processad)as?(?= · |$)/u.exec(value);
  if(counter)return counter[1]+(counter[2]?'/'+counter[2]:'')+' işlem '+(counter[3]==='selecionad'?'seçildi':'tamamlandı')+translateText(value.slice(counter[0].length),target);
 }
 if(target==='pl'){
  const counter=/^(\d+)(?: de |\/)(\d+) opera(?:ção|ções) (selecionad|processad)as?(?= · |$)/u.exec(value);
  if(counter)return (counter[3]==='selecionad'?'Wybrane operacje':'Przetworzone operacje')+': '+counter[1]+' z '+counter[2]+translateText(value.slice(counter[0].length),target);
  const selected=/^(\d+) opera(?:ção|ções) selecionadas?(?= · |$)/u.exec(value);
  if(selected){
   const form=new Intl.PluralRules('pl').select(Number(selected[1]));
   return selected[1]+(({one:' operacja wybrana',few:' operacje wybrane'})[form]??' operacji wybranych')+translateText(value.slice(selected[0].length),target);
  }
 }
 if(target==='zh-TW'){
  if(value==='Base')return '底座';
  const counter=/^(\d+)(?:(?: de |\/)(\d+))? opera(?:ção|ções) (selecionad|processad)as?(?= · |$)/u.exec(value);
  if(counter)return (counter[3]==='selecionad'?'已選取':'已處理')+(counter[2]?'作業 '+counter[1]+'/'+counter[2]:' '+counter[1]+' 個作業')+translateText(value.slice(counter[0].length),target);
 }
 if(target==='ru'){
  const counter=/^(\d+)(?: de |\/)(\d+) opera(?:ção|ções) (selecionad|processad)as?(?= · |$)/u.exec(value);
  if(counter)return (counter[3]==='selecionad'?'Выбрано операций':'Обработано операций')+' · '+counter[1]+' из '+counter[2]+translateText(value.slice(counter[0].length),target);
  const selected=/^(\d+) operações selecionadas(?= · |$)/u.exec(value);
  if(selected){
   const form=new Intl.PluralRules('ru').select(Number(selected[1]));
   return selected[1]+({one:' операция выбрана',few:' операции выбраны',many:' операций выбрано'})[form]+translateText(value.slice(selected[0].length),target);
  }
 }
 const source=value.replace(/^(\s*\d+) de (\d+)(?= opera(?:ção|ções) (?:processad|selecionad)as?\b)/u,(_,n,total)=>n+' '+({en:'of',de:'von',it:'di',fr:'sur',es:'de',ru:'из',tr:'/',pl:'z','zh-TW':'/'})[target]+' '+total);
 // A translated prefix may precede the import or update diagnostic.
 const stl=/Este STL contém ([\d.]+) triângulos\. O limite é ([\d.]+)\. Exporte com tolerância maior ou use STEP\.$/u.exec(source)
  ??/O STL excede (\d+) MiB\. Exporte em STL binário ou use STEP\.$/u.exec(source);
 if(stl){
  const key=stl[0].replace(/[\d.]+(?= triângulos)/,'{count}').replace(/[\d.]+(?=\. Exporte| MiB)/,'{limit}');
  const number=value=>Number(value.replaceAll('.','')).toLocaleString(target);
  const prefix=translateText(source.slice(0,stl.index),target);
  return prefix+translateText(key,target).replace('{limit}',number(stl[2]??stl[1])).replace('{count}',number(stl[1]));
 }
 // Fixture validation includes a storage key. Use the same axis labels as the editor.
 const dimension=/(?:^|: )Dimensão do fixador inválida: (width|depth|height|diameter)\.$/u.exec(source);
 if(dimension){
  const field={width:'Largura X',depth:'Largura Y',height:'Altura',diameter:'Diâmetro'}[dimension[1]];
  return translateText(source.slice(0,-dimension[1].length-1),target)+translateText(field,target)+'.';
 }
 const trimmed=source.trim(),entry=i18nExact.get(trimmed.normalize('NFC'));
 if(entry?.[target])return source.slice(0,source.indexOf(trimmed))+entry[target]+source.slice(source.indexOf(trimmed)+trimmed.length);
 // Only authored phrases are substituted. Numbers, file names and unmatched
 // captured values remain byte-for-byte unchanged; no machine translation runs.
 const protectedRanges=i18nProtectedRanges(source);
 return source.replace(i18nFragmentPattern,(match,offset)=>{
  if(protectedRanges.some(([start,end])=>offset<end&&offset+match.length>start))return match;
  // Coordinate labels and tool numbers are immediately followed by their numeric value.
  const next=source[offset+match.length],numericSuffix=/ [XYZTR]$/.test(match)&&/[0-9]/.test(next);
  if((i18nWordChar(match[0])&&i18nWordChar(source[offset-1]))||(!numericSuffix&&i18nWordChar(match.at(-1))&&i18nWordChar(next)))return match;
  return i18nExact.get(match)?.[target]??match;
 });
}
export const t=translateText;
function i18nProtectedRanges(source){
 const protectedRanges=[];
 for(const match of source.matchAll(/(?:STL salvo:|STEP salvo:|Download do STL solicitado:|G-code salvo:)\s*([^\n]*?\.(?:stl|step|stp|ste|igs|iges|obj|dxf|tap|ofcam|nc|json))(?=[.\s]|$)/giu)){
  const start=match.index+match[0].indexOf(match[1]);protectedRanges.push([start,start+match[1].length]);
 }
 for(const match of source.matchAll(/“[^”]*”|"[^"\n]*"|(?:[A-Za-z]:[\\/]|\\\\)[^\n]*|[^\s<>"“”]*\.(?:stl|step|stp|ste|igs|iges|obj|dxf|tap|ofcam|nc|json)\b/giu)){
  const quoted=match[0].startsWith('“')||match[0].startsWith('"');
  protectedRanges.push([match.index+Number(quoted),match.index+match[0].length-Number(quoted)]);
 }
 return protectedRanges;
}
// The original G54 strings remain the catalogue keys. Resolve the current
// setup's work offset only in the view, after translation, never in NC data.
let i18nDisplayWorkOffset='G54';
export function setDisplayWorkOffset(code){
 const next=typeof code==='string'&&/^G5(?:[4-9]|9\.[1-3])$/.test(code)?code:'G54';
 if(next===i18nDisplayWorkOffset)return;
 i18nDisplayWorkOffset=next;
 for(const root of i18nRoots)translateDOM(root);
}
function i18nDisplayText(source){
 const output=translateText(source);
 if(i18nDisplayWorkOffset==='G54'||!source.includes('G54'))return output;
 const protectedRanges=i18nProtectedRanges(source),token=/\bG54\b(?!\.\d)/g;
 // Each translation retains the same number of coordinate codes. Test
 // protection against the original text so translated file prefixes still work.
 // A literal supported range in an export warning is not the active setup.
 const replace=Array.from(source.matchAll(token),({index})=>!source.startsWith('G54 a G59',index)&&!protectedRanges.some(([start,end])=>index>=start&&index<end));
 let i=0;
 return output.replace(token,match=>replace[i++]?i18nDisplayWorkOffset:match);
}
export function subscribeLanguage(callback){i18nSubscribers.add(callback);return()=>i18nSubscribers.delete(callback);}
// The editable default is also used for project snapshots and NC comments.
// As with unit fields, keep the canonical value separate from what is shown.
export function bindOperationName(input,defaultName){
 const native=Object.getOwnPropertyDescriptor(input.ownerDocument.defaultView.HTMLInputElement.prototype,'value');
 let source=null;
 function write(value){
  source=value&&value===defaultName()?value:null;
  native.set.call(input,source!==null&&getLanguage()==='tr'?translateText(source):value);
 }
 function edited(){source=null;}
 function refresh(){if(source!==null)write(source);}
 input.addEventListener('input',edited,true);
 Object.defineProperty(input,'value',{configurable:true,get(){return source??native.get.call(input);},set:write});
 write(input.value);
 subscribeLanguage(refresh);
}
let i18nRequest=0;
/** Download a separate language when it is needed. False when it did not arrive. */
export async function changeLanguage(next,options){
 const request=++i18nRequest;
 if(languageMissing(next)){
  if(!await loadLanguage(next))return false;
  i18nMergeRows(next);
  if(request!==i18nRequest)return true; // A later choice wins.
 }
 setLanguage(next,options);
 return true;
}
export function setLanguage(next,{persist=true}={}){
 if(!i18nLanguages.has(next))throw Error('Unsupported interface language.');
 i18nRequest++;i18nLoaded=true;const changed=i18nLanguage!==next;i18nLanguage=next;
 if(persist)try{i18nStorageProvider().setItem(LANGUAGE_STORAGE_KEY,next);}catch{}
 for(const root of i18nRoots)translateDOM(root);
 for(const root of i18nRoots){const doc=root.ownerDocument??root;if(doc.documentElement)doc.documentElement.lang=next;}
 if(changed)for(const callback of i18nSubscribers)callback(next);return next;
}
const i18nProtectedIds=new Set(['filename','viewtitle','tree-model','tree-project-name','project-name','operation-name','machine-name','library-name','preset-library-material','startup-project-name','reach-map-tool']);
const i18nDataSelects=new Set(['library-list','operation-library-select','machine-list','reach-tool','preset-library-tool','preset-library-list','material-preset-select','preset-library-material','preset-material']);
function i18nProtectedText(node){
 for(let el=node.nodeType===1?node:node.parentElement;el;el=el.parentElement){
  const tag=el.tagName?.toLowerCase();if(['script','style','noscript','textarea','input','pre','code'].includes(tag)||i18nProtectedIds.has(el.id)||el.hasAttribute?.('data-i18n-skip'))return true;
  if(tag==='strong'&&el.parentElement?.classList?.contains('operation-node')&&!el.hasAttribute?.('data-i18n-authored')&&!node.parentElement?.hasAttribute?.('data-i18n-authored'))return true;
  if(tag==='option'&&el.value&&i18nDataSelects.has(el.parentElement?.id)&&!el.hasAttribute?.('data-i18n-authored'))return true;
 }
 return false;
}
// Translate and format measurements in a single pass. Both views must use
// the original text, even when the project and the language change together.
let i18nMeasureRenderer=null;
export function setMeasureRenderer(render){
 i18nMeasureRenderer=render;
 for(const root of i18nRoots)translateDOM(root);
}
function i18nTranslateNode(node){
 if(node.nodeType!==3)return;
 const skip=i18nProtectedText(node),old=i18nTextSources.get(node);
 if(skip&&!i18nMeasureRenderer&&!old)return;
 const value=node.nodeValue??'',source=old&&value===old.output?old.source:value,element=node.parentElement;
 const prefix=element?.getAttribute?.('data-i18n-prefix');
 const translated=skip?source:prefix&&source.startsWith(prefix)?i18nDisplayText(prefix)+source.slice(prefix.length):i18nDisplayText(source);
 const output=i18nMeasureRenderer&&!prefix?i18nMeasureRenderer(translated,element,skip,source):translated;
 if(skip&&output===source)i18nTextSources.delete(node);
 else i18nTextSources.set(node,{source,output});
 if(value!==output)node.nodeValue=output;
}
const i18nTranslatedAttributes=['title','aria-label','aria-description','placeholder','data-tooltip'];
function i18nTranslateAttributes(node){
 if(node.nodeType!==1||(i18nProtectedIds.has(node.id)&&!['input','textarea'].includes(node.tagName?.toLowerCase()))||(node.tagName?.toLowerCase()==='option'&&i18nProtectedText(node))||node.closest?.('[data-i18n-skip],pre,code,script,style'))return;
 let records=i18nAttributeSources.get(node);
 for(const name of i18nTranslatedAttributes){
  if(!node.hasAttribute(name)){records?.delete(name);continue;}
  if(!records){records=new Map();i18nAttributeSources.set(node,records);}
  const value=node.getAttribute(name),old=records.get(name),source=old&&value===old.output?old.source:value;
  const action=!node.hasAttribute('data-i18n-authored')&&(node.classList?.contains('operation-node')||node.closest?.('.program-row'))&&/^(Editar|Selecionar|Subir|Descer|Remover) (.+)$/s.exec(source);
  const translated=action?translateText(action[1])+' '+action[2]:i18nDisplayText(source);
  const output=i18nMeasureRenderer&&!action?i18nMeasureRenderer(translated,node,false,source):translated;
  records.set(name,{source,output});if(value!==output)node.setAttribute(name,output);
 }
}
export function translateDOM(root=globalThis.document){
 if(!root)return;i18nTranslateNode(root);i18nTranslateAttributes(root);const doc=root.ownerDocument??root;
 if(doc.createTreeWalker){const walker=doc.createTreeWalker(root,1|4);let node;while((node=walker.nextNode())){if(node.nodeType===3)i18nTranslateNode(node);else i18nTranslateAttributes(node);}}
}
export function initI18n({root=globalThis.document,storage}={}){
 if(storage){i18nStorageProvider=typeof storage==='function'?storage:()=>storage;i18nLoaded=false;}getLanguage();if(!root)return()=>{};i18nRoots.add(root);translateDOM(root);
 const doc=root.ownerDocument??root;if(doc.documentElement)doc.documentElement.lang=i18nLanguage;
 const Observer=doc.defaultView?.MutationObserver??globalThis.MutationObserver;let observer=null;
 if(Observer){observer=new Observer(records=>{for(const record of records){if(record.type==='characterData')i18nTranslateNode(record.target);else if(record.type==='attributes')i18nTranslateAttributes(record.target);else for(const node of record.addedNodes??[])translateDOM(node);}});observer.observe(root,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:i18nTranslatedAttributes});}
 const host=doc.defaultView??globalThis.window,storageListener=event=>{if(event.key===LANGUAGE_STORAGE_KEY)void changeLanguage(preferredLanguage(event.newValue),{persist:false});};host?.addEventListener?.('storage',storageListener);
 // Browser dialogs are outside the DOM. The originals are restored on cleanup.
 const dialogs=[];for(const key of ['confirm','alert','prompt'])if(typeof host?.[key]==='function'){const original=host[key];const wrapper=(message,...args)=>original.call(host,translateText(message),...args);host[key]=wrapper;dialogs.push([key,original,wrapper]);}
 return()=>{observer?.disconnect();i18nRoots.delete(root);host?.removeEventListener?.('storage',storageListener);for(const [key,original,wrapper] of dialogs)if(host[key]===wrapper)host[key]=original;};
}
