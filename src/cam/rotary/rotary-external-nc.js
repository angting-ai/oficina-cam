// A bounded reader for one coaxial engraving tool. No NC interpreter, calls,
// expression evaluation, machine access or CAM result synthesis.
const byteLimit=4*1024*1024;
const limit=60000;
const degrees=Math.PI/180;
const epsilon=1e-8;
const positive=v=>Number.isFinite(v)&&v>0;
function invalid(code,line=0,word=''){
 throw Object.assign(Error([code,line,word].join(' ')),{code,line,word});
}
export async function readExternalNC(file){
 if(!file?.size||file.size>byteLimit)invalid('size');
 const bytes=await file.arrayBuffer();
 if(bytes.byteLength>byteLimit)invalid('size');
 try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes);}
 catch{invalid('syntax');}
}
function commands(raw,line){
 if(raw.length>1024)invalid('size',line);
 const code=raw.replace(/\([^()]*\)|;.*/g,' ').trim().toUpperCase();
 if(!code||code==='%')return code;
 const groups={},values={};
 const pattern=/([A-Z])\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*/y;
 let offset=0;
 while(offset<code.length){
  const match=pattern.exec(code);
  if(!match||match[2].length>20)invalid('syntax',line);
  const [,letter,number]=match;
  const value=Number(number);
  if(!Number.isFinite(value)||Math.abs(value)>1e8)invalid('bounds',line);
  const group=(key,v)=>{
   if(Object.hasOwn(groups,key))invalid('syntax',line,letter+number);
   groups[key]=v;
  };
  if(letter==='G'){
   if(value===0||value===1)group('motion',value);
   else if(value===20||value===21)group('scale',value===20?25.4:1);
   else if(value===90||value===91)group('absolute',value===90);
   else if(value===93||value===94)group('feedMode',value);
   else if([17,40,49,54,61,64,80].includes(value)){
    if(value===80)group('motion',null);
    else group(value===61||value===64?'path':'G'+value,value);
   }else invalid('unsupported',line,letter+number);
  }else if(letter==='M'){
   if([2,30].includes(value))group('end',true);
   else if([3,4,5].includes(value))group('spindle',value);
   else if([7,8,9].includes(value))group('coolant',value);
   else if(value===6)group('change',true);
   else invalid('unsupported',line,letter+number);
  }else{
   if(!'XYZABFTSNO'.includes(letter))invalid('unsupported',line,letter+number);
   if(Object.hasOwn(values,letter)||letter==='N'&&offset)invalid('syntax',line,letter);
   if('TNOS'.includes(letter)&&(!Number.isInteger(value)||value<0))invalid('syntax',line,letter);
   values[letter]=value;
  }
  offset=pattern.lastIndex;
 }
 return {groups,values};
}

function checkedSetup(input){
 const {diameter,length,orientation,letter=orientation,reverse,zOrigin,axialOrigin,tool}=input;
 if(![diameter,length].every(n=>positive(n)&&n<=10000)||!['A','B'].includes(orientation)||
    !['A','B'].includes(letter)||typeof reverse!=='boolean'||!['axis','surface'].includes(zOrigin)||
    !['center','min','max'].includes(axialOrigin))invalid('setup');
 if(!tool||!['flat','ball','vbit'].includes(tool.tool)||![tool.diameter,tool.flute].every(n=>positive(n)&&n<=10000)||
    !Number.isInteger(tool.toolNumber)||tool.toolNumber<1||tool.toolNumber>999||
    tool.tool==='vbit'&&(!positive(tool.vAngle)||tool.vAngle>=180||!(tool.tipDiameter>=0&&tool.tipDiameter<tool.diameter)))
  invalid('tool');
 return {length,width:diameter,height:diameter,shape:'cylinder',reverse,orientation,letter,
  axial:orientation==='A'?'X':'Y',shift:axialOrigin==='center'?0:axialOrigin==='min'?-length/2:length/2,
  zero:zOrigin==='surface'?diameter/2:0};
}

// Never assume an initial machine position. Positioning blocks above the
// blank establish the first complete absolute pose; playback starts there.
// Feed mode and rate are retained for inspection. The timeline is distance,
// not an estimate of mixed units per minute or of controller acceleration.
export function parseExternalNC(text,input={}){
 if(typeof text!=='string'||!text.length||text.length>byteLimit)invalid('size');
 if(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text))invalid('syntax');
 const config=checkedSetup(input);
 const {axial,letter,length,width,shift,zero}=config;
 const {tool}=input;
 const radius=width/2,cross=axial==='X'?'Y':'X';
 const foreign=letter==='A'?'B':'A';
 const rows=text.replace(/^\uFEFF/,'').split(/\r\n?|\n/,120001);
 if(rows.length>120000)invalid('size');
 const moves=[],pose={};
 let previous,started=false,ended=false,wrapped=false,closed=false,program=false;
 let scale,absolute,motion,feedMode=94,feed,number,spindle;
 let travel=0,subdivisions=0,displayPoints=0,engaged=false,rotated=false,safeZ=radius;
 for(const [index,row] of rows.entries()){
  const line=index+1;
  const block=commands(row,line);
  if(!block)continue;
  if(closed)invalid('end',line);
  if(block==='%'){
   if(!started&&!wrapped)wrapped=true;
   else if(started&&wrapped)closed=true;
   else invalid('syntax',line);
   continue;
  }
  if(ended)invalid('end',line);
  const {groups:g,values:v}=block;
  if(v.O!==undefined){
   if(started||program||Object.keys(g).length||Object.keys(v).some(k=>k!=='N'&&k!=='O'))invalid('syntax',line);
   program=true;
  }
  started=true;
  if(v[foreign]!==undefined||v[cross]!==undefined&&v[cross]!==0)invalid('axis',line,foreign in v?foreign:cross);
  if(g.scale!==undefined){
   if(scale!==undefined&&g.scale!==scale)invalid('units',line);
   scale=g.scale;
  }
  if(g.feedMode!==undefined&&g.feedMode!==feedMode){
   feed=undefined;
   feedMode=g.feedMode;
  }
  if(g.absolute!==undefined)absolute=g.absolute;
  if(g.motion!==undefined)motion=g.motion;
  if(v.T!==undefined){
   if(v.T!==tool.toolNumber||number!==undefined&&number!==v.T)invalid('tool',line,'T'+v.T);
   number=v.T;
  }
  if(g.change&&(!number||previous))invalid('tool',line);
  if(g.spindle!==undefined)spindle=g.spindle;
  if(v.S===0)invalid('stopped',line);
  if(v.F!==undefined){
   if(!scale||!positive(v.F))invalid('feed',line);
   feed=v.F;
  }
  const axes=[axial,'Z',letter].filter(k=>v[k]!==undefined);
  if(g.end){
   if(axes.length||v[cross]!==undefined||g.change)invalid('end',line);
   ended=true;
   continue;
  }
  if(!axes.length)continue;
  if(!scale)invalid('units',line);
  if(absolute===undefined||motion==null||g.change)invalid('start',line);
  if(motion===1&&(!feed||feedMode===93&&v.F===undefined))invalid('feed',line);
  for(const key of axes){
   if(!absolute&&pose[key]===undefined)invalid('start',line,key);
   const value=v[key]*(key===letter?1:scale);
   pose[key]=absolute?value:pose[key]+value;
   if(Math.abs(pose[key])>(key===letter?1e7:1e5))invalid('bounds',line);
  }
  const z=pose.Z+zero;
  if(!previous&&(motion!==0||!absolute||z<radius-epsilon))invalid('start',line);
  if([axial,'Z',letter].some(k=>pose[k]===undefined))continue;
  const b=[pose[axial]+shift,0,z,pose[letter]];
  safeZ=Math.max(safeZ,z);
  if(!previous){
   previous=b;
   continue;
  }
  const a=previous;
  const dx=b[0]-a[0],dz=z-a[2],turn=b[3]-a[3];
  const distance=Math.hypot(dx,dz,turn*degrees*radius);
  if(distance<=epsilon)continue;
  const depth=radius-Math.min(z,a[2]);
  const radialOnly=dx===0&&turn===0;
  if(depth>epsilon){
   if(motion===0&&!(radialOnly&&dz>0))invalid('rapid',line);
   if(spindle===5&&motion===1)invalid('stopped',line);
   if(Math.max(Math.abs(b[0]),Math.abs(a[0]))>length/2+epsilon||
      depth>tool.flute+epsilon||depth>=radius)invalid('bounds',line);
   if(tool.tool==='vbit'&&dz!==0&&!radialOnly)invalid('ramp',line);
   if(motion===1)engaged=true;
  }
  if(turn!==0)rotated=true;
  const kind=motion===0?'rapid':depth<=epsilon?'transfer':radialOnly?(dz<0?'plunge':'retract'):'cut';
  const angularOnly=dx===0&&dz===0;
  const rate=feedMode===93||angularOnly?feed:feed*scale;
  const feedUnit=feedMode===93?'1/min':angularOnly?'°/min':'mm/min';
  // The viewport subdivides by angle (3°), the surface sweeper uses
  // <= 768 cells across D, and Trace samples one third of a radial cell.
  // Bound both costs even for a tiny radius and many revolutions.
  const radians=Math.abs(turn)*degrees;
  displayPoints+=Math.max(1,Math.ceil(Math.abs(turn)/3));
  const factor=tool.tool==='vbit'?3*768/2:Math.sqrt(768/2);
  subdivisions+=Math.max(1,Math.ceil(radians*Math.max(factor,radius/.04)));
  if(displayPoints>180000||subdivisions>2e6||moves.length>=limit||travel+distance>1e7)invalid('size',line);
  const end=travel+distance;
  moves.push({kind,a,b,start:travel,end,line,feed:motion?rate:null,feedMode,feedUnit,operationIndex:0});
  travel=end;
  previous=b;
 }
 if(wrapped!==closed)invalid('end');
 if(!engaged||!rotated)invalid('empty');
 return {moves,config,travel,safeZ,tool:{...tool},scale};
}
