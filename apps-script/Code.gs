/**
 * Kesher-4U — מוקד שירות ותקלות
 * שרת Google Apps Script. הנתונים נשמרים בגיליון Google Sheets ב־Drive של בעל המערכת.
 *
 * גיליונות:
 *   קריאות          שורה לכל קריאה (עמודות קריאות + עמודות טכניות מוסתרות)
 *   מדווחים         שורה לכל מדווח
 *   יומן שינויים    שורה לכל פעולה: יצירה / עדכון / מחיקה (לא נמחק לעולם)
 *
 * הפעלה ראשונה: בוחרים את הפונקציה setup ולוחצים Run (ראו README).
 */

var SHEETS = { tickets: 'קריאות', customers: 'מדווחים', members: 'מורשים', audit: 'יומן שינויים' };
var COLS = {
  tickets: ['מס׳ קריאה', 'נושא', 'תת־נושא', 'מתחם', 'מבנה', 'פירוט מיקום', 'מועד אירוע', 'בוקר/ערב',
            'תיאור קצר', 'פירוט', 'סטטוס', 'דחיפות', 'נציג מטפל', 'מדווח', 'התקבל דרך',
            'נפתחה', 'עודכנה', 'יעד', 'נסגרה', 'זמן טיפול (שעות)', 'יומן טיפול'],
  customers: ['שם', 'טלפון', 'יחידה / מחלקה', 'מייל', 'הערות'],
  members: ['שם פרטי', 'שם משפחה', 'שייכות', 'טלפון נייד', 'פעיל', 'נוסף', 'נוסף ע״י', 'כניסה אחרונה'],
};
var DATE_COLS = { tickets: ['מועד אירוע', 'נפתחה', 'עודכנה', 'יעד', 'נסגרה'], customers: [], members: ['נוסף', 'כניסה אחרונה'] };
var MEMBER_DAYS = 30;            // כמה ימים מדווח נשאר מחובר בטלפון
var LOGIN_FAILS = 5;             // ניסיונות שגויים לפני נעילה זמנית של 15 דקות
var AUDIT_COLS = ['מועד', 'פעולה', 'סוג', 'מס׳ קריאה', 'מזהה', 'בוצע ע״י', 'סטטוס', 'נתונים (JSON)'];
var TECH = ['id', 'updated', 'deleted', 'json'];          // עמודות טכניות — מוסתרות, לא לערוך ידנית
var ST = ['חדשה', 'בטיפול', 'ממתינה למדווח', 'סגורה'];
var PR = ['נמוכה', 'רגילה', 'גבוהה', 'דחופה'];
var CH = ['טלפון', 'מכשיר קשר', 'מייל', 'וואטסאפ', 'פנייה אישית', 'דיווח עצמי באתר', 'תיעוד מנהל', 'חמ"ל'];
var REPORT_LIMIT = 40;            // מקסימום דיווחים מהדף הציבורי ב־10 דקות (הגנה מהצפה)
var TZ = 'Asia/Jerusalem';
var BACKUP_FOLDER = 'Kesher-4U גיבויים';
var BACKUP_KEEP_DAYS = 90;
var OVERLAP_MS = 5000;

/* ------------------------------------------------------------------ */
/* Web app                                                             */
/* ------------------------------------------------------------------ */
function doGet() {
  var t;
  try { t = HtmlService.createTemplateFromFile('Index'); }
  catch (e) { return HtmlService.createHtmlOutput('<p dir="rtl" style="font:18px sans-serif">שרת Kesher-4U פעיל ✓ — האתר עצמו נמצא בכתובת של Render.</p>').setTitle('Kesher-4U'); }
  t.cfg = JSON.stringify({ TOP: TOP, SITES: SITES, SLOT: SLOT, OUT: OUT }).replace(/</g, '\\u003c');
  return t.evaluate()
    .setTitle('Kesher-4U · מוקד שירות')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
}

// API לאתר שמתארח ב־Render (Static Site): POST עם {fn, args}
function doPost(e) {
  var out;
  try {
    var req = JSON.parse(e.postData.contents);
    var fns = { apiConfig: apiConfig, apiSync: apiSync, apiPut: apiPut, apiDel: apiDel, apiReport: apiReport, apiLogin: apiLogin, apiMe: apiMe, apiMemberPut: apiMemberPut, apiMemberImport: apiMemberImport, apiShiftLogin: apiShiftLogin, apiShiftGet: apiShiftGet, apiShiftSet: apiShiftSet, apiNotifyTest: apiNotifyTest, apiMyTickets: apiMyTickets };
    if (!fns.hasOwnProperty(req.fn)) throw new Error('unknown function');
    out = { ok: true, result: fns[req.fn].apply(null, Array.isArray(req.args) ? req.args : []) };
  } catch (err) {
    out = { ok: false, error: String(err && err.message || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

// הרשימות (נושאים, מתחמים) — לא כוללות נתונים אישיים
function apiConfig() { return { TOP: TOP, SITES: SITES, SLOT: SLOT, OUT: OUT }; }

/* ------------------------------------------------------------------ */
/* Setup (run once from the editor)                                    */
/* ------------------------------------------------------------------ */
function setup() {
  var props = PropertiesService.getScriptProperties();
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    var id = props.getProperty('SHEET_ID');
    if (!id) throw new Error('הסקריפט צריך להיות מחובר לגיליון: פתחו את הגיליון → תוספים (Extensions) → Apps Script, והדביקו שם את הקוד.');
    ss = SpreadsheetApp.openById(id);
  }
  props.setProperty('SHEET_ID', ss.getId());
  ss.setSpreadsheetTimeZone(TZ);
  ['tickets', 'customers', 'members'].forEach(function (col) { ensureSheet_(ss, col); });
  secret_();
  ensureAudit_(ss);
  // מוחקים את הגיליון הריק שנוצר עם הקובץ
  ss.getSheets().forEach(function (sh) {
    var n = sh.getName();
    if (n !== SHEETS.tickets && n !== SHEETS.customers && n !== SHEETS.audit && sh.getLastRow() === 0 && ss.getSheets().length > 3) ss.deleteSheet(sh);
  });
  // גיבוי לילי
  var has = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'dailyBackup'; });
  if (!has) ScriptApp.newTrigger('dailyBackup').timeBased().everyDays(1).atHour(2).inTimezone(TZ).create();
  bump_();
  Logger.log('מוכן. גיליון הנתונים: ' + ss.getUrl());
  Logger.log(props.getProperty('APP_PASSWORD') ? 'סיסמת כניסה: מוגדרת' : 'חובה להגדיר סיסמה: Project Settings → Script properties → APP_PASSWORD. עד אז האתר לא יציג נתונים.');
}

function ensureSheet_(ss, col) {
  var name = SHEETS[col], sh = ss.getSheetByName(name);
  var head = COLS[col].concat(TECH);
  if (!sh) sh = ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold').setBackground('#10202a').setFontColor('#ffffff');
    sh.setFrozenRows(1);
  }
  sh.setRightToLeft(true);
  sh.hideColumns(COLS[col].length + 1, TECH.length);
  DATE_COLS[col].forEach(function (c) {
    sh.getRange(2, COLS[col].indexOf(c) + 1, sh.getMaxRows() - 1, 1).setNumberFormat('dd/MM/yyyy HH:mm');
  });
  return sh;
}

function ensureAudit_(ss) {
  var sh = ss.getSheetByName(SHEETS.audit);
  if (!sh) sh = ss.insertSheet(SHEETS.audit);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, AUDIT_COLS.length).setValues([AUDIT_COLS]).setFontWeight('bold').setBackground('#10202a').setFontColor('#ffffff');
    sh.setFrozenRows(1);
    sh.getRange(2, 1, sh.getMaxRows() - 1, 1).setNumberFormat('dd/MM/yyyy HH:mm:ss');
    var p = sh.protect().setDescription('יומן שינויים — רק לקריאה');
    p.setWarningOnly(true);
  }
  sh.setRightToLeft(true);
  return sh;
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */
function ss_() {
  var id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
}
function sheet_(col) {
  var ss = ss_(), sh = ss.getSheetByName(SHEETS[col]);
  return sh || ensureSheet_(ss, col);
}
function adminOk_(token) {          // סיסמת הצוות המלאה (מנהל). בלי סיסמה מוגדרת — אין גישה בכלל
  var p = PropertiesService.getScriptProperties().getProperty('APP_PASSWORD');
  return !!p && typeof token === 'string' && token === p;
}
function authOk_(token) { return adminOk_(token); }

function denied_() {
  return { auth: false, setup: !PropertiesService.getScriptProperties().getProperty('APP_PASSWORD') };
}
function txt_(v) {                       // טקסט נשמר כטקסט (בלי נוסחאות, בלי איבוד 0 מוביל)
  if (v === null || v === undefined || v === '') return '';
  return "'" + String(v);
}
function date_(ms) { return ms ? new Date(Number(ms)) : ''; }
function fmt_(ms) { return ms ? Utilities.formatDate(new Date(Number(ms)), TZ, 'dd/MM/yyyy HH:mm') : ''; }
function topicName_(k) {
  for (var i = 0; i < TOP.length; i++) if (TOP[i].k === k) return TOP[i].n;
  return k || '';
}
function actor_(a) {
  var s = String(a || '').slice(0, 80);
  if (!s) { try { s = Session.getActiveUser().getEmail(); } catch (e) {} }
  return s;
}
function bump_() {
  var v = String(Date.now());
  PropertiesService.getScriptProperties().setProperty('VER', v);
  CacheService.getScriptCache().put('ver', v, 21600);
}
function ver_() {
  var v = CacheService.getScriptCache().get('ver');
  if (!v) { v = PropertiesService.getScriptProperties().getProperty('VER') || '0'; CacheService.getScriptCache().put('ver', v, 21600); }
  return Number(v);
}
function readable_(col, d) {
  if (col === 'customers') return [txt_(d.name), txt_(d.phone), txt_(d.company), txt_(d.email), txt_(d.notes)];
  if (col === 'members') return [txt_(d.first), txt_(d.last), txt_(d.unit), txt_(d.phone), d.active === false ? 'לא' : 'כן', date_(d.created), txt_(d.by), date_(d.lastLogin)];
  var log = (d.log || []).map(function (l) { return fmt_(l.at) + ' · ' + (l.by || '') + ': ' + (l.text || ''); }).join('\n');
  return [
    Number(d.num) || '', txt_(topicName_(d.topic)), txt_(d.sub), txt_(d.site), txt_(d.bldg), txt_(d.location),
    date_(d.eventAt), txt_(d.slot), txt_(d.title), txt_(d.desc),
    txt_(ST[d.status] !== undefined ? ST[d.status] : ''), txt_(PR[d.priority] !== undefined ? PR[d.priority] : ''),
    txt_(d.assignee), txt_(d.custName), txt_(CH[d.channel] !== undefined ? CH[d.channel] : ''),
    date_(d.created), date_(d.updated), date_(d.due), date_(d.closed),
    d.closed && d.created ? Math.round((d.closed - d.created) / 36e5 * 10) / 10 : '',
    txt_(log.slice(0, 45000)),
  ];
}
function findRow_(sh, col, id) {
  var last = sh.getLastRow();
  if (last < 2) return 0;
  var idCol = COLS[col].length + 1;
  var ids = sh.getRange(2, idCol, last - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) if (String(ids[i][0]) === id) return i + 2;
  return 0;
}
function audit_(action, col, id, actor, d) {
  var labels = { create: 'יצירה', update: 'עדכון', delete: 'מחיקה' };
  ss_().getSheetByName(SHEETS.audit).appendRow([
    new Date(), labels[action] || action, col === 'tickets' ? 'קריאה' : col === 'members' ? 'מורשה' : 'מדווח', Number(d.num) || '', txt_(id), txt_(actor),
    txt_(col === 'tickets' && ST[d.status] !== undefined ? ST[d.status] : ''), txt_(JSON.stringify(d).slice(0, 49000)),
  ]);
}
function check_(col, id) {
  if (!SHEETS.hasOwnProperty(col) || col === 'audit') throw new Error('סוג רשומה לא תקין');
  if (typeof id !== 'string' || !/^[\w.~:@+-]{1,128}$/.test(id)) throw new Error('מזהה לא תקין');
}

/* ------------------------------------------------------------------ */
/* API — called from the page with google.script.run                   */
/* ------------------------------------------------------------------ */
function apiSync(token, since) {
  if (!authOk_(token)) return denied_();
  var now = Date.now();
  since = Number(since) || 0;
  if (since && ver_() < since - OVERLAP_MS) return { now: now, docs: [] };   // אין שינויים — בלי לקרוא את הגיליון
  var docs = [];
  ['tickets', 'customers', 'members'].forEach(function (col) {
    var sh = sheet_(col), last = sh.getLastRow();
    if (last < 2) return;
    var base = COLS[col].length + 1;
    var rows = sh.getRange(2, base, last - 1, TECH.length).getValues();
    rows.forEach(function (r) {
      var id = String(r[0]), upd = Number(r[1]) || 0, del = r[2] === true || r[2] === 'TRUE';
      if (!id) return;
      if (since ? upd > since - OVERLAP_MS : !del) {
        var data;
        if (!del) { try { data = JSON.parse(r[3]); } catch (e) { return; } }
        if (data && col === 'members') { delete data.hash; data.hasCode = true; }
        docs.push({ col: col, id: id, deleted: del, data: data });
      }
    });
  });
  var res = { now: now, docs: docs };
  if (!since) res.sheetUrl = ss_().getUrl();
  return res;
}

function apiPut(token, col, id, data, actor) {
  if (!authOk_(token)) return denied_();
  check_(col, id);
  if (col === 'members') throw new Error('use apiMemberPut');
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('נתונים לא תקינים');
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { put_(col, id, data, actor_(actor)); SpreadsheetApp.flush(); bump_(); }
  finally { lock.releaseLock(); }
  return { ok: true };
}

// כתיבה לגיליון + יומן שינויים. נקרא רק כשהנעילה מוחזקת.
function put_(col, id, data, actor) {
  delete data.id;
  var json = JSON.stringify(data);
  if (json.length > 49000) throw new Error('הרשומה ארוכה מדי');
  var sh = sheet_(col), row = findRow_(sh, col, id), t = Date.now();
  var values = readable_(col, data).concat([txt_(id), t, false, txt_(json)]);
  if (row) {
    var wasDeleted = sh.getRange(row, COLS[col].length + 3).getValue() === true;
    sh.getRange(row, 1, 1, values.length).setValues([values]).setFontLine('none').setFontColor(null);
    audit_(wasDeleted ? 'create' : 'update', col, id, actor, data);
  } else {
    sh.appendRow(values);
    audit_('create', col, id, actor, data);
  }
}

/* ------------------------------------------------------------------ */
/* Public reporting page: create-only, no password, strict validation  */
/* ------------------------------------------------------------------ */
function apiReport(token, r) {
  if (!PropertiesService.getScriptProperties().getProperty('APP_PASSWORD')) throw new Error('המערכת עוד לא הוגדרה');
  var M = memberFromToken_(token), S = !M && shiftOk_(token);
  if (!M && !S) return { auth: false, member: true };
  if (!r || typeof r !== 'object') throw new Error('נתונים לא תקינים');
  var str = function (v, max) { return String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max); };
  var T = null;
  for (var i = 0; i < TOP.length; i++) if (TOP[i].k === r.topic) T = TOP[i];
  if (!T) throw new Error('נושא לא תקין');
  var sub = str(r.sub, 120);
  if (T.s.indexOf(sub) < 0) throw new Error('תת־נושא לא תקין');
  var site = str(r.site, 40), bldg = str(r.bldg, 80);
  if (site && !SITES.hasOwnProperty(site)) throw new Error('מתחם לא תקין');
  if (bldg && (!site || SITES[site].indexOf(bldg) < 0)) throw new Error('מבנה לא תקין');
  var ev = !!T.ev, out = ev && sub === OUT;
  if (!ev && (!site || !bldg)) throw new Error('חסר מיקום');
  if (out && !site) throw new Error('חסר מתחם');
  var eventAt = 0, slot = '';
  if (ev) {
    slot = str(r.slot, 10);
    if (!SLOT.hasOwnProperty(slot) || !/^\d{4}-\d{2}-\d{2}$/.test(String(r.evDate))) throw new Error('חסר מועד האירוע');
    var p = String(r.evDate).split('-');
    eventAt = Utilities.parseDate(p[0] + '-' + p[1] + '-' + p[2] + ' ' + ('0' + SLOT[slot]).slice(-2) + ':00', TZ, 'yyyy-MM-dd HH:mm').getTime();
    if (eventAt < Date.now() - 864e5) throw new Error('תאריך האירוע עבר');
  }
  var agent = '', name, phone = str(r.rPhone, 30), unit = str(r.rUnit, 80);
  if (S) {
    // נציגת חמ"ל: שם הנציגה מתוך הרשימה; פרטי הפונה לא חובה
    agent = str(r.agent, 40);
    var nm = shiftCfg_().names;
    if (!agent || (nm.length && nm.indexOf(agent) < 0)) throw new Error('יש לבחור נציגה מהרשימה');
    name = str(r.rName, 80) || 'חמ"ל';
    if (phone && !validPhone_(phone)) throw new Error('מספר הטלפון של הפונה לא תקין');
    if (phone) phone = fmtPhone_(phone);
  } else {
    name = (M.data.first + ' ' + M.data.last).trim(); unit = unit || M.data.unit || '';
    // טלפון לחזרה הוא חובה בכל דיווח — לתיאום הגעה. לא נלקח אוטומטית מהרשימה.
    if (!validPhone_(phone)) throw new Error('יש להזין טלפון תקין לחזרה (לתיאום הגעה)');
    phone = fmtPhone_(phone);
  }
  var pri = Number(r.priority); if (!(pri >= 0 && pri <= 3)) pri = 1; pri = Math.floor(pri);
  var closeNow = false;   // סגירה מיידית — רק למנהל בדף הצוות

  // הגנה מהצפה: מונה גלובלי לחלון של 10 דקות
  var cache = CacheService.getScriptCache(), win = 'rl' + Math.floor(Date.now() / 6e5);
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var cnt = Number(cache.get(win) || 0);
    if (cnt >= REPORT_LIMIT) throw new Error('עומס — נסו שוב בעוד כמה דקות');
    cache.put(win, String(cnt + 1), 900);

    // מדווח: לפי טלפון, אחרת חדש
    var csh = sheet_('customers'), cid = '', dig = phoneDigits_(phone);
    var last = csh.getLastRow();
    if (phone && last >= 2) {
      var rows = csh.getRange(2, COLS.customers.length + 1, last - 1, TECH.length).getValues();
      for (var j = 0; j < rows.length && !cid; j++) {
        if (rows[j][2] === true) continue;
        try { var cd = JSON.parse(rows[j][3]); if (phoneDigits_(cd.phone) === dig) cid = String(rows[j][0]); } catch (e) {}
      }
    }
    var now = Date.now();
    if (!cid && phone) { cid = 'c' + now.toString(36) + Math.random().toString(36).slice(2, 6); put_('customers', cid, { name: name, phone: phone, company: unit, email: '', notes: '', created: now }, name); }

    // מספר קריאה רץ
    var tsh = sheet_('tickets'), tl = tsh.getLastRow(), num = 1000;
    if (tl >= 2) tsh.getRange(2, 1, tl - 1, 1).getValues().forEach(function (x) { var n = Number(x[0]); if (n > num) num = n; });
    num += 1;
    var id = 't' + now.toString(36) + Math.random().toString(36).slice(2, 6);
    put_('tickets', id, {
      num: num, topic: T.k, sub: sub, title: str(r.title, 120) || (ev ? T.n + ' · ' + sub : sub),
      site: site, bldg: ev && !out ? '' : bldg, location: str(r.location, 200), eventAt: eventAt, slot: slot,
      custId: cid, custName: name, memberId: M ? M.id : '', openedBy: agent, channel: S ? 7 : 5, priority: pri, status: closeNow ? 3 : 0, assignee: closeNow ? agent : '', desc: str(r.desc, 3000),
      created: now, updated: now, due: ev ? eventAt : now + [168, 72, 24, 4][pri] * 36e5, closed: closeNow ? now : 0,
      log: [{ at: now, by: S ? agent : name, sys: 1, text: S ? 'הקריאה נפתחה בחמ"ל' : 'הקריאה נפתחה בדף הדיווח' }]
        .concat(closeNow ? [{ at: now, by: agent, sys: 1, text: 'נסגרה מיד עם הפתיחה (טופל במקום)' }] : []),
    }, S ? agent + ' (חמ"ל)' : name + ' (דף הדיווח)');
    SpreadsheetApp.flush();
    bump_();
  } finally { lock.releaseLock(); }
  if (S) notify_('קריאה חדשה מהחמ"ל #' + num + ' · ' + T.n + ' · ' + sub, '📞 *קריאה חדשה מהחמ"ל #' + num + '*\n' + T.n + ' · ' + sub +
    (site ? '\n📍 ' + (site === '108' ? 'מתחם 108' : 'מתחם ' + site) + (bldg ? ' · ' + bldg : '') : '') +
    (eventAt ? '\n🗓 ' + Utilities.formatDate(new Date(eventAt), TZ, 'dd.MM.yyyy') + ' · ' + slot : '') +
    (str(r.desc, 300) ? '\n📝 ' + str(r.desc, 300) : '') +
    '\n👤 ' + name + (phone ? ' · ' + phone : '') + '\nנפתחה ע״י: ' + agent);
  return { ok: true, num: num, closed: closeNow };
}

function apiDel(token, col, id, actor) {
  if (!adminOk_(token)) return denied_();
  check_(col, id);
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sh = sheet_(col), row = findRow_(sh, col, id);
    if (!row) return { ok: true };
    var base = COLS[col].length;
    var tech = sh.getRange(row, base + 1, 1, TECH.length).getValues()[0];
    if (tech[2] === true) return { ok: true };
    var data = {};
    try { data = JSON.parse(tech[3]); } catch (e) {}
    sh.getRange(row, base + 2, 1, 2).setValues([[Date.now(), true]]);
    if (col === 'tickets') sh.getRange(row, COLS.tickets.indexOf('סטטוס') + 1).setValue('נמחקה');
    sh.getRange(row, 1, 1, base).setFontLine('line-through').setFontColor('#8a8a8a');
    audit_('delete', col, id, actor_(actor), data);
    SpreadsheetApp.flush();
    bump_();
  } finally { lock.releaseLock(); }
  return { ok: true };
}

/* ------------------------------------------------------------------ */
/* Nightly backup: a dated copy of the spreadsheet in Drive            */
/* ------------------------------------------------------------------ */
function dailyBackup() {
  var src = DriveApp.getFileById(ss_().getId());
  // תיקיית הגיבויים נוצרת ליד הגיליון (למשל בתוך KESHER 4U)
  var parents = src.getParents(), home = parents.hasNext() ? parents.next() : DriveApp.getRootFolder();
  var it = home.getFoldersByName(BACKUP_FOLDER);
  var folder = it.hasNext() ? it.next() : home.createFolder(BACKUP_FOLDER);
  src.makeCopy('Kesher-4U גיבוי ' + Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'), folder);
  var cutoff = Date.now() - BACKUP_KEEP_DAYS * 864e5, files = folder.getFiles();
  while (files.hasNext()) {
    var f = files.next();
    if (f.getDateCreated().getTime() < cutoff) f.setTrashed(true);
  }
}


/* ------------------------------------------------------------------ */
/* Authorised reporters ("מורשים"): login with first name, last name   */
/* and the last 4 digits of the personal number.                       */
/* The 4 digits are never stored: only an HMAC of them, keyed by a     */
/* secret kept in Script Properties.                                   */
/* ------------------------------------------------------------------ */
function secret_() {
  var p = PropertiesService.getScriptProperties(), s = p.getProperty('AUTH_SECRET');
  if (!s) { s = Utilities.getUuid() + Utilities.getUuid(); p.setProperty('AUTH_SECRET', s); }
  return s;
}
function b64_(bytes) { return Utilities.base64EncodeWebSafe(bytes).replace(/=+$/, ''); }
function hmac_(text) { return b64_(Utilities.computeHmacSha256Signature(text, secret_())); }
function normName_(v) {
  return String(v || '').replace(/["'׳״`]/g, '').replace(/[-‐-―־]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
}
function tokens_(v) { return normName_(v).split(' ').filter(String); }
// Flexible name match for login: at least one word from the typed first name AND one (different) word from the
// typed last name must appear somewhere in the member's full name — so "עידו / חיים-ברכה", "עידו-חיים / ברכה"
// and "עידו / ברכה" all match the same person. The 4 digits must still be exact.
function nameMatch_(first, last, d) {
  var M = {}; tokens_(d.first + ' ' + d.last).forEach(function (t) { M[t] = 1; });
  var A = tokens_(first).filter(function (t) { return M[t]; }), B = tokens_(last).filter(function (t) { return M[t]; });
  for (var i = 0; i < A.length; i++) for (var j = 0; j < B.length; j++) if (A[i] !== B[j]) return true;
  return false;
}
function sameName_(a, b) { return normName_(a.first + ' ' + a.last) === normName_(b.first + ' ' + b.last); }
function codeHash_(first, last, digits) { return hmac_('code|' + normName_(first) + '|' + normName_(last) + '|' + digits); }
function members_() {
  var sh = sheet_('members'), last = sh.getLastRow(), out = [];
  if (last < 2) return out;
  sh.getRange(2, COLS.members.length + 1, last - 1, TECH.length).getValues().forEach(function (r) {
    if (r[2] === true || r[2] === 'TRUE') return;
    try { out.push({ id: String(r[0]), data: JSON.parse(r[3]) }); } catch (e) {}
  });
  return out;
}
function memberFromToken_(token) {
  var t = String(token || '').split('.');
  if (t.length !== 3 || !/^[\w-]{1,128}$/.test(t[0]) || !(Number(t[1]) > Date.now())) return null;
  if (hmac_('tok|' + t[0] + '|' + t[1]) !== t[2]) return null;
  var all = members_();
  for (var i = 0; i < all.length; i++) if (all[i].id === t[0] && all[i].data.active !== false) return all[i];
  return null;
}
function publicMember_(m) { return { first: m.data.first, last: m.data.last, unit: m.data.unit || '', phone: m.data.phone || '' }; }

function apiLogin(_, r) {
  if (!r || typeof r !== 'object') throw new Error('נתונים לא תקינים');
  var first = String(r.first || '').slice(0, 60), last = String(r.last || '').slice(0, 60), digits = String(r.digits || '');
  if (!normName_(first) || !normName_(last) || !/^\d{4}$/.test(digits)) return { ok: false, reason: 'fields' };
  var cache = CacheService.getScriptCache(), key = 'lf_' + hmac_('k|' + tokens_(first + ' ' + last).sort().join(' ')).slice(0, 40);
  var gkey = 'lg' + Math.floor(Date.now() / 6e5);
  var fails = Number(cache.get(key) || 0), glob = Number(cache.get(gkey) || 0);
  if (fails >= LOGIN_FAILS || glob >= 300) return { ok: false, reason: 'locked' };
  var all = members_(), m = null;
  for (var i = 0; i < all.length && !m; i++) {
    var d = all[i].data;
    if (d.active !== false && nameMatch_(first, last, d) && d.hash === codeHash_(d.first, d.last, digits)) m = all[i];
  }
  if (!m) {
    cache.put(key, String(fails + 1), 900); cache.put(gkey, String(glob + 1), 900);
    return { ok: false, reason: fails + 1 >= LOGIN_FAILS ? 'locked' : 'nomatch', left: Math.max(0, LOGIN_FAILS - fails - 1) };
  }
  cache.remove(key);
  var lock = LockService.getScriptLock();
  if (lock.tryLock(5000)) {
    try { m.data.lastLogin = Date.now(); put_('members', m.id, m.data, m.data.first + ' ' + m.data.last + ' (כניסה)'); SpreadsheetApp.flush(); bump_(); }
    catch (e) {} finally { lock.releaseLock(); }
  }
  var exp = Date.now() + MEMBER_DAYS * 864e5;
  return { ok: true, token: m.id + '.' + exp + '.' + hmac_('tok|' + m.id + '|' + exp), member: publicMember_(m) };
}

function apiMe(token) {
  var m = memberFromToken_(token);
  return m ? { ok: true, member: publicMember_(m) } : { ok: false };
}

// Staff only (site password): add or edit an authorised reporter
function apiMemberPut(token, id, d, actor) {
  if (!adminOk_(token)) return denied_();
  check_('members', id);
  if (!d || typeof d !== 'object') throw new Error('נתונים לא תקינים');
  var str = function (v, max) { return String(v == null ? '' : v).trim().slice(0, max); };
  var first = str(d.first, 40), last = str(d.last, 40), digits = str(d.digits, 4);
  if (!normName_(first) || !normName_(last)) throw new Error('חסר שם פרטי או שם משפחה');
  if (digits && !/^\d{4}$/.test(digits)) throw new Error('יש להזין בדיוק 4 ספרות');
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var all = members_(), old = null;
    for (var i = 0; i < all.length; i++) {
      if (all[i].id === id) old = all[i].data;
    }
    if (!old && !digits) throw new Error('למורשה חדש יש להזין 4 ספרות');
    var nameChanged = old && (normName_(old.first) !== normName_(first) || normName_(old.last) !== normName_(last));
    if (nameChanged && !digits) throw new Error('שינוי שם מחייב להזין שוב את 4 הספרות');
    var hash = digits ? codeHash_(first, last, digits) : old.hash;
    // אותו שם מותר (שני אנשים עם שם זהה) — אבל לא אותו שם עם אותן 4 ספרות, כי אז אי אפשר להבדיל ביניהם בכניסה
    for (var k = 0; k < all.length; k++) {
      var o = all[k].data;
      if (all[k].id !== id && sameName_(o, { first: first, last: last }) && o.hash === codeHash_(o.first, o.last, digits || '----') ) throw new Error('כבר קיים מורשה עם אותו שם ואותן 4 ספרות');
      if (all[k].id !== id && !digits && sameName_(o, { first: first, last: last }) && o.hash === hash) throw new Error('כבר קיים מורשה עם אותו שם ואותן 4 ספרות');
    }
    var rec = {
      first: first, last: last, unit: str(d.unit, 80), phone: fmtPhone_(str(d.phone, 30)), active: d.active !== false,
      hash: hash,
      created: old ? old.created : Date.now(), by: old ? old.by : actor_(actor), lastLogin: old ? old.lastLogin || 0 : 0,
    };
    put_('members', id, rec, actor_(actor));
    SpreadsheetApp.flush(); bump_();
  } finally { lock.releaseLock(); }
  return { ok: true };
}

// מספר טלפון ישראלי: נייד 05X-XXXXXXX, קווי 0X-XXXXXXX, או +972
function phoneDigits_(p) { return String(p || '').replace(/[\s\-().]/g, '').replace(/^\+972/, '0').replace(/^972/, '0'); }
function validPhone_(p) { return /^0(5\d{8}|[2-46-9]\d{7}|7\d{8})$/.test(phoneDigits_(p)); }
// תבנית אחידה: נייד 050-1234567, קווי 02-1234567
function fmtPhone_(p) {
  var d = phoneDigits_(p);
  if (/^0[57]\d{8}$/.test(d)) return d.slice(0, 3) + '-' + d.slice(3);
  if (/^0[2-46-9]\d{7}$/.test(d)) return d.slice(0, 2) + '-' + d.slice(2);
  return String(p || '').trim();
}

// Staff only: bulk import of authorised reporters from an Excel sheet
// rows: [{first, last, digits, unit, phone}]
// Same name + same 4 digits = the same person → skipped, or (update=true) gets the file's affiliation/phone and is re-activated.
// Same name + different digits = a different person with the same name → added.
function apiMemberImport(token, rows, update, actor) {
  if (!adminOk_(token)) return denied_();
  if (!Array.isArray(rows) || rows.length > 2000) throw new Error('עד 2000 שורות בכל ייבוא');
  var who = actor_(actor), res = { added: 0, updated: 0, skipped: 0, errors: [] };
  var str = function (v, max) { return String(v == null ? '' : v).trim().slice(0, max); };
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var all = members_(), seen = {};
    var sh = sheet_('members'), add = [], audits = [], now = Date.now();
    rows.forEach(function (r, i) {
      r = r || {};
      var first = str(r.first, 40), last = str(r.last, 40), digits = str(r.digits, 4), unit = str(r.unit, 80), phone = str(r.phone, 30);
      var line = 'שורה ' + (Number(r.line) || i + 2);
      if (!normName_(first) || !normName_(last)) { res.errors.push(line + ': חסר שם'); return; }
      if (!/^\d{4}$/.test(digits)) { res.errors.push(line + ' (' + first + ' ' + last + '): צריך בדיוק 4 ספרות'); return; }
      var h = codeHash_(first, last, digits), key = normName_(first + ' ' + last) + '|' + h;
      if (seen[key]) { res.errors.push(line + ' (' + first + ' ' + last + '): מופיע פעמיים בקובץ עם אותן ספרות'); return; }
      seen[key] = 1;
      var old = null;
      for (var j = 0; j < all.length && !old; j++) if (sameName_(all[j].data, { first: first, last: last }) && all[j].data.hash === codeHash_(all[j].data.first, all[j].data.last, digits)) old = all[j];
      if (old) {
        if (!update) { res.skipped++; return; }
        var d = old.data; d.active = true; if (unit) d.unit = unit; if (phone) d.phone = fmtPhone_(phone);
        put_('members', old.id, d, who + ' (ייבוא)'); res.updated++;
        return;
      }
      var id = 'm' + now.toString(36) + Math.random().toString(36).slice(2, 7) + i;
      var rec = { first: first, last: last, unit: unit, phone: fmtPhone_(phone), active: true, hash: h, created: now, by: who + ' (ייבוא)', lastLogin: 0 };
      add.push(readable_('members', rec).concat([txt_(id), now, false, txt_(JSON.stringify(rec))]));
      audits.push([new Date(), 'יצירה', 'מורשה', '', txt_(id), txt_(who + ' (ייבוא)'), '', txt_(JSON.stringify(rec))]);
      res.added++;
    });
    if (add.length) sh.getRange(sh.getLastRow() + 1, 1, add.length, add[0].length).setValues(add);
    if (audits.length) { var au = ss_().getSheetByName(SHEETS.audit); au.getRange(au.getLastRow() + 1, 1, audits.length, audits[0].length).setValues(audits); }
    SpreadsheetApp.flush(); bump_();
  } finally { lock.releaseLock(); }
  return res;
}


/* ------------------------------------------------------------------ */
/* Ops-room (חמ"ל) shift login: one shared 4-digit code + name tiles.  */
/* The manager sets the code and the names; the code is kept hashed.   */
/* A shift token lasts SHIFT_HOURS and dies when the code is changed.  */
/* ------------------------------------------------------------------ */
var SHIFT_HOURS = 14;
function shiftCfg_() {
  var p = PropertiesService.getScriptProperties(), names = [];
  try { names = JSON.parse(p.getProperty('SHIFT_NAMES') || '[]'); } catch (e) {}
  return { hash: p.getProperty('SHIFT_HASH') || '', names: names, phone: p.getProperty('SHIFT_PHONE') || '',
    notifyPhone: p.getProperty('NOTIFY_PHONE') || '', notifyKey: p.getProperty('NOTIFY_KEY') || '', notifyEmail: p.getProperty('NOTIFY_EMAIL') || '' };
}
function shiftOk_(token) {
  var t = String(token || '').split('.');
  if (t.length !== 3 || t[0] !== 'S' || !(Number(t[1]) > Date.now())) return false;
  var h = shiftCfg_().hash;
  return !!h && hmac_('shift|' + t[1] + '|' + h) === t[2];
}
function apiShiftLogin(_, code) {
  var c = shiftCfg_();
  if (!c.hash) return { ok: false, reason: 'off' };
  code = String(code || '');
  if (!/^\d{4}$/.test(code)) return { ok: false, reason: 'fields' };
  var cache = CacheService.getScriptCache(), key = 'sf' + Math.floor(Date.now() / 9e5), fails = Number(cache.get(key) || 0);
  if (fails >= 15) return { ok: false, reason: 'locked' };
  if (hmac_('shiftcode|' + code) !== c.hash) { cache.put(key, String(fails + 1), 900); return { ok: false, reason: 'wrong' }; }
  var exp = Date.now() + SHIFT_HOURS * 36e5;
  return { ok: true, token: 'S.' + exp + '.' + hmac_('shift|' + exp + '|' + c.hash), names: c.names, phone: c.phone };
}
function apiShiftGet(token) {
  if (!adminOk_(token)) return denied_();
  var c = shiftCfg_();
  return { hasCode: !!c.hash, names: c.names, phone: c.phone, notifyPhone: c.notifyPhone, hasKey: !!c.notifyKey, notifyEmail: c.notifyEmail };
}
function apiShiftSet(token, r) {
  if (!adminOk_(token)) return denied_();
  if (!r || typeof r !== 'object') throw new Error('נתונים לא תקינים');
  var p = PropertiesService.getScriptProperties();
  if (r.code !== undefined && r.code !== '') {
    if (!/^\d{4}$/.test(String(r.code))) throw new Error('הקוד צריך להיות 4 ספרות');
    p.setProperty('SHIFT_HASH', hmac_('shiftcode|' + r.code));
  }
  if (r.off) p.deleteProperty('SHIFT_HASH');
  if (r.phone !== undefined) {
    if (r.phone && !validPhone_(r.phone)) throw new Error('הטלפון של החמ"ל לא תקין');
    r.phone ? p.setProperty('SHIFT_PHONE', fmtPhone_(r.phone)) : p.deleteProperty('SHIFT_PHONE');
  }
  if (r.notifyPhone !== undefined) {
    if (r.notifyPhone && !validPhone_(r.notifyPhone)) throw new Error('מספר הוואטסאפ להתראות לא תקין');
    r.notifyPhone ? p.setProperty('NOTIFY_PHONE', fmtPhone_(r.notifyPhone)) : p.deleteProperty('NOTIFY_PHONE');
  }
  if (r.notifyKey !== undefined && r.notifyKey !== '') {
    if (!/^[A-Za-z0-9]{3,40}$/.test(String(r.notifyKey))) throw new Error('מפתח CallMeBot לא תקין');
    p.setProperty('NOTIFY_KEY', String(r.notifyKey));
  }
  if (r.notifyOff) p.deleteProperty('NOTIFY_KEY');
  if (r.notifyEmail !== undefined) {
    var em = String(r.notifyEmail || '').trim().toLowerCase();
    if (em && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) throw new Error('כתובת המייל לא תקינה');
    em ? p.setProperty('NOTIFY_EMAIL', em) : p.deleteProperty('NOTIFY_EMAIL');
  }
  if (Array.isArray(r.names)) {
    var seen = {}, names = r.names.map(function (n) { return String(n || '').replace(/\s+/g, ' ').trim().slice(0, 40); })
      .filter(function (n) { if (!n || seen[n]) return false; seen[n] = 1; return true; }).slice(0, 60);
    p.setProperty('SHIFT_NAMES', JSON.stringify(names));
  }
  return apiShiftGet(token);
}

/* WhatsApp notification to the manager through CallMeBot (free, personal use).
   The manager activates it once from his own WhatsApp and pastes the key in the staff page.
   A failure here never blocks the call itself. */
function notify_(subject, text) {
  var c = shiftCfg_(), res = { mail: null, wa: null };
  if (c.notifyEmail) {
    try {
      var html = '<div dir="rtl" style="font:16px Arial,sans-serif;line-height:1.6">' +
        String(text).replace(/[&<>]/g, function (x) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;' }[x]; })
          .replace(/\*([^*]+)\*/g, '<b>$1</b>').replace(/\n/g, '<br>') + '</div>';
      MailApp.sendEmail({ to: c.notifyEmail, subject: subject, body: String(text).replace(/\*/g, ''), htmlBody: html, name: 'Kesher-4U' });
      res.mail = true;
    } catch (e) { res.mail = false; }
  }
  if (c.notifyPhone && c.notifyKey) {
    try {
      var ph = '+972' + phoneDigits_(c.notifyPhone).replace(/^0/, '');
      var r = UrlFetchApp.fetch('https://api.callmebot.com/whatsapp.php?phone=' + encodeURIComponent(ph) +
        '&text=' + encodeURIComponent(text) + '&apikey=' + encodeURIComponent(c.notifyKey), { muteHttpExceptions: true });
      res.wa = r.getResponseCode() < 300;
    } catch (e) { res.wa = false; }
  }
  return res;
}
function apiNotifyTest(token) {
  if (!adminOk_(token)) return denied_();
  var r = notify_('Kesher-4U · הודעת בדיקה', '✅ *Kesher-4U: הודעת בדיקה*\nהתראות על קריאות מהחמ"ל יגיעו לכאן.');
  if (r.mail === null && r.wa === null) return { ok: false, reason: 'לא הוגדר מייל או וואטסאפ' };
  return { ok: r.mail !== false && r.wa !== false, mail: r.mail, wa: r.wa };
}
/* להרצה פעם אחת מהעורך (בחירת testNotify ← הפעלה): מאשרת גישה לשליחת הודעות ושולחת הודעת בדיקה */
function testNotify() { Logger.log(JSON.stringify(notify_('Kesher-4U · בדיקה מהעורך', '✅ *Kesher-4U: הודעת בדיקה מהעורך*'))); }

/* "הקריאות שלי": a reporter sees only his own calls (by member id) — status and status history only,
   without internal notes. An ops-room rep sees the calls opened in the ops room in the last 3 days. */
function apiMyTickets(token) {
  var M = memberFromToken_(token), S = !M && shiftOk_(token);
  if (!M && !S) return { auth: false, member: true };
  var sh = sheet_('tickets'), last = sh.getLastRow(), out = [], since = Date.now() - 3 * 864e5;
  if (last >= 2) {
    var rows = sh.getRange(2, COLS.tickets.length + 1, last - 1, TECH.length).getValues();
    rows.forEach(function (r) {
      if (!r[0] || r[2] === true || r[2] === 'TRUE') return;
      var t; try { t = JSON.parse(r[3]); } catch (e) { return; }
      if (M ? t.memberId !== M.id : !(Number(t.channel) === 7 && t.created > since)) return;
      var steps = (t.log || []).filter(function (l) { return /^סטטוס שונה ל/.test(String(l.text || '')); })
        .map(function (l) { return { at: l.at, text: String(l.text).replace(/^סטטוס שונה ל/, '').replace(/"/g, '') }; });
      out.push({ num: t.num, topic: t.topic, sub: t.sub, site: t.site || '', bldg: t.bldg || '', location: t.location || '',
        eventAt: t.eventAt || 0, slot: t.slot || '', status: t.status, created: t.created, updated: t.updated, closed: t.closed || 0,
        steps: steps, by: S ? (t.openedBy || '') : '' });
    });
  }
  out.sort(function (a, b) { return b.created - a.created; });
  return { ok: true, tickets: out.slice(0, 60) };
}
