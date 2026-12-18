const { chromium } = require('playwright');
const https = require('https');
const path = require('path');
const fs = require('fs');

const EXT = process.argv[2];
const uploads = () => new Promise((res, rej) => {
  https.get({ host: '127.0.0.1', port: 8443, path: '/_uploads', headers: { Host: 'x' }, rejectUnauthorized: false }, r => {
    let b = ''; r.on('data', d => b += d); r.on('end', () => res(JSON.parse(b)));
  }).on('error', rej);
});

async function statusText(page) {
  return page.evaluate(() => {
    for (const d of document.querySelectorAll('body > div')) if (d.shadowRoot) return d.shadowRoot.getElementById('st').textContent;
    return null;
  });
}
async function clickGo(page) {
  await page.waitForFunction(() => [...document.querySelectorAll('body > div')].some(d => d.shadowRoot), null, { timeout: 15000 });
  await page.evaluate(() => { for (const d of document.querySelectorAll('body > div')) if (d.shadowRoot) d.shadowRoot.getElementById('go').click(); });
}
async function waitDone(page, label, ms = 240000) {
  const t0 = Date.now(); let last = '';
  while (Date.now() - t0 < ms) {
    const s = await statusText(page);
    if (s !== last) { console.log(`  [${label}] ${s}`); last = s; }
    if (/kaydedildi|Hata|yazılamadı/.test(s || '')) return s;
    await page.waitForTimeout(500);
  }
  throw new Error(label + ' zaman aşımı; son durum: ' + last);
}

(async () => {
  const rules = ['www.legalbank.net', 'legalbooks.blob.core.windows.net', 'script.google.com', 'script.googleusercontent.com', 'www.hukukturk.com']
    .map(h => `MAP ${h}:443 127.0.0.1:8443`).join(',');
  const ctx = await chromium.launchPersistentContext(fs.mkdtempSync(path.join(require('os').tmpdir(), 'bhk-')), {
    channel: 'chromium', headless: true,
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, `--host-resolver-rules=${rules}`, '--ignore-certificate-errors', '--no-proxy-server'],
  });
  let sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
  sw.on('console', m => console.log('  SW:', m.text()));
  const page = await ctx.newPage();
  page.on('dialog', d => { console.log('  DIALOG:', d.message().split('\n')[0]); d.accept(); });
  page.on('console', m => { if (m.type() === 'error') console.log('  PAGE ERR:', m.text()); });
  let fails = 0;
  const check = (c, msg) => { console.log((c ? 'GEÇTİ ' : 'KALDI ') + msg); if (!c) fails++; };

  // 1) Legalbank görsel okuyucu: tam liste + OCR
  await page.goto('https://www.legalbank.net/kitap');
  await page.waitForFunction(() => document.getElementById('pg').complete && document.getElementById('pg').naturalWidth > 0);
  await page.waitForTimeout(800);
  await clickGo(page);
  let s = await waitDone(page, 'kitap');
  let up = await uploads();
  let t = up.length ? up[up.length - 1].text : '';
  check(/kaydedildi/.test(s), 'Legalbank kitabı Drive\'a kaydedildi');
  check(up.length === 1 && up[0].name === 'Borçlar Hukuku Şerhi.txt', 'dosya adı: ' + (up[0] && up[0].name));
  const found = [1,2,3,4,5,6].filter(n => new RegExp(`SAYFA ${n}\\b`).test(t));
  check(found.length === 6, `6 sayfanın hepsi OCR'da (bulunan: ${found.join(',')})`);
  check(/Borçlar Kanunu/.test(t) && /öğreti/.test(t), 'Türkçe karakterler OCR\'da doğru (ç, ö, ğ)');
  console.log('---- örnek çıktı ----\n' + t.slice(0, 420) + '\n---------------------');

  // 2) Gömülü PDF: metin katmanı + taranmış sayfa OCR
  await page.goto('https://www.legalbank.net/makale');
  await page.waitForTimeout(1500);
  await clickGo(page);
  s = await waitDone(page, 'makale');
  up = await uploads(); t = up[up.length - 1].text;
  check(/kaydedildi/.test(s), 'PDF makale kaydedildi');
  check(/Hukuk devleti ilkesi/.test(t), 'metin katmanı okundu');
  check(/SAYFA 99/.test(t), 'taranmış PDF sayfası OCR ile okundu');

  // 3) Metin tabanlı platform
  await page.goto('https://www.hukukturk.com/doktrin');
  await page.waitForTimeout(1000);
  await clickGo(page);
  s = await waitDone(page, 'hukukturk');
  up = await uploads(); t = up[up.length - 1].text;
  check(/kaydedildi/.test(s) && /temerrüdü/.test(t) && !/Ana\n/.test(t.split('====')[1] || ''), 'HTML metin kaydedildi (menü hariç)');

  // 4) Günlük kota: sınır 3 iken 6 sayfalık kitap reddedilmeli
  await sw.evaluate(() => chrome.storage.local.set({ ayarlar: { gunlukSayfaSiniri: 3 } }));
  await page.goto('https://www.legalbank.net/kitap');
  await page.waitForFunction(() => document.getElementById('pg').naturalWidth > 0);
  await page.waitForTimeout(800);
  await clickGo(page);
  s = await waitDone(page, 'kota', 30000);
  check(/sınırı aşılır/.test(s), 'günlük kota aşımı engellendi');
  check((await uploads()).length === 3, 'kota aşımında yükleme yapılmadı');

  // 5) Yanlış anahtar: Drive reddederse yerel yedek
  await sw.evaluate(() => chrome.storage.local.set({ ayarlar: { token: 'yanlis-anahtar', gunlukSayfaSiniri: 1000 } }));
  await page.goto('https://www.hukukturk.com/doktrin');
  await page.waitForTimeout(1000);
  await clickGo(page);
  s = await waitDone(page, 'yanlis-token', 60000);
  check(/Yetkisiz/.test(s) && /İndirilenler/.test(s), 'Drive reddedince yerel yedek kaydedildi ve hata söylendi');

  // 6) Liste bulunamayan okuyucu: sayfa çevirerek yakalama
  await sw.evaluate(() => chrome.storage.local.set({ ayarlar: {} }));
  await page.goto('https://www.legalbank.net/kitap2');
  await page.waitForFunction(() => document.getElementById('pg').naturalWidth > 0);
  await page.waitForTimeout(800);
  await clickGo(page);
  s = await waitDone(page, 'cevirme', 300000);
  up = await uploads(); t = up[up.length - 1].text;
  const f2 = [1,2,3,4,5,6].filter(n => new RegExp(`SAYFA ${n}\\b`).test(t));
  check(/kaydedildi/.test(s) && f2.length === 6 && t.indexOf('SAYFA 1') < t.indexOf('SAYFA 6'), `çevirerek yakalama: 6 sayfa sıralı (bulunan: ${f2.join(',')})`);

  await ctx.close();
  console.log(fails ? `\n${fails} KONTROL BAŞARISIZ` : '\nTÜM KONTROLLER GEÇTİ');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
