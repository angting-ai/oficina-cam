// @ts-check
// Run against the local web build or the isolated offline HTML.
const {chromium}=require('playwright-core');
const {pathToFileURL}=require('node:url');
const assert=require('node:assert/strict');

(async()=>{
 const {adaptivePocketProject}=await import('../helpers/adaptive-lead-model.mjs');
 const {parseProject}=await import('../../src/projects/project.js');
 const {createDevServer}=await import('../../scripts/development/serve.mjs');
 const project=await adaptivePocketProject(true);
 const html=process.env.CAM_PORTABLE,server=html?null:createDevServer();
 if(server)await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 let browser;
 try{
  browser=await chromium.launch({executablePath:process.env.CAM_BROWSER,headless:true,args:['--enable-unsafe-swiftshader']});
  const page=await browser.newPage({offline:!!html,viewport:{width:1560,height:1040}});
  const errors=[],by=id=>page.locator('#'+id);
  page.setDefaultTimeout(26000);
  page.on('pageerror',e=>{console.error(e.message);errors.push(e.message);});
  page.on('dialog',d=>d.accept(d.type()==='prompt'?'Finish':undefined));
  await page.addInitScript(()=>{delete window.showOpenFilePicker;delete window.showSaveFilePicker;});
  await page.goto(html?pathToFileURL(html).href:'http://127.0.0.1:'+server.address().port);
  const edit=async buffer=>{
   if(await by('startup-continue').isVisible())await by('startup-continue').click();
   await by('app-language').selectOption('pt');
   await by('project-file').setInputFiles({name:'Finish.ofcam',mimeType:'application/json',buffer});
   await page.locator('#program-list button').filter({hasText:'Editar'}).first().click();
   await by('tab-strategy').click();
  };
  const calc=async()=>{
   await by('generate').click();
   await page.waitForFunction(()=>!document.getElementById('save-operation').disabled||
    /Não foi possível/.test(document.getElementById('calculation-status').innerText));
   assert.ok(await by('save-operation').isEnabled(),await by('calculation-status').innerText());
  };
  await edit(Buffer.from(project));
  const finish=by('adaptive2dFinish'),field=by('adaptive2dReserve'),fields=by('adaptive2d-finish-fields');
  assert.ok(!await finish.isChecked()&&!await field.isVisible());
  await finish.check();
  assert.equal(await field.inputValue(),'');
  assert.equal(await field.evaluate(el=>el.required),true);
  await by('generate').click();
  await page.waitForFunction(()=>/reserva/i.test(document.getElementById('calculation-status').innerText));
  assert.ok(await by('save-operation').isDisabled());
  await by('project-unit').selectOption('in');
  await by('generate').click();
  await page.waitForFunction(()=>/unidade do campo/.test(document.getElementById('calculation-status').innerText));
  assert.ok(await by('save-operation').isDisabled());
  await field.fill('0.2');
  for(const lang of ['en','es','fr','de','it','tr','pl','ru','pt']){
   await by('app-language').selectOption(lang);
   await page.waitForFunction(l=>document.documentElement.lang.startsWith(l),lang);
   const text=await fields.innerText();
   if(lang!=='pt')assert.doesNotMatch(text,/acabamento|sobremetal/i);
   assert.ok(await fields.evaluate(el=>el.scrollWidth<=el.clientWidth+1),lang);
   assert.equal(await field.inputValue(),'0.2');
   assert.match(text,/0.2 mm/);
   assert.match(text,/0.5 mm/);
  }
  await by('project-unit').selectOption('mm');
  await calc();
  await by('iso').click();
  await field.evaluate(el=>el.scrollIntoView({block:'center'}));
  if(process.env.CAM_SHOTS){
   await page.mouse.move(25,30);
   await page.waitForTimeout(350);
   await page.screenshot({path:process.env.CAM_SHOTS+'/Finish-'+(html?'portable':'web')+'.png'});
  }
  await by('save-operation').click();
  await page.locator('button[data-cam-help="output"]').click();
  await by('code').click();
  assert.match(await page.locator('#modalbody pre').textContent(),/Z-4\.500/);
  await by('close').click();
  const download=page.waitForEvent('download');
  await by('ribbon-project-save').click();
  const chunks=[];
  for await(const chunk of await (await download).createReadStream())chunks.push(chunk);
  const buffer=Buffer.concat(chunks);
  const saved=parseProject(buffer.toString('utf8')).operations[0].parameters;
  assert.equal(saved.adaptive2dReserve,.2);
  assert.equal(saved.allowance,.5);
  await page.reload();
  await edit(buffer);
  assert.ok(await finish.isChecked());
  assert.equal(await field.inputValue(),'0.2');
  await calc();
  await finish.uncheck();
  assert.ok(!await field.isVisible()&&await by('save-operation').isDisabled());
  assert.deepEqual(errors,[]);
  console.log('PASS: STEP, opt in, empty reserve refused, nine languages, inch display, NC preview, round trip, edit and recalculate');
 }finally{await browser?.close();server?.close();}
})().catch(e=>{console.error(String(e.stack).slice(0,1100));process.exitCode=1;});
