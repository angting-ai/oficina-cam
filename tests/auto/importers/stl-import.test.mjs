import assert from 'node:assert/strict';
import test from 'node:test';
import {parseSTL} from '../../../src/cam/engine.js';

const facets=[[0,0,0,10,0,0,0,10,5],[10,0,0,10,10,0,0,10,5]];
function binary(rest=[],count=facets.length){
 const buffer=new ArrayBuffer(84+facets.length*50+rest.length),view=new DataView(buffer);
 view.setUint32(80,count,true);
 facets.forEach((facet,i)=>facet.forEach((value,j)=>view.setFloat32(96+i*50+j*4,value,true)));
 new Uint8Array(buffer,84+facets.length*50).set(rest);
 return buffer;
}
const ascii=['solid part',...facets.flatMap(f=>['facet normal 0 0 1','outer loop',...[0,3,6].map(i=>'vertex '+f.slice(i,i+3).map(v=>v.toExponential(6)).join(' ')),'endloop','endfacet']),'endsolid part'].join('\n');
const encode=text=>new TextEncoder().encode(text).buffer;

test('a binary STL can carry padding after its last facet',()=>{
 const expected=parseSTL(binary());
 assert.deepEqual(expected.size,[10,10,5]);
 for(const rest of [[0,0],[13,10],Array(49).fill(7),Array(512).fill(0)])assert.deepEqual(parseSTL(binary(rest)),expected);
});
test('a facet count that hides geometry is still refused',()=>{
 assert.throws(()=>parseSTL(binary([],1)),/STL inválido ou vazio/);
 assert.throws(()=>parseSTL(binary(Array(50).fill(1))),/STL inválido ou vazio/);
 assert.throws(()=>parseSTL(binary([],3)),/STL inválido ou vazio/);
});
test('ASCII keywords are read in any capitalization',()=>{
 const expected=parseSTL(encode(ascii));
 assert.deepEqual(expected.size,[10,10,5]);
 for(const text of [ascii.toUpperCase(),ascii.replaceAll('vertex','Vertex')])assert.deepEqual(parseSTL(encode(text)),expected);
});
