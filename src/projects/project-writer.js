// @ts-check
// One lane for every project write. Writes from different sessions share it,
// so an old transaction never finishes after a newer recovery snapshot.

/**
 * @typedef {object} ProjectSnapshot
 * @property {string} raw
 * @property {string} name
 * @property {any} [projectHandle] The file that receives this snapshot.
 * @property {any} [fallbackProjectHandle] The file kept when that write fails.
 * @property {{raw:string,name:string}|null} [fallbackDocument]
 */

/**
 * @param {object} ports
 * @param {(handle:any,raw:string,options:{interactive:boolean})=>Promise<unknown>} ports.writeFile
 * @param {(record:any)=>Promise<unknown>} ports.saveRecovery
 * @param {(record:any)=>void} ports.onRecovery Runs after the recovery copy is safe.
 * @param {()=>unknown} [ports.onInteractive] Runs once for each save requested by the user.
 */
export function createProjectWriter({writeFile,saveRecovery,onRecovery,onInteractive}){
 let tail=Promise.resolve();
 function queue(task){
  const pending=tail.catch(()=>{}).then(task);
  tail=pending.catch(()=>{});
  return pending;
 }
 /** @param {ProjectSnapshot} snapshot */
 async function write(snapshot,interactive,isCurrent){
  if(!isCurrent())return null;
  let fileSaved=false,recoverySaved=false;
  /** @type {any} */
  let fileError=null;
  /** @type {any} */
  let recoveryError=null;
  if(snapshot.projectHandle){
   try{await writeFile(snapshot.projectHandle,snapshot.raw,{interactive});fileSaved=true;}
   catch(error){fileError=error;}
  }
  // A failed Save As carries the previous file only for this write. Do not
  // keep an extra project-sized JSON string in the recovery interface.
  const {fallbackDocument,...record}=snapshot;
  const recovery={...record,...(!fileSaved&&snapshot.projectHandle?fallbackDocument:null),
   projectHandle:fileSaved?snapshot.projectHandle:(snapshot.fallbackProjectHandle??null)};
  if(isCurrent()){
   try{await saveRecovery(recovery);recoverySaved=true;}
   catch(error){recoveryError=error;}
  }
  if(!fileSaved&&!recoverySaved)throw fileError||recoveryError||Error('O projeto mudou durante o salvamento.');
  if(isCurrent()&&recoverySaved)onRecovery(recovery);
  return {fileSaved,recoverySaved,fileError,recoveryError};
 }
 /**
  * @param {ProjectSnapshot} snapshot
  * @param {{interactive?:boolean,isCurrent?:()=>boolean}} [options]
  */
 function persist(snapshot,{interactive=false,isCurrent=()=>true}={}){
  if(interactive)void onInteractive?.();
  return queue(()=>write(snapshot,interactive,isCurrent));
 }
 return {persist};
}

export function savedProjectMessage(outcome,automatic){
 const time=new Date().toLocaleTimeString(globalThis.document?.documentElement?.lang||'en');
 if(outcome.fileSaved){
  return (automatic?'Salvo automaticamente':'Projeto salvo')+' no arquivo · '+time+
   (outcome.recoveryError?' · cópia no navegador indisponível.':'');
 }
 return 'Recuperação salva neste navegador · '+time+'. '+(outcome.fileError
  ?'O arquivo não foi atualizado. Clique em Salvar projeto para tentar novamente.'
  :'O arquivo baixado só é atualizado ao clicar em Salvar projeto.');
}
