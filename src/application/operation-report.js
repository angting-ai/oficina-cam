// @ts-check
import {reportMillimeters} from '../ui/unit-display.js';
import {getLanguage} from '../i18n/i18n.js';

// Portuguese source texts for a calculated operation. The interface
// translates them when it writes them to the page.
/** @typedef {{name:string,supportsToolChanges?:boolean}} Controller */

const planeName=arc=>arc.plane==='G18'?'XZ':arc.plane==='G19'?'YZ':'XY';

export function operationOptimizationText(value){
 if(!value)return '';
 const {p,links,pathSmoothing:smoothing}=value,parts=[];
 const arcs=(value.pathArcs??[]).flat();
 if(value.parallelLayers)parts.push(value.parallelLayers.length+' camadas de desbaste');
 if(p?.operation==='parallel'){
  const angle=Number.isFinite(p.parallelAngle)?p.parallelAngle:p.direction==='y'?90:0;
  const shown=(((angle%360)+360)%360).toLocaleString(globalThis.document?.documentElement?.lang||'en',{maximumFractionDigits:3});
  parts.push('Ângulo '+shown+'° em G54');
 }
 if(arcs.length)parts.push(arcs.length+' arcos '+[...new Set(arcs.map(planeName))].join('/'));
 if(links?.smoothLoops)parts.push(links.smoothLoops+' viradas suaves'+(links.loopArcs?' ('+links.loopArcs+' em arco XY)':''));
 if(links?.directLinks)parts.push(links.directLinks+' ligações sem retração');
 if(links?.localRetracts)parts.push(links.localRetracts+' ligações com retração reduzida');
 if(p?.smoothPath&&smoothing){
  const {removedPoints,effectiveTolerance,maxDeviation}=smoothing;
  if([removedPoints,effectiveTolerance,maxDeviation].every(Number.isFinite)){
   parts.push('Suavização: '+removedPoints+' pontos removidos · tolerância '+reportMillimeters(effectiveTolerance)+
    ' mm · desvio máximo '+reportMillimeters(maxDeviation)+' mm');
  }
 }
 if(value.motionOptimization?.linearPointsRemoved)parts.push(value.motionOptimization.linearPointsRemoved+' pontos redundantes removidos');
 return parts.length?' '+parts.join(' · ')+'.':'';
}

export function scallopStatusText(s,language=getLanguage()){
 const value=n=>Number.isFinite(n)?n.toFixed(3)+' mm':'—';
 const r=s.refinement;
 const count=n=>n.toLocaleString(language);
 const comparison=(before,after)=>count(before)+' → '+count(after)+' / '+count(s.samples);
 return 'Estimativa da crista · P95 '+value(s.p95)+' · Máxima '+value(s.max)+
  ' · Amostras na meta '+(100*s.atTarget/Math.max(1,s.samples)).toFixed(1)+'%.'+
  (r?' Passadas adicionais '+count(r.passes)+' · Amostras cobertas '+comparison(r.beforeCovered,s.covered)+
   ' · Amostras na meta '+comparison(r.beforeAtTarget,s.atTarget)+'.':'')+
  (r?.topLimited>0?' Amostras sem cobertura pelo limite superior de Z · '+count(r.topLimited)+'.':'')+
  (s.above||s.covered<s.samples||s.omitted?' Há regiões sem cobertura confirmada ou acima da crista-alvo.':'')+
  (!s.checkedShank||!s.checkedHolder?' Haste ou porta-ferramenta sem medidas cadastradas.':'');
}

export function adaptiveStrategyName(p){
 if(p.adaptiveStrategy==='trochoidal')return 'Trocoidal (experimental)';
 if(p.adaptiveStrategy==='auto')return 'Adaptativo + trocoidal automático (experimental)';
 return 'Adaptativo (experimental)';
}

export function adaptive2dWarning(result){
 const area=result?.adaptive2d?.remainingBeyondTolerance;
 if(!(area>0))return '';
 return 'Sobras além da tolerância para preservar a carga · '+(area<.001?'< 0.001':area.toFixed(3))+' mm² por camada. Confira a simulação.';
}

const boundedCycles=' O cálculo das voltas atingiu o limite. O adaptativo continuou o desbaste.';

/** @param {Controller} post The controller selected for the project. */
export function adaptive2dStatus(result,post){
 const a=result.adaptive2d,p=result.p;
 const cycles=a.trochoidal?.cycles??0,rotating=['trochoidal','auto'].includes(p.adaptive2dStrategy);
 const mode=a.hybrid?' G61/G64':p.adaptive2dMotion==='continuous'?' G64':' G61';
 const plain=p.adaptive2dStrategy==='auto'&&a.selectedStrategy==='engagement'
  ?' O automático escolheu o adaptativo.':' Somente adaptativo neste percurso.';
 return adaptiveStrategyName({adaptiveStrategy:p.adaptive2dStrategy})+' · '+post.name+(post.supportsToolChanges?mode:'')+
  ' · Carga radial · '+p.step.toFixed(3)+' mm.'+
  (rotating?' Ciclos trocoidais · '+cycles+'.'+(cycles===0?plain:''):'')+
  (a.trochoidal?.bounded?boundedCycles:'')+
  (a.hybrid?' Retrações evitadas · '+(a.avoidedRetracts??0)+'.':'')+
  (a.layoutsCompared>1?' Alternativas comparadas · '+a.layoutsCompared+'.':'')+
  (a.finish?' Passe de acabamento · Área residual estimada por camada · '+a.remainingArea.toFixed(4)+' mm².':'');
}

/** @param {Controller} post The controller selected for the project. */
export function adaptiveEngagementStatus(result,post){
 const a=result.adaptive3d,p=result.p,cycles=a.trochoidal?.cycles??0;
 const continuous=p.adaptiveMotion==='continuous'||p.pathControl==='continuous';
 const cycleInfo=['trochoidal','auto'].includes(p.adaptiveStrategy)
  ?'Ciclos trocoidais · '+cycles+'. '+(cycles===0?'Somente adaptativo neste percurso. ':''):'';
 const layers=a.mainLayers===1?'1 camada principal':a.mainLayers+' camadas principais';
 const steps=a.fineLayers===1?'1 altura de subida nas paredes':a.fineLayers+' alturas de subida nas paredes';
 let motion=' · ';
 if(post.supportsToolChanges){
  motion=continuous?' G64. ':' G61. ';
  if(a.hybrid)motion=' G61/G64 · Retrações evitadas · '+a.avoidedRetracts+' · Junções em G64 · '+a.hybrid.blended+
   ' · Paradas internas · '+a.hybrid.exact+'. ';
 }
 return adaptiveStrategyName(p)+' · '+cycleInfo+layers+' · '+steps+' · '+
  'Carga radial · '+p.adaptiveLoad.toFixed(3)+' mm · Limite de contato lateral · '+a.engagementLimitDegrees.toFixed(1)+'° · '+
  post.name+motion+
  'Volume residual estimado (conservador) · '+a.residualPercent.toFixed(1)+'%.'+
  (a.trochoidal?.bounded?boundedCycles:'')+
  (a.unreachableContours>0?' Há regiões com material restante. Confira a simulação.':'');
}
