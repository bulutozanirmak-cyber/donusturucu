/* Sayfanın kendi JS dünyasında (MAIN) çalışır. Yalnızca veri toplar; hiçbir şeyi değiştirmez.
 * - fetch/XHR ile gelen JSON yanıtlarındaki 32 haneli sayfa kimliği listelerini bildirir (Legalbank).
 * - PDF.js okuyucusu varsa, istendiğinde açık belgenin TAM PDF verisini verir. */
(function () {
  'use strict';
  if (window.__bhkHook) return;
  window.__bhkHook = true;

  const TAG = 'BHK_HOOK';
  const HASH_RE = /\b[a-f0-9]{32}\b/gi;

  function report(text, source) {
    try {
      if (!text || text.length > 5e6) return;
      const list = [];
      const seen = new Set();
      for (const m of text.matchAll(HASH_RE)) {
        const h = m[0].toLowerCase();
        if (!seen.has(h)) { seen.add(h); list.push(h); }
      }
      if (list.length >= 5) window.postMessage({ tag: TAG, type: 'hashList', list, source: String(source || '').slice(0, 200) }, '*');
    } catch (e) { /* yut */ }
  }

  const origFetch = window.fetch;
  if (origFetch) {
    window.fetch = function (...args) {
      const p = origFetch.apply(this, args);
      p.then(res => {
        try {
          const ct = res.headers.get('content-type') || '';
          if (/json|javascript|text\/plain/i.test(ct)) res.clone().text().then(t => report(t, res.url)).catch(() => {});
        } catch (e) { /* yut */ }
      }).catch(() => {});
      return p;
    };
  }

  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__bhkUrl = url;
    return origOpen.call(this, method, url, ...rest);
  };
  XMLHttpRequest.prototype.send = function (...args) {
    this.addEventListener('load', () => {
      try {
        if (this.responseType === '' || this.responseType === 'text') report(this.responseText, this.__bhkUrl);
        else if (this.responseType === 'json' && this.response) report(JSON.stringify(this.response), this.__bhkUrl);
      } catch (e) { /* yut */ }
    });
    return origSend.apply(this, args);
  };

  // Sayfa içine gömülü veriler (ilk yüklemede)
  document.addEventListener('DOMContentLoaded', () => {
    for (const s of document.querySelectorAll('script:not([src])')) report(s.textContent, 'inline-script');
  });

  function pdfApp() {
    const a = window.PDFViewerApplication;
    return a && a.pdfDocument ? a : null;
  }

  let announced = false;
  const timer = setInterval(() => {
    if (!announced && pdfApp()) {
      announced = true;
      window.postMessage({ tag: TAG, type: 'pdfjsReady', pages: pdfApp().pdfDocument.numPages }, '*');
    }
  }, 1500);
  setTimeout(() => clearInterval(timer), 10 * 60 * 1000);

  window.addEventListener('message', async (ev) => {
    const d = ev.data;
    if (ev.source !== window || !d || d.tag !== 'BHK_CS' || d.type !== 'getPdf') return;
    try {
      const app = pdfApp();
      if (!app) throw new Error('PDF.js okuyucusu bulunamadı');
      const data = await app.pdfDocument.getData();
      window.postMessage({ tag: TAG, type: 'pdfData', reqId: d.reqId, data }, '*', [data.buffer]);
    } catch (e) {
      window.postMessage({ tag: TAG, type: 'pdfData', reqId: d.reqId, error: String(e && e.message || e) }, '*');
    }
  });
})();
