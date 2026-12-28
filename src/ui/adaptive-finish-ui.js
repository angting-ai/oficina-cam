// @ts-check
// Only the active planar strategy contributes to the operation. In particular,
// an old job or a disabled finish must not serialize a hidden reserve.
export function readAdaptivePasses($,p,draft){
 const strategy=$('roughing2dStrategy').value;
 if(['engagement','trochoidal','auto'].includes(strategy)&&!draft.legacy){
  p.adaptive2dStrategy=strategy;
  p.adaptive2dMotion=$('adaptive2dMotion').value;
  const helix=$('adaptive2dHelixDiameter').value.trim();
  if(helix!=='')p.adaptive2dHelixDiameter=Number(helix);
  if($('adaptive2dFinish').checked){
   p.adaptive2dFinish=true;
   const value=$('adaptive2dReserve').value.trim();
   if(value!=='')p.adaptive2dReserve=Number(value);
  }
 }else{
  if($('optimizeAdaptiveLinks').checked)p.optimizeAdaptiveLinks=true;
  if(draft.circular!==undefined)p.adaptive2dCircular=draft.circular;
 }
}

export function syncAdaptiveFinishUI($,active,unsupportedSetup,vector){
 const control=$('adaptive2dFinish');
 const enabled=active&&control.checked;
 const supported=!unsupportedSetup&&$('tool').value==='flat'&&$('adaptive2dMotion').value!=='continuous';
 control.disabled=!enabled&&!supported;
 $('adaptive2d-finish-incompatible').hidden=supported;
 $('adaptive2d-finish-floor').hidden=vector;
 $('adaptive2d-finish-vector').hidden=!vector;
 $('adaptive2d-finish-fields').hidden=!active;
 $('adaptive2d-finish-details').hidden=!enabled;
 $('adaptive2dReserve').required=enabled;
 if(!enabled)return;
 // The reserve and both indications are always in mm. The allowance control
 // exposes its canonical mm value even when editing in inches.
 const show=value=>value.trim()&&Number.isFinite(Number(value))?Number(value)+' mm':'—';
 $('adaptive2d-reserve-preview').textContent=show($('adaptive2dReserve').value);
 $('adaptive2d-wall-preview').textContent=show($('allowance').value);
}
