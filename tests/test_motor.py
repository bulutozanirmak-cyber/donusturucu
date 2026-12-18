import io, zipfile, sys, os
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import fitz
from PIL import Image, ImageDraw, ImageFont
from udf_engine import (UDFParser, UDFExporter, UDFGenerator, UniversalDocumentReader)

TR = "Şişli'de ığdır çğüöşİ ÇĞÜÖŞ hukuk"

def make_udf(cdata, elements):
    xml = f'<?xml version="1.0" encoding="UTF-8"?><template format_id="1.8"><content><![CDATA[{cdata}]]></content><elements resolver="hvl-default">{elements}</elements></template>'
    bio = io.BytesIO()
    with zipfile.ZipFile(bio, 'w') as z:
        z.writestr('content.xml', xml.encode('utf-8'))
    return bio.getvalue()

def test_turkce_pdf_ciktisi_cokmez():
    udf = UDFGenerator.create_udf_from_text(TR)
    doc = UDFParser.parse_from_bytes(udf)
    pdf = UDFExporter.to_pdf(doc)
    with fitz.open(stream=pdf, filetype='pdf') as d:
        assert 'Şişli' in d[0].get_text()

def test_udf_gidis_donus_metin_korunur():
    metin = "Birinci satır\nİkinci ]]> satır\n\nÜçüncü"
    doc = UDFParser.parse_from_bytes(UDFGenerator.create_udf_from_text(metin))
    assert UDFExporter.to_text(doc) == metin

def test_tablo_hucresi_kesilmez():
    uzun = "Bu hücrede otuz karakterden çok daha uzun bir metin var ve kesilmemeli SONKELIME"
    cdata = uzun + "\n"
    el = f'<table columnCount="1"><row><cell><paragraph><content startOffset="0" length="{len(uzun)}"/></paragraph></cell></row></table>'
    doc = UDFParser.parse_from_bytes(make_udf(cdata, el))
    pdf = UDFExporter.to_pdf(doc)
    with fitz.open(stream=pdf, filetype='pdf') as d:
        assert 'SONKELIME' in "".join(p.get_text() for p in d)

def test_colspan_docx():
    cdata = "A\nB\nC\n"
    el = ('<table columnCount="2"><row><cell colSpan="2"><paragraph><content startOffset="0" length="1"/></paragraph></cell></row>'
          '<row><cell><paragraph><content startOffset="2" length="1"/></paragraph></cell><cell><paragraph><content startOffset="4" length="1"/></paragraph></cell></row></table>')
    doc = UDFParser.parse_from_bytes(make_udf(cdata, el))
    from docx import Document
    d = Document(io.BytesIO(UDFExporter.to_docx(doc)))
    t = d.tables[0]
    assert len(t.columns) == 2
    assert t.cell(1, 1).text == 'C'
    assert t.cell(0, 0)._tc is t.cell(0, 1)._tc  # colSpan birleşti
    assert t.cell(0, 0).text == 'A'

def test_bozuk_oznitelik_cokertmez():
    el = '<paragraph Alignment="1.0" FirstLineIndent="abc"><content startOffset="0" length="3" size=""/></paragraph>'
    doc = UDFParser.parse_from_bytes(make_udf("abc", el))
    assert UDFExporter.to_text(doc) == "abc"

def test_html_kacis():
    doc = UDFParser.parse_from_bytes(UDFGenerator.create_udf_from_text("x"))
    doc.eimza = {'signed': True, 'signer': '<script>x</script>', 'title': '', 'issuer_org': ''}
    assert '<script>' not in UDFExporter.to_html(doc)

def _img_text(text):
    img = Image.new('L', (1400, 200), 255)
    d = ImageDraw.Draw(img)
    try:
        f = ImageFont.truetype(os.path.join(os.path.dirname(__file__), '..', 'fonts', 'Roboto-Regular.ttf'), 60)
    except Exception:
        f = None
    d.text((40, 60), text, fill=0, font=f)
    return img

def test_cok_sayfali_tiff_tum_sayfalar():
    a, b = _img_text("BIRINCI SAYFA"), _img_text("IKINCI SAYFA")
    bio = io.BytesIO(); a.save(bio, format='TIFF', save_all=True, append_images=[b])
    res = UniversalDocumentReader.read_document(bio.getvalue(), 'x.tiff')
    assert 'BIRINCI' in res['text'] and 'IKINCI' in res['text']

def test_taranmis_pdf_ocr():
    img = _img_text("TARANMIS METIN")
    bio = io.BytesIO(); img.save(bio, format='PDF')
    res = UniversalDocumentReader.read_document(bio.getvalue(), 'x.pdf')
    assert 'TARANMIS' in res['text']

def test_rowspan_kaydirma():
    cdata = "A\nB\nC\n"
    el = ('<table columnCount="2"><row><cell rowSpan="2"><paragraph><content startOffset="0" length="1"/></paragraph></cell>'
          '<cell><paragraph><content startOffset="2" length="1"/></paragraph></cell></row>'
          '<row><cell><paragraph><content startOffset="4" length="1"/></paragraph></cell></row></table>')
    doc = UDFParser.parse_from_bytes(make_udf(cdata, el))
    from docx import Document
    t = Document(io.BytesIO(UDFExporter.to_docx(doc))).tables[0]
    assert t.cell(1, 1).text == 'C' and t.cell(0, 0)._tc is t.cell(1, 0)._tc

def test_pdf_sayfa_isaretleri():
    from udf_engine import pdf_to_text, text_to_pdf
    pdf = text_to_pdf("Çok güzel bir metin " * 10)
    assert pdf_to_text(pdf, page_markers=True).startswith("[Sayfa 1]\nÇok")

def test_cli_toplu(tmp_path):
    from udf_engine import text_to_pdf
    import donustur
    (tmp_path / 'a.pdf').write_bytes(text_to_pdf("Şerh metni " * 20))
    (tmp_path / 'b.udf').write_bytes(UDFGenerator.create_udf_from_text("Karar özeti"))
    out = tmp_path / 'out'
    assert donustur.main([str(tmp_path), '-o', str(out)]) == 0
    assert 'Şerh metni' in (out / 'a.txt').read_text(encoding='utf-8')
    assert (out / 'b.txt').read_text(encoding='utf-8') == 'Karar özeti'
