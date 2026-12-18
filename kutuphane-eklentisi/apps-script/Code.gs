/**
 * Kütüphane İndirici — Drive alıcısı (Google Apps Script web uygulaması)
 *
 * KURULUM (bir kez):
 * 1. https://script.google.com → Yeni proje → bu dosyanın içeriğini yapıştırın.
 * 2. Proje Ayarları → Komut dosyası özellikleri:
 *      TOKEN     = uzun, tahmin edilemez bir anahtar (eklentiye de aynısı girilir)
 *      FOLDER_ID = TXT'lerin kaydedileceği Drive klasörünün kimliği
 *                  (klasör adresindeki /folders/ sonrası kısım)
 * 3. Dağıt → Yeni dağıtım → Tür: Web uygulaması
 *      Şu kullanıcı olarak yürüt: Ben
 *      Erişimi olanlar: Herkes
 *    → Yetkilendirin → çıkan ".../exec" adresini eklentinin ayarlarına girin.
 * Kod değişirse: Dağıt → Dağıtımları yönet → Düzenle → Yeni sürüm.
 */

function props_() {
  return PropertiesService.getScriptProperties();
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function checkToken_(token) {
  var expected = props_().getProperty('TOKEN');
  if (!expected || expected.length < 16) throw new Error('Sunucuda TOKEN ayarlı değil (en az 16 karakter olmalı)');
  if (token !== expected) throw new Error('Yetkisiz: anahtar eşleşmiyor');
}

function folder_() {
  var id = props_().getProperty('FOLDER_ID');
  if (!id) throw new Error('Sunucuda FOLDER_ID ayarlı değil');
  return DriveApp.getFolderById(id);
}

function uniqueName_(folder, name) {
  if (!folder.getFilesByName(name).hasNext()) return name;
  var dot = name.lastIndexOf('.');
  var base = dot > 0 ? name.slice(0, dot) : name;
  var ext = dot > 0 ? name.slice(dot) : '';
  for (var i = 2; i < 1000; i++) {
    var n = base + ' (' + i + ')' + ext;
    if (!folder.getFilesByName(n).hasNext()) return n;
  }
  return base + ' (' + new Date().getTime() + ')' + ext;
}

function doGet(e) {
  try {
    checkToken_(e && e.parameter && e.parameter.token);
    var f = folder_();
    return json_({ ok: true, folder: f.getName() });
  } catch (err) {
    return json_({ ok: false, error: String(err.message || err) });
  }
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    var body = JSON.parse(e.postData.contents);
    checkToken_(body.token);
    var text = String(body.text || '');
    if (text.length < 20) throw new Error('Metin boş');
    var name = String(body.name || 'Belge.txt').replace(/[\\\/:*?"<>|\u0000-\u001f]/g, ' ').slice(0, 180);
    if (!/\.txt$/i.test(name)) name += '.txt';
    lock.waitLock(20000);
    var folder = folder_();
    name = uniqueName_(folder, name);
    var file = folder.createFile(name, text, MimeType.PLAIN_TEXT);
    var m = body.meta || {};
    file.setDescription(['Kaynak: ' + (m.platform || ''), 'Adres: ' + (m.url || ''), 'Sayfa: ' + (m.pages == null ? '' : m.pages)].join('\n'));
    return json_({ ok: true, id: file.getId(), name: name, url: file.getUrl() });
  } catch (err) {
    return json_({ ok: false, error: String(err.message || err) });
  } finally {
    try { lock.releaseLock(); } catch (x) {}
  }
}
