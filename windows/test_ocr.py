"""Run with the shipped interpreter, without contacting the portal or reading a user profile."""
import http.client
import io
import json
import os
import secrets
import subprocess
import sys
import tempfile
import threading
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


def check_backend(profile, png):
    # Exercise a cold import on a request thread with the host's stdin pipe
    # still open. Only replace the upstream captcha fetch, never contact CAS.
    Path(profile, 'fixture.png').write_bytes(png)
    code = """
from pathlib import Path
import server
server.WebVpnSession.captcha = lambda self: {'ocr': server._captcha_ocr(Path('fixture.png').read_bytes())}
import backend
"""
    key = secrets.token_hex(32)
    with subprocess.Popen([sys.executable, '-B', '-c', code], cwd=profile,
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE) as proc:
        watchdog = threading.Timer(20, proc.kill)
        watchdog.start()
        try:
            proc.stdin.write((key + '\n').encode())
            proc.stdin.flush()
            port = int(proc.stdout.readline())

            def post(path, payload):
                conn = http.client.HTTPConnection('127.0.0.1', port, timeout=10)
                try:
                    conn.request('POST', path, json.dumps(payload), {'X-Box': key})
                    response = conn.getresponse()
                    return response.status, json.loads(response.read())
                finally:
                    conn.close()

            status, data = post('/webvpn_proxy', {'action': 'captcha'})
            assert status == 200 and data['ocr'] == '2468'
            # An invalid target exercises the separate proxy without going online.
            assert post('/cx_proxy', {})[0] == 403
            proc.stdin.close()
            assert proc.wait(timeout=5) == 0
        finally:
            watchdog.cancel()
            if proc.poll() is None:
                proc.kill()


with tempfile.TemporaryDirectory() as profile:
    os.environ['HFUTBOX_PROFILE'] = profile
    import server

    assert Path(server.__file__).parent == Path(sys.executable).parent
    image = Image.new('RGB', (132, 52), 'white')
    ImageDraw.Draw(image).text((10, 2), '2468', font=ImageFont.load_default(size=42), fill='black')
    for fmt in ('PNG', 'JPEG'):
        buf = io.BytesIO()
        image.save(buf, fmt)
        if fmt == 'PNG':
            check_backend(profile, buf.getvalue())
        result = server._captcha_ocr(buf.getvalue())
        assert result == '2468', (fmt, result)
    assert server._captcha_ocr(b'invalid') is None
    print('Offline OCR, proxy after cold OCR, host shutdown and manual fallback passed')
