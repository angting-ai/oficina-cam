// @ts-check
// Browsers may clear local data under storage pressure. Ask to keep it only
// after the user saves something worth keeping. Firefox shows a prompt.
const requests=new WeakMap();

/**
 * @param {any} environment
 * @returns {Promise<boolean>} Whether the browser promised to keep the data.
 */
export function keepLocalData(environment=globalThis){
 const storage=environment.navigator?.storage;
 // The desktop application writes to its own files instead.
 if(environment.__TAURI__||typeof storage?.persist!=='function')return Promise.resolve(false);
 let request=requests.get(storage);
 if(!request){
  request=(async()=>{
   try{return await storage.persisted?.()===true||await storage.persist()===true;}
   catch{return false;}
  })();
  requests.set(storage,request);
 }
 return request;
}
