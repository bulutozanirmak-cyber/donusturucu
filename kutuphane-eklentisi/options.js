const F = ['appsScriptUrl', 'token', 'gunlukSayfaSiniri', 'ocrIsciSayisi'];
const $ = (id) => document.getElementById(id);
const st = (t) => { $('st').textContent = t; };

async function load() {
  const { ayarlar = {}, kota } = await chrome.storage.local.get(['ayarlar', 'kota']);
  for (const k of F) $(k).value = ayarlar[k] ?? '';
  $('ekSiteler').value = (ayarlar.ekSiteler || []).join('\n');
  const used = kota && kota.date === BHK.todayKey() ? kota.used : 0;
  $('kota').textContent = `${BHK.todayKey()}: ${used} sayfa indirildi`;
}

$('save').onclick = async () => {
  const ayarlar = {};
  for (const k of F) {
    const v = $(k).value.trim();
    if (v !== '') ayarlar[k] = /Siniri|Sayisi/.test(k) ? Number(v) : v;
  }
  ayarlar.ekSiteler = $('ekSiteler').value.split('\n').map(s => s.trim()).filter(Boolean);
  if (ayarlar.appsScriptUrl && !/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(ayarlar.appsScriptUrl)) {
    return st('Adres "https://script.google.com/macros/s/…/exec" biçiminde olmalı.');
  }
  if (ayarlar.ekSiteler.length) {
    const ok = await chrome.permissions.request({ origins: ayarlar.ekSiteler }).catch(e => { st('Geçersiz adres: ' + e.message); return false; });
    if (!ok) return st('Ek siteler için izin verilmedi.');
  }
  await chrome.storage.local.set({ ayarlar });
  st('Kaydedildi ✓');
};

$('test').onclick = async () => {
  st('Sınanıyor…');
  const r = await chrome.runtime.sendMessage({ type: 'testDrive' }).catch(e => ({ ok: false, body: String(e) }));
  st(r && r.ok && /"ok":true/.test(r.body) ? 'Drive bağlantısı çalışıyor ✓' : 'Olmadı: ' + (r && r.body || r && r.error));
};
load();
