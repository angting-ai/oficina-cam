// @ts-check
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {calculateReference,postReference,referenceHash} from '../../tests/helpers/cam-reference.mjs';
import {measure,parametersFor} from './measure.mjs';

export async function engine(root){
 const load=path=>import(pathToFileURL(resolve(root,'src',path)).href);
 const {generate,gcode}=await load('cam/engine.js');
 const {programGcode,createProgram}=await load('postprocessors/program.js');
 const {simulationMotionSegments}=await load('simulation/simulation.js');
 return {generate,gcode,programGcode,createProgram,simulationMotionSegments};
}

export function calculate(id,input,limits,api){
 const params=parametersFor(id,input),elapsed=[];
 const generate=(...args)=>{
  const start=performance.now(),result=api.generate(...args);
  elapsed.push(performance.now()-start);
  if(!result?.paths?.length||result.paths.some(path=>!path.length))throw Error('Empty path operation '+elapsed.length);
  if(result.operations||result.rotary||result.assembly||result.p?.rotaryAngle!==undefined)throw Error('Unsupported non-XYZ result');
  return result;
 };
 const result=calculateReference(structuredClone(input),{...api,generate});
 const entries=result.operations??[{result}];
 if(entries.length!==params.length)throw Error('Missing calculated operation');
 for(const [i,entry] of entries.entries()){
  if(entry.result.p.operation!==params[i].operation||entry.id!==input.operations?.[i].id)throw Error('Wrong operation '+(i+1));
 }
 const nc=postReference(result,api);
 const stream=api.simulationMotionSegments(result);
 if(input.drawing){
  const links=new Set((result.hybridLinks??[]).map(([i,j])=>i+','+j));
  for(const {path,point} of result.adaptive2d?.clearedLinks??[])links.add(path+','+point);
  stream.links=links;
 }
 const operations=measure(id,input,nc,limits,stream);
 for(const [i,op] of operations.entries()){
  const paths=entries[i].result.paths;
  op.metrics.points=paths.reduce((n,path)=>n+path.length,0);
  op.ms=elapsed[i];
  op.pathHash=referenceHash(paths);
 }
 return {operations,ncHash:createHash('sha256').update(nc).digest('hex')};
}

export function snapshot(run){
 const operations=run.operations.map(({operation,metrics,locations,pathHash,layers})=>({
  operation,metrics,locations,pathHash,...layers?{layers}:{}
 }));
 return {operations,ncHash:run.ncHash};
}
