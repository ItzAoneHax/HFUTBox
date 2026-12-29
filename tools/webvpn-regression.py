"""本地模拟校园门户。只收发测试数据，使用独立的临时会话目录。"""
import os
import sys
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.parse import parse_qs

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


class Portal(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, status, body=b'', location=None, cookie=None, mime='text/html'):
        self.send_response(status)
        self.send_header('Content-Type', mime)
        if location:
            self.send_header('Location', location)
        if cookie:
            self.send_header('Set-Cookie', cookie + '; Path=/')
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == '/login?cas_login=true':
            assert not self.headers.get('Cookie')
            self.server.seq += 1
            self.server.ticket = 'wengine_vpn_ticket=test%d' % self.server.seq
            return self.reply(302, location=login_path, cookie=self.server.ticket)
        if self.path == '/ordinary':
            return self.reply(200, cookie='old=yes')
        if self.path == '/user/info':
            assert 'auth=yes' in self.headers.get('Cookie', '')
            return self.reply(200, self.server.info, mime='application/json')
        assert self.headers.get('Cookie') == self.server.ticket
        if self.path == login_path:
            return self.reply(200, b"<input value='same' type='hidden' name='execution'>")
        if self.path == cas + '/checkInitParams':
            return self.reply(200, b'{"vercode":true}', mime='application/json')
        if self.path.startswith(cas + '/vercode?'):
            return self.reply(200, b'image', mime=self.server.mime)
        if self.path == '/return?ticket=test':
            return self.reply(200, cookie='auth=yes')
        self.reply(404)

    def do_POST(self):
        self.server.posts += 1
        assert self.path == login_path
        assert self.headers.get('Cookie') == self.server.ticket
        form = parse_qs(self.rfile.read(int(self.headers['Content-Length'])).decode())
        assert form['execution'] == ['same']
        if form['capcha'] == ['test']:
            return self.reply(302, location='/return?ticket=test')
        self.reply(401, b'<input name="capcha">')


def regression(portal):
    portal.seq = portal.posts = 0
    portal.info = b'{"success":false}'
    portal.mime = 'image/jpeg'
    server.WEBVPN_UPSTREAM = 'http://127.0.0.1:%d' % portal.server_port
    server._captcha_ocr = lambda _: None
    old = server._WEBVPN
    old.request('/ordinary')
    saved = Path(server.WEBVPN_JAR)
    original = saved.read_bytes()

    def refresh():
        return server._webvpn_auth({'action': 'captcha'})

    def submit(image, code='test'):
        return server._webvpn_auth(dict(action='login', username='fixture', password='fixture',
                                        challenge=image['challenge'], capcha=code))

    first = refresh()
    second = refresh()
    assert first['challenge'] != second['challenge']
    assert not submit(first)['ok'] and portal.posts == 0
    old.request('/ordinary')
    failure = submit(second, 'incorrect')
    assert not failure['ok'] and '密码' in failure['error']
    assert not submit(second)['ok'] and portal.posts == 1
    assert not submit(refresh())['ok']  # success=false 即使收到 ticket 也不能保存
    assert server._WEBVPN is old and 'auth' not in saved.read_text()
    assert 'old' in saved.read_text() and b'old' in original
    stale = refresh()
    portal.mime = 'text/html'
    assert 'error' in refresh() and not submit(stale)['ok'] and portal.posts == 2
    portal.mime = 'image/jpeg'
    portal.info = b'{"success":true}'
    assert submit(refresh())['ok'] and portal.posts == 3
    old._save()  # 在途请求结束不能覆盖新会话
    assert any(c.name == 'auth' for c in server.WebVpnSession().jar)
    assert 'old' not in saved.read_text()
    # 清空会话应同步清除内存 jar、待登录 challenge 与磁盘文件
    pending = refresh()
    assert server._webvpn_clear()['ok'] is True
    assert not saved.exists()
    assert not list(server._WEBVPN.jar)
    assert not submit(pending)['ok']


if __name__ == '__main__':
    with tempfile.TemporaryDirectory() as tmp, HTTPServer(('127.0.0.1', 0), Portal) as local:
        os.environ['HFUTBOX_PROFILE'] = tmp
        os.environ['NO_PROXY'] = '127.0.0.1'
        import server
        cas = server.WEBVPN_CAS
        login_path = cas + '/login?service=test'
        threading.Thread(target=local.serve_forever, daemon=True).start()
        try:
            regression(local)
            print('Portal cookies, challenges, redirects and persistence passed')
        finally:
            local.shutdown()
