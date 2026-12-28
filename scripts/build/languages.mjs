import {createHash} from 'node:crypto';
import {INTERFACE_LANGUAGES} from '../../src/i18n/browser-language.js';
import {I18N_CATALOG} from '../../src/i18n/i18n-catalog.js';

// The web page always carries the source texts, English as the fallback and
// Spanish. Each other language adds about 150 KB, so only its readers pay.
const EMBEDDED=['pt','en','es'];

/** Split the catalog of the web page. language-files.js reads the result. */
export function separateLanguages(){
 const pick=languages=>Object.fromEntries(Object.entries(I18N_CATALOG).map(([source,row])=>
  [source,Object.fromEntries(languages.filter(language=>row[language]).map(language=>[language,row[language]]))]));
 const scripts={},urls={};
 for(const language of INTERFACE_LANGUAGES.filter(language=>!EMBEDDED.includes(language))){
  const rows=Object.fromEntries(Object.entries(I18N_CATALOG).map(([source,row])=>[source,row[language]]));
  const name='language-'+language+'.js',source='oficinaLanguages.rows['+JSON.stringify(language)+']='+JSON.stringify(rows)+';\n';
  scripts[name]=source;
  // The name stays the same, so a page opened before a release still finds it.
  urls[language]=name+'?v='+createHash('sha256').update(source).digest('hex').slice(0,12);
 }
 return {catalog:pick(EMBEDDED),scripts,loader:'globalThis.oficinaLanguages={files:'+JSON.stringify(urls)+',rows:{}};('+writeLanguageScript+')();'};
}

// Runs in the page, before the application. boot.js already chose the language.
function writeLanguageScript(){
 const language=document.documentElement.lang,url=globalThis.oficinaLanguages.files[language];
 // The parser waits for this file, so the application starts in one language.
 if(url)document.write('<script data-language="'+language+'" src="'+url+'"></'+'script>');
}
