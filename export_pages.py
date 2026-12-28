"""
export_pages.py -- smaller copies of a project's scanned pages for the phone.

A page image in the project is a JPEG of up to 2400 px (~0.7 MB); a few hundred of them would outweigh the map. The export
carries each one as a WebP of the same size in pixels, about a third of the bytes, handwriting and faint pencil as readable.
The project's own pages and originals are only read. Needs Pillow; a page that cannot be read, or would not get clearly
smaller, goes as it is.
"""
import io
import os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

QUALITY = 75
SMALL = 150 * 1024            # a page below this goes as it is
WORTH = 0.8                   # ... and so does one whose copy is not below this share of it


def phone_copy(src):
    """The bytes of a page's WebP copy, or None to send the page as it is."""
    try:
        size = os.path.getsize(src)
        if size < SMALL or str(src).lower().endswith('.webp'):
            return None
        from PIL import Image
        with Image.open(src) as im:
            if im.getexif().get(0x0112, 1) != 1:          # a turn kept as a note in the file: a copy would lose it
                return None
            b = io.BytesIO()
            im.convert('RGB').save(b, 'WEBP', quality=QUALITY, method=4)
        return b.getvalue() if b.tell() < size * WORTH else None
    except Exception:
        return None


def shrink(paths, out_dir, workers=None):
    """{ path: Path of its smaller copy } for the pages that have one, written into out_dir as <sha256>.webp."""
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    def one(p):
        data = phone_copy(p)                              # (Pillow lets other threads run while it encodes)
        if data is None:
            return None
        f = out_dir / (Path(p).stem + '.webp')
        f.write_bytes(data)
        return str(p), f
    with ThreadPoolExecutor(workers or max(1, min(16, (os.cpu_count() or 2) - 1))) as ex:
        return dict(r for r in ex.map(one, list(dict.fromkeys(map(str, paths)))) if r)
