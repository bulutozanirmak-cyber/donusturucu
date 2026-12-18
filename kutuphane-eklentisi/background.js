/* Arka plan (service worker): sekme durumu, ağdan sayfa görseli yakalama, iş başlatma, kota, yedek kayıt. */
importScripts('shared.js');

const OFFSCREEN_URL = 'offscreen.html';
const DEFAULTS = { appsScriptUrl: '', token: '', gunlukSayfaSiniri: 1000, ocrIsciSayisi: 2, ekKitapGorselAdresleri: [] };

// ---------------- Ayarlar ----------------
let fileConfigPromise = null;
function fileConfig() {
  if (!fileConfigPromise) {
    fileConfigPromise = fetch(chrome.runtime.getURL('config.json'))
      .then(r => (r.ok ? r.json() : {}))
      .catch(() => ({}));
  }
  return fileConfigPromise;
}
async function getConfig() {
  const [f, s] = await Promise.all([fileConfig(), chrome.storage.local.get('ayarlar')]);
  const merged = { ...DEFAULTS, ...f };
  for (const [k, v] of Object.entries(s.ayarlar || {})) if (v !== '' && v != null) merged[k] = v;
  return merged;
}

// ---------------- Sekme durumu (SW yeniden başlasa da korunur) ----------------
async function tabState(tabId) {
  const k = 'tab_' + tabId;
  const s = (await chrome.storage.session.get(k))[k];
  return s || { hashLists: [], seen: [], lb: null, pdfFrameId: null, flip: [] };
}
const locks = new Map();
async function updateTab(tabId, fn) {
  const prev = locks.get(tabId) || Promise.resolve();
  const next = prev.then(async () => {
    const st = await tabState(tabId);
    fn(st);
    await chrome.storage.session.set({ ['tab_' + tabId]: st });
    return st;
  });
  locks.set(tabId, next.catch(() => {}));
  return next;
}
chrome.tabs.onRemoved.addListener(tabId => chrome.storage.session.remove('tab_' + tabId));
chrome.webNavigation && chrome.webNavigation.onCommitted.addListener(d => {
  if (d.frameId === 0) chrome.storage.session.remove('tab_' + d.tabId);
});

// ---------------- Ağdan Legalbank sayfa görsellerini yakala ----------------
chrome.webRequest.onBeforeRequest.addListener(
  (d) => {
    if (d.tabId < 0) return;
    const p = BHK.parseLegalbooksUrl(d.url);
    if (!p) return;
    updateTab(d.tabId, st => {
      st.lb = { container: p.container, suffix: p.suffix, sas: p.sas || (st.lb && st.lb.sas) || '' };
      if (!st.seen.includes(p.hash)) st.seen.push(p.hash);
      if (!st.flip.some(x => x.hash === p.hash)) st.flip.push({ hash: p.hash, url: d.url });
      if (st.seen.length > 5000) st.seen = st.seen.slice(-5000);
    });
  },
  { urls: ['https://legalbooks.blob.core.windows.net/*'] }
);

// ---------------- Offscreen belge ----------------
let creating = null;
async function ensureOffscreen() {
  const existing = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  if (existing.length) return;
  if (!creating) {
    creating = chrome.offscreen.createDocument({
      url: OFFSCREEN_URL,
      reasons: ['WORKERS', 'BLOBS'],
      justification: 'Kitap sayfalarının OCR ile metne çevrilmesi ve PDF işleme',
    }).finally(() => { creating = null; });
  }
  await creating;
}

function relay(tabId, payload) {
  if (tabId == null) return;
  chrome.tabs.sendMessage(tabId, { type: 'progress', ...payload }, { frameId: 0 }).catch(() => {});
  if (payload.state === 'done' || payload.state === 'error') {
    chrome.action.setBadgeText({ tabId, text: payload.state === 'done' ? '✓' : '!' }).catch(() => {});
  }
}

// ---------------- Mesajlar ----------------
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.target === 'offscreen') return false;
  const tabId = sender.tab ? sender.tab.id : msg.tabId;
  const frameId = sender.frameId;
  handle(msg, tabId, frameId)
    .then(sendResponse)
    .catch(e => sendResponse({ ok: false, error: String(e && e.message || e) }));
  return true;
});

let jobSeq = 0;

async function handle(msg, tabId, frameId) {
  switch (msg.type) {
    case 'hashList':
      if (Array.isArray(msg.list)) {
        await updateTab(tabId, st => {
          const key = msg.list.slice(0, 3).join('') + msg.list.length;
          if (!st.hashLists.some(l => l.slice(0, 3).join('') + l.length === key)) st.hashLists.push(msg.list.slice(0, 20000));
          if (st.hashLists.length > 30) st.hashLists.shift();
        });
      }
      return { ok: true };

    case 'pdfjsReady':
      await updateTab(tabId, st => { st.pdfFrameId = frameId; });
      return { ok: true };

    case 'plan': {
      const st = await tabState(tabId);
      const plan = { ok: true, pdfFrameId: st.pdfFrameId, bookImagesSeen: st.flip.length, legalbank: null };
      if (st.lb && st.hashLists.length) {
        const lists = st.hashLists.map(l => l.filter(h => h !== st.lb.container));
        const best = BHK.chooseBestHashList(lists, st.seen);
        if (best && best.length >= 2) {
          const matched = st.seen.filter(h => best.includes(h)).length;
          if (matched > 0) {
            plan.legalbank = {
              pages: best,
              matched,
              urls: best.map(h => BHK.buildLegalbooksUrl(st.lb.container, h, st.lb.suffix, st.lb.sas)),
            };
          }
        }
      }
      return plan;
    }

    case 'askFrameForPdf':
      return chrome.tabs.sendMessage(tabId, { type: 'sendPdfFromFrame', meta: msg.meta }, { frameId: msg.frameId });

    case 'flipReset':
      // Ekranda duran sayfa (yakalanan son görsel) korunur; öncekiler başka kitaba ait olabilir
      await updateTab(tabId, st => { st.flip = st.flip.slice(-1); });
      return { ok: true };

    case 'flipCount':
      return { ok: true, count: (await tabState(tabId)).flip.length };

    case 'createJob': {
      const config = await getConfig();
      if (!config.appsScriptUrl || !config.token) {
        chrome.runtime.openOptionsPage();
        throw new Error('Drive bağlantısı ayarlanmamış. Açılan ayarlar sayfasını doldurun.');
      }
      let urls = msg.urls;
      if (msg.kind === 'flip') {
        const st = await tabState(tabId);
        urls = st.flip.map(x => x.url);
        if (!urls.length) throw new Error('Yakalanan sayfa yok');
      }
      const pages = msg.kind === 'images' || msg.kind === 'flip' ? urls.length : 0;
      if (pages) {
        const q = await quotaCheck(pages, config);
        if (!q.ok) throw new Error(q.error);
      }
      await ensureOffscreen();
      const jobId = `${Date.now()}-${++jobSeq}`;
      const kind = msg.kind === 'flip' ? 'images' : msg.kind;
      await chrome.runtime.sendMessage({
        target: 'offscreen', type: 'jobStart', jobId, tabId, kind, urls, url: msg.url, text: msg.text,
        meta: { ...msg.meta, date: new Date().toISOString() }, config,
      });
      relay(tabId, { text: 'İş başladı…' });
      return { ok: true, jobId };
    }

    case 'cancelTab':
      chrome.runtime.sendMessage({ target: 'offscreen', type: 'cancelTab', tabId }).catch(() => {});
      return { ok: true };

    // ---- offscreen'den gelenler ----
    case 'progress':
      relay(msg.tabId, msg);
      return { ok: true };

    case 'quotaReserve': {
      const config = await getConfig();
      return quotaCheck(msg.pages, config, true);
    }

    case 'saveLocal': {
      // Drive'a yazılamazsa çalışma kaybolmasın: İndirilenler klasörüne kaydet
      const url = 'data:text/plain;charset=utf-8;base64,' + msg.b64;
      const id = await chrome.downloads.download({ url, filename: 'Kutuphane_Indirici/' + msg.fileName, saveAs: false });
      return { ok: true, id };
    }

    case 'diagnose': {
      const st = await tabState(msg.tabId);
      const frames = [];
      for (const f of (await chrome.webNavigation.getAllFrames({ tabId: msg.tabId })) || []) {
        try { frames.push(await chrome.tabs.sendMessage(msg.tabId, { type: 'diagnose' }, { frameId: f.frameId })); } catch (e) { frames.push({ url: f.url, err: 'betik yok' }); }
      }
      const config = await getConfig();
      const q = await chrome.storage.local.get('kota');
      return {
        ok: true,
        surum: chrome.runtime.getManifest().version,
        driveAyarli: !!(config.appsScriptUrl && config.token),
        kalanKota: BHK.quotaRemaining(q.kota, config.gunlukSayfaSiniri),
        pdfjsCercevesi: st.pdfFrameId,
        legalbank: st.lb ? { container: st.lb.container, suffix: st.lb.suffix, sasVar: !!st.lb.sas } : null,
        gorulenSayfa: st.seen.length,
        adayListeler: st.hashLists.map(l => l.length),
        cerceveler: frames,
      };
    }

    case 'testDrive': {
      const config = await getConfig();
      const r = await fetch(config.appsScriptUrl + '?token=' + encodeURIComponent(config.token) + '&ping=1');
      return { ok: r.ok, body: (await r.text()).slice(0, 300) };
    }
  }
  return { ok: false, error: 'Bilinmeyen istek: ' + msg.type };
}

async function quotaCheck(pages, config, reserve) {
  const limit = Number(config.gunlukSayfaSiniri) || 0;
  const { kota } = await chrome.storage.local.get('kota');
  const left = BHK.quotaRemaining(kota, limit);
  if (pages > left) {
    return { ok: false, error: `Günlük sayfa sınırı aşılır: bu iş ${pages} sayfa, bugün kalan ${left}. Ayarlardan sınırı kontrol edin veya yarın deneyin.` };
  }
  if (reserve) await chrome.storage.local.set({ kota: BHK.quotaAdd(kota, pages) });
  return { ok: true, left: left === Infinity ? -1 : left - (reserve ? pages : 0) };
}

// Kullanıcının ayarlardan eklediği ek platform adreslerinde de düğme çıksın
async function registerExtraSites() {
  const { ayarlar } = await chrome.storage.local.get('ayarlar');
  const origins = ((ayarlar && ayarlar.ekSiteler) || []).filter(Boolean);
  try { await chrome.scripting.unregisterContentScripts({ ids: ['bhk-hook', 'bhk-cs'] }); } catch (e) { /* yoktu */ }
  if (!origins.length) return;
  const granted = await chrome.permissions.contains({ origins });
  if (!granted) return;
  await chrome.scripting.registerContentScripts([
    { id: 'bhk-hook', matches: origins, js: ['page-hook.js'], world: 'MAIN', runAt: 'document_start', allFrames: true },
    { id: 'bhk-cs', matches: origins, js: ['shared.js', 'content.js'], runAt: 'document_idle', allFrames: true },
  ]);
}
chrome.runtime.onInstalled.addListener(registerExtraSites);
chrome.runtime.onStartup.addListener(registerExtraSites);
chrome.storage.onChanged.addListener((ch, area) => { if (area === 'local' && ch.ayarlar) registerExtraSites(); });
