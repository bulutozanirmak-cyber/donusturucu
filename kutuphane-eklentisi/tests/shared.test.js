const test = require('node:test');
const assert = require('node:assert');
const B = require('../shared.js');

const H = (n) => n.toString(16).padStart(32, '0');

test('Legalbank URL ayrıştırma ve yeniden kurma', () => {
  const u = `https://legalbooks.blob.core.windows.net/${H(1)}/${H(2)}-M?sv=2020&sig=abc`;
  const p = B.parseLegalbooksUrl(u);
  assert.deepStrictEqual(p, { container: H(1), hash: H(2), suffix: '-M', sas: '?sv=2020&sig=abc' });
  assert.strictEqual(B.buildLegalbooksUrl(p.container, p.hash, p.suffix, p.sas), u);
  assert.strictEqual(B.parseLegalbooksUrl('https://example.com/x.png'), null);
});

test('hash listesi sıralı ve tekrarsız; kap kimliği hariç', () => {
  const txt = JSON.stringify({ c: H(1), pages: [H(3), H(2), H(3), H(4)] });
  assert.deepStrictEqual(B.extractHashList(txt, H(1)), [H(3), H(2), H(4)]);
});

test('en iyi liste: ekranda görülen sayfaları içeren', () => {
  const book = [H(10), H(11), H(12), H(13), H(14)];
  const other = Array.from({ length: 50 }, (_, i) => H(100 + i));
  assert.strictEqual(B.chooseBestHashList([other, book], [H(11), H(12)]), book);
  assert.strictEqual(B.chooseBestHashList([other], [H(11)]), null);
});

test('dosya adı Türkçe harfleri korur, yasak karakterleri atar', () => {
  assert.strictEqual(B.safeFileName('İş Hukuku: Şerh/Cilt 2? | Legalbank'), 'İş Hukuku Şerh Cilt 2.txt');
  assert.strictEqual(B.safeFileName(''), 'Belge.txt');
  assert.ok(B.safeFileName('a'.repeat(400)).length <= 154);
});

test('günlük kota', () => {
  const d = new Date(2026, 11, 18);
  let s = B.quotaAdd(null, 300, d);
  assert.strictEqual(B.quotaRemaining(s, 1000, d), 700);
  s = B.quotaAdd(s, 700, d);
  assert.strictEqual(B.quotaRemaining(s, 1000, d), 0);
  assert.strictEqual(B.quotaRemaining(s, 1000, new Date(2026, 11, 19)), 1000);
  assert.strictEqual(B.quotaRemaining(s, 0, d), Infinity);
});

test('OCR temizliği: satır sonu tirelemesi', () => {
  assert.strictEqual(B.cleanOcrText('söz-\nleşme   \n\n\n\nmadde'), 'sözleşme\n\nmadde');
});

test('künye', () => {
  const h = B.buildHeader({ title: 'T', platform: 'Legalbank', url: 'u', date: 'd', pages: 3, method: 'm', failed: [2] });
  assert.match(h, /Başlık: T\n/);
  assert.match(h, /Alınamayan sayfalar: 2/);
});
