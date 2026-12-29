// @ts-check
function value(v){
 if(v==null)return '—';
 if(typeof v==='number')return String(Number(v.toFixed(7)));
 return String(v).replace(/[|<>\r\n]/g,' ');
}

function table(rows){
 const lines=['| Group | Metric | Before | After | Δ | Limit | Result | XYZ mm / evidence |','|---|---|---:|---:|---:|---|---|---|'];
 for(const row of rows){
  const {group,key,before,after,delta,limit,result,warning,location,detail}=row;
  const notes=[result,warning?'warning':'',row.beforeViolation?'base '+row.beforeViolation:'',row.afterViolation].filter(Boolean);
  if(row.approval)notes.push('approved loss ('+row.approval.bound+'): '+row.approval.reason);
  const evidence=[location?.map(value).join(', '),detail,row.noise?'noise '+value(row.noise):''].filter(Boolean).join(' · ');
  const cells=[group,key,before,after,delta,limit??(group==='quality'?'no loss':'—'),notes.join(', '),evidence];
  lines.push('| '+cells.map(value).join(' | ')+' |');
 }
 return lines.join('\n');
}

export function markdown(report){
 const known=report.cases.flatMap(c=>c.operations).flatMap(op=>op.rows).filter(r=>r.afterViolation==='known defect');
 const lines=['## CAM '+report.mode+' · '+report.result+' · '+value(report.ms)+' ms',
  'Absolute checks with known defects in the proposal: '+known.length+'. See affected rows below.',
  'Mach3 XYZ · mm, mm², mm³, degrees, coverage %, seconds, calculation ms. Grid 0.125 mm.',
  'No machine qualification. No assembly, rotary, fixture or controller dynamics. See benchmarks/cam-reference.md.'];
 for(const item of report.cases){
  const signal=item.hashChanged?'changed':'unchanged';
  lines.push('### '+item.id+' · '+item.result+(item.ms?' · '+value(item.ms)+' ms · NC '+signal:''));
  if(item.rows.length)lines.push(table(item.rows));
  for(const op of item.operations){
   const hash=op.hashChanged?'changed':'unchanged';
   lines.push('#### '+op.name+' · '+op.result+' · path '+hash,table(op.rows));
  }
 }
 return lines.join('\n\n')+'\n';
}
