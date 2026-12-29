// @ts-check
// Languages of the interface, in the order used by every translation table.
export const INTERFACE_LANGUAGES=Object.freeze(['pt','en','es','de','it','fr','ru','tr','pl','zh-TW']);
export const DEFAULT_LANGUAGE='en';
// Traditional Chinese tags: zh-TW, zh-HK, zh-MO and any zh-Hant. Plain zh and zh-CN stay unmatched.
const traditionalChinese=tag=>/^zh-(?:hant|tw|hk|mo)(?:-|$)/.test(String(tag??'').toLowerCase());

/**
 * A saved choice always wins. Without one, follow the first language of the
 * browser or system that the interface supports.
 * @param {unknown} saved
 * @param {any} environment The window, or an object that holds it. Node has none.
 * @returns {string}
 */
export function preferredLanguage(saved,environment=globalThis){
 if(typeof saved==='string'&&INTERFACE_LANGUAGES.includes(saved))return saved;
 // The native AI workspace starts in English until a language is saved.
 if(environment?.window?.__TAURI__?.core||environment?.__TAURI__?.core)return DEFAULT_LANGUAGE;
 const navigator=environment?.window?.navigator??(environment?.document?environment.navigator:undefined);
 const requested=navigator?.languages?.length?navigator.languages:[navigator?.language];
 for(const tag of requested){
  const language=traditionalChinese(tag)?'zh-TW':String(tag??'').toLowerCase().split('-')[0];
  if(INTERFACE_LANGUAGES.includes(language))return language;
 }
 return DEFAULT_LANGUAGE;
}
