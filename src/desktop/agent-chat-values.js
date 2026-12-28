// @ts-check
import {translateText} from '../i18n/i18n.js';

// Source labels from the machining controls. Reuse the active interface catalog and units.
const cutting={
 centers:'Centros',cavitySeeds:'Cavidades',drillCycle:'Ciclo',drillRetract:'Retração · mm',drillPeck:'Passo vertical · mm',
 contourMultiLayer:'Múltiplas passadas',bodyRef:'Corpo',automatic:'Atualização automática',scale:'Escala',thickness:'Espessura · mm',
 blank:'Bloco',pockets:'Cavidades',holes:'Furos',radius:'Raio · mm',
 tool:'Geometria',
 diameter:'Diâmetro · mm',
 flute:'Corte útil · mm',
 flutes:'Número de cortes',
 taperAngle:'Ângulo por lado · °',
 reach:'Comprimento livre · mm',
 shankDiameter:'Ø haste · mm',
 feed:'Avanço · mm/min',
 plunge:'Mergulho · mm/min',
 rpm:'Rotação · rpm',
 feedPerTooth:'Avanço por dente · mm/dente',
 cuttingSpeed:'Velocidade de corte Vc · m/min',
 safe:'Altura de segurança · mm',
 step:'Passo lateral · mm',
 depth:'Camada máxima · mm',
 allowance:'Sobremetal · mm',
 meshTolerance:'Tolerância do percurso · mm',
 resolution:'Resolução · mm',
 areaMode:'Limitar pela área',
 areaFaces:'Faces selecionadas',
 originRef:'Referência XY do zero',
 originPoint:'Origem G54',
 originZ:'Referência Z do zero',
 originAxis:'Direção de X positivo',
 originGeometry:'Origem',
 point:'Coordenadas · mm',
 dxfPocketIslands:'Ilhas preservadas',
 islands:'ilhas',
 dxfProfileIds:'Perfil DXF',
 adaptive2dStrategy:'Estratégia de desbaste',
 adaptive2dMotion:'Movimento no Mach3',
 adaptive2dCircular:'Modo de passadas circulares',
 adaptive2dHelixDiameter:'Diâmetro da hélice · mm',
 adaptive2dFinish:'Passe de acabamento',
 adaptive2dReserve:'Reserva para acabamento · mm',
 optimizeAdaptiveLinks:'Otimizar ligações',
 fixtures:'Fixadores',
 holderDiameter:'Ø porta-ferramenta · mm',
 holderLength:'Comprimento do porta-ferramenta · mm',
 type:'Tipo',
 width:'Largura · mm',
 height:'Altura · mm',
 pitch:'Passo · mm',
 operations:'Operações',
 selectionRefs:'Seleção',
 selectionRef:'Seleção',
 toolIds:'Ferramentas',
 assemblyIds:'Montagem',
 postId:'PÓS-PROCESSADOR',
 toolpathIds:'Percursos das operações',
 view:'Vista 3D',
 play:'Reproduzir',
 replaceExisting:'Substituir',
 newProject:'Novo projeto',
 modelId:'Modelo',
 format:'Formato do modelo',
 unit:'Unidade de origem',
 limitTopRef:'Referência do limite superior',
 limitTopOffset:'Deslocamento · mm',
 limitBottomRef:'Referência do limite inferior',
 limitBottomOffset:'Deslocamento · mm',
 faceMultiPass:'Múltiplas passagens',
 faceMarginX:'Margem externa X · mm',
 faceMarginY:'Margem externa Y · mm',
 faceExtraPasses:'Passagens extras abaixo do topo',
 facePattern:'Padrão de faceamento',
 faceExtension:'Extensão além da fresa · mm',
 direction:'Direção',
 adaptiveLoad:'Passo lateral XY · mm',
 adaptiveFineStep:'Subida nas paredes · mm',
 adaptiveHelixDiameter:'Diâmetro da hélice · mm',
 adaptiveRampAngle:'Ângulo da rampa · °',
 restMachining:'Usar estoque das operações anteriores',
 contourHeight:'Altura do corte',
 silhouetteSide:'Lado da silhueta',
 profilePassMode:'Passagens em profundidade',
 profileWidth:'Largura adicional · mm',
 profileRampAngle:'Ângulo da rampa · °',
 profileRampStep:'Descida máxima por volta · mm',
 profileRampFeed:'Avanço da rampa · mm/min',
 profileFinishTurns:'Voltas de acabamento',
 profileTabs:'Guias de fixação',
 profileTabShape:'Forma da guia',
 profileTabWidth:'Largura da guia · mm',
 profileTabHeight:'Altura da guia · mm',
 profileTabPosition:'Posicionamento das guias',
 profileTabSpacing:'Distância entre guias · mm',
 profileTabCount:'Quantidade por contorno',
 parallelAngle:'Ângulo dos passes · °',
 smoothPath:'Suavizar percurso',
 smoothingTolerance:'Tolerância da suavização · mm'
};
const common=new Set([
 'operationId','operationIds','projectId','expectedRevision','parameters','name','toolNumber','toolId',
 'machineId','materialId','setup','stockSize','rotation','top','bottomMargin',
 'draftId','jobId','planId','policyId','intentId','contractVersion','catalogVersion','baseRevision','candidate',
 'sourceRef','bodyId','mode','frame','workOffset','reportId','compareToReportId','presetId','stale'
]);

function label(key,words,language,path){
 if(key==='depth'&&/^(fixtures|operations|blank.pockets)\[/.test(path))return translateText('Profundidade · mm',language);
 if(key==='clearance')return words.clearance+' · mm';
 if(['x','y','z'].includes(key))return key.toUpperCase()+' · mm';
 if(key==='setupId')return words.setup;
 if(key==='id')return 'ID';
 if(key==='access')return words.direction;
 if(Object.hasOwn(cutting,key)){
  const title=translateText(cutting[key],language);
  if(key==='limitTopOffset'||key==='limitBottomOffset'){
   const ref=key==='limitTopOffset'?cutting.limitTopRef:cutting.limitBottomRef;
   return translateText(ref,language)+' › '+title;
  }
  return title;
 }
 if(key==='marginX'||key==='marginY')return words.margin+' '+key.at(-1)+' · mm';
 if(key==='operation')return words.operationId;
 if(key==='presetMaterial')return words.materialId;
 if(key==='rotation')return words.rotation+' · °';
 if(['top','bottomMargin','stockSize'].includes(key))return words[key]+' · mm';
 if(['originX','originY','originZValue'].includes(key))return 'G54 '+key[6]+' · mm';
 return common.has(key)?words[key]:key;
}

export function approvalValues(item,words,language){
 const fields=item.summary?.fields??[];
 const lines=[];
 for(const {path,value,list} of fields){
  let unit='';
  const parts=path.split('.').map(part=>{
   const [key,index]=part.split('[');
   const [title,suffix]=label(key,words,language,path).split(' · ');
   unit=suffix;
   return title+(index?' ['+index:'');
  });
  let shown=value===null?'—':typeof value==='boolean'?(value?words.yes:words.no):String(value);
  if(list)shown+=' '+words.items;
  else if(path==='operationId'||path.startsWith('operationIds[')){
   const name=item.names?.get(value);
   shown='#'+shown+(name?' · '+name:'');
  }else if(unit&&typeof value==='number')shown+=' '+unit;
  lines.push(parts.join(' › ')+'  '+shown);
 }
 if(item.summary?.omitted)lines.push('… '+words.omitted);
 return lines;
}
