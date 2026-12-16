const { makeContext } = require('./gas-mock'); const assert = require('assert');
const g = makeContext();
g.setup(); g.__props.APP_PASSWORD = 'pw';
assert.deepStrictEqual([...g.__ss.getSheets().map(s => s.getName())], ['קריאות', 'מדווחים', 'מורשים', 'יומן שינויים']);
const t = { num: 1001, topic: 'pa', sub: 'שומעים חלש', site: '108', bldg: 'מכני', location: '=HYPERLINK("x")', priority: 2, status: 0, created: Date.now(), due: Date.now() + 1e6, log: [{ at: Date.now(), by: 'אבי', text: 'נפתחה' }] };
g.apiPut('pw', 'customers', 'c1', { name: 'דנה', phone: '0501234567' }, 'אבי');
g.apiPut('pw', 'tickets', 't1', t, 'אבי');
let r = g.apiSync('pw', 0);
assert.strictEqual(r.docs.length, 2); assert.ok(r.sheetUrl);
assert.strictEqual(r.docs.find(d => d.id === 't1').data.location, '=HYPERLINK("x")');
const cust = g.__ss.getSheetByName('מדווחים').data[1]; assert.strictEqual(cust[1], '0501234567');
const now1 = r.now;
r = g.apiSync('pw', now1 + 10000); assert.strictEqual(r.docs.length, 0, 'fast path');
g.apiPut('pw', 'tickets', 't1', { ...t, status: 1 }, 'נועה');
r = g.apiSync('pw', now1); assert.ok(r.docs.some(d => d.id === 't1' && d.data.status === 1));
assert.strictEqual(g.__ss.getSheetByName('קריאות').getLastRow(), 2, 'update in place');
g.apiDel('pw', 'tickets', 't1', 'נועה');
r = g.apiSync('pw', now1); assert.ok(r.docs.some(d => d.id === 't1' && d.deleted));
r = g.apiSync('pw', 0); assert.ok(!r.docs.some(d => d.id === 't1'));
const audit = g.__ss.getSheetByName('יומן שינויים').data.slice(1).map(x => x[1] + ':' + x[5]);
assert.deepStrictEqual([...audit], ['יצירה:אבי', 'יצירה:אבי', 'עדכון:נועה', 'מחיקה:נועה']);
g.__props.APP_PASSWORD = 'pw';
assert.strictEqual(g.apiSync('bad', 0).auth, false);
assert.ok(g.apiSync('pw', 0).docs);
const g2=makeContext();g2.setup();assert.strictEqual(g2.apiSync('', 0).setup, true, 'no password => locked');
assert.throws(() => g.apiPut('pw', 'audit', 'x', {}, ''));
assert.throws(() => g.apiPut('pw', 'tickets', 'a/b', {}, ''));
console.log('unit OK; ticket row:', JSON.stringify(g.__ss.getSheetByName('קריאות').data[1].slice(0, 12)));
// authorised members + public report endpoint
const g3 = makeContext(); g3.setup(); g3.__props.APP_PASSWORD = 'pw';
assert.throws(() => g3.apiPut('pw', 'members', 'm1', { first: 'x' }, ''), /apiMemberPut/);
assert.throws(() => g3.apiMemberPut('pw', 'm1', { first: 'רון', last: 'כהן' }, 'admin'), /4 ספרות/);
g3.apiMemberPut('pw', 'm1', { first: 'רון', last: 'כהן', digits: '1234', unit: 'קשר', phone: '0501112222' }, 'admin');
assert.throws(() => g3.apiMemberPut('pw', 'm2', { first: 'רון ', last: 'כהן', digits: '1234' }, 'admin'), /אותן 4 ספרות/);
assert.strictEqual(g3.apiMemberPut('bad', 'm2', { first: 'a', last: 'b', digits: '1111' }).auth, false);
const msync = g3.apiSync('pw', 0).docs.find(d => d.col === 'members');
assert.ok(msync && !msync.data.hash && msync.data.hasCode, 'hash hidden from staff');
// report without login is refused
assert.strictEqual(g3.apiReport('', { topic: 'tel', sub: 'מכשיר תקול', site: '108', bldg: 'מכני', rPhone: '0501112222' }).member, true);
let L = g3.apiLogin('', { first: 'רון', last: 'כהן', digits: '0000' });
assert.strictEqual(L.ok, false); assert.strictEqual(L.reason, 'nomatch');
L = g3.apiLogin('', { first: ' רון', last: 'כהן ', digits: '1234' });
assert.ok(L.ok && L.token); assert.strictEqual(L.member.unit, 'קשר');
const tok = L.token;
assert.strictEqual(g3.apiMe(tok).member.first, 'רון');
assert.strictEqual(g3.apiMe(tok.slice(0, -2) + 'xx').ok, false, 'tampered token');
assert.throws(() => g3.apiReport(tok, { topic: 'tel', sub: 'מכשיר תקול', site: '108', bldg: 'מכני' }), /טלפון/);
assert.throws(() => g3.apiReport(tok, { topic: 'tel', sub: 'מכשיר תקול', site: '108', bldg: 'מכני', rPhone: '12345' }), /טלפון/);
let rr = g3.apiReport(tok, { topic: 'tel', sub: 'מכשיר תקול', site: '108', bldg: 'מכני', priority: 3, rPhone: '050-111-2222' });
assert.strictEqual(rr.num, 1001);
rr = g3.apiReport(tok, { topic: 'evl', sub: 'גן אירועים', evDate: '2030-01-05', slot: 'ערב', rPhone: '+972501112222' });
assert.strictEqual(rr.num, 1002);
const all = g3.apiSync('pw', 0).docs;
assert.strictEqual(all.filter(d => d.col === 'customers').length, 1, 'reporter matched by phone');
const ev = all.find(d => d.data && d.data.num === 1002).data;
assert.strictEqual(ev.custName, 'רון כהן'); assert.strictEqual(ev.memberId, 'm1'); assert.strictEqual(ev.due, ev.eventAt);
assert.throws(() => g3.apiReport(tok, { topic: 'tel', sub: 'לא קיים', site: '108', bldg: 'מכני', rPhone: '0501112222' }));
// deactivate -> token stops working; rename keeps code only with new digits
g3.apiMemberPut('pw', 'm1', { first: 'רון', last: 'כהן', unit: 'קשר', active: false }, 'admin');
assert.strictEqual(g3.apiMe(tok).ok, false, 'inactive member logged out');
assert.throws(() => g3.apiMemberPut('pw', 'm1', { first: 'רוני', last: 'כהן' }, 'admin'), /שינוי שם/);
// lockout after 5 wrong codes
const g4 = makeContext(); g4.setup(); g4.__props.APP_PASSWORD = 'pw';
g4.apiMemberPut('pw', 'm1', { first: 'דנה', last: 'לוי', digits: '4321' }, 'a');
for (let i = 0; i < 5; i++) g4.apiLogin('', { first: 'דנה', last: 'לוי', digits: '000' + i });
assert.strictEqual(g4.apiLogin('', { first: 'דנה', last: 'לוי', digits: '4321' }).reason, 'locked');
assert.strictEqual(g3.apiSync('', 0).auth, false, 'public cannot read');
// bulk import (first, last, digits, unit, phone)
const g5 = makeContext(); g5.setup(); g5.__props.APP_PASSWORD = 'pw';
g5.apiMemberPut('pw', 'm1', { first: 'דנה', last: 'לוי', digits: '1111' }, 'a');
let im = g5.apiMemberImport('pw', [
  { first: 'דנה', last: 'לוי', digits: '1111', unit: 'קשר', phone: '0521112222', line: 2 },
  { first: 'דנה', last: 'לוי', digits: '2222', unit: 'לוגיסטיקה', line: 3 },
  { first: 'עידו', last: 'חיים-ברכה', digits: '0042', unit: 'מבצעים', phone: '0541234567', line: 4 },
  { first: 'עידו', last: 'חיים-ברכה', digits: '0042', line: 5 },
  { first: 'x', last: '', digits: '1234', line: 6 }, { first: 'גל', last: 'בר', digits: '12', line: 7 }], false, 'admin');
assert.deepStrictEqual([im.added, im.updated, im.skipped, im.errors.length], [2, 0, 1, 3]);
const mem = g5.apiSync('pw', 0).docs.filter(d => d.col === 'members').map(d => d.data);
assert.strictEqual(mem.filter(d => d.first === 'דנה').length, 2, 'same name, different digits = 2 people');
const ido = mem.find(d => d.first === 'עידו'); assert.strictEqual(ido.unit, 'מבצעים'); assert.strictEqual(ido.phone, '054-1234567');
// flexible names
for (const [f, l] of [['עידו', 'חיים-ברכה'], ['עידו-חיים', 'ברכה'], ['עידו', 'ברכה'], ['עידו חיים', 'ברכה'], ['עידו', 'חיים']])
  assert.ok(g5.apiLogin('', { first: f, last: l, digits: '0042' }).ok, 'flex ' + f + ' / ' + l);
assert.strictEqual(g5.apiLogin('', { first: 'עידו', last: 'עידו', digits: '0042' }).ok, false, 'one word twice is not enough');
// swapped fields: first name typed as last name and vice versa
for (const [f, l] of [['חיים-ברכה', 'עידו'], ['ברכה', 'עידו'], ['ברכה', 'עידו חיים']])
  assert.ok(g5.apiLogin('', { first: f, last: l, digits: '0042' }).ok, 'swapped ' + f + ' / ' + l);
assert.strictEqual(g5.apiLogin('', { first: 'ברכה', last: 'עידו', digits: '0043' }).ok, false, 'swapped but wrong digits');
assert.strictEqual(g5.apiLogin('', { first: 'עידו', last: 'כהן', digits: '0042' }).ok, false, 'wrong last name');
// two people with the same name: digits decide who logs in
const L1 = g5.apiLogin('', { first: 'דנה', last: 'לוי', digits: '1111' }), L2 = g5.apiLogin('', { first: 'דנה', last: 'לוי', digits: '2222' });
assert.ok(L1.ok && L2.ok); assert.notStrictEqual(L1.token.split('.')[0], L2.token.split('.')[0]);
assert.strictEqual(L2.member.unit, 'לוגיסטיקה');
// update=true: same name + same digits gets the file's unit/phone
im = g5.apiMemberImport('pw', [{ first: 'דנה', last: 'לוי', digits: '1111', unit: 'קשר', phone: '0521112222' }], true, 'admin');
assert.strictEqual(im.updated, 1);
assert.strictEqual(g5.apiLogin('', { first: 'דנה', last: 'לוי', digits: '1111' }).member.phone, '052-1112222');
assert.strictEqual(g5.apiMemberImport('x', [], false).auth, false);
console.log('members + public report + import + flexible names OK');
