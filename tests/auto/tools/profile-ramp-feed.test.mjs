// @ts-check
import assert from 'node:assert/strict';
import test from 'node:test';
import {syncCuttingParameters} from '../../../src/tools/feed-per-tooth.js';
import {applyCuttingParameters} from '../../../src/application/operation-resolution.js';

const base={operation:'profile2d',profilePassMode:'continuous',diameter:4,feed:1000,profileRampFeed:1000,plunge:300,rpm:15000,flutes:2};
const near=(actual,wanted)=>assert.ok(Math.abs(Number(actual)-wanted)<1e-8,actual+' vs '+wanted);

function editor(){
 const fields={};
 function load({operation,profilePassMode,...rates}){
  Object.assign(fields,{operation,profilePassMode});
  for(const [key,value] of Object.entries({tooth:'',vc:'',...rates})){
   fields[key]??={};
   fields[key].value=String(value);
  }
  syncCuttingParameters(fields);
  for(const [key,value] of Object.entries(rates))assert.equal(fields[key].value,String(value));
 }
 function input(key,value){
  fields[key].value=String(value);
  // Direct ramp edits use the ordinary editor refresh.
  syncCuttingParameters({...fields},key==='profileRampFeed'?null:key);
  assert.equal(fields.plunge.value,'300');
 }
 load(base);
 return {fields,input,load};
}

test('partial RPM edits preserve the initial ratio without drift',()=>{
 const {fields:f,input}=editor();
 for(let repeat=0;repeat<10;repeat++){
  input('rpm','');
  assert.equal(f.feed.value,'');
  assert.equal(f.profileRampFeed.value,'1000');
  for(const rpm of [4,40,400,4000,15000]){
   input('rpm',rpm);
   near(f.feed.value,rpm/15);
   near(f.profileRampFeed.value,rpm/15);
  }
  assert.equal(f.feed.value,'1000');
  assert.equal(f.profileRampFeed.value,'1000');
 }
});

test('manual edits set the next ratio, diameter only changes Vc',()=>{
 const {fields:f,input}=editor();
 input('feed',2000);
 assert.equal(f.profileRampFeed.value,'1000');
 input('rpm',7500);
 near(f.profileRampFeed.value,500);
 input('profileRampFeed',375);
 const saved=[f.rpm.value,f.feed.value,f.profileRampFeed.value];
 input('diameter',8);
 assert.deepEqual([f.rpm.value,f.feed.value,f.profileRampFeed.value],saved);
 for(const [key,value,expected] of [['flutes',4,750],['tooth',.04,450],['vc',120*Math.PI,900]]){
  input(key,'');
  assert.equal(f.feed.value,'');
  input(key,value);
  near(f.profileRampFeed.value,expected);
  near(f.feed.value,expected/.375);
 }
 input('profileRampFeed','');
 input('rpm',3000);
 assert.equal(f.profileRampFeed.value,'');
});

test('load, switch, undo, tool and preset snapshots replace the basis even on reused inputs',()=>{
 const {fields:f,input,load}=editor();
 const other={...base,feed:800,profileRampFeed:240};
 const tool={...other,rpm:12000,feed:1600};
 const preset={...tool,feed:1200};
 for(const saved of [other,base,other,tool,preset]){
  input('rpm','');
  load(saved);
  input('rpm',saved.rpm/2);
  near(f.profileRampFeed.value,saved.profileRampFeed/2);
 }
 for(const patch of [{operation:'parallel'},{profilePassMode:'multiple'}]){
  load({...base,...patch});
  input('rpm',4000);
  assert.equal(f.profileRampFeed.value,'1000');
 }
});

test('parameter patches scale only implicit feeds and preserve a missing ramp or explicit override',()=>{
 const p=Object.freeze({...base,profileRampFeed:750});
 for(const [patch,feed] of [[{rpm:4000},1000*4/15],[{flutes:3},1500],[{feedPerTooth:.04},1200],[{cuttingSpeed:30*Math.PI},500]]){
  const result=applyCuttingParameters(p,patch);
  near(result.feed,feed);
  near(result.profileRampFeed,.75*feed);
  assert.equal(result.plunge,300);
  assert.equal(applyCuttingParameters(p,{...patch,profileRampFeed:321}).profileRampFeed,321);
 }
 for(const patch of [{},{diameter:8},{feed:600},{rpm:4000,feed:600},{profilePassMode:'single',rpm:4000}])
  assert.equal(applyCuttingParameters(p,patch).profileRampFeed,750);
 const {profileRampFeed,...legacy}=p;
 const result=applyCuttingParameters(legacy,{rpm:4000});
 assert.equal(Object.hasOwn(result,'profileRampFeed'),false);
 assert.equal(result.plunge,300);
 const edited=applyCuttingParameters(p,{profileRampFeed:500});
 near(applyCuttingParameters(edited,{rpm:7500}).profileRampFeed,250);
});
