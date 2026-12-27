// @ts-check
import {appStorage} from '../desktop/desktop.js';
import {copyTapProfile} from './tap-tool.js';
import {threadReferenceKeys} from './thread-mill.js';
import {isChamferTool} from './chamfer-tool.js';
import {copyDrillProfile,readToolLibrary} from './tool-library.js';
import {readPresetLibrary,getPresetForTool,presetReferenceCutter,presetProposal} from './preset-library.js';

const materialNames={aluminum:'Alumínio',softwood:'MDF / Pinus / Madeira macia',plywood:'Compensado / Madeira média',
 hardwood:'Madeira dura · Ipê, Jatobá, Roxinho',graphite:'Grafite',steel:'Aço baixo carbono'};
const specialCutters=new Set(['threadMill','vbit','dovetail','t-slot','keyhole','bull','tapered-flat','face-mill','roundover','barrel','form']);

function fitsOperation(tool,{operation,tool:selected}){
 if((operation==='tap')!==(tool.tool==='tap'))return false;
 if(operation==='tap')return true;
 if(operation==='screwSeat')return tool.tool===selected;
 if(operation==='chamfer')return isChamferTool(tool);
 if(operation==='thread')return tool.tool==='threadMill';
 if(operation==='bore')return tool.tool==='flat';
 return !specialCutters.has(tool.tool)&&(tool.tool==='drill')===(operation==='drill');
}

/** The library tool of an operation, or the only one with the same cutter. */
export function resolvePresetTool(parameters,tools){
 const candidates=tools.filter(tool=>fitsOperation(tool,parameters)&&
  (parameters.operation!=='drill'||(tool.drillKind??'twist')===(parameters.drillKind??'twist')));
 if(parameters.libraryToolId)return candidates.find(tool=>tool.id===parameters.libraryToolId)??null;
 let current;
 try{current=JSON.stringify(presetReferenceCutter(parameters));}
 catch{return null;}
 const same=candidates.filter(tool=>JSON.stringify(presetReferenceCutter(tool))===current);
 return same.length===1?same[0]:null;
}

export function getOperationPreset(material,parameters,storage=appStorage()){
 const tools=readToolLibrary(storage),tool=resolvePresetTool(parameters,tools);
 if(!tool)return {blocked:'Aplique uma fresa cadastrada à operação para consultar os presets dela. Seus parâmetros atuais serão preservados até aplicar.',changes:{}};
 const record=getPresetForTool(readPresetLibrary(storage),tool.id,material);
 if(!record)return {blocked:'O preset desta fresa não está disponível. Abra a biblioteca de presets.',changes:{}};
 return presetProposal(record,parameters,{tools});
}

export function getOperationPresetMaterials(parameters,storage=appStorage()){
 if(['vcarve','trace'].includes(parameters.operation))return [];
 const tool=resolvePresetTool(parameters,readToolLibrary(storage));
 if(!tool)return [];
 return readPresetLibrary(storage).filter(record=>record.toolId===tool.id)
  .map((/** @type {any} */ record)=>({id:record.material,label:materialNames[record.material]??record.name}));
}

/** Two operations share one project tool only if this whole key matches. */
export function projectToolKey(tool){
 const profiles={
  drill:()=>[copyDrillProfile(tool)],
  tap:()=>[copyTapProfile(tool)],
  threadMill:()=>threadReferenceKeys.map(key=>tool[key]),
  form:()=>[tool.formProfile],
  barrel:()=>[tool.tipDiameter,tool.cornerRadius,tool.barrelRadius],
  bull:()=>[tool.cornerRadius],
  roundover:()=>[tool.cornerRadius],
  'face-mill':()=>[tool.leadAngle,tool.bodyDiameter,tool.bodyLength],
  keyhole:()=>[tool.neckDiameter,tool.neckLength,!!tool.neckCutting,!!tool.keyholePlunge],
  't-slot':()=>[tool.neckDiameter,tool.neckLength,!!tool.neckCutting,!!tool.keyholePlunge],
  dovetail:()=>[tool.dovetailAngle,tool.neckDiameter,tool.neckLength],
  vbit:()=>[tool.tipDiameter,tool.vAngle]
 };
 const profile=Object.hasOwn(profiles,tool.tool)?profiles[tool.tool]():[];
 return JSON.stringify([tool.toolNumber,tool.tool,tool.diameter,tool.flute,tool.flutes===undefined?2:tool.flutes,
  tool.reach??null,tool.shankDiameter??null,tool.taperAngle??null,...profile,tool.feed,tool.plunge,tool.rpm]);
}
