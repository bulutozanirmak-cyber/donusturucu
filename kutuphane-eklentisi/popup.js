const $ = (id) => document.getElementById(id);
async function tab() { return (await chrome.tabs.query({ active: true, currentWindow: true }))[0]; }
$('opt').onclick = () => chrome.runtime.openOptionsPage();
$('diag').onclick = async () => {
  const t = await tab();
  const r = await chrome.runtime.sendMessage({ type: 'diagnose', tabId: t.id });
  $('out').hidden = false;
  $('out').textContent = JSON.stringify(r, null, 2);
  try { await navigator.clipboard.writeText($('out').textContent); $('info').textContent = 'Tanı raporu panoya kopyalandı.'; } catch (e) { /* yoksay */ }
};
$('pdf').onclick = async () => {
  const t = await tab();
  const r = await chrome.runtime.sendMessage({
    type: 'createJob', kind: 'pdfUrl', tabId: t.id, url: t.url,
    meta: { title: t.title, url: t.url, platform: new URL(t.url).hostname, method: 'Tarayıcıda açık PDF' },
  });
  $('info').textContent = r && r.ok ? 'İşlem başladı; bitince simgede ✓ görünür.' : 'Hata: ' + (r && r.error);
};
