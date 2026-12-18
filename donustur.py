#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Komut satırından toplu dönüştürme: UDF / PDF / DOCX / görsel → TXT (Türkçe OCR dahil).

Büro sistemi bu modülü doğrudan da kullanabilir:
    from donustur import belge_to_txt
    metin = belge_to_txt("kitap.pdf")

Örnek:
    python donustur.py taranmis.pdf karar.udf -o ciktilar/
    python donustur.py gelen_klasor/ -o ciktilar/ --sayfa-isaretleri
"""
import argparse
import os
import sys

from udf_engine import UniversalDocumentReader, pdf_to_text, HAS_TESSERACT

DESTEKLENEN = {'.udf', '.pdf', '.docx', '.txt', '.jpg', '.jpeg', '.png', '.tif', '.tiff'}


def belge_to_txt(yol: str, sayfa_isaretleri: bool = False) -> str:
    with open(yol, 'rb') as f:
        veri = f.read()
    if yol.lower().endswith('.pdf'):
        return pdf_to_text(veri, page_markers=sayfa_isaretleri)
    return UniversalDocumentReader.read_document(veri, os.path.basename(yol))['text']


def _dosyalar(girdiler):
    for g in girdiler:
        if os.path.isdir(g):
            for kok, _, adlar in os.walk(g):
                for ad in sorted(adlar):
                    if os.path.splitext(ad)[1].lower() in DESTEKLENEN:
                        yield os.path.join(kok, ad)
        else:
            yield g


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('girdiler', nargs='+', help='dosya veya klasör')
    ap.add_argument('-o', '--cikti', default='.', help='TXT çıktı klasörü')
    ap.add_argument('--sayfa-isaretleri', action='store_true', help='PDF çıktısına [Sayfa N] işaretleri ekle')
    ap.add_argument('--ustune-yaz', action='store_true', help='var olan TXT dosyalarını yeniden üret')
    a = ap.parse_args(argv)

    if not HAS_TESSERACT:
        print('Uyarı: Tesseract kurulu değil; taranmış sayfalar metne çevrilemez.', file=sys.stderr)
    os.makedirs(a.cikti, exist_ok=True)
    hata = 0
    for yol in _dosyalar(a.girdiler):
        hedef = os.path.join(a.cikti, os.path.splitext(os.path.basename(yol))[0] + '.txt')
        if os.path.exists(hedef) and not a.ustune_yaz:
            print(f'atlandı (zaten var): {hedef}')
            continue
        try:
            metin = belge_to_txt(yol, a.sayfa_isaretleri)
            with open(hedef, 'w', encoding='utf-8') as f:
                f.write(metin)
            print(f'tamam: {yol} -> {hedef} ({len(metin)} karakter)')
        except Exception as e:  # tek dosyanın hatası tüm işi durdurmasın
            hata += 1
            print(f'HATA: {yol}: {e}', file=sys.stderr)
    return 1 if hata else 0


if __name__ == '__main__':
    sys.exit(main())
