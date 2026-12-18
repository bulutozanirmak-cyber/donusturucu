/* Offscreen belge: sayfa indirme, PDF metni, Türkçe OCR ve Drive'a yükleme.
 * Not: offscreen belgede yalnızca chrome.runtime vardır; kota ve yerel kayıt arka plandan istenir. */
import * as pdfjsLib from './lib/pdfjs/pdf.min.mjs';

pdfjsLib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('lib/pdfjs/pdf.worker.min.mjs');

const jobs = new Map();          // jobId -> {tabId, meta, config, chunks, cancelled}
const toBg = (m) => chrome.runtime.sendMessage(m).catch(() => null);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function progress(job, text, state) {
  toBg({ type: 'progress', tabId: job.tabId, jobId: job.id, text, state });
}

// ---------------- OCR ----------------
let schedulerPromise = null;
let schedulerWorkers = 0;
async function getScheduler(n) {
  if (!schedulerPromise) {
    schedulerPromise = (async () => {
      const sch = Tesseract.createScheduler();
      const count = Math.max(1, Math.min(Number(n) || 2, 4));
      for (let i = 0; i < count; i++) {
        const w = await Tesseract.createWorker('tur', 1 /* LSTM */, {
          workerPath: chrome.runtime.getURL('lib/tesseract/worker.min.js'),
          corePath: chrome.runtime.getURL('lib/tesseract/core'),
          langPath: chrome.runtime.getURL('lib/tesseract/lang'),
          workerBlobURL: false,
          gzip: true,
          cacheMethod: 'none',
        });
        await w.setParameters({ preserve_interword_spaces: '1' });
        sch.addWorker(w);
      }
      schedulerWorkers = count;
      return sch;
    })().catch(e => { schedulerPromise = null; throw e; });
  }
  return schedulerPromise;
}

async function ocrCanvas(canvas, config) {
  const sch = await getScheduler(config.ocrIsciSayisi);
  const { data } = await sch.addJob('recognize', canvas);
  return data.text || '';
}

async function bytesToCanvas(bytes) {
  const bmp = await createImageBitmap(new Blob([bytes]));
  // Küçük görselleri OCR için büyüt (en az ~2000 px yükseklik)
  const scale = bmp.height < 1600 ? Math.min(2.5, 2000 / bmp.height) : 1;
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  return c;
}

async function fetchWithRetry(url, tries = 3, opts = {}) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, opts);
      if (r.status === 403 || r.status === 404) {
        const e = new Error('HTTP ' + r.status); e.fatal = true; throw e;
      }
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return new Uint8Array(await r.arrayBuffer());
    } catch (e) {
      lastErr = e;
      if (e.fatal) break;
      await sleep(800 * (i + 1));
    }
  }
  throw lastErr;
}

// ---------------- İş türleri ----------------
async function runImages(job, urls) {
  const total = urls.length;
  const q = await toBg({ type: 'quotaReserve', pages: total });
  if (!q || !q.ok) throw new Error(q && q.error || 'Kota kontrol edilemedi');

  const texts = new Array(total).fill('');
  const failed = [];
  let done = 0, next = 0, consecutive403 = 0;
  const conc = Math.max(1, Math.min(Number(job.config.ocrIsciSayisi) || 2, 4));

  async function workerLoop() {
    while (!job.cancelled) {
      const i = next++;
      if (i >= total) return;
      try {
        const bytes = await fetchWithRetry(urls[i]);
        consecutive403 = 0;
        const canvas = await bytesToCanvas(bytes);
        texts[i] = BHK.cleanOcrText(await ocrCanvas(canvas, job.config));
        canvas.width = canvas.height = 0;
      } catch (e) {
        failed.push(i + 1);
        if (/HTTP 403/.test(String(e.message))) consecutive403++;
        if (consecutive403 >= 5) {
          job.cancelled = true;
          job.cancelReason = 'Kütüphane oturumunun erişim süresi doldu (403). Sayfayı yenileyip tekrar İndir deyin; alınan sayfalar kaydedilecek.';
        }
      }
      done++;
      progress(job, `OCR: ${done} / ${total} sayfa` + (failed.length ? ` (alınamayan: ${failed.length})` : ''));
    }
  }
  await Promise.all(Array.from({ length: conc }, workerLoop));

  const body = texts.map((t, i) => `[Sayfa ${i + 1}]\n${t}`).join('\n\n');
  failed.sort((a, b) => a - b);
  return { body, pages: total, failed, partialReason: job.cancelReason };
}

function base64ToBytes(chunks) {
  const parts = chunks.map(b64 => {
    const bin = atob(b64);
    const u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return u;
  });
  const total = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}

async function pageText(page) {
  const tc = await page.getTextContent();
  let s = '';
  for (const it of tc.items) {
    s += it.str || '';
    if (it.hasEOL) s += '\n';
    else if (it.str && !/\s$/.test(it.str)) s += ' ';
  }
  return s.replace(/[ \t]+\n/g, '\n').trim();
}

async function runPdf(job, bytes) {
  if (!(bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46)) {
    throw new Error('İndirilen dosya PDF değil (oturum sayfası veya hata sayfası olabilir).');
  }
  const doc = await pdfjsLib.getDocument({ data: bytes, isEvalSupported: false }).promise;
  const total = doc.numPages;
  const q = await toBg({ type: 'quotaReserve', pages: total });
  if (!q || !q.ok) throw new Error(q && q.error || 'Kota kontrol edilemedi');

  const out = [];
  const failed = [];
  let ocrPages = 0;
  for (let i = 1; i <= total && !job.cancelled; i++) {
    try {
      const page = await doc.getPage(i);
      let t = await pageText(page);
      if (t.replace(/\s/g, '').length < 40) {
        const vp = page.getViewport({ scale: 300 / 72 });
        const c = document.createElement('canvas');
        c.width = Math.round(vp.width); c.height = Math.round(vp.height);
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
        // 'print': görünmeyen offscreen belgede requestAnimationFrame çalışmaz, 'display' takılır
        await page.render({ canvasContext: ctx, viewport: vp, intent: 'print' }).promise;
        const o = BHK.cleanOcrText(await ocrCanvas(c, job.config));
        c.width = c.height = 0;
        if (o.length > t.length) { t = o; ocrPages++; }
      }
      out.push(`[Sayfa ${i}]\n${t}`);
      page.cleanup();
    } catch (e) {
      failed.push(i);
      out.push(`[Sayfa ${i}]\n`);
    }
    progress(job, `PDF: ${i} / ${total} sayfa` + (ocrPages ? ` (${ocrPages} sayfa OCR)` : ''));
  }
  await doc.destroy();
  job.meta.method += ocrPages ? ` (${ocrPages} taranmış sayfa OCR)` : ' (metin katmanı)';
  return { body: out.join('\n\n'), pages: total, failed };
}

// ---------------- Drive'a kayıt ----------------
function utf8ToBase64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function save(job, result) {
  const meta = { ...job.meta, pages: result.pages, failed: result.failed };
  const text = BHK.buildHeader(meta) + result.body + '\n';
  const fileName = BHK.safeFileName(meta.title);
  progress(job, 'Drive\'a kaydediliyor…');
  let lastErr = '';
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(job.config.appsScriptUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ token: job.config.token, name: fileName, text, meta: { url: meta.url, platform: meta.platform, pages: meta.pages } }),
        redirect: 'follow',
      });
      const raw = await r.text();
      let js = null;
      try { js = JSON.parse(raw); } catch (e) { /* HTML hata sayfası */ }
      if (js && js.ok) {
        const note = result.partialReason ? ' — EKSİK: ' + result.partialReason
          : result.failed.length ? ` — alınamayan sayfalar: ${result.failed.join(', ')}` : '';
        return progress(job, `✓ Drive'a kaydedildi: ${js.name || fileName} (${result.pages} sayfa)${note}`, result.partialReason ? 'error' : 'done');
      }
      lastErr = (js && js.error) || `Beklenmeyen yanıt (HTTP ${r.status})`;
      if (js && js.error) break; // yetki/klasör hatası: tekrar denemek anlamsız
    } catch (e) {
      lastErr = String(e.message || e);
    }
    await sleep(1500 * (i + 1));
  }
  await toBg({ type: 'saveLocal', fileName, b64: utf8ToBase64(text) });
  progress(job, `Drive'a yazılamadı (${lastErr}). Metin bu bilgisayarın İndirilenler/Kutuphane_Indirici klasörüne kaydedildi.`, 'error');
}

// ---------------- Mesajlar ----------------
async function runJob(job, fn) {
  try {
    const result = await fn();
    if (job.cancelled && !result.partialReason) return progress(job, 'Durduruldu', 'error');
    await save(job, result);
  } catch (e) {
    progress(job, 'Hata: ' + (e.message || e), 'error');
  } finally {
    jobs.delete(job.id);
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.target !== 'offscreen') return false;
  const job = jobs.get(msg.jobId);
  switch (msg.type) {
    case 'jobStart': {
      const j = { id: msg.jobId, tabId: msg.tabId, meta: msg.meta, config: msg.config, chunks: [], cancelled: false };
      jobs.set(j.id, j);
      sendResponse({ ok: true });
      if (msg.kind === 'images') runJob(j, () => runImages(j, msg.urls));
      else if (msg.kind === 'text') runJob(j, async () => ({ body: msg.text, pages: null, failed: [] }));
      else if (msg.kind === 'pdfUrl') runJob(j, async () => {
        progress(j, 'PDF indiriliyor…');
        return runPdf(j, await fetchWithRetry(msg.url, 3, { credentials: 'include' }));
      });
      // 'pdf': parçalar içerik betiğinden gelecek
      return false;
    }
    case 'pdfChunk':
      if (!job) { sendResponse({ ok: false, error: 'İş bulunamadı' }); return false; }
      job.chunks[msg.seq] = msg.b64;
      sendResponse({ ok: true });
      return false;
    case 'pdfDone':
      if (!job) { sendResponse({ ok: false, error: 'İş bulunamadı' }); return false; }
      sendResponse({ ok: true });
      runJob(job, () => {
        const bytes = base64ToBytes(job.chunks.slice(0, msg.chunks));
        job.chunks = [];
        return runPdf(job, bytes);
      });
      return false;
    case 'cancelTab':
      for (const j of jobs.values()) if (j.tabId === msg.tabId) j.cancelled = true;
      sendResponse({ ok: true });
      return false;
  }
  return false;
});
