import {createChatUndo} from './agent-chat-undo.js';
import {reviewOrigin,originReviewMessage} from '../geometry/origin-geometry.js';
import {createCalculationJobs} from '../application/calculation-jobs.js';
import {plungeReview} from '../application/plunge-review.js';
import {inputFailure} from '../application/input-failure.js';
import {applyCuttingParameters,resolveNativeOperation} from '../application/operation-resolution.js';
import {inputTools,liveStrategies,MCP_TOOLS,MCP_STL_MAX_BYTES,MCP_STL_MAX_BASE64,mcpOperationSchema,validateMCPInput} from './mcp-schema.js';
import {decodeModelBytes} from '../importers/model-import.js';
import {parseSTL,validate,rotateModel,resolveOrigin} from '../cam/engine.js';
import {detectCavity,cavitySectionOpenings} from '../cam/3d/cavity.js';
import {mountingReview,requestProjectSave,workholdingChange} from './mcp-workholding.js';
import {localReviewPlan,localOutputReference,localOutputSelection} from '../application/local-output.js';
import {createProgram,operationNames,invalidateMachiningDependencies} from '../postprocessors/program.js';
import {validateOperationParameters} from '../projects/project.js';
import {checkStockSequence,assistedStockHistory} from '../projects/configuration-work.js';
import {createProjectAccess,describeProject,projectLabel} from '../application/project-access.js';
import {defaultToolForOperation} from '../tools/tool-library.js';
import {presetProposal} from '../tools/preset-library.js';
import {updateSetupParameters,rotateOperationRegions} from '../projects/setup-update.js';
import {validateMachineProfile,machineHolderKey} from '../machines/machine-profile.js';

const transportError='The MCP Base64 transport accepts up to 25 MiB before encoding. Import larger STL files locally.';
const mcpTools=new Map(MCP_TOOLS.map(tool=>[tool.name,tool]));
const toolFields=['tool','diameter','flute','flutes','taperAngle','reach','shankDiameter','feed','plunge','rpm'];
const artifactLimit=64*1024*1024,cacheLimit=128*1024*1024,artifactLifetime=30*60*1000;
function failure(code,message){return Object.assign(Error(message),{code});}
function mcpAssert(value,code,message){if(!value)throw failure(code,message);}
function output(value){return {content:[{type:'text',text:JSON.stringify(value)}],structuredContent:value};}
function safeFilename(name,extension){return (String(name).replace(/[<>:"/\\|?*\u0000-\u001f]/g,'-').replace(/[.\s]+$/,'').slice(0,100)||'oficina-cam')+extension;}
export const describeMCPProject=describeProject;

// Internal software parity only. Never return this through a dispatcher or artifact.
export function prepareLocalProgram(s,args={},language){
 const {post,fixtureCheck,...output}=localOutputReference(s,{...args,language},artifactLimit);
 return {...output,name:safeFilename(s.name,'.'+post.extension),projectId:s.id,postProcessor:post.name,
  postProcessorId:post.id,softwareOnly:true,...(fixtureCheck?{fixtureCheck}:{})};
}

const ncDenied='NC output is local only. Review and export the program in Oficina CAM.';
const artifactErrors={
 NC_ACCESS_DENIED:ncDenied,
 ARTIFACT_NOT_FOUND:'Artifact unavailable. Export the project again.',
 INVALID_OFFSET:'Use the nextOffset from the previous read.',
 INVALID_ARGUMENT:'Check the project or artifact arguments.',
 APP_BUSY:'Wait for the application to finish.',
 PROJECT_NOT_FOUND:'Unknown project. Call list_projects.',
 PROJECT_ACCESS_DENIED:'Approve this project copy locally in Oficina CAM.',
 SETUP_NOT_FOUND:'Unknown setup. Refresh the project.',
 REVISION_CONFLICT:'Project changed. Refresh the project.',
 EXPORT_TOO_LARGE:'Use the application export dialog.',
 REQUEST_EXPIRED:'Refresh the MCP connection.'
};

// UI integration is a narrow adapter. Geometry/planning/export still use the
// exact same validators and post-processor as manual programming.
export function createMCPApplication(ports,{uuid=()=>crypto.randomUUID(),now=()=>Date.now(),...tabs}={}){
 const bodies=new Map(),externalHistory=[];
 const reversible=new Set(['update_workholding','receive_model','import_stl','update_setup','add_operation','update_operation',
  'remove_operation','reorder_operations','select_operations','calculate_operations']);
 const undo=createChatUndo(ports,tabs);
 let mutating=false,confirming=false,artifactGeneration=0,artifactSession,artifactPolicy;
 const jobs=ports.jobs??createCalculationJobs({uuid,now}),artifacts=new Map();
 let inputs,loading;
 function bindArtifacts({generation,session,allowChanges}){
  mcpAssert(session&&typeof session==='object'&&Number.isSafeInteger(generation)&&generation>0&&generation>=artifactGeneration,'REQUEST_EXPIRED','Refresh the MCP connection before requesting project artifacts.');
  if(generation!==artifactGeneration||session!==artifactSession||allowChanges!==artifactPolicy){
   artifacts.clear();artifactGeneration=generation;artifactSession=session;artifactPolicy=allowChanges;
  }
 }
 const state=id=>{const s=ports.state(id);mcpAssert(s,'PROJECT_NOT_FOUND','Unknown projectId. Call list_projects.');return s;};
 const current=context=>context.isCurrent?.()!==false&&!context.signal?.aborted&&now()<(context.sessionExpiresAt??Infinity);
 const ensure=context=>mcpAssert(current(context),'REQUEST_EXPIRED','The request expired or MCP access was changed. Read the project again before retrying.');
 function checkTarget(args,{active=true,revision=true}={}){const s=state(args.projectId);if(active)mcpAssert(s.active,'PROJECT_NOT_ACTIVE','Activate this project explicitly before changing it.');if(revision)mcpAssert(s.revision===args.expectedRevision,'REVISION_CONFLICT','Project changed. Call get_project and use its current revision.');return s;}
 function idle({simulation=false}={}){const reason=ports.busy({simulation});mcpAssert(!reason,'APP_BUSY',reason||'The application is busy.');}
 function defaults(s,strategy){
  const t=defaultToolForOperation(ports.libraries().tools,strategy),p={...s.defaults,...s.setup,operation:strategy,...Object.fromEntries(toolFields.map(key=>[key,t[key]??(['reach','shankDiameter'].includes(key)?null:key==='flutes'?2:5)])),libraryToolId:t.id??'',
   allowance:['parallel','contours2d','profile2d','face'].includes(strategy)?0:.4,areaMode:['contours2d','profile2d'].includes(strategy)?'silhouette':'stock',areaFaces:[],areaCavities:[],faceSelectionMode:'curved',pathControl:'continuous',meshMode:'adaptive',
   parallelAngle:0,contourHeight:'previous',silhouetteSide:strategy==='profile2d'?'outside':'inside',faceMultiPass:false,faceZ:0,faceZRef:'stock-top',faceMarginX:0,faceMarginY:0,faceExtraPasses:1,
   restMachining:false,smoothPath:false,smoothingTolerance:.01,profileTabs:false,profilePassMode:'multiple',profileWidth:0,profileRampAngle:2,profileTabShape:'rectangular',profileTabWidth:4,profileTabHeight:1,profileTabPosition:'distance',profileTabSpacing:32,profileTabCount:4,profileTabPoints:[]};
  // Resolve continuous ramp defaults only after tool, preset and plunge overrides.
  delete p.profileRampStep;delete p.profileRampFeed;delete p.profileFinishTurns;
  if(strategy==='drill')Object.assign(p,{drillAngle:t.drillAngle,drillCycle:'simple',drillPeck:2,drillRetract:1,allowance:0});
  if(strategy==='adaptive2d')Object.assign(p,{adaptive2dStrategy:'auto',adaptive2dMotion:'hybrid',adaptive2dHelixDiameter:t.diameter*.5,
   adaptiveLoad:t.diameter*.25,adaptiveRampAngle:2,allowance:0});
  p.step=Math.min(p.step,t.diameter*.8);return {parameters:p,toolNumber:t.toolNumber};
 }
 function operationCandidate(s,args,previous,context){
  const strategy=previous?.parameters.operation??args.operation;
  const base=previous?{parameters:structuredClone(previous.parameters),toolNumber:previous.toolNumber}:defaults(s,strategy);
  let p=updateSetupParameters(base.parameters,s.setup),toolNumber=args.toolNumber??base.toolNumber;
  const libraries=ports.libraries();
  if(args.toolId){
   const t=libraries.tools.find(item=>item.id===args.toolId);mcpAssert(t,'TOOL_NOT_FOUND','Unknown toolId. Call get_libraries.');
   for(const key of toolFields)p[key]=t[key]??(['reach','shankDiameter'].includes(key)?null:key==='flutes'?2:5);
   if(strategy==='drill')p.drillAngle=t.drillAngle;
   if(strategy==='face')for(const key of ['cornerRadius','leadAngle','bodyDiameter','bodyLength']){
    if(t[key]!==undefined)p[key]=t[key];else delete p[key];
   }
   p.libraryToolId=t.id;if(args.toolNumber===undefined)toolNumber=t.toolNumber;
  }
  if(args.presetMaterial){const preset=libraries.presets.find(item=>item.toolId===p.libraryToolId&&item.material===args.presetMaterial);mcpAssert(preset,'PRESET_NOT_FOUND','No preset for this tool/material.');const proposal=presetProposal(preset,p,{tools:libraries.tools});mcpAssert(!proposal.blocked,'PRESET_INCOMPATIBLE',proposal.blocked);Object.assign(p,proposal.changes);}
  const patch=args.parameters??{};
  if(strategy==='face'){
   p=resolveNativeOperation(strategy,1,{channel:'mcp',mode:s.rotary?'rotary':s.assembly?'assembly':'xyz',model:s.model,snapshot:p,
    authorize:()=>context.allowChanges===true&&current(context)&&s.active&&!s.pendingEdits},patch);
  }else{
   validateMCPInput(patch,mcpOperationSchema(strategy),'parameters');
   p=applyCuttingParameters(p,patch);
  }
  if(p.cavitySeeds){
   mcpAssert(!s.model.dxf&&!patch.areaFaces&&(!patch.areaMode||patch.areaMode==='cavity'),
    'GEOMETRY_REQUIRED','Use model XY seeds without area overrides.');
   p.areaMode='cavity';
   p.areaFaces=[];
   p.areaCavities=p.cavitySeeds.map(point=>{
    const cavity=detectCavity(s.model,point);
    mcpAssert(!cavity.clippedToModelBounds,'GEOMETRY_REQUIRED','Confirm open boundaries in the editor.');
    return cavity;
   });
   delete p.cavitySeeds;
  }
  if(strategy==='drill'){
   const drill=libraries.tools.find(t=>t.id===p.libraryToolId&&t.tool==='drill');
   mcpAssert(drill&&p.tool==='drill'&&drill.diameter===p.diameter&&drill.flute===p.flute&&drill.drillAngle===p.drillAngle,
    'TOOL_NOT_FOUND','Select a matching library drill by toolId.');
   mcpAssert(previous||patch.limitBottomRef==='custom'&&patch.limitBottomOffset<0,'INVALID_ARGUMENT',
    'Specify a negative custom final tip Z relative to the model top. No automatic breakthrough.');
   if(p.centers)p.drillHoles=p.centers.map(({x,y})=>({kind:'manual',xy:[x,y]}));
   delete p.centers;
   mcpAssert(p.drillHoles?.length,'GEOMETRY_REQUIRED','Provide centers [{x,y}].');
  }
  if(strategy==='profile2d'){
   // Editing a ramp must not replace the selected contour with the entire silhouette.
   if(p.profilePassMode==='continuous'){
    p.profileRampStep??=.5;p.profileRampFeed??=p.plunge;p.profileFinishTurns??=1;
   }else if(!previous||(patch.areaMode!==undefined&&patch.areaMode!==previous.parameters.areaMode)){
    p.areaMode='silhouette';p.areaFaces=[];
   }
  }
  if(strategy!=='face'){p=validateOperationParameters(p,s.model.triangles.length);validate(p,s.model);}
  if(p.areaMode==='faces')mcpAssert(p.areaFaces?.length,'GEOMETRY_REQUIRED','Select faces in the interface or supply valid triangle IDs.');
  // Existing cavity chains are retained, but MCP cannot invent unverified ones.
  if(p.areaMode==='cavity')mcpAssert(p.areaCavities?.length,'GEOMETRY_REQUIRED','Select cavities in the interface before updating this operation.');
  mcpAssert(!previous?.needsAreaReview,'GEOMETRY_REVIEW_REQUIRED','Review and confirm the changed model selection in the interface.');
  return {id:previous?.id??s.nextOperationId,coolant:previous?.coolant,name:args.name?.trim()||previous?.name||operationNames[strategy],toolNumber,selected:previous?.selected!==false,parameters:p,result:null,needsAreaReview:false,staleReason:'MCP: parâmetros alterados'};
 }
 function pruneArtifacts(){for(const [id,item]of artifacts)if(now()-item.createdAt>=artifactLifetime)artifacts.delete(id);}
 function artifactLease({generation,session,allowChanges,signal,sessionExpiresAt}){
  return ()=>generation===artifactGeneration&&session===artifactSession&&!signal?.aborted&&now()<(sessionExpiresAt??Infinity)&&allowChanges===artifactPolicy;
 }
 async function projectArtifact(args,context){
  idle({simulation:true});
  const s=state(args.projectId),valid=artifactLease(context);
  const access=createProjectAccess(ports,{caller:'mcp',action:'export_project',grant:async request=>{
   if(request.scope!=='project.read'||typeof context.confirmProjectCopy!=='function')return;
   mcpAssert(!confirming,'APP_BUSY','A copy request is pending.');
   confirming=true;
   try{
    const ok=await context.confirmProjectCopy(request);
    ensure(context);
    mcpAssert(valid(),'REQUEST_EXPIRED','Session changed.');
    idle({simulation:true});
    if(ok===true)return valid;
   }finally{confirming=false;}
  }});
  const {text,name,projectId,revision,recheck}=await access.copy({projectId:s.id,setupId:args.setupId??s.setupId,
   expectedRevision:args.expectedRevision??s.revision});
  recheck();
  ensure(context);
  const bytes=new TextEncoder().encode(text);mcpAssert(bytes.length<=artifactLimit,'EXPORT_TOO_LARGE','Export exceeds64MiB. Use the application export dialog.');pruneArtifacts();
  let total=[...artifacts.values()].reduce((n,item)=>n+item.bytes.length,0);
  while(artifacts.size>=4||total+bytes.length>cacheLimit){const key=artifacts.keys().next().value;total-=artifacts.get(key).bytes.length;artifacts.delete(key);}
  const item={artifactId:uuid(),kind:'ofcam',projectId,revision,name:safeFilename(name,'.ofcam'),mimeType:'application/json',byteLength:bytes.length,createdAt:now(),bytes};artifacts.set(item.artifactId,{...item,recheck,owner:context.owner??context.session});
  const {bytes:_,...metadata}=item;return {...metadata,expiresAt:Math.min(item.createdAt+artifactLifetime,context.sessionExpiresAt??Infinity),nextOffset:0};
 }
 async function execute(name,args,context,ports){
  if(name==='get_capabilities')return {
   liveWrite:context.allowChanges===true,nc:false,units:'mm',feed:'mm/min',operations:liveStrategies,
   workflow:['create_project','receive_model','update_setup','update_workholding','get_libraries','get_operation_schema','add_operation',
    'calculate_operations','get_job','show_simulation'],
   target:'Use the active projectId and latest expectedRevision. Omit contractVersion and draftId for live tools.',
   save:'Use save_project_as for a local Save As dialog. No file access. Use update_workholding for live fixtures and holder.',
   drafts:'Optional isolated v2 workflow. A draft cannot export NC or grant live access.'
  };
  if(name==='list_cad_bodies'){
   const controller=ports.solidCraft?.();
   mcpAssert(context.owner&&controller,'CAD_UNAVAILABLE','Open the SolidCraft desktop and retry.');
   if(!await controller.refresh()){
    mcpAssert(controller.getState().mode!=='pending','CAD_BUSY','Finish editing or free an idle SolidCraft connection and retry.');
    throw failure('CAD_UNAVAILABLE','Open SolidCraft, check local access and retry.');
   }
   ensure(context);
   const docs=controller.getState().documents.filter(d=>d.active&&!d.inProgress);
   mcpAssert(docs.length===1,'CAD_UNAVAILABLE','Activate one ready document in SolidCraft.');
   const [doc]=docs;
   for(const [key,ref] of bodies)if(ref.until<=now()||ref.owner===context.owner)bodies.delete(key);
   mcpAssert(doc.bodies.length+bodies.size<=2000,'LIMIT_REACHED','Too many body references.');
   return {revision:doc.revision,bodies:doc.bodies.map(body=>{
    const bodyRef=uuid();
    bodies.set(bodyRef,{owner:context.owner,session:context.session,until:now()+120000,
     documentId:doc.id,documentKey:doc.documentKey,bodyId:body.id,revision:doc.revision});
    return {bodyRef,name:body.name.slice(0,160)};
   })};
  }
  if(name==='get_status')return {ready:true,activeProjectId:ports.activeProjectId(),busy:ports.busy({simulation:true})||null,softwareOnly:true};
  if(name==='list_projects')return {projects:ports.projects().map(({projectId,revision,name,active,operations,pendingEdits})=>
   ({projectId,revision,name:projectLabel(name),active,operations,pendingEdits}))};
  if(name==='get_project')return createProjectAccess(ports,{caller:'mcp',action:name,
   grant:({scope})=>scope==='project.summary'?()=>current(context):null}).summary(args);
  if(name==='get_libraries'){const libraries=ports.libraries(),offset=args.offset??0,limit=args.limit??50,result={offset,limit};for(const kind of args.kind&&args.kind!=='all'?[args.kind]:['tools','presets','machines'])result[kind]={total:libraries[kind].length,items:structuredClone(libraries[kind].slice(offset,offset+limit))};return result;}
  if(name==='get_operation_schema'){
   const s=state(ports.activeProjectId()),base=defaults(s,args.operation),parameters=mcpOperationSchema(args.operation);
   // Returned defaults are a valid parameters input, not an internal project
   // snapshot. Setup, tool linkage and other strategies have separate scopes.
   const supportedDefaults=Object.fromEntries(Object.keys(parameters.properties).filter(key=>base.parameters[key]!==undefined).map(key=>[key,base.parameters[key]]));
   if(args.operation==='drill')delete supportedDefaults.tool;
   return {operation:args.operation,label:operationNames[args.operation],parameters,defaults:structuredClone(supportedDefaults),defaultToolId:base.parameters.libraryToolId||null,defaultToolNumber:base.toolNumber,notes:['Units are mm, mm/min, rpm, mm/tooth and Vc m/min.','Setup belongs to the project; use update_setup.','Existing operation strategy is immutable.']};
  }
  if(name==='get_job')return jobs.get(args.jobId,context);
  if(name==='cancel_job')return jobs.cancel(args.jobId,context);
  if(name==='read_artifact'){
   pruneArtifacts();const item=artifacts.get(args.artifactId);mcpAssert(item&&item.owner===(context.owner??context.session),'ARTIFACT_NOT_FOUND','Artifact expired, was evicted or belongs to another application session. Export again.');
   mcpAssert(item.kind==='ofcam'&&item.mimeType==='application/json','NC_ACCESS_DENIED',ncDenied);
   try{item.recheck();mcpAssert(!state(item.projectId).assisted,'ARTIFACT_NOT_FOUND');}catch{artifacts.delete(args.artifactId);throw failure('ARTIFACT_NOT_FOUND','Request a new project copy.');}
   const start=args.offset??0;let end=Math.min(item.bytes.length,start+(args.length??32768));mcpAssert(start<=item.bytes.length&&(start===item.bytes.length||(item.bytes[start]&0xc0)!==0x80),'INVALID_OFFSET','Use the nextOffset returned by the previous read.');
   while(end<item.bytes.length&&(item.bytes[end]&0xc0)===0x80)end--;return {artifactId:item.artifactId,kind:item.kind,projectId:item.projectId,revision:item.revision,name:item.name,mimeType:item.mimeType,byteLength:item.bytes.length,offset:start,nextOffset:end,eof:end===item.bytes.length,text:new TextDecoder('utf-8',{fatal:true}).decode(item.bytes.subarray(start,end))};
  }
  if(name==='export_project')return projectArtifact(args,context);
  if(name==='capture_view'){const s=checkTarget(args,{revision:false});const png=ports.captureView();mcpAssert(png.startsWith('data:image/png;base64,')&&png.length<3.5*1024*1024,'PREVIEW_UNAVAILABLE','The viewport image is unavailable or too large.');return {content:[{type:'image',mimeType:'image/png',data:png.slice(png.indexOf(',')+1)}],structuredContent:{projectId:s.id,revision:s.revision,softwareOnly:true}};}
  if(name==='create_project'){idle();ensure(context);const ok=await ports.newProject(args.name,()=>current(context));ensure(context);mcpAssert(ok,'APP_BUSY','Could not create the project. Check pending work.');return describeMCPProject(state(ports.activeProjectId()));}
  if(name==='activate_project'){checkTarget(args,{active:false});idle();ensure(context);const ok=await ports.activate(args.projectId,()=>current(context));ensure(context);mcpAssert(ok,'APP_BUSY','Could not activate the project.');return describeMCPProject(state(args.projectId));}
  const s=checkTarget(args);idle({simulation:name==='close_simulation'||name==='set_view'});ensure(context);
  if(name==='save_project_as')return requestProjectSave(ports,s,()=>current(context));
  if(name==='update_workholding'){
   const change=workholdingChange(s,args);
   if(change){
    ensure(context);
    ports.commitSetup(change);
   }
   return describeMCPProject(state(s.id));
  }
  if(name==='check_machining'){
   const {fixtureCheck}=localReviewPlan(()=>ports.state(s.id));
   const chosen=localOutputSelection(s);
   const {mounting,incomplete}=mountingReview(chosen,s.machine);
   if(fixtureCheck)ports.acceptFixtureReview?.({fixtureFingerprint:JSON.stringify(s.fixtures),fixtureReport:fixtureCheck});
   return {projectId:s.id,revision:s.revision,softwareOnly:true,fixtures:s.fixtures?.length??0,
    fixtureStatus:fixtureCheck?.status??'not_configured',checkedSegments:fixtureCheck?.checkedSegments??0,
    operations:chosen.map(e=>e.id),preflightPassed:true,mounting,incomplete,stockSimulationVerified:false,
    limits:'Preflight only. Missing components are unverified. For an existing holder without reach, measure tool stickout. Run stock simulation and review clearances locally before NC release.'};
  }
  if(name==='list_machining_features'){
   const openings=s.model.dxf?[]:cavitySectionOpenings(s.model,args.z);
   const levels=new Set();
   for(const t of s.model.triangles)if(t[2]===t[5]&&t[2]===t[8]&&levels.size<128)levels.add(t[2]);
   return {projectId:s.id,revision:s.revision,size:s.model.size,levels:[...levels].sort((a,b)=>b-a),total:openings.length,
    openings:openings.slice(0,128).map(({bounds,loops})=>{
     const [x,y]=bounds.min.map((v,i)=>(bounds.max[i]+v)/2),span=bounds.max.map((v,i)=>v-bounds.min[i]);
     const r=span[0]/2,round=loops.length===1&&loops[0].length>=16&&Math.abs(span[0]-span[1])<.01&&
      loops[0].every(([u,v])=>Math.abs(Math.hypot(x-u,y-v)-r)<Math.min(.05,r*.01));
     return {bounds,boxCenter:{x,y},islands:loops.length-1,...(round?{estimatedDiameter:2*r}:{})};
    })};
  }
  if(name==='link_cad_body'){
   const ref=bodies.get(args.bodyRef),controller=ports.solidCraft?.();
   mcpAssert(ref&&ref.owner===context.owner&&ref.session===context.session&&now()<ref.until&&controller,
    'BODY_EXPIRED','Refresh list_cad_bodies.');
   const old=s.source?.solidcraft;
   const same=old&&old.bodyId===ref.bodyId&&(old.documentKey?old.documentKey===ref.documentKey:old.documentId===ref.documentId);
   mcpAssert(same||!s.source&&!s.model.dxf&&!s.entries.length&&!s.assembly,'MODEL_EXISTS','Use an empty tab or the same linked body.');
   const guard=()=>current(context)&&ports.activeProjectId()===s.id&&ports.state(s.id)?.revision===args.expectedRevision;
   const ok=await controller.connect(ref.documentId,ref.bodyId,{automatic:args.automatic??old?.automatic??true,expected:ref,guard});
   mcpAssert(ok,'CAD_CHANGED','Check the active SolidCraft document, finish editing and refresh list_cad_bodies.');
   const updated=state(s.id);
   return {...describeMCPProject(updated),linkedRevision:ref.revision,format:updated.source?.step?'step':'stl'};
  }
  if(name==='receive_model'){
   const existing=!!(s.source||s.entries.length||s.model.dxf||s.assembly);
   mcpAssert(!existing||args.replaceExisting===true&&!s.model.dxf&&!s.assembly&&!s.source?.solidcraft&&
    !['svg','dxf'].includes(args.format),'MODEL_EXISTS','Create a new project or explicitly replace this independent mesh.');
   const {incomingModel}=await import('./mcp-geometry.js');
   const data=await incomingModel(args);
   ensure(context);
   const latest=checkTarget(args);
   idle();
   mcpAssert(latest.model===s.model&&latest.setupId===s.setupId,'REVISION_CONFLICT','Project changed.');
   ports.importModel(data.model,data.name,data.size,existing,()=>current(context),data.source,data.drawing);
   return describeMCPProject(state(s.id));
  }
  if(name==='import_stl'){
   mcpAssert(/\.stl$/i.test(args.name)&&!/[\\/]/.test(args.name),'INVALID_ARGUMENT','Use an STL filename without a filesystem path.');
   mcpAssert(!s.model.dxf&&!s.source?.solidcraft&&(args.replaceExisting===true||!s.source&&!s.entries.length),'MODEL_EXISTS','Use replaceExisting=true to update this project model, or create a new project.');
   const data=args.dataBase64;
   const padding=data.endsWith('==')?2:data.endsWith('=')?1:0;
   // A quantified group for each quartet can overflow the regexp stack on a valid large upload.
   mcpAssert(data.length%4===0&&!/[^A-Za-z0-9+/]/.test(data.slice(0,data.length-padding)),'INVALID_ARGUMENT','Invalid STL base64.');
   mcpAssert(data.length/4*3-padding<=MCP_STL_MAX_BYTES,'MODEL_TOO_LARGE',transportError);
   const bytes=decodeModelBytes(data);
   const model=parseSTL(bytes.buffer);
   ensure(context);
   ports.importModel(model,args.name,bytes.length,args.replaceExisting===true,()=>current(context));
   return {...describeMCPProject(state(s.id)),sourceUnit:'mm',scaleToMm:1};
  }
  if(name==='update_setup'){
   if(s.setup.originGeometry&&['originRef','originX','originY'].some(k=>Object.hasOwn(args.setup??{},k)))
    throw failure('APP_BUSY',originReviewMessage);
   const setup={...s.setup,...args.setup},rotation=args.rotation??s.rotation,model=args.rotation?rotateModel(s.originalModel,rotation):s.model;
   if(args.rotation&&setup.originGeometry)setup.originGeometry=reviewOrigin(setup,s.source,s.originalModel,model).originGeometry;
   resolveOrigin(model.size,setup);const machine=args.machineId?ports.libraries().machines.find(item=>item.id===args.machineId):s.machine;mcpAssert(machine,'MACHINE_NOT_FOUND','Unknown machineId.');const normalizedMachine=validateMachineProfile(machine);
   const geometryChanged=JSON.stringify(setup)!==JSON.stringify(s.setup)||JSON.stringify(rotation)!==JSON.stringify(s.rotation)||machineHolderKey(normalizedMachine)!==machineHolderKey(s.machine);
   const regions=geometryChanged?s.entries.map(entry=>{const region=args.rotation?rotateOperationRegions(s.model,model,entry.parameters):{parameters:entry.parameters,needsAreaReview:false};return {...entry,parameters:updateSetupParameters(region.parameters,setup),result:null,staleReason:'MCP: montagem alterada',needsAreaReview:!!entry.needsAreaReview||!!region.needsAreaReview};}):s.entries;
   ensure(context);ports.commitSetup({setup,rotation,model,machine:normalizedMachine,name:args.name??s.name,entries:regions,geometryChanged});return describeMCPProject(state(s.id));
  }
  if(name==='add_operation'||name==='update_operation'){
   const previous=name==='update_operation'?s.entries.find(entry=>entry.id===args.operationId):null;if(name==='update_operation')mcpAssert(previous,'OPERATION_NOT_FOUND','Unknown operationId.');
   mcpAssert(previous||s.entries.length<20,'OPERATION_LIMIT','The project already contains20operations.');
   const metadataOnly=previous&&!args.toolId&&!args.presetMaterial&&!Object.keys(args.parameters??{}).length;
   // A label can be edited independently. Tool numbers select a physical
   // cutter and changing the pass mode could otherwise bypass manual review.
   if(plungeReview(previous?.parameters??previous?.result?.p))
    mcpAssert(metadataOnly&&(args.toolNumber===undefined||args.toolNumber===previous.toolNumber),
     'UNSUPPORTED_OPERATION','Review the tool and plunge settings in the editor.');
   if(metadataOnly)mcpAssert(!previous.needsAreaReview,'GEOMETRY_REVIEW_REQUIRED','Review and confirm the changed model selection in the interface.');
   const candidate=metadataOnly?{...previous,name:args.name?.trim()||previous.name,toolNumber:args.toolNumber??previous.toolNumber}:operationCandidate(s,args,previous,context);
   mcpAssert(metadataOnly||!plungeReview(candidate.parameters),'UNSUPPORTED_OPERATION','Review the tool and plunge settings in the editor.');
   const next=previous?s.entries.map(entry=>entry.id===previous.id?candidate:entry):[...s.entries,candidate];
   ensure(context);ports.commitOperations(metadataOnly?next:invalidateMachiningDependencies(next,s.entries,previous?[previous.id]:[]),()=>current(context));
   return {...describeMCPProject(state(s.id)),operationId:candidate.id};
  }
  if(name==='remove_operation'){mcpAssert(s.entries.some(entry=>entry.id===args.operationId),'OPERATION_NOT_FOUND','Unknown operationId.');ports.commitOperations(invalidateMachiningDependencies(s.entries.filter(entry=>entry.id!==args.operationId),s.entries),()=>current(context));return describeMCPProject(state(s.id));}
  if(name==='reorder_operations'){mcpAssert(args.operationIds.length===s.entries.length&&args.operationIds.every(id=>s.entries.some(entry=>entry.id===id)),'INVALID_ARGUMENT','Supply every operation ID exactly once.');ports.commitOperations(invalidateMachiningDependencies(args.operationIds.map(id=>s.entries.find(entry=>entry.id===id)),s.entries),()=>current(context));return describeMCPProject(state(s.id));}
  if(name==='select_operations'){mcpAssert(args.operationIds.every(id=>s.entries.some(entry=>entry.id===id)),'OPERATION_NOT_FOUND','Unknown operationId.');ports.commitSelection(args.operationIds);return describeMCPProject(state(s.id));}
  if(name==='calculate_operations'){
   mcpAssert(!s.setup?.originGeometry?.stale,'APP_BUSY',originReviewMessage);
   mcpAssert(s.entries.length,'NO_OPERATIONS','Add an operation first.');if(args.operationId!==undefined)mcpAssert(s.entries.some(entry=>entry.id===args.operationId),'OPERATION_NOT_FOUND','Unknown operationId.');
   mcpAssert(!s.pendingEdits&&!s.projectPending,'APP_BUSY','Finish pending edits first.');
   const {operationId}=args;
   return jobs.start(s,operationId,context,control=>{
    // A local edit, replacement or second request may have won the race
    // while the native transport was acknowledging the job ID.
    const fresh=checkTarget({projectId:s.id,expectedRevision:s.revision});
    mcpAssert(fresh.identity===s.identity&&fresh.documentGeneration===s.documentGeneration&&fresh.setupId===s.setupId&&
     fresh.originalModel===s.originalModel&&fresh.model===s.model&&fresh.entries===s.entries&&fresh.stockStamp===s.stockStamp,'REVISION_CONFLICT','Refresh the project.');
    mcpAssert(!fresh.setup?.originGeometry?.stale,'APP_BUSY',originReviewMessage);
    idle();
    return ports.calculate(operationId,control);
   });
  }
  if(name==='set_view'){ports.setView(args.view);return describeMCPProject(state(s.id));}
  if(name==='show_simulation'){
   const chosen=localOutputSelection(s);
   checkStockSequence(s.entries,assistedStockHistory(s),chosen);
   createProgram(chosen);ports.simulation(true,args.play===true);return describeMCPProject(state(s.id));
  }
  if(name==='close_simulation'){ports.simulation(false);return describeMCPProject(state(s.id));}
  throw failure('UNKNOWN_TOOL','Unknown MCP tool.');
 }
 async function call(name,args={},context={}){
  let acquired=false;
  let checkpoint;
  const versioned=inputTools.has(name)||Object.hasOwn(args??{},'contractVersion')||Object.hasOwn(args??{},'draftId');
  try{
   const tool=mcpTools.get(name);mcpAssert(tool,'UNKNOWN_TOOL','Unknown MCP tool.');
   if(!versioned&&['get_job','cancel_job'].includes(name)&&context.signal?.aborted)throw failure('JOB_NOT_FOUND','Unknown or expired job.');
   ensure(context);
   mcpAssert(name!=='export_gcode','NC_ACCESS_DENIED',ncDenied);
   const target=undo.forRequest(context);
   if(versioned){
    if(args?.contractVersion!==undefined&&args.contractVersion!==2)throw failure('UNSUPPORTED_VERSION');
    try{validateMCPInput(args,tool.inputSchema);}
    catch{return {...output({error:inputFailure({code:'INVALID_ARGUMENT'})}),protocolError:true,isError:true};}
    if(!inputs){
     loading??=import('./mcp-model-input.js').then(module=>module.createDesktopInputHost(ports,{jobs,uuid,now}));
     inputs=await loading;
     ensure(context);
    }
    const request=target===ports?context:{...context,publishDraft:target.publishDraft};
    const result=await inputs.dispatch(name,structuredClone(args),request);
    ensure(context);
    return output(result);
   }
   if(inputs?.negotiated(context)&&name==='list_projects'){
    validateMCPInput(args,tool.inputSchema);
    return output({projects:ports.projects().map(({projectId,revision,active,pendingEdits})=>
     ({projectId,setupId:state(projectId).setupId,revision,active,pendingEdits}))});
   }
   if(inputs?.negotiated(context)&&(['export_project','read_artifact'].includes(name)||inputs.hasDraft?.(context)&&!tool.annotations.readOnlyHint))
    return {...output({error:inputFailure({code:'POLICY_DENIED'})}),isError:true};
   if(name==='import_stl'&&typeof args?.dataBase64==='string')
    mcpAssert(args.dataBase64.length<=MCP_STL_MAX_BASE64,'MODEL_TOO_LARGE',transportError);
   validateMCPInput(args,tool.inputSchema);
   if(args.projectId&&ports.state(args.projectId)?.assisted)throw failure('NC_ACCESS_DENIED',ncDenied);
   if(name==='export_project'||name==='read_artifact')bindArtifacts(context);
   if(!tool.annotations.readOnlyHint){mcpAssert(context.allowChanges===true,'READ_ONLY','Enable Allow project changes in desktop MCP settings.');mcpAssert(!mutating,'APP_BUSY','Another MCP change is in progress.');mutating=true;acquired=true;}
   let destination=target;
   if(!context.chatId&&undo.local&&reversible.has(name)){
    const chatId=Symbol();
    checkpoint=undo.local.begin(chatId,args.projectId,status=>{
     if(status==='undo'&&!externalHistory.includes(checkpoint))externalHistory.push(checkpoint);
     while(externalHistory.length>8)externalHistory.shift()?.dispose();
    });
    destination=undo.forRequest({chatId,external:true});
   }
   const value=await execute(name,args,context,destination);
   ensure(context);
   return value?.content?value:output(value);
  }catch(error){
   if(versioned){
    const revision=Number.isSafeInteger(args?.expectedRevision)?args.expectedRevision:null;
    return {...output({error:inputFailure(error,revision)}),isError:true};
   }
   // Serialization and post validation may include private data in exceptions.
   if(name==='get_project'||name==='export_project'||name==='export_gcode'||name==='read_artifact'){
    const code=typeof error?.code==='string'&&Object.hasOwn(artifactErrors,error.code)?error.code:'INVALID_ARGUMENT';
    return {...output({error:{code,message:artifactErrors[code]}}),isError:true};
   }
   return {...output({error:{code:error.code??'INVALID_ARGUMENT',message:String(error.message??error)}}),isError:true};
  }
  finally{checkpoint?.finish();if(acquired)mutating=false;}
 }
 function restoreExternal(){
  const last=externalHistory.at(-1);
  const outcome=last?.restore()??'undoExpired';
  if(['undone','undoExpired'].includes(outcome))externalHistory.pop();
  return outcome;
 }
 return {call,undo:undo.local,restoreExternal};
}
