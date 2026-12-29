import {indexedInspection,paintCollisionDrawing} from './collision-inspection.js';
import {toWork} from '../cam/engine.js';
import {getLanguage,INTERFACE_LANGUAGES} from '../i18n/i18n.js';

// Keep variable fixture names, coordinates and angles out of DOM translation.
const strings={
 contactOnly:['Somente trecho afetado','Affected segment only','Solo el tramo afectado','Nur betroffener Abschnitt',
  'Solo il tratto interessato','Segment concerné uniquement','Только затронутый участок','Yalnızca ilgili bölüm','Tylko wskazany odcinek','僅顯示受影響的路段'],
 blocked:['Colisão · G-code bloqueado','Collision · G-code blocked','Colisión · G-code bloqueado',
  'Kollision · G-Code gesperrt','Collisione · G-code bloccato','Collision · G-code bloqué',
  'Столкновение · G-код заблокирован','Çarpışma · G kodu engellendi','Kolizja · G-code zablokowany','發生碰撞 · 已禁止輸出 G-code'],
 inspect:['Inspeção · recalcule','Inspection · recalculate','Inspección · recalcule','Prüfung · neu berechnen',
  'Ispezione · ricalcola','Inspection · recalculer','Проверка · пересчитайте','İnceleme · yeniden hesaplayın','Kontrola · przelicz ponownie','檢視碰撞 · 請重新計算'],
 transparent:['Porta-ferramentas translúcido','Translucent holder','Portaherramientas translúcido','Transparenter Halter','Portautensile traslucido','Porte-outil translucide','Полупрозрачный держатель',"Yarı saydam takım tutucu","Półprzezroczysta oprawka",'半透明刀把'],
 normal:['Sem alerta no trecho','No alert on this move','Sin alertas en el tramo','Keine Warnung im Abschnitt','Nessun avviso nel tratto','Aucune alerte sur ce trajet','На участке нет предупреждений',"Bu harekette uyarı yok","Brak alertu na odcinku",'此段無警告'],
 near:['Proximidade','Close approach','Proximidad','Annäherung','Vicinanza','Proximité','Сближение',"Yakın geçiş","Zbliżenie",'距離過近'],
 collision:['Possível colisão','Possible collision','Posible colisión','Mögliche Kollision','Possibile collisione','Collision possible','Возможное столкновение',"Olası çarpışma","Możliwa kolizja",'可能碰撞'],
 margin:['Limite de segurança','Safety limit','Límite de seguridad','Sicherheitsgrenze','Limite di sicurezza','Limite de sécurité','Предел безопасности',"Emniyet sınırı","Limit bezpieczeństwa",'安全界限'],
 pause:['Pausa automática','Auto-paused','Pausa automática','Automatisch pausiert','Pausa automatica','Pause automatique','Автопауза',"Otomatik duraklatıldı","Automatyczne wstrzymanie",'已自動暫停'],
 resume:['Continuar simulação','Resume simulation','Continuar simulación','Simulation fortsetzen','Riprendi simulazione','Reprendre la simulation','Продолжить симуляцию',"Simülasyonu sürdür","Kontynuuj symulację",'繼續模擬'],
 missing:['Verificação parcial. Falta informar','Partial check. Missing','Verificación parcial. Falta','Teilprüfung. Fehlend','Verifica parziale. Manca','Contrôle partiel. Manque','Неполная проверка. Не задано',"Kısmi kontrol. Eksik bileşenler","Weryfikacja częściowa. Nie podano",'部分檢查。缺少'],
 cutter:['Fresa','Cutter','Fresa','Fräser','Fresa','Fraise','Фреза',"Kesici","Frez",'銑刀'],
 body:['Corpo da fresa','Cutter body','Cuerpo de la fresa','Fräserkörper','Corpo della fresa','Corps de fraise','Корпус фрезы',"Kesici gövdesi","Korpus frezu",'刀身'],
 bearing:['Rolamento','Bearing','Rodamiento','Kugellager','Cuscinetto','Roulement','Подшипник',"Rulman","Łożysko",'軸承'],
 neck:['Pescoço','Neck','Cuello','Hals','Collo','Col','Шейка',"Boyun","Szyjka",'刀頸'],
 shank:['Haste','Shank','Mango','Schaft','Gambo','Queue','Хвостовик',"Sap","Chwyt",'柄部'],
 holder:['Porta-ferramentas','Holder','Portaherramientas','Halter','Portautensile','Porte-outil','Держатель',"Tutucu","Oprawka",'刀把'],
 reach:['Balanço','Stickout','Voladizo','Auskraglänge','Sporgenza','Sortie d’outil','Вылет',"Takım çıkıntısı","Wysięg",'伸出長度'],
 stock:['Material restante','Remaining stock','Material restante','Restmaterial','Materiale residuo','Matière restante','Остаток заготовки',"Kalan malzeme","Pozostały materiał",'殘料'],
 chuck:['Placa','Chuck','Plato','Spannfutter','Mandrino','Mandrin','Патрон',"Ayna","Uchwyt",'夾頭'],
 jaws:['Castanhas','Jaws','Mordazas','Spannbacken','Griffe','Mors','Кулачки',"Ayna ayakları","Szczęki",'夾爪'],
 tailstock:['Contraponto','Tailstock','Contrapunto','Reitstock','Contropunta','Contre-pointe','Задняя бабка',"Gezer punta","Konik",'尾座'],
 tip:['Ponta do contraponto','Tailstock tip','Punta del contrapunto','Reitstockspitze','Punta della contropunta','Pointe de contre-pointe','Центр задней бабки',"Punta ucu","Kieł konika",'尾座頂心'],
 fixture:['Fixador','Fixture','Fijación','Spannmittel','Fissaggio','Bridage','Крепление',"Bağlama elemanı","Mocowanie",'夾治具'],
 scope:['Alerta a 1 mm do limite. O material é verificado na resolução e na área simuladas. Apenas componentes cadastrados.','Warn within 1 mm of the limit. Stock checks use the simulated resolution and area. Only configured components are included.','Aviso a 1 mm del límite. El material se verifica en el área y la resolución simuladas. Solo componentes configurados.','Warnung 1 mm vor dem Grenzwert. Materialprüfung im simulierten Bereich und Raster. Nur eingetragene Komponenten.','Avviso a 1 mm dal limite. Verifica del materiale alla risoluzione e nell’area simulate. Solo componenti configurati.','Alerte à 1 mm de la limite. Matière contrôlée dans la zone et à la résolution simulées. Composants configurés uniquement.','Предупреждение за 1 мм до предела. Проверка материала в области моделирования с заданным разрешением. Только заданные компоненты.',"Sınıra 1 mm kaldığında uyar. Malzeme kontrollerinde simülasyonun çözünürlüğü ve alanı kullanılır. Yalnızca tanımlanmış bileşenler dahildir.","Alert 1 mm przed limitem. Materiał jest sprawdzany w symulowanej rozdzielczości i obszarze. Tylko zapisane komponenty.",'距界限 1 mm 內即警告。素材依模擬的解析度與範圍檢查。只檢查已建檔的組件。']
};
export function simulationAlertStyle(sim){
 const safety=sim.safety,hit=safety.event;
 return {component:hit?.component,level:hit?hit.collision?'collision':'near':safety.tool(sim.currentParameters).missing.length?'unknown':'normal'};
}
export function updateSimulationAlert(sim,doc){
 const get=id=>doc.getElementById(id),panel=get('sim-safety');
 if(!panel)return;
 const safety=sim?.safety,banner=get('sim-contact');
 banner.hidden=!safety?.event||get('sim-timeline').hidden;
 panel.hidden=!safety;
 if(!safety)return;
 const lang=INTERFACE_LANGUAGES.indexOf(getLanguage()),t=k=>strings[k]?.[lang]??strings[k]?.[1]??k;
 const set=(id,value)=>{const el=get(id);if(el.textContent!==value)el.textContent=value;};
 const {level}=simulationAlertStyle(sim),hit=safety.event;
 const {missing,mounted:p}=safety.tool(sim.currentParameters);
 if(panel.dataset.level!==level)panel.dataset.level=level;
 const header=level==='unknown'?'':level==='collision'?(safety.paused?t('pause')+' · ':'')+t(hit.conservative?'margin':'collision'):t(level);
 set('sim-alert-title',header);
 const pair=hit?t(hit.component)+' / '+(hit.name||t(hit.obstacle))+(hit.jaw?' '+hit.jaw:''):'';

 let position='';
 if(hit?.collision){
  const local=toWork(sim.position,sim.result.origin);
  const xyz=sim.machinePoint?sim.machinePoint(local):local;
  position=xyz.map((v,i)=>'XYZ'[i]+v.toFixed(2)).join(' ');
  if(sim.indexed)position+=(sim.options?.machine?.rotaryA?.orientation==='B'?' B':' A')+sim.angle.toFixed(2)+'°';
 }
 if(!banner.hidden){
  if(banner.dataset.level!==level)banner.dataset.level=level;
  set('sim-contact',header+' · '+pair);
 }
 set('sim-alert-hit',[pair,position].filter(Boolean).join(' · '));
 set('sim-alert-missing',missing.length?t('missing')+' '+missing.map(t).join(', '):'');
 set('sim-alert-option',t('transparent')+(p.holderDiameter&&p.holderLength&&p.reach?' · Ø'+p.holderDiameter+' × '+p.holderLength+' mm':''));
 get('sim-transparent').disabled=missing.includes('holder')||!get('sim-show-tool').checked;
 if(panel.title!==t('scope'))panel.title=t('scope');
 set('sim-alert-scope',t('scope'));
 if(safety.paused)set('sim-play','▶ '+t('resume'));
}

export function collisionLabel(drawing,language=getLanguage()){
 const index=INTERFACE_LANGUAGES.indexOf(language);
 const t=k=>Object.hasOwn(strings,k)?strings[k][index]??strings[k][1]:k;
 const h=drawing?.hits?.[0];
 if(!h)return t('blocked')+' · '+t('inspect');
 const part=h.fixtureName??(t(h.part)+(h.jaw?' '+h.jaw:''));
 const where=Number.isFinite(h.angle)?' · '+h.angle+'°':'';
 const limit=h.conservative||h.arcEnvelope||h.safetyMargin>0?' · '+t('margin'):'';
 return t('blocked')+' · '+t(h.component)+' × '+part+where+limit+(drawing.contactOnly?' · '+t('contactOnly'):'');
}

// A drawing is scoped to its draft or saved operation. Only the boolean
// survives a file round trip. Restored paths must be recomputed by CAM.
export function createCollisionInspector(doc){
 const banner=doc.getElementById('sim-contact');
 let draft=null;
 function begin(drawing){
  draft=drawing??null;
  if(draft)doc.getElementById('showpath').checked=true;
 }
 function valid(row){
  return !row.result&&row.collisionBlocked&&!row.needsAreaReview&&(!row.staleReason||row.staleReason==='blocked-collision');
 }
 function active(rows,editingId,dirty,angle){
  if(draft)return [draft];
  return rows.flatMap(row=>{
   if(!valid(row)||(editingId==null?row.selected===false:row.id!==editingId||dirty))return [];
   const drawing=row.staleReason==='blocked-collision'?row.inspection:null;
   if(drawing&&drawing.angle!=null&&drawing.angle!==angle)return [];
   return [drawing??{state:'blocked-collision'}];
  });
 }
 function show(items){
  if(!banner)return;
  if(items.length){
   banner.hidden=false;
   banner.dataset.level='collision';
   banner.dataset.inspection='1';
   const message=collisionLabel(items[0]);
   if(banner.textContent!==message)banner.textContent=message;
  }else if(banner.dataset.inspection){
   delete banner.dataset.inspection;
   banner.hidden=true;
  }
 }
 return {
  valid,begin,get draft(){return draft;},
  mark(node,entry){
   node.setAttribute('data-i18n-skip','');
   node.style.color='#ff827b';
   node.textContent=collisionLabel(entry.staleReason==='blocked-collision'?entry.inspection:null);
   node.title=node.textContent;
  },
  verify(r,verify,segments){
   try{verify();}
   catch(error){
    if(error.rotaryHit?.kind==='collision'){
     error.inspection??=indexedInspection(error.rotaryHit,r,segments);
    }
    throw error;
   }
  },
  reset(){draft=null;show([]);},
  label:collisionLabel,
  current(rows,id,dirty,angle,hidden){
   const items=hidden?[]:active(rows,id,dirty,angle);
   show(items);
   return items;
  },
  paint(ctx,project,items){
   for(const drawing of items)if(drawing.blocks)paintCollisionDrawing(ctx,project,drawing);
  },
  blocked(drawing=draft){
   return drawing?{inspection:drawing,collisionBlocked:true,staleReason:'blocked-collision',result:null}:{};
  }
 };
}
