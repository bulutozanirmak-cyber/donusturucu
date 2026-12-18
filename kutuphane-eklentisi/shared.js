/* Ortak, saf yardımcılar: içerik betiği, arka plan, offscreen ve node testleri kullanır. */
(function (root) {
  'use strict';

  const LEGALBOOKS_RE = /^https:\/\/legalbooks\.blob\.core\.windows\.net\/([^/?#]+)\/([a-f0-9]{32})(-[A-Za-z0-9]+)?(\?[^#]*)?$/i;
  const HASH_RE = /\b[a-f0-9]{32}\b/gi;

  /** Legalbank sayfa görseli URL'sini parçalarına ayırır. */
  function parseLegalbooksUrl(url) {
    const m = LEGALBOOKS_RE.exec(url || '');
    if (!m) return null;
    return { container: m[1], hash: m[2].toLowerCase(), suffix: m[3] || '', sas: m[4] || '' };
  }

  function buildLegalbooksUrl(container, hash, suffix, sas) {
    return `https://legalbooks.blob.core.windows.net/${container}/${hash}${suffix || ''}${sas || ''}`;
  }

  /** JSON/metin içinden sıralı, tekrarsız 32 haneli hash listesi çıkarır. */
  function extractHashList(text, exclude) {
    const out = [];
    const seen = new Set(exclude ? [String(exclude).toLowerCase()] : []);
    for (const m of String(text || '').matchAll(HASH_RE)) {
      const h = m[0].toLowerCase();
      if (!seen.has(h)) { seen.add(h); out.push(h); }
    }
    return out;
  }

  /**
   * Aday listeler içinden kitabın sayfa listesini seçer: o ana kadar ekranda görülen
   * sayfa hash'lerinin en çoğunu, sırası bozulmadan içeren en uzun liste.
   */
  function chooseBestHashList(candidates, seenHashes) {
    const seen = (seenHashes || []).map(h => h.toLowerCase());
    let best = null, bestScore = -1;
    for (const list of candidates || []) {
      if (!list || list.length < 2) continue;
      const idx = seen.map(h => list.indexOf(h)).filter(i => i >= 0);
      const ordered = idx.every((v, i) => i === 0 || v > idx[i - 1]);
      if (seen.length && idx.length === 0) continue; // görülen hiçbir sayfa yoksa bu liste kitaba ait değil
      const score = idx.length * 100000 + (ordered ? 50000 : 0) + list.length;
      if (score > bestScore) { bestScore = score; best = list; }
    }
    return best;
  }

  /** Windows/Drive için güvenli, Türkçe harfleri koruyan dosya adı. */
  function safeFileName(title, ext) {
    let t = String(title || 'Belge')
      .replace(/\s*[|–-]\s*(Legalbank|HukukTürk|Lexpera|Kazancı|LEXPERA)\s*$/i, '')
      .replace(/[\u0000-\u001f\\/:*?"<>|]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!t) t = 'Belge';
    if (t.length > 150) t = t.slice(0, 150).trim();
    return t + (ext || '.txt');
  }

  function todayKey(d) {
    const x = d || new Date();
    const p = n => String(n).padStart(2, '0');
    return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`;
  }

  /** Günlük kota: {date, used} durumundan kalan sayfa sayısı. limit<=0 ise sınırsız. */
  function quotaRemaining(state, limit, now) {
    if (!limit || limit <= 0) return Infinity;
    const used = state && state.date === todayKey(now) ? state.used || 0 : 0;
    return Math.max(0, limit - used);
  }

  function quotaAdd(state, pages, now) {
    const k = todayKey(now);
    const used = state && state.date === k ? state.used || 0 : 0;
    return { date: k, used: used + pages };
  }

  /** TXT dosyasının başına eklenen künye. */
  function buildHeader(meta) {
    const lines = [
      `Başlık: ${meta.title || ''}`,
      `Kaynak: ${meta.platform || ''}`,
      `Adres: ${meta.url || ''}`,
      `İndirme tarihi: ${meta.date || new Date().toISOString()}`,
      `Sayfa sayısı: ${meta.pages == null ? '' : meta.pages}`,
      `Yöntem: ${meta.method || ''}`,
    ];
    if (meta.failed && meta.failed.length) lines.push(`Alınamayan sayfalar: ${meta.failed.join(', ')}`);
    return lines.join('\n') + '\n' + '='.repeat(60) + '\n\n';
  }

  /** OCR sonrası temizlik: satır sonu tirelemesini birleştirir, fazla boşlukları sadeleştirir. */
  function cleanOcrText(t) {
    return String(t || '')
      .replace(/\r/g, '')
      .replace(/([a-zçğıöşüâîû])-\n([a-zçğıöşüâîû])/g, '$1$2')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function platformOf(host) {
    const h = String(host || '').toLowerCase();
    if (h.includes('legalbank')) return 'Legalbank';
    if (h.includes('hukukturk')) return 'HukukTürk';
    if (h.includes('lexpera')) return 'Lexpera';
    if (h.includes('kazanci')) return 'Kazancı';
    if (h.includes('dergipark')) return 'DergiPark';
    if (h.includes('openathens')) return 'OpenAthens';
    return h || 'Bilinmiyor';
  }

  const api = {
    parseLegalbooksUrl, buildLegalbooksUrl, extractHashList, chooseBestHashList,
    safeFileName, todayKey, quotaRemaining, quotaAdd, buildHeader, cleanOcrText, platformOf,
  };
  root.BHK = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
