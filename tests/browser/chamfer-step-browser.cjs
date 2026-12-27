// Local acceptance test. The portable view supplies the projected coordinates
// for the same real mouse clicks in the modular desktop and split web builds.
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {pathToFileURL}=require('node:url');

const root=path.resolve(__dirname,'../..'),proof=process.env.CHAMFER_SCREENSHOTS;
const address='https://oficina.invalid/';
const evidence=new Map();
async function load(page,build){
 if(build==='portable')return page.goto(pathToFileURL(path.join(root,'portable-output/Oficina-CAM.html')).href);
 const dir=path.join(root,build==='desktop'?'desktop-dist':'site');
 const files=new Set(fs.readdirSync(dir,{recursive:true}).map(file=>file.replaceAll('\\','/')));
 const csp=require('../../src-tauri/tauri.conf.json').app.security.csp;
 await page.context().route('**/*',route=>{
  const url=new URL(route.request().url()),file=url.pathname.slice(1)||'index.html';
  if(!url.href.startsWith(address)||!files.has(file))return route.abort();
  // As in Tauri's asset manager, the document receives the CSP header.
  // Separate worker files are served as static assets, not HTML pages.
  const headers=build==='desktop'&&file.endsWith('.html')?{'Content-Security-Policy':csp}:{};
  return route.fulfill({path:path.join(dir,file),headers,...(file.endsWith('.wasm')?{contentType:'application/wasm'}:{})});
 });
 await page.goto(address);
}
async function scenario(browser,build,fixture,picks,expected){
 const page=await browser.newPage({viewport:{width:1760,height:1030},reducedMotion:'reduce',offline:build==='portable'});
 page.setDefaultTimeout(30000);
 const errors=[],by=id=>page.locator('#'+id);
 page.on('console',msg=>{if(msg.type()==='error')console.error(msg.text().slice(0,200));});
 page.on('requestfailed',r=>console.error(r.url().slice(0,140),r.failure()));
 page.on('pageerror',e=>{errors.push(e.message);console.error(e.message);});
 async function shot(label){
  if(!proof)return;
  await page.screenshot({path:path.join(proof,build+'-'+fixture+'-'+label+'.png')});
 }
 try{
  await load(page,build);
  await by('startup-language').selectOption('pt');
  await by('startup-continue').click();
  await by('file').setInputFiles(path.join(root,'tests/fixtures/chamfer-'+fixture+'.step'));
  await page.getByText('chamfer-'+fixture+'.step',{exact:true}).first().waitFor({state:'attached'});
  await page.locator('[aria-controls="ribbon-contours-menu"]').click();
  await page.locator('#ribbon-contours-menu [data-cam-help="chamfer"]').click();
  await by('tab-area').click();
  assert(await by('chamferAutoSide').isChecked()&&await by('chamferAutoChain').isChecked());
  await by('topview').click();
  await by('showlimits').uncheck();
  await page.locator('#chamfer-pick-modes [data-kind="chain"]').click();
  for(const [i,point] of picks.entries()){
   const key=fixture+'-'+i,rect=await by('view').boundingBox();
   if(build==='portable'){
    const uv=await page.evaluate(q=>faceProjection(q).slice(0,2),point);
    evidence.set(key,[uv[0]/rect.width,uv[1]/rect.height]);
   }
   const [u,v]=evidence.get(key);
   await page.mouse.click(rect.x+u*rect.width,rect.y+v*rect.height);
   await page.waitForFunction(n=>document.querySelectorAll('#chamfer-edge option').length===n&&
    !document.getElementById('chamfer-review').hidden,expected[i]);
   assert(await by('chamfer-error').isHidden(),await by('chamfer-error').textContent());
  }
  await by('pick-model-lines').click();
  assert.match(await by('area-summary').innerText(),new RegExp('Cadeias de arestas.*'+picks.length+'$'));
  await by('iso').click();
  await by('chamfer-side').scrollIntoViewIfNeeded();
  await shot('selecao');
  if(fixture==='plate'){
   await by('chamfer-flip').click();
   await by('chamfer-callout').waitFor({state:'visible'});
   assert.equal(await by('chamfer-edge').locator('option').filter({hasText:'⚠'}).count(),1);
   await shot('inversao');
   await by('chamfer-reset-sides').click();
   await by('chamfer-review').waitFor({state:'visible'});
   await by('chamfer-callout').waitFor({state:'hidden'});
   // Pin just the first bore, leaving the second and the perimeter automatic.
   await by('chamfer-edge').selectOption('0');
   await by('chamfer-side').selectOption('inside');
   await by('chamfer-review').waitFor({state:'visible'});
   assert(await by('chamfer-error').isHidden());
  }
  await by('tab-strategy').click();
  await by('chamferPrepared').check();
  await by('tab-area').click();
  // Switching the STEP picker is not a new physical setup or a selection edit.
  await by('pick-curved-boundary').click();
  await page.locator('#chamfer-pick-modes [data-kind="edge"]').click();
  await by('pick-model-lines').click();
  await by('tab-strategy').click();
  assert.equal(await by('chamferPrepared').isChecked(),true);
  await by('generate').click();
  await page.locator('#save-operation:enabled').waitFor();
  await by('save-operation').click();
  await page.locator('#program-list .operation-node').first().waitFor();
  await by('topview').click();
  await shot('percurso');
  await page.locator('.ribbon [data-panel="simulation"]').first().click();
  await by('sim-end').click();
  await page.waitForFunction(()=>document.getElementById('sim-progress').value==='1000',null,{timeout:60000});
  await by('iso').click();
  await shot('simulacao');
  if(build==='portable'){
   const {saved,paths}=await page.evaluate(()=>({
    saved:serializeProject(captureProjectState()),paths:entries[0].result.paths
   }));
   if(proof)fs.writeFileSync(path.join(proof,fixture+'.ofcam'),saved);
   await page.reload();await by('startup-continue').click();
   await by('project-file').setInputFiles({name:fixture+'.ofcam',mimeType:'application/json',buffer:Buffer.from(saved)});
   await page.locator('#program-list button').filter({hasText:'Editar'}).first().click();
   await by('tab-area').click();await by('chamfer-review').waitFor({state:'visible'});
   assert.equal(await by('chamfer-edge').locator('option').count(),expected.at(-1));
   assert.equal(await page.evaluate(()=>draftNeedsAreaReview),false);
   assert.equal(await by('chamferPrepared').isChecked(),true);
   if(fixture==='plate'){
    assert.deepEqual(await page.evaluate(()=>readParameters().chamferSides?.map(q=>q.side)),['inside']);
   }
   await by('generate').click();
   await page.waitForFunction(()=>result?.chamfer?.edges?.length);
   assert.deepEqual(await page.evaluate(()=>result.paths),paths);
  }
  assert.deepEqual(errors,[]);
  console.log('PASS:',build,fixture,'STEP, automatic side, chaining, preparation, calculation and simulation.');
 }catch(error){
  await shot('erro');
  console.error(build,fixture,await by('status').textContent({timeout:2000}).catch(()=>''),await by('area-summary').textContent({timeout:2000}).catch(()=>''));
  throw error;
 }finally{await page.close();}
}
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CAM_BROWSER,headless:true,args:['--enable-unsafe-swiftshader']});
 try{
  for(const build of ['portable','site','desktop']){
   await scenario(browser,build,'plate',[[65.5,0,0],[42.75,30,0],[110.25,30,0]],[4,5,6]);
   await scenario(browser,build,'rounded-pocket',[[40,10,0],[40,22,0]],[8,16]);
  }
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
