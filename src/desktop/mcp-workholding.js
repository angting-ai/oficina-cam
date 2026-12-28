// @ts-check
import {validateFixtures,componentGeometry} from '../safety/fixtures.js';
import {validateMachineProfile,machineHolderKey} from '../machines/machine-profile.js';
import {withMachineHolder} from '../machines/machine-tool.js';
import {projectLabel} from '../application/project-access.js';

function requireValue(condition,message,code='INVALID_ARGUMENT'){
 if(!condition)throw Object.assign(Error(message),{code});
}

// Native fixtures use the oriented model, not the work offset. Never assume the
// defaults offered by the manual editor are physical measurements.
function fixtureChanges(existing,items,mode){
 const ids=new Set();
 const additions=[];
 const updated=existing.slice();
 for(const item of items){
  requireValue(!ids.has(item.id),'Each fixture ID must occur once.');
  ids.add(item.id);
  const index=existing.findIndex(row=>row.id===item.id);
  if(mode==='edit')requireValue(index>=0,'Use an existing fixture ID for edits.','FIXTURE_NOT_FOUND');
  else requireValue(index<0,'That fixture already exists. Use edit to replace it explicitly.','FIXTURE_EXISTS');
  requireValue(projectLabel(item.name).trim(),'Supply a short fixture label, not a file path.');
  const {width,depth,diameter}=item;
  if(item.type==='box')requireValue(width&&depth&&!diameter,'Boxes need width and depth, without diameter.');
  else requireValue(diameter&&!width&&!depth,'Cylinders need diameter, without width or depth.');
  if(index>=0)updated[index]=item;
  else additions.push(item);
 }
 return validateFixtures([...updated,...additions]);
}

export function workholdingChange(state,args){
 const {holderDiameter,holderLength,mode,frame}=args;
 const hasHolder=holderDiameter!==undefined||holderLength!==undefined;
 requireValue(hasHolder||args.fixtures?.length,'Supply measured fixtures or both holder dimensions.');
 requireValue(args.fixtures?.length?frame==='model':!frame&&!mode,'Fixture positions require frame model.');
 if(hasHolder)requireValue(holderDiameter&&holderLength,'Provide both measured holderDiameter and holderLength in mm.');
 const machine=validateMachineProfile(hasHolder?{...state.machine,holderDiameter,holderLength}:state.machine);
 const before=validateFixtures(state.fixtures);
 const fixtures=fixtureChanges(before,args.fixtures??[],mode);
 const changed=machineHolderKey(machine)!==machineHolderKey(state.machine)||JSON.stringify(before)!==JSON.stringify(fixtures);
 if(!changed)return null;
 const entries=state.entries.map(entry=>({...entry,result:null,staleReason:'MCP: workholding changed'}));
 return {machine,fixtures,entries,geometryChanged:true,model:state.model,setup:state.setup,rotation:state.rotation,name:state.name};
}

export function mountingReview(entries,machine){
 const incomplete=[];
 const mounting=entries.map(({id,parameters,result})=>{
  const p=withMachineHolder(result?.p??parameters,machine);
  const {missing,components}=componentGeometry(p);
  if(missing.length)incomplete.push({operationId:id,missing});
  const absent=['holderDiameter','holderLength','reach','shankDiameter'].filter(key=>
   !p[key]&&(key!=='shankDiameter'||missing.includes('shank')));
  return {operationId:id,holderDiameter:p.holderDiameter,holderLength:p.holderLength,
   reach:p.reach??null,shankDiameter:p.shankDiameter??null,missingMeasurements:absent,
   holderPositionKnown:components.some(part=>part.name==='holder')};
 });
 return {mounting,incomplete};
}

// Only the operator chooses the destination. Do not expose local paths, raw
// errors, file handles, recovery copies, or a silent overwrite to a client.
export async function requestProjectSave(ports,state,current){
 requireValue(typeof ports.saveAs==='function','Use Save as in the desktop application.','SAVE_UNAVAILABLE');
 const valid=()=>current()&&ports.activeProjectId()===state.id&&ports.state(state.id)?.revision===revision;
 const revision=state.revision;
 let outcome;
 try{outcome=await ports.saveAs(valid);}
 catch{throw Object.assign(Error('Could not save. Review the local dialog.'),{code:'SAVE_FAILED'});}
 requireValue(current(),'The save request expired. Check the app before retrying.','REQUEST_EXPIRED');
 requireValue(valid(),'Project changed. Check the file and refresh the project.','REVISION_CONFLICT');
 requireValue(!outcome?.cancelled,'The operator cancelled Save as.','SAVE_CANCELLED');
 requireValue(outcome?.ok&&outcome.fileSaved===true,'No confirmed file write. Review the project in Oficina CAM.','SAVE_FAILED');
 return {projectId:state.id,revision,saved:true};
}
