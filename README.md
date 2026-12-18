# ⚖️ Bulut Hukuk Doküman Dönüştürücü ve Kütüphane İndirici

İki parçadan oluşur:

1. **Dönüştürücü** (`udf_engine.py`, `app.py`, `donustur.py`): UYAP `.udf`, PDF, DOCX ve görselleri (Türkçe OCR ile) DOCX / PDF / UDF / TXT biçimlerine çevirir ve birleştirir.
2. **Kütüphane eklentisi** (`kutuphane-eklentisi/`): Chrome/Edge eklentisi. Kütüphane platformunda açtığınız kitabın ya da makalenin **tamamını** indirir, tarayıcının içinde Türkçe OCR ile TXT'e çevirir ve doğrudan Google Drive'daki bir klasöre kaydeder. Arada başka bir bilgisayar ya da sunucu gerekmez.

---

## 1. Kütüphane eklentisi

### Nasıl çalışır?

Kitabın/makalenin açık olduğu sayfada sağ üstte **İndir** düğmesi çıkar. Düğmeye basıldığında eklenti belgeyi şu sırayla dener:

| Durum | Ne yapılır |
|---|---|
| Sayfada PDF.js okuyucusu var | Tarayıcıdaki **tam PDF** alınır; metin katmanı okunur, taranmış sayfalar OCR'lanır |
| Legalbank görsel okuyucusu | Okuyucunun yüklediği sayfa listesi yakalanır, ekranda görülen sayfalarla eşleştirilir, **bütün sayfalar** indirilip OCR'lanır |
| Sayfada gömülü PDF veya PDF bağlantısı | PDF indirilir ve aynı şekilde işlenir |
| Görsel okuyucu ama liste bulunamadı | Sayfalar otomatik çevrilir, her yeni sayfa yakalanır, sonra OCR'lanır |
| Metin tabanlı sayfa (HukukTürk, Lexpera makale/bölüm) | Ana metin alınır (menüler hariç) |

Ortaya çıkan TXT dosyasının başında künye bulunur: başlık, platform, adres, tarih, sayfa sayısı, yöntem ve alınamayan sayfalar. Ardından `[Sayfa N]` işaretleriyle sayfa sayfa metin gelir; bu işaretler atıf yaparken işe yarar.

- **Günlük sayfa sınırı:** Ayarlardan girilir. Sınırı aşacak bir iş hiç başlatılmaz.
- **Drive'a yazılamazsa:** Metin kaybolmaz. Bilgisayarın `İndirilenler/Kutuphane_Indirici/` klasörüne kaydedilir.
- **Erişim süresi dolarsa:** Kütüphane oturumunun süresi dolarsa (403) alınan sayfalar yine kaydedilir ve eksik olduğu açıkça yazılır.

Varsayılan platformlar: Legalbank, HukukTürk, Lexpera, Kazancı, DergiPark. Ayarlar sayfasından başka platform adresi de eklenebilir.

### Kurulum: bir kez, Drive tarafı

1. https://script.google.com adresinde yeni bir proje açın ve `kutuphane-eklentisi/apps-script/Code.gs` dosyasının içeriğini yapıştırın.
2. **Proje Ayarları → Komut dosyası özellikleri** bölümüne iki değer ekleyin:
   - `TOKEN`: en az 16 karakterlik, tahmin edilemez bir anahtar.
   - `FOLDER_ID`: TXT'lerin kaydedileceği Drive klasörünün kimliği (klasör adresinde `/folders/` sonrasındaki kısım).
3. **Dağıt → Yeni dağıtım → Web uygulaması** adımında şunları seçin:
   - Yürüten: *Ben*
   - Erişim: *Herkes*
4. Çıkan `…/exec` adresini not alın.

> "Herkes" erişimine rağmen anahtarı bilmeyen kimse dosya yazamaz. Betik yalnızca o klasöre yeni dosya ekleyebilir; mevcut dosyaları okumaz ve silmez.

### Kurulum: her bilgisayarda

1. `kutuphane-eklentisi/config.ornek.json` dosyasını `config.json` adıyla kopyalayıp adres ve anahtarı yazın. Bu adım bir kez yapılır; o klasör veya zip tüm bilgisayarlarda kullanılır.
2. Chrome'da `chrome://extensions` sayfasını açın.
3. **Geliştirici modu**nu açın, **Paketlenmemiş öğe yükle** deyin ve `kutuphane-eklentisi` klasörünü seçin.
4. Eklenti simgesi → **Ayarlar** → **Drive bağlantısını sına**.

`config.json` yerine her bilgisayarda Ayarlar sayfasından da girilebilir. `config.json` herkese açık repoya gönderilmez (`.gitignore`).

### Sorun bildirme

Bir platformda düğme beklenen şeyi yapmıyorsa eklenti simgesi → **Tanı raporu** deyin. Rapor panoya kopyalanır ve geliştirmek için gereken bilgiyi içerir: çerçeveler, PDF.js var mı, yakalanan sayfa listeleri. Raporda kitap içeriği ya da şifre yoktur.

### Bilinen sınırlar

- Platformların okuyucuları değişirse adaptörlerin güncellenmesi gerekebilir. Uçtan uca testler, platformları taklit eden sahte sunucularla yapılır.
- OCR kalitesi kaynağın çözünürlüğüne bağlıdır. Legalbank'ın verdiği sayfa görseli küçükse OCR öncesinde büyütülür.
- 4 GB RAM'li bilgisayarda OCR işçi sayısını 1–2'de tutun.
- İndirme hakkının kapsamı (günlük sınır, toplu indirme) üyelik/platform sözleşmesine tabidir. Eklentideki sınırı ona göre ayarlayın.

---

## 2. Dönüştürücü

```bash
sudo apt-get install tesseract-ocr tesseract-ocr-tur   # OCR için
pip install -r requirements.txt
streamlit run app.py                                    # web arayüzü
python donustur.py gelen_klasor/ -o txt/ --sayfa-isaretleri   # toplu TXT
```

Python'dan kullanım:

```python
from donustur import belge_to_txt
metin = belge_to_txt("taranmis_karar.pdf")
```

---

## Testler

```bash
pytest -q tests                                          # dönüştürücü (Türkçe OCR dahil)
node --test kutuphane-eklentisi/tests/shared.test.js     # eklenti yardımcıları
kutuphane-eklentisi/tests/e2e/calistir.sh                # eklenti, gerçek Chromium'da uçtan uca
```

Uçtan uca test şu 12 kontrolü yapar:
- Sahte Legalbank okuyucusundan 6 sayfalık kitap.
- Gömülü PDF (metin katmanı + taranmış sayfa).
- HukukTürk tipi metin sayfası.
- Günlük sınırın aşılması.
- Yanlış anahtarda yerel yedek.
- Sayfa listesi gizli okuyucuda sayfa çevirerek yakalama.

## Sürüm 7 ile düzeltilen hatalar

- **Türkçe PDF çöküyordu:** Yazı tipi yolu bir geliştirici bilgisayarına sabitlenmişti, bu yüzden Türkçe karakterli PDF çıktısı çöküyordu. Yazı tipleri artık repoda (`fonts/`).
- **Tablo hücresi kesiliyordu:** PDF'te tablo hücreleri 30 karakterde kesiliyordu. Tam metin basılıyor; `colSpan`/`rowSpan` birleştirmeleri DOCX ve PDF'e aktarılıyor.
- **E-imza yanlış "Doğrulandı" diyordu:** İmza aslında doğrulanmıyordu. Artık "imza bulundu, doğrulanmadı" yazıyor.
- **HTML kaçışı yoktu:** Sertifika adı ve dosya adı HTML'e kaçışsız basılıyordu.
- **`]]>` içeren metin bozuk UDF üretiyordu:** Bu metinler artık doğru işleniyor. Paragraf sonlarındaki çift satır boşluğu da giderildi.
- **Çok sayfalı TIFF eksik okunuyordu:** Yalnızca ilk sayfası okunuyordu; artık tüm sayfalar okunuyor. "300 DPI" denip 144 DPI ile yapılan OCR gerçekten 300 DPI oldu.
- **Bozuk UDF öznitelikleri çökertiyordu:** `Alignment="1.0"`, boş `size` gibi değerler artık çökme yapmıyor. Tesseract kurulu değilse anlaşılır bir uyarı çıkıyor.
- **Birleştirme modunda eksikler vardı:** "HTML önizleme" seçeneği hiçbir şey yapmıyordu, Türkçe PDF de çöküyordu. İkisi de düzeldi.
