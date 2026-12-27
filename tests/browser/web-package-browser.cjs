// node tests/browser/web-package-browser.cjs <site dir>
// Run with playwright-core and CAM_BROWSER. The published page differs from
// the portable one: it is minified, limited by a policy and downloads six
// languages. Requests are answered from the site directory, in memory.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright-core');

const site=path.resolve(process.argv[2]||'site'),address='https://oficina.invalid/';
const types={'.html':'text/html','.js':'text/javascript','.wasm':'application/wasm','.css':'text/css'};
const fixture=name=>path.join(__dirname,'../fixtures',name);

(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CAM_BROWSER,headless:true,args:['--enable-unsafe-swiftshader']});
 async function open(locale,blocked=()=>false){
  const page=await browser.newPage({viewport:{width:1440,height:900},locale}),errors=[],requests=[];
  page.setDefaultTimeout(30000);
  page.on('pageerror',error=>errors.push(error.message));
  await page.exposeFunction('reportViolation',text=>{errors.push(text);});
  await page.addInitScript(()=>{
   delete window.showOpenFilePicker;delete window.showSaveFilePicker;
   document.addEventListener('securitypolicyviolation',event=>window.reportViolation('CSP '+event.violatedDirective+' '+event.blockedURI));
  });
  await page.route('**/*',route=>{
   const url=new URL(route.request().url());
   if(url.protocol!=='https:'&&url.protocol!=='http:')return route.continue();
   const name=url.pathname.slice(1)||'index.html',file=path.join(site,name);
   requests.push(name);
   if(url.origin+'/'!==address||blocked(name)||!fs.existsSync(file))return route.abort();
   return route.fulfill({body:fs.readFileSync(file),contentType:types[path.extname(name)]??'application/octet-stream'});
  });
  await page.goto(address);
  await page.locator('#startup-language').waitFor();
  return {page,errors,requests,language:()=>page.locator('html').getAttribute('lang'),
   languages:()=>requests.filter(name=>name.startsWith('language-'))};
 }
 try{
  // Portuguese, English and Spanish never wait for another file.
  const local=await open('pt-BR');
  assert.equal(await local.language(),'pt');
  assert.deepEqual(local.languages(),[]);
  await local.page.locator('#startup-continue').click();
  await local.page.evaluate(()=>document.getElementById('demo-faces').click());
  await local.page.locator('.ribbon [data-cam-help="face"]').click();
  await local.page.locator('#generate').click();
  await local.page.waitForFunction(()=>!worker&&result?.paths.length>0);
  await local.page.close();
  assert.deepEqual(local.errors,[]);

  const german=await open('de-DE');
  assert.equal(await german.language(),'de');
  assert.deepEqual(german.languages(),['language-de.js']);
  assert.ok((await german.page.locator('#ribbon-model').textContent()).includes('Modell importieren'));
  await german.page.locator('#startup-language').selectOption('ru');
  await german.page.waitForFunction(()=>document.documentElement.lang==='ru');
  assert.ok((await german.page.locator('#ribbon-model').textContent()).includes('Импорт модели'));
  await german.page.locator('#startup-language').selectOption('de');
  assert.equal(await german.language(),'de','a downloaded language is ready at once');
  assert.deepEqual(german.languages(),['language-de.js','language-ru.js']);
  await german.page.close();
  assert.deepEqual(german.errors,[]);

  // A missing file keeps the application open and usable.
  const offline=await open('fr-FR',name=>name.startsWith('language-'));
  assert.equal(await offline.language(),'en');
  await offline.page.locator('#startup-language').selectOption('pl');
  await offline.page.waitForFunction(()=>document.querySelector('#startup-language').value==='en');
  assert.match(await offline.page.locator('#startup-language').evaluate(node=>node.validationMessage),/Could not download this language/);
  assert.equal(await offline.language(),'en');
  await offline.page.locator('#startup-language').selectOption('es');
  assert.equal(await offline.language(),'es');
  assert.equal(await offline.page.locator('#startup-language').evaluate(node=>node.validationMessage),'');
  await offline.page.close();
  assert.deepEqual(offline.errors,[]);

  // Every kind of worker and on-demand module must pass the policy.
  const full=await open('en-US'),{page}=full,by=id=>page.locator('#'+id);
  await by('startup-continue').click();
  const choose=async file=>{
   const picker=page.waitForEvent('filechooser');
   await by('ribbon-model').click();
   await (await picker).setFiles(file);
  };
  await choose(fixture('chamfer-plate.step'));
  await page.waitForFunction(()=>/chamfer-plate/.test(document.getElementById('filename').textContent));
  await page.evaluate(async()=>{await loadRotary();});
  await choose(fixture('retrato.jpg'));
  await by('vector-tab').waitFor();
  await by('vector-tab').click();
  await page.waitForFunction(()=>!document.getElementById('relief-accept').disabled);
  await by('relief-cancel').click();
  for(const name of ['cad-worker.js','occt-import-js.wasm','rotary-geometry.js'])assert.ok(full.requests.includes(name),name);
  assert.deepEqual(full.errors,[]);
  // A script that the build did not write never runs.
  await page.evaluate(()=>{const script=document.createElement('script');script.textContent='window.injected=true';document.head.append(script);});
  assert.equal(await page.evaluate(()=>window.injected),undefined);
  await page.waitForTimeout(100);
  assert.deepEqual(full.errors,['CSP script-src-elem inline']);
  await page.close();
  console.log('PASS: the web package calculates, follows its policy and downloads languages on demand.');
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
