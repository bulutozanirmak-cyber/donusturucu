/* İçerik betiği (izole dünya). Her çerçevede çalışır; düğme yalnızca en üst çerçevede görünür. */
(function () {
  'use strict';
  if (window.__bhkContent) return;
  window.__bhkContent = true;

  const IS_TOP = window.top === window;
  const send = (msg) => chrome.runtime.sendMessage(msg).catch(e => ({ ok: false, error: String(e && e.message || e) }));
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));

  // ---- Sayfa kancasından gelen veriler -> arka plan ----
  const pendingPdf = new Map();
  window.addEventListener('message', (ev) => {
    const d = ev.data;
    if (ev.source !== window || !d || d.tag !== 'BHK_HOOK') return;
    if (d.type === 'hashList') send({ type: 'hashList', list: d.list, source: d.source });
    else if (d.type === 'pdfjsReady') send({ type: 'pdfjsReady', pages: d.pages });
    else if (d.type === 'pdfData' && pendingPdf.has(d.reqId)) {
      pendingPdf.get(d.reqId)(d);
      pendingPdf.delete(d.reqId);
    }
  });

  function getPdfFromHook() {
    return new Promise((resolve, reject) => {
      const reqId = Math.random().toString(36).slice(2);
      const t = setTimeout(() => { pendingPdf.delete(reqId); reject(new Error('PDF verisi alınamadı (zaman aşımı)')); }, 120000);
      pendingPdf.set(reqId, (d) => {
        clearTimeout(t);
        if (d.error) reject(new Error(d.error)); else resolve(new Uint8Array(d.data));
      });
      window.postMessage({ tag: 'BHK_CS', type: 'getPdf', reqId }, '*');
    });
  }

  // ---- PDF baytlarını parça parça offscreen'e aktar ----
  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).split(',', 2)[1] || '');
      r.onerror = () => reject(r.error);
      r.readAsDataURL(blob);
    });
  }

  async function streamPdf(bytes, meta, method) {
    const start = await send({ type: 'createJob', kind: 'pdf', meta: { ...meta, method } });
    if (!start || !start.ok) throw new Error(start && start.error || 'İş başlatılamadı');
    const blob = new Blob([bytes]);
    const CH = 4 * 1024 * 1024;
    let seq = 0;
    for (let off = 0; off < blob.size; off += CH) {
      const b64 = await blobToBase64(blob.slice(off, off + CH));
      const r = await send({ target: 'offscreen', type: 'pdfChunk', jobId: start.jobId, seq: seq++, b64 });
      if (r && r.ok === false) throw new Error(r.error || 'Aktarım hatası');
    }
    await send({ target: 'offscreen', type: 'pdfDone', jobId: start.jobId, chunks: seq });
    return start.jobId;
  }

  // Arka plan, PDF.js'in bulunduğu çerçeveden belgeyi ister
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg && msg.type === 'sendPdfFromFrame') {
      getPdfFromHook()
        .then(bytes => streamPdf(bytes, msg.meta, 'PDF.js okuyucusundan tam PDF'))
        .then(jobId => sendResponse({ ok: true, jobId }))
        .catch(e => sendResponse({ ok: false, error: String(e.message || e) }));
      return true;
    }
    if (msg && msg.type === 'progress' && IS_TOP) {
      ui.status(msg.text, msg.state);
    }
    if (msg && msg.type === 'diagnose') {
      sendResponse(diagnoseFrame());
    }
    return false;
  });

  if (!IS_TOP) return;

  // ---- En üst çerçeve: arayüz ----
  const meta = () => ({
    title: (document.querySelector('h1') && document.querySelector('h1').innerText.trim()) || document.title,
    pageTitle: document.title,
    url: location.href,
    platform: BHK.platformOf(location.hostname),
  });

  const ui = (() => {
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;top:12px;right:16px;z-index:2147483647;';
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `
      <style>
        .p{display:flex;gap:6px;align-items:center;background:rgba(20,20,20,.92);padding:6px 10px;border-radius:8px;
           font:13px -apple-system,Segoe UI,Roboto,sans-serif;color:#fff;box-shadow:0 4px 18px rgba(0,0,0,.45);max-width:520px}
        button{border:0;border-radius:6px;padding:8px 14px;font-weight:700;cursor:pointer;color:#fff;background:#8b0000}
        button.k{background:#333;padding:8px 10px;font-weight:400}
        button:disabled{opacity:.6;cursor:default}
        .s{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:320px}
        .m{position:absolute;top:44px;right:0;background:#222;border-radius:6px;display:none;flex-direction:column;min-width:230px}
        .m button{background:transparent;text-align:left;font-weight:400;border-radius:0}
        .m button:hover{background:#444}
        .err{color:#ff9a9a}.ok{color:#9be59b}
      </style>
      <div class="p">
        <button id="go">İndir</button>
        <button id="more" class="k" title="Diğer seçenekler">⋯</button>
        <span id="st" class="s"></span>
      </div>
      <div class="m" id="menu">
        <button id="flip">Sayfaları çevirerek yakala</button>
        <button id="text">Görünen metni kaydet</button>
        <button id="stop">Durdur</button>
      </div>`;
    const $ = (id) => root.getElementById(id);
    function mount() { if (!host.isConnected && document.body) document.body.appendChild(host); }
    setInterval(mount, 1500); mount();
    $('more').onclick = () => { const m = $('menu'); m.style.display = m.style.display === 'flex' ? 'none' : 'flex'; };
    return {
      $,
      status(text, state) {
        const s = $('st');
        s.textContent = text || '';
        s.title = text || '';
        s.className = 's' + (state === 'error' ? ' err' : state === 'done' ? ' ok' : '');
        if (state === 'done' || state === 'error') busy(false);
      },
    };
  })();

  let running = false, stopFlag = false;
  function busy(b) { running = b; ui.$('go').disabled = b; }

  ui.$('go').onclick = () => guarded(autoDownload);
  ui.$('flip').onclick = () => { ui.$('menu').style.display = 'none'; guarded(flipCapture); };
  ui.$('text').onclick = () => { ui.$('menu').style.display = 'none'; guarded(textCapture); };
  ui.$('stop').onclick = () => { ui.$('menu').style.display = 'none'; stopFlag = true; send({ type: 'cancelTab' }); ui.status('Durduruldu', 'error'); };

  async function guarded(fn) {
    if (running) return;
    busy(true); stopFlag = false;
    try { await fn(); } catch (e) { ui.status('Hata: ' + (e.message || e), 'error'); }
  }

  // ---- Otomatik karar ----
  async function autoDownload() {
    ui.status('Kitap/makale yapısı inceleniyor…');
    const plan = await send({ type: 'plan' });
    if (!plan || !plan.ok) throw new Error(plan && plan.error || 'Eklenti arka planına ulaşılamadı');
    const m = meta();

    // 1) PDF.js okuyucusu: belgenin tamamı zaten tarayıcıda
    if (plan.pdfFrameId != null) {
      ui.status('PDF okuyucusundan tam belge alınıyor…');
      const r = await send({ type: 'askFrameForPdf', frameId: plan.pdfFrameId, meta: m });
      if (!r || !r.ok) throw new Error(r && r.error || 'PDF alınamadı');
      return;
    }

    // 2) Legalbank: sayfa görselleri + tam sayfa listesi
    if (plan.legalbank && plan.legalbank.pages && plan.legalbank.pages.length) {
      const n = plan.legalbank.pages.length;
      if (!confirm(`${n} sayfalık tam liste bulundu (ekrandaki sayfalarla eşleşti: ${plan.legalbank.matched}).\n\nTüm sayfalar indirilip OCR ile TXT'e çevrilecek ve Drive'a kaydedilecek. Devam edilsin mi?`)) {
        return ui.status('İptal edildi', 'error');
      }
      const r = await send({ type: 'createJob', kind: 'images', urls: plan.legalbank.urls, meta: { ...m, method: 'Legalbank sayfa görselleri + OCR' } });
      if (!r || !r.ok) throw new Error(r && r.error || 'İş başlatılamadı');
      return;
    }

    // 3) Sayfada gömülü/bağlantılı PDF
    const pdfUrl = findPdfUrl();
    if (pdfUrl) {
      ui.status('PDF indiriliyor…');
      let bytes = null;
      try {
        const res = await fetch(pdfUrl, { credentials: 'include' });
        if (res.ok) bytes = new Uint8Array(await res.arrayBuffer());
      } catch (e) { /* farklı kökenli: arka plandan denenecek */ }
      if (bytes && bytes[0] === 0x25 && bytes[1] === 0x50) { // %P
        await streamPdf(bytes, m, 'Sayfadaki PDF bağlantısı');
      } else {
        const r = await send({ type: 'createJob', kind: 'pdfUrl', url: pdfUrl, meta: { ...m, method: 'Sayfadaki PDF bağlantısı' } });
        if (!r || !r.ok) throw new Error(r && r.error || 'PDF indirilemedi');
      }
      return;
    }

    // 4) Görsel okuyucu ama liste yok: sayfa çevirerek yakala
    if (plan.bookImagesSeen > 0) {
      ui.status('Tam liste bulunamadı; sayfalar çevrilerek yakalanacak.');
      await sleep(800);
      return flipCapture();
    }

    // 5) Metin tabanlı platform (HukukTürk, Lexpera vb. makale/bölüm sayfası)
    return textCapture();
  }

  function findPdfUrl() {
    const abs = (u) => { try { return new URL(u, location.href).href; } catch (e) { return null; } };
    if (document.contentType === 'application/pdf') return location.href;
    for (const el of document.querySelectorAll('embed[src],object[data],iframe[src]')) {
      const u = el.getAttribute('src') || el.getAttribute('data');
      const type = (el.getAttribute('type') || '').toLowerCase();
      if (type.includes('pdf') || /\.pdf(\?|#|$)/i.test(u || '')) return abs(u);
    }
    for (const a of document.querySelectorAll('a[href]')) {
      const t = (a.innerText || a.title || '').trim().toLowerCase();
      const h = a.getAttribute('href') || '';
      if (/\.pdf(\?|#|$)/i.test(h) || /(^|\s)(pdf|tam metin|full ?text)(\s|$)|pdf indir/.test(t)) {
        if (!/^javascript:/i.test(h)) return abs(h);
      }
    }
    const metaPdf = document.querySelector('meta[name="citation_pdf_url"]');
    if (metaPdf) return abs(metaPdf.content);
    return null;
  }

  // ---- Sayfa çevirerek yakalama (görsel okuyucular için yedek yol) ----
  function turnNext() {
    const sel = [
      '[aria-label*="Sonraki" i]', '[title*="Sonraki" i]', '[aria-label*="Next" i]', '[title*="Next" i]',
      '.next:not(.disabled)', '.btn-next', '#next', '.page-next', 'button.next', '.fa-chevron-right', '.arrow-right',
    ];
    for (const s of sel) {
      const el = document.querySelector(s);
      if (el && el.offsetParent !== null) { (el.closest('button,a') || el).click(); return; }
    }
    const tgt = document.activeElement || document.body;
    for (const type of ['keydown', 'keyup']) {
      tgt.dispatchEvent(new KeyboardEvent(type, { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39, which: 39, bubbles: true }));
    }
  }

  async function flipCapture() {
    if (!confirm('Sayfa çevirme modu, ekrandaki sayfadan kitabın sonuna kadar her sayfayı yakalar.\n\nKitabın İLK sayfasında değilseniz İptal deyip önce ilk sayfaya gidin. Başlansın mı?')) {
      return ui.status('İptal edildi', 'error');
    }
    await send({ type: 'flipReset' });
    let last = -1, still = 0;
    while (!stopFlag) {
      const r = await send({ type: 'flipCount' });
      const n = (r && r.count) || 0;
      ui.status(`Sayfa çevriliyor, yakalanan: ${n}  (son sayfada kendiliğinden durur)`);
      if (n === last) { if (++still >= 10) break; } else { still = 0; last = n; }
      turnNext();
      await sleep(900);
    }
    if (stopFlag) return;
    const r = await send({ type: 'createJob', kind: 'flip', meta: { ...meta(), method: 'Sayfa çevirerek yakalanan görseller + OCR' } });
    if (!r || !r.ok) throw new Error(r && r.error || 'Yakalanan sayfa yok. ⋯ menüsünden "Görünen metni kaydet"i deneyin.');
  }

  // ---- Metin tabanlı sayfalar ----
  function mainText() {
    const cands = Array.from(document.querySelectorAll('article, main, [role=main], #content, .content, [class*="document"], [class*="madde"], [class*="icerik"], [id*="icerik"], .makale, .chapter, body'));
    let best = document.body, bestScore = 0;
    for (const el of cands) {
      const txt = el.innerText || '';
      const linkTxt = Array.from(el.querySelectorAll('a')).reduce((s, a) => s + (a.innerText || '').length, 0);
      const score = txt.length - 2 * linkTxt;
      if (score > bestScore) { bestScore = score; best = el; }
    }
    return (best.innerText || '').replace(/\n{3,}/g, '\n\n').trim();
  }

  async function textCapture() {
    const text = mainText();
    if (text.length < 200) throw new Error('Sayfada kaydedilecek yeterli metin bulunamadı.');
    const r = await send({ type: 'createJob', kind: 'text', text, meta: { ...meta(), method: 'Sayfa metni (OCR gerekmedi)' } });
    if (!r || !r.ok) throw new Error(r && r.error || 'Kaydedilemedi');
  }

  function diagnoseFrame() {
    return {
      url: location.href,
      title: document.title,
      canvases: Array.from(document.querySelectorAll('canvas')).filter(c => c.width > 250).map(c => `${c.width}x${c.height}`).slice(0, 5),
      bigImages: Array.from(document.images).filter(i => i.naturalWidth > 300).map(i => (i.currentSrc || i.src).slice(0, 120)).slice(0, 5),
      frames: Array.from(document.querySelectorAll('iframe')).map(f => (f.src || '').slice(0, 120)),
      pdfUrl: findPdfUrl(),
      textLength: (document.body && document.body.innerText || '').length,
    };
  }
})();
