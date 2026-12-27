// @ts-check
// The web page carries Portuguese, English and Spanish. The builder writes the
// other languages to files of their own and lists them in `oficinaLanguages`.
// Every other edition embeds all languages and has no such list.

/**
 * @typedef {object} SeparateLanguages
 * @property {Record<string,string>} files Language → URL of its script.
 * @property {Record<string,Record<string,string>>} rows Filled by each script.
 */

/** @returns {SeparateLanguages|undefined} */
const separate=()=>/** @type {any} */(globalThis).oficinaLanguages;

/** @param {string} language */
export const languageRows=language=>separate()?.rows[language]??null;

/** Whether the language needs a download before the interface can use it. */
export const languageMissing=language=>!!separate()?.files[language]&&!languageRows(language);

/**
 * @param {string} language
 * @returns {Promise<Record<string,string>|null>} Null when the file did not arrive.
 */
export function loadLanguage(language){
 const url=separate()?.files[language];
 if(!url||languageRows(language))return Promise.resolve(languageRows(language));
 return new Promise(resolve=>{
  const script=document.createElement('script');
  script.src=url;
  script.dataset.language=language;
  script.onload=script.onerror=()=>{script.remove();resolve(languageRows(language));};
  document.head.append(script);
 });
}
