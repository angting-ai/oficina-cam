// @ts-check
// Source size is independent of the embedded f64 mesh (96 Base64 bytes per
// triangle). STEP keeps its source data in the project. STL stores only its size.
export const MODEL_MAX_BYTES=25*1024*1024;
export const STL_MAX_BYTES=128*1024*1024;
export const MODEL_MAX_TRIANGLES=250000;
export const RELIEF_MAX_TRIANGLES=250000;
export const CAD_MAX_TRIANGLES=250000;

export function modelMaxBytes(format){
 return format==='stl'?STL_MAX_BYTES:MODEL_MAX_BYTES;
}

export function checkModelSize(size,format){
 if(size<=modelMaxBytes(format))return;
 if(format==='stl')throw Error('O STL excede '+STL_MAX_BYTES/1024/1024+' MiB. Exporte em STL binário ou use STEP.');
 throw Error('Arquivo maior que 25 MB.');
}

export function checkSTLTriangleCount(count){
 if(count<=MODEL_MAX_TRIANGLES)return;
 const number=value=>value.toLocaleString('pt-BR');
 const reason='Este STL contém '+number(count)+' triângulos. O limite é '+number(MODEL_MAX_TRIANGLES)+'.';
 throw Error(reason+' Exporte com tolerância maior ou use STEP.');
}
