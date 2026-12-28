"""Run with the shipped interpreter, without contacting the portal or reading a user profile."""
import io
import os
import sys
import tempfile
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

with tempfile.TemporaryDirectory() as profile:
    os.environ['HFUTBOX_PROFILE'] = profile
    import server

    assert Path(server.__file__).parent == Path(sys.executable).parent
    image = Image.new('RGB', (132, 52), 'white')
    ImageDraw.Draw(image).text((10, 2), '2468', font=ImageFont.load_default(size=42), fill='black')
    for fmt in ('PNG', 'JPEG'):
        buf = io.BytesIO()
        image.save(buf, fmt)
        result = server._captcha_ocr(buf.getvalue())
        assert result == '2468', (fmt, result)
    assert server._captcha_ocr(b'invalid') is None
    print('Offline OCR and manual fallback passed')
