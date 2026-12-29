// @ts-check
import assert from 'node:assert/strict';
import test from 'node:test';
import {parseSTL} from '../../../src/cam/engine.js';
import {STL_EXPORT_MAX_TRIANGLES as limit} from '../../../src/importers/stl-export.js';
import {parseProject,serializeProject,PROJECT_MAX_BYTES} from '../../../src/projects/project.js';
import {translateText,INTERFACE_LANGUAGES,getLanguage,setLanguage} from '../../../src/i18n/i18n.js';
import {desktopNotice} from '../../../src/desktop/desktop-ui.js';

const MiB=1024*1024;
const fileLimit=128*MiB;
const coordinates=[0,0,0,10,0,0,0,10,5];
const facet=[
 'facet normal 0 0 1','  outer loop',
 ...[0,3,6].map(i=>'    vertex '+coordinates.slice(i,i+3).map(x=>x.toExponential(8)).join(' ')),
 '  endloop','endfacet',''
].join('\r\n');
const encode=text=>new TextEncoder().encode(text).buffer;
function ascii(count){
 const start=Buffer.from('solid peças\r\n'),end=Buffer.from('endsolid peças');
 const bytes=Buffer.alloc(start.length+facet.length*count+end.length);
 start.copy(bytes);
 bytes.fill(facet,start.length,bytes.length-end.length);
 end.copy(bytes,bytes.length-end.length);
 return bytes.buffer;
}
function binary(count,declared=count){
 const bytes=Buffer.alloc(84+count*50);
 bytes.write('solid binary');
 bytes.writeUInt32LE(declared,80);
 const record=Buffer.alloc(50);
 coordinates.forEach((v,i)=>record.writeFloatLE(v,12+i*4));
 bytes.fill(record,84);
 return bytes.buffer;
}
function capacityMessage(buffer,count){
 assert.throws(()=>parseSTL(buffer),error=>{
  const message=error.message.replace(/(?<=\d)[,.\s](?=\d)/gu,'');
  assert.ok(message.includes(String(count))&&message.includes(String(limit)),message);
  assert.match(message,/STEP/);
  return true;
 });
}
test('STL binary and ASCII preserve every triangle at the limit and diagnose one extra',()=>{
 for(const make of [binary,ascii]){
  const bytes=make(limit);
  if(make===ascii)assert.ok(bytes.byteLength>25*MiB);
  const model=parseSTL(bytes);
  assert.equal(model.triangles.length,limit);
  assert.deepEqual(model.size,[10,10,5]);
  assert.deepEqual(model.triangles.at(-1),[0,0,-5,10,0,-5,0,10,0]);
  capacityMessage(make(limit+1),limit+1);
 }
});
test('STL binary above 25 MiB reports the declared count before processing any vertex',()=>{
 const bytes=binary(612000);
 new DataView(bytes).setFloat32(96,NaN,true);
 assert.ok(bytes.byteLength>25*MiB);
 capacityMessage(bytes,612000);
});
test('STL rejects truncation, hidden geometry, false counts and trailing non-padding',()=>{
 const bytes=binary(2);
 for(const input of [bytes.slice(0,-1),binary(2,1),binary(2,3),binary(2,0),binary(2,0xffffffff)]){
  assert.throws(()=>parseSTL(input),/STL/);
 }
 const prefix='solid part\n'+facet;
 for(const ending of ['',facet.slice(0,-12),'vertex 1 2\nendsolid','endsolid\nunexpected','endsolid\n\0']){
  assert.throws(()=>parseSTL(encode(prefix+ending)),/STL/);
 }
 const embedded=binary(2,3);
 new Uint8Array(embedded).set(new TextEncoder().encode('solid a\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 1\nendsolid\n'));
 assert.throws(()=>parseSTL(embedded),/STL/);
});
test('STL ASCII handles split lines, CRLF, multiple solids and names without dropping any facet',()=>{
 const section='solid mold\r\n'+facet+'endsolid mold\r\n';
 const bytes=encode('\uFEFF'+' '.repeat(65536-50)+section+section.toUpperCase());
 assert.deepEqual(parseSTL(bytes),parseSTL(binary(2)));
});
test('Large local STL source metadata survives a save. Other formats keep their byte ceiling',()=>{
 const source={key:'original',name:'mold.stl',size:fileLimit,lastModified:0};
 const state={name:'Mold',modelName:source.name,source,originalModel:parseSTL(binary(1)),setup:{marginX:1},
  draft:{parameters:{operation:'parallel',diameter:4},toolNumber:1},operations:[],tools:[]};
 const saved=serializeProject(state);
 assert.equal(PROJECT_MAX_BYTES,64*MiB);
 assert.equal(parseProject(saved).source.size,fileLimit);
 assert.throws(()=>serializeProject({...state,source:{...source,size:fileLimit+1}}),/Tamanho do modelo/);
 for(const format of ['image','step','iges','obj']){
  const oversized={...source,format,size:25*MiB+1};
  assert.throws(()=>serializeProject({...state,source:oversized}),/Tamanho do modelo/);
 }
});
const prefixes={
 'zh-TW':['無法匯入 STL：','無法更新 STL：'],
 pt:['Não foi possível importar o STL:','Não foi possível atualizar o STL:'],
 en:['Could not import the STL:','Could not update the STL:'],
 es:['No se pudo importar el STL:','No se pudo actualizar el STL:'],
 de:['Die STL-Datei konnte nicht importiert werden:','Die STL-Datei konnte nicht aktualisiert werden:'],
 it:['Impossibile importare il file STL:','Impossibile aggiornare il file STL:'],
 fr:['Impossible d’importer le STL :','Impossible de mettre à jour le STL :'],
 ru:['Не удалось импортировать STL:','Не удалось обновить STL:'],
 tr:['STL dosyası içe aktarılamadı:','STL dosyası güncellenemedi:'],
 pl:['Nie udało się zaimportować pliku STL:','Nie udało się zaktualizować pliku STL:']
};

test('STL diagnostics state the cause and recovery in every interface language',t=>{
 const previous=getLanguage();
 t.after(()=>setLanguage(previous,{persist:false}));
 for(const bytes of [binary(limit+1),new ArrayBuffer(fileLimit+1)]){
  assert.throws(()=>parseSTL(bytes),error=>{
   const translations=new Set();
   for(const lang of INTERFACE_LANGUAGES){
    const message=translateText(error.message,lang);
    assert.match(message,/STEP/);
    assert.doesNotMatch(message,/\{[^}]+\}/);
    if(lang!=='pt')assert.doesNotMatch(message,/Este STL contém|triângulos|Exporte com|O STL excede/);
    setLanguage(lang,{persist:false});
    assert.equal(desktopNotice(error.message),message);
    const native=error.message.replace(/(?<=\d)\.(?=\d)/gu,'');
    assert.equal(desktopNotice(native),translateText(native,lang));
    for(const [index,verb] of ['importar','atualizar'].entries()){
     const source='Não foi possível '+verb+' o STL: '+error.message;
     const expected=prefixes[lang][index]+' '+message;
     assert.equal(translateText(source,lang),expected);
     assert.equal(desktopNotice(source),expected);
     assert.equal(desktopNotice('SolidCraft: '+source),'SolidCraft: '+expected);
    }
    translations.add(message);
   }
   assert.equal(translations.size,INTERFACE_LANGUAGES.length);
   return true;
  });
 }
});
