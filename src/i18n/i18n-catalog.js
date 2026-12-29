import {I18N_LEADS} from './leads-i18n.js';
import {I18N_POCKET_ORDER} from './pocket-order.js';
import {I18N_ESTLCAM} from './estlcam-i18n.js';
import {I18N_MASSO} from './masso.js';
import {I18N_TAPPING} from './tapping-i18n.js';
import {I18N_DRILLING_CYCLES} from './drilling-cycles-i18n.js';
import {I18N_SCREW_SEAT} from './screw-seat-i18n.js';
import {I18N_CHAMFER} from './chamfer-i18n.js';
import {I18N_HOLES_UI} from './holes-ui.js';
import {I18N_HOLES_ERRORS} from './holes-errors.js';
import {I18N_UI} from './i18n-ui.js';
import {I18N_EXTRA} from './i18n-extra.js';
import {I18N_HELP} from './i18n-help.js';
import {I18N_GAPS} from './i18n-gaps.js';
import {I18N_EUROPE} from './i18n-europe.js';
import {I18N_TR} from './i18n-tr.js';
import {I18N_PL} from './i18n-pl.js';
import {I18N_ZH_TW} from './i18n-zh-tw.js';
import {I18N_RU} from './i18n-ru.js';
import {I18N_DOVETAIL} from './dovetail.js';

// Every translation table in one: Portuguese source → {en, es, de, …}.
// Some legacy diagnostics originate in English and carry a `pt` text instead.
export const I18N_CATALOG={...I18N_UI,...I18N_EXTRA,...I18N_HELP,...I18N_GAPS,...I18N_DOVETAIL};
for(const [key,translations] of Object.entries(I18N_EUROPE))I18N_CATALOG[key]={...I18N_CATALOG[key],...translations,ru:I18N_RU[key]};
Object.assign(I18N_CATALOG,I18N_HOLES_ERRORS,I18N_HOLES_UI,I18N_CHAMFER,I18N_SCREW_SEAT,I18N_DRILLING_CYCLES,I18N_TAPPING,I18N_POCKET_ORDER,I18N_MASSO,I18N_LEADS,I18N_ESTLCAM);
for(const [source,tr] of Object.entries(I18N_TR))I18N_CATALOG[source]={...I18N_CATALOG[source],tr};
for(const [source,pl] of Object.entries(I18N_PL))I18N_CATALOG[source]={...I18N_CATALOG[source],pl};
for(const [source,zh] of Object.entries(I18N_ZH_TW))I18N_CATALOG[source]={...I18N_CATALOG[source],'zh-TW':zh};
