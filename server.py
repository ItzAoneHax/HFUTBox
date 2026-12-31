"""工大盒子 - 本地开发服务器
静态文件服务 + 慧新易校接口转发(/hx_proxy) + webvpn 信息门户转发(/webvpn_proxy)
（规避浏览器跨域限制；webvpn 上游为 HTTPS，会话 cookie 在服务端 jar 落盘）"""
import base64
import hashlib
import http.cookiejar
import http.server
import re
from html.parser import HTMLParser
import secrets
import socket
import threading
import time
import urllib.request
import urllib.error
import os
import ssl
import sys
import json

PORT = 8734
ROOT = os.path.dirname(os.path.abspath(__file__))
# 仅允许转发到该校服务器，防止被滥用为任意代理
UPSTREAM = 'http://121.251.19.62/'
ALLOWED_PREFIXES = ('berserker-', 'charge/', 'blade-pay/')
# 智慧笑联（洗衣机运营方）API 转发：HTTPS + JSON + accessToken 头
XL_UPSTREAM = 'https://mapi.xiaolianhb.com'
XL_API_UPSTREAM = 'https://api.xiaolianhb.com'
XL_ALLOWED_PREFIXES = ('/mp/', '/stu/', '/net/', '/c/', '/w/')
# 雨课堂官方节点及附件上传白名单
YKT_SERVERS = {
    'yuketang': 'www.yuketang.cn',
    'changjiang': 'changjiang.yuketang.cn',
    'pro': 'pro.yuketang.cn',
    'huanghe': 'huanghe.yuketang.cn',
}
YKT_UPLOAD_HOSTS = {
    'upload.qiniup.com', 'up.qiniup.com',
    'up-z0.qiniup.com', 'up-z1.qiniup.com', 'up-z2.qiniup.com',
}
_YKT_WS_TICKETS = {}
_YKT_WS_LOCK = threading.Lock()
_CX_DL_TICKETS = {}
_CX_DL_LOCK = threading.Lock()
# webvpn：信息门户（课程表/教务/图书馆/学工），路径必须以 / 开头（站内绝对路径）
WEBVPN_UPSTREAM = 'https://webvpn.hfut.edu.cn'
WEBVPN_JAR = os.path.join(os.getenv('HFUTBOX_PROFILE', ROOT), '.webvpn_cookies.json')
# CAS 经 webvpn 的改写前缀
WEBVPN_CAS = '/http/77726476706e69737468656265737421f3f652d22f367d44300d8db9d6562d/cas'


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """webvpn 的 SSO 链必须手动逐跳（跟随 3xx 携带新增 cookie）；
    redirect_request 返回 None 时 urllib 以 HTTPError 抛出 30x 响应"""
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class _LoginForm(HTMLParser):
    execution = None

    def handle_starttag(self, tag, attrs):
        fields = dict(attrs)
        if tag == 'input' and fields.get('name') == 'execution':
            self.execution = fields.get('value')


class WebVpnSession:
    """webvpn 会话：cookie jar 落盘 + 手动逐跳请求 + CAS 登录（经改写路径，明文密码）"""
    def __init__(self, persistent=True):
        self.persistent = persistent
        self.jar = http.cookiejar.CookieJar()
        self.execution = None
        self.opener = urllib.request.build_opener(
            _NoRedirect,
            urllib.request.HTTPCookieProcessor(self.jar),
            urllib.request.HTTPSHandler(context=ssl.create_default_context()))
        self._jar_mtime = 0
        if persistent:
            self._load()

    # ---------- cookie 持久化 ----------
    def _load(self):
        try:
            self._jar_mtime = os.path.getmtime(WEBVPN_JAR)
        except OSError:
            self._jar_mtime = 0
        try:
            with open(WEBVPN_JAR, encoding='utf-8') as f:
                d = json.load(f)
            self.jar = http.cookiejar.CookieJar()
            for c in d.get('cookies', []):
                self.jar.set_cookie(http.cookiejar.Cookie(
                    0, c['name'], c['value'], None, False,
                    c.get('domain') or 'webvpn.hfut.edu.cn', True, False,
                    c.get('path') or '/', True, False, None, True, None, {}, {}))
            self.execution = d.get('execution')
            # 换用新 jar：整只重建 opener（不可摘换 handler，注册表会失衡）
            self.opener = urllib.request.build_opener(
                _NoRedirect,
                urllib.request.HTTPCookieProcessor(self.jar),
                urllib.request.HTTPSHandler(context=ssl.create_default_context()))
        except Exception:
            pass

    def _maybe_reload(self):
        """外部(如 tools/webvpn_login.py 探针)更新了 jar 文件时自动换用新会话"""
        try:
            if os.path.getmtime(WEBVPN_JAR) != self._jar_mtime:
                self._load()
        except OSError:
            pass

    def _save(self):
        with _JAR_LOCK:
            if self.persistent:
                self._write_jar()

    def _write_jar(self):
        try:
            d = {'cookies': [{'name': c.name, 'value': c.value,
                              'domain': c.domain, 'path': c.path} for c in self.jar],
                 'execution': self.execution, 'saved': __import__('time').strftime('%F %T')}
            with open(WEBVPN_JAR, 'w', encoding='utf-8') as f:
                json.dump(d, f, ensure_ascii=False, indent=1)
            self._jar_mtime = os.path.getmtime(WEBVPN_JAR)
        except Exception:
            pass

    # ---------- 请求 ----------
    def _raw(self, path, method='GET', data=None, headers=None):
        """单跳请求；返回 (status, headers, body_bytes)。路径为 webvpn 站内绝对路径"""
        url = path if path.startswith('http') else WEBVPN_UPSTREAM + path
        req = urllib.request.Request(url, data=data, method=method)
        req.add_header('User-Agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) '
                        'AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36')
        for k, v in (headers or {}).items():
            if k.lower() != 'content-length':
                req.add_header(k, v)
        try:
            with self.opener.open(req, timeout=40) as resp:
                return resp.status, resp.headers, resp.read()
        except urllib.error.HTTPError as e:
            return e.code, e.headers, e.read()

    @staticmethod
    def _abs(loc):
        return loc if loc.startswith('http') else WEBVPN_UPSTREAM + loc

    def follow(self, path, max_hops=10):
        """手动逐跳 GET，返回最终 (status, final_url, headers, body)"""
        url = path
        for _ in range(max_hops):
            status, headers, body = self._raw(url)
            self._save()
            loc = headers.get('Location') if headers else None
            if status in (301, 302, 303, 307) and loc:
                url = self._abs(loc)
                continue
            return status, url, headers, body
        return status, url, headers, body

    def request(self, path, method='GET', form=None, body=None, headers=None,
                binary=False, max_hops=10, multipart=None):
        """通用请求（POST 首跳后仍逐跳跟随）。返回客户端响应 dict"""
        # 外部会话只允许在一次完整请求开始前加载，不在 302 跳转中途换 jar。
        with _JAR_LOCK:
            if self.persistent:
                self._maybe_reload()
        data = None
        h = dict(headers or {})
        if multipart is not None:
            boundary = '----HFUTBoxBoundary' + secrets.token_hex(12)
            parts = []
            for k, v in (multipart.get('fields') or {}).items():
                parts.append((
                    f'--{boundary}\r\n'
                    f'Content-Disposition: form-data; name="{k}"\r\n\r\n'
                    f'{v}\r\n'
                ).encode('utf-8'))
            file_field = str(multipart.get('fileField') or 'files[]')
            file_name = str(multipart.get('fileName') or 'upload.bin').replace('"', '_').replace('\r', '').replace('\n', '')
            mime_type = str(multipart.get('mimeType') or 'application/octet-stream').replace('\r', '').replace('\n', '')
            file_bytes = base64.b64decode(multipart.get('fileB64') or '')
            parts.append((
                f'--{boundary}\r\n'
                f'Content-Disposition: form-data; name="{file_field}"; filename="{file_name}"\r\n'
                f'Content-Type: {mime_type}\r\n\r\n'
            ).encode('utf-8') + file_bytes + b'\r\n')
            parts.append(f'--{boundary}--\r\n'.encode('utf-8'))
            data = b''.join(parts)
            h['Content-Type'] = f'multipart/form-data; boundary={boundary}'
        elif form is not None:
            data = '&'.join(f'{k}={urllib.parse.quote(str(v), safe="")}'
                            for k, v in form.items()).encode()
            h.setdefault('Content-Type', 'application/x-www-form-urlencoded')
        elif body is not None:
            data = body.encode() if isinstance(body, str) else body
            h.setdefault('Content-Type', 'application/json')
        if method == 'GET':
            status, url, hh, raw = self.follow(path, max_hops)
        else:
            status, hh, raw = self._raw(path, method, data, h)
            self._save()
            url = path
            loc = hh.get('Location') if hh else None
            if status in (301, 302, 303, 307) and loc and max_hops > 0:
                status, url, hh, raw = self.follow(self._abs(loc), max_hops)
        out = {'status': status, 'url': url}
        if binary:
            out['b64'] = base64.b64encode(raw).decode()
        else:
            out['body'] = self._decode(raw, hh)
        return out

    @staticmethod
    def _decode(raw, headers=None):
        charset = ''
        if headers is not None:
            charset = (headers.get('Content-Type') or '').lower()
        for enc in ('utf-8', 'gbk'):
            try:
                return raw.decode(enc)
            except UnicodeDecodeError:
                continue
        if 'gbk' in charset or 'gb2312' in charset:
            return raw.decode('gbk', 'replace')
        return raw.decode('utf-8', 'replace')

    # ---------- CAS 登录 ----------
    def captcha(self):
        """仅在独立的临时会话中取图，跟随学校返回的登录地址并保留 service 参数。"""
        status, url, _, raw = self.follow('/login?cas_login=true', 4)
        login = urllib.parse.urlsplit(url)
        if (status != 200 or login.path != WEBVPN_CAS + '/login' or
                (login.netloc and login.scheme + '://' + login.netloc != WEBVPN_UPSTREAM)):
            return {'error': '未能打开统一认证页面，请检查校园门户连接'}
        form = _LoginForm()
        form.feed(self._decode(raw))
        if not form.execution:
            return {'error': '统一认证页面缺少登录信息，请重新打开登录页'}
        self.execution = form.execution
        self.login_path = login.path + ('?' + login.query if login.query else '')
        status, _, raw = self._raw(WEBVPN_CAS + '/checkInitParams')
        try:
            config = json.loads(raw)
        except ValueError:
            config = None
        if status != 200 or not isinstance(config, dict):
            return {'error': '无法获取统一认证的验证方式，请稍后重试'}
        if config.get('dynamicVercode'):
            return {'error': '本次需要短信验证，请前往学校统一认证页面完成登录'}
        out = {'execution': self.execution}
        if config.get('vercode') is False:
            return dict(out, requiresCaptcha=False)
        status, headers, raw = self._raw(WEBVPN_CAS + '/vercode?time=' + str(int(time.time() * 1000)))
        if status != 200 or not raw or not headers.get('Content-Type', '').lower().startswith('image/'):
            return {'error': '未获取到验证码图片，请重新获取'}
        out['captcha'] = base64.b64encode(raw).decode()
        ocr = _captcha_ocr(raw)
        if ocr:
            out['ocr'] = ocr
        return out

    def login(self, username, password, capcha):
        form = {'username': username, 'password': password,
                'execution': self.execution, '_eventId': 'submit', 'capcha': capcha}
        status, hh, raw = self._raw(self.login_path, 'POST', self._form_encode(form),
                                    {'Content-Type': 'application/x-www-form-urlencoded',
                                     'Origin': WEBVPN_UPSTREAM, 'Referer': WEBVPN_UPSTREAM + self.login_path})
        loc = hh.get('Location') if hh else None
        if status not in (301, 302, 303) or not loc or 'ticket=' not in loc:
            if status == 429:
                return {'ok': False, 'error': '登录过于频繁，请稍后重试'}
            if status >= 500:
                return {'ok': False, 'error': '统一认证服务暂时不可用，请稍后重试'}
            if loc:
                return {'ok': False, 'error': '统一认证未返回登录凭据，请重新登录'}
            text = self._decode(raw, hh)
            if re.search(r'账号.{0,6}(被锁定|已冻结)|次数超限', text):
                return {'ok': False, 'error': '账号已锁定或登录次数超限，请暂停重试'}
            return {'ok': False, 'error': '统一认证未通过，请核对学号、统一认证密码和图片验证码'}
        self.follow(self._abs(loc), 8)
        status, url, _, data = self.follow('/user/info', 4)
        try:
            info = json.loads(data)
        except ValueError:
            info = None
        if (status == 200 and '/login' not in url.split('?')[0] and isinstance(info, dict)
                and info.get('success', bool(info.get('username'))) is True):
            return {'ok': True}
        return {'ok': False, 'error': '认证后未建立门户会话，请重新登录'}

    @staticmethod
    def _form_encode(form):
        return '&'.join(f'{k}={urllib.parse.quote(str(v), safe="")}'
                        for k, v in form.items()).encode()


_JAR_LOCK = threading.Lock()
_LOGIN_LOCK = threading.Lock()
_WEBVPN = WebVpnSession()
_pending_login = None


def _webvpn_auth(payload):
    """图形码、execution 和 Cookie 同生共用，只有认证成功才替换正常请求使用的会话。"""
    global _pending_login, _WEBVPN
    with _LOGIN_LOCK:
        if payload['action'] == 'captcha':
            _pending_login = None
            session = WebVpnSession(persistent=False)
            result = session.captcha()
            if 'error' not in result:
                # 不同会话常返回相同的 execution，不能仅靠它识别旧图。
                result['challenge'] = secrets.token_urlsafe(18)
                _pending_login = (result['challenge'], session)
            return result
        if not _pending_login or payload.get('challenge') != _pending_login[0]:
            return {'ok': False, 'error': '验证码已更新或失效，请重新获取'}
        _, session = _pending_login
        _pending_login = None
        result = session.login(payload['username'], payload['password'], payload.get('capcha', ''))
        if result.get('ok'):
            with _JAR_LOCK:
                # 已在途的旧请求结束时也不能再覆盖新账号。
                _WEBVPN.persistent = False
                session.persistent = True
                session._write_jar()
                _WEBVPN = session
        return result

def _webvpn_clear():
    """清空门户内存会话与落盘 cookie，防止清空本机数据或退出登录后残留旧登录态。"""
    global _pending_login, _WEBVPN
    with _LOGIN_LOCK:
        _pending_login = None
        with _JAR_LOCK:
            _WEBVPN.persistent = False
            try:
                if os.path.exists(WEBVPN_JAR):
                    os.remove(WEBVPN_JAR)
            except OSError:
                try:
                    with open(WEBVPN_JAR, 'w', encoding='utf-8') as f:
                        json.dump({'cookies': [], 'execution': None}, f)
                except OSError:
                    pass
            _WEBVPN = WebVpnSession(persistent=True)
    return {'ok': True}


# 安装版复用 Android 的离线模型，开发服务器仍可使用可选的 ddddocr。
# 加载或识别失败时不返回 ocr 字段，前端改用手动输入。
_OCR = {'eng': None, 'tried': False}
_OCR_LOCK = __import__('threading').Lock()


def _captcha_ocr(png_bytes):
    if not _OCR['tried']:
        with _OCR_LOCK:   # ThreadingHTTPServer 并发首调：防 tried 先置位而 eng 未就绪
            if not _OCR['tried']:
                try:
                    if os.path.isfile(os.path.join(ROOT, 'desktop_ocr.py')):
                        from desktop_ocr import DesktopOcr
                        _OCR['eng'] = DesktopOcr()
                    else:
                        import ddddocr
                        _OCR['eng'] = ddddocr.DdddOcr(show_ad=False)
                except Exception:
                    _OCR['eng'] = None
                finally:
                    _OCR['tried'] = True
    eng = _OCR['eng']
    if eng is None:
        return None
    try:
        return (eng.classification(png_bytes) or '').strip().lower()[:6]
    except Exception:
        return None


def _webvpn_handler(self):
    """POST /webvpn_proxy  {action:'req'|'captcha'|'login'|'clear', ...}"""
    if os.environ.get('HFUTBOX_OFFLINE'):
        # 测试模式：外发一律 503，客户端走"已有缓存+失败提示"分支，结果确定
        self._json(503, {'error': 'offline (HFUTBOX_OFFLINE)'})
        return
    length = int(self.headers.get('Content-Length') or 0)
    raw = self.rfile.read(length) if length else b''
    try:
        p = json.loads(raw.decode('utf-8')) if raw else {}
    except ValueError:
        self._json(400, {'error': 'bad json'})
        return
    action = p.get('action', 'req')
    try:
        if action == 'clear':
            out = _webvpn_clear()
        elif action in ('captcha', 'login'):
            out = _webvpn_auth(p)
        elif action == 'req':
            path = str(p.get('path') or '')
            if not path.startswith('/'):
                self._json(403, {'error': 'path must be webvpn-absolute'})
                return
            out = _WEBVPN.request(path,
                                  method=str(p.get('method') or 'GET').upper(),
                                  form=p.get('form'), body=p.get('body'),
                                  headers=p.get('headers') or {},
                                  binary=bool(p.get('binary')),
                                  max_hops=int(p.get('maxHops') or 10),
                                  multipart=p.get('multipart'))
        else:
            out = {'error': 'unknown action'}
    except (urllib.error.URLError, OSError):
        out = {'status': 0, 'error': '无法连接学校门户，请检查网络后重试'}
    except Exception as e:
        out = {'status': 0, 'error': str(e)}
    self._json(200, out)


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kw):
        super().__init__(*args, directory=ROOT, **kw)

    def send_head(self):
        # Only publish the UI and the HTML layout fixtures. The project root
        # also contains session state, development logs and Android build keys.
        target = os.path.realpath(self.translate_path(self.path))
        try:
            relative = os.path.relpath(target, os.path.realpath(ROOT)).replace(os.sep, '/')
        except ValueError:
            self.send_error(404)
            return None
        folder, name = os.path.split(relative)
        if (relative in ('.', 'index.html', 'favicon.png')
                or (folder == 'js' and name.endswith('.js'))
                or (folder == 'css' and (name == 'OFL.txt' or name.endswith(('.css', '.svg', '.woff2', '.webp'))))
                or (folder == 'tools' and name.endswith(('_test.html', '_shot.html')))):
            return super().send_head()
        self.send_error(404)
        return None

    def log_message(self, fmt, *args):
        sys.stderr.write('[%s] %s\n' % (self.log_date_time_string(), fmt % args))

    def _proxy(self):
        length = int(self.headers.get('Content-Length') or 0)
        body = self.rfile.read(length) if length else None
        try:
            payload = json.loads(body.decode('utf-8')) if body else {}
        except ValueError:
            self._json(400, {'error': 'bad json'})
            return
        path = str(payload.get('path', ''))
        if not path.startswith(ALLOWED_PREFIXES):
            self._json(403, {'error': 'path not allowed'})
            return
        method = str(payload.get('method', 'GET')).upper()
        data = payload.get('body')
        req_headers = dict(payload.get('headers') or {})
        req_headers.setdefault('User-Agent', 'Dalvik/2.1.0 (Linux; U; Android 13)')

        url = UPSTREAM + path
        req_data = None
        if data is not None:
            if isinstance(data, dict):
                # 表单编码
                req_data = '&'.join(
                    f'{k}={urllib.parse.quote(str(v), safe="")}' for k, v in data.items()
                ).encode()
                req_headers.setdefault('Content-Type', 'application/x-www-form-urlencoded')
            else:
                req_data = str(data).encode()
        req = urllib.request.Request(url, data=req_data, headers=req_headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=25) as resp:
                self._json(200, {'status': resp.status, 'body': self._decode(resp)})
        except urllib.error.HTTPError as e:
            self._json(200, {'status': e.code, 'body': self._decode(e)})
        except Exception as e:
            self._json(200, {'status': 0, 'error': str(e)})

    def _xl_proxy(self):
        """POST /xl_proxy {path, body, token, refresh, base} -> 笑联（JSON）
        base='mapi'（默认，/m 管理服务）或 'api'（/c 控制服务）。
        免登录端点与 accessToken/refreshToken 鉴权端点统一走此通道（协议见 js/huixin.js）"""
        if os.environ.get('HFUTBOX_OFFLINE'):
            self._json(503, {'error': 'offline (HFUTBOX_OFFLINE)'})
            return
        length = int(self.headers.get('Content-Length') or 0)
        raw = self.rfile.read(length) if length else None
        try:
            payload = json.loads(raw.decode('utf-8')) if raw else {}
        except ValueError:
            self._json(400, {'error': 'bad json'})
            return
        path = str(payload.get('path', ''))
        if not path.startswith(XL_ALLOWED_PREFIXES):
            self._json(403, {'error': 'path not allowed'})
            return
        base = str(payload.get('base') or 'mapi')
        if base not in ('mapi', 'api'):
            self._json(403, {'error': 'base not allowed'})
            return
        if base == 'api' and not (path.startswith('/c/') or path.startswith('/w/')):
            self._json(403, {'error': 'path not allowed for api base'})
            return
        upstream = XL_API_UPSTREAM if base == 'api' else XL_UPSTREAM
        body = payload.get('body')
        data = json.dumps(body).encode() if body is not None else None
        headers = {'Content-Type': 'application/json', 'Accept': 'application/json',
                   'User-Agent': 'Mozilla/5.0 (Linux; U; Android 13)'}
        token = payload.get('token')
        refresh = payload.get('refresh')
        if token:
            headers['accessToken'] = str(token)
        if refresh:
            headers['refreshToken'] = str(refresh)
        req = urllib.request.Request(
            upstream + path, data=data, method='POST', headers=headers)
        def xl_json(resp):
            out = {'status': resp.status, 'body': self._decode(resp)}
            h_at = resp.headers.get('accessToken')
            h_rt = resp.headers.get('refreshToken')
            if h_at:
                out['accessToken'] = h_at
            if h_rt:
                out['refreshToken'] = h_rt
            return out

        try:
            with urllib.request.urlopen(req, timeout=25,
                                        context=ssl.create_default_context()) as resp:
                self._json(200, xl_json(resp))
        except urllib.error.HTTPError as e:
            out = {'status': e.code, 'body': self._decode(e)}
            h_at = e.headers.get('accessToken') if e.headers else None
            h_rt = e.headers.get('refreshToken') if e.headers else None
            if h_at:
                out['accessToken'] = h_at
            if h_rt:
                out['refreshToken'] = h_rt
            self._json(200, out)
        except Exception as e:
            self._json(200, {'status': 0, 'error': str(e)})

    @staticmethod
    def _ykt_allowed(url_str, ai_proxy=False):
        try:
            u = urllib.parse.urlparse(url_str)
            scheme = (u.scheme or '').lower()
            host = (u.hostname or '').lower()
            if ai_proxy:
                return scheme in ('http', 'https') and (u.path or '').endswith('/chat/completions')
            if scheme != 'https' or not host:
                return False
            return (host == 'yuketang.cn' or host.endswith('.yuketang.cn')
                    or host in YKT_UPLOAD_HOSTS or host.endswith('.qiniup.com'))
        except Exception:
            return False

    def _ykt_proxy(self):
        """POST /ykt_proxy {url, method, headers, body, binary, multipart, timeout, aiProxy}"""
        if os.environ.get('HFUTBOX_OFFLINE'):
            self._json(503, {'error': 'offline (HFUTBOX_OFFLINE)'})
            return
        length = int(self.headers.get('Content-Length') or 0)
        raw = self.rfile.read(length) if length else b''
        try:
            p = json.loads(raw.decode('utf-8')) if raw else {}
        except ValueError:
            self._json(400, {'error': 'bad json'})
            return
        url = str(p.get('url') or '')
        ai_proxy = bool(p.get('aiProxy'))
        if not self._ykt_allowed(url, ai_proxy):
            self._json(403, {'error': 'host not allowed'})
            return
        method = str(p.get('method') or 'GET').upper()
        binary = bool(p.get('binary'))
        timeout = min(60, max(3, int(p.get('timeout') or 20000) // 1000))
        headers = {}
        for k, v in (p.get('headers') or {}).items():
            if k.lower() != 'content-length':
                headers[k] = str(v)
        if not any(k.lower() == 'user-agent' for k in headers):
            headers['User-Agent'] = (
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) '
                'AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36')
        data = None
        mp = p.get('multipart')
        if isinstance(mp, dict):
            boundary = '----HXBoundary' + secrets.token_hex(8)
            headers['Content-Type'] = f'multipart/form-data; boundary={boundary}'
            parts = []
            for fk, fv in (mp.get('fields') or {}).items():
                parts.append(
                    f'--{boundary}\r\nContent-Disposition: form-data; name="{fk}"\r\n\r\n{fv}\r\n'
                    .encode('utf-8'))
            file_field = str(mp.get('fileField') or 'file')
            file_name = str(mp.get('fileName') or 'upload.jpg')
            mime = str(mp.get('mime') or 'image/jpeg')
            file_bytes = base64.b64decode(mp.get('fileB64') or '')
            parts.append(
                f'--{boundary}\r\nContent-Disposition: form-data; name="{file_field}"; '
                f'filename="{file_name}"\r\nContent-Type: {mime}\r\n\r\n'.encode('utf-8'))
            parts.append(file_bytes)
            parts.append(f'\r\n--{boundary}--\r\n'.encode('utf-8'))
            data = b''.join(parts)
        elif p.get('body') is not None and method != 'GET':
            b = p.get('body')
            if isinstance(b, (dict, list)):
                data = json.dumps(b, ensure_ascii=False).encode('utf-8')
                if not any(k.lower() == 'content-type' for k in headers):
                    headers['Content-Type'] = 'application/json; charset=utf-8'
            else:
                data = str(b).encode('utf-8')
        req = urllib.request.Request(url, data=data, headers=headers, method=method)
        ctx = ssl.create_default_context()

        def pack_resp(status, resp_headers, raw_bytes):
            sc = resp_headers.get_all('Set-Cookie') if hasattr(resp_headers, 'get_all') else []
            hdrs = {
                'set-auth': resp_headers.get('set-auth') or resp_headers.get('Set-Auth') or '',
                'content-type': resp_headers.get('Content-Type') or '',
                'set-cookie': sc or [],
            }
            out = {'status': status, 'headers': hdrs}
            if binary:
                out['b64'] = base64.b64encode(raw_bytes).decode('ascii')
            else:
                out['body'] = raw_bytes.decode('utf-8', 'replace')
            return out

        try:
            with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
                self._json(200, pack_resp(resp.status, resp.headers, resp.read()))
        except urllib.error.HTTPError as e:
            self._json(200, pack_resp(e.code, e.headers, e.read()))
        except Exception as e:
            self._json(200, {'status': 0, 'error': str(e), 'headers': {'set-cookie': []}})

    def _ykt_ws_ticket(self):
        """POST /ykt_ws_ticket {server, cookie} -> {ticket}（一次性 60s 有效，避免 cookie 落 URL）"""
        length = int(self.headers.get('Content-Length') or 0)
        raw = self.rfile.read(length) if length else b''
        try:
            p = json.loads(raw.decode('utf-8')) if raw else {}
        except ValueError:
            self._json(400, {'error': 'bad json'})
            return
        srv = str(p.get('server') or 'yuketang').lower()
        host = YKT_SERVERS.get(srv) or YKT_SERVERS['yuketang']
        cookie = str(p.get('cookie') or '')
        tk = secrets.token_urlsafe(18)
        now = time.time()
        with _YKT_WS_LOCK:
            for k in [k for k, v in _YKT_WS_TICKETS.items() if now - v[2] > 60]:
                del _YKT_WS_TICKETS[k]
            _YKT_WS_TICKETS[tk] = (host, cookie, now)
        self._json(200, {'ticket': tk})

    def _ykt_ws_relay(self):
        """GET /ykt_ws?ticket=...  RFC 6455 双向透传到 wss://{host}/wsapp/"""
        qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
        tk = (qs.get('ticket') or [''])[0]
        with _YKT_WS_LOCK:
            entry = _YKT_WS_TICKETS.pop(tk, None)
        ws_key = self.headers.get('Sec-WebSocket-Key')
        if not entry or not ws_key:
            self.send_error(400)
            return
        host, cookie, _ = entry
        try:
            raw_up = socket.create_connection((host, 443), timeout=15)
            up = ssl.create_default_context().wrap_socket(raw_up, server_hostname=host)
            up_key = base64.b64encode(secrets.token_bytes(16)).decode('ascii')
            req_lines = [
                'GET /wsapp/ HTTP/1.1',
                f'Host: {host}',
                'Upgrade: websocket',
                'Connection: Upgrade',
                f'Sec-WebSocket-Key: {up_key}',
                'Sec-WebSocket-Version: 13',
                f'Origin: https://{host}',
                f'Referer: https://{host}/lesson/fullscreen/v3/',
                'User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0.0.0 Safari/537.36',
            ]
            if cookie:
                req_lines.append(f'Cookie: {cookie}')
            up.sendall(('\r\n'.join(req_lines) + '\r\n\r\n').encode('utf-8'))
            buf = b''
            while b'\r\n\r\n' not in buf and len(buf) < 16384:
                chunk = up.recv(4096)
                if not chunk:
                    break
                buf += chunk
            head, rest = (buf.split(b'\r\n\r\n', 1) + [b''])[:2]
            if b' 101 ' not in head.split(b'\r\n', 1)[0]:
                up.close()
                self.send_error(502)
                return
            accept = base64.b64encode(hashlib.sha1(
                (ws_key.strip() + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').encode('ascii')
            ).digest()).decode('ascii')
            cli = self.connection
            cli.sendall((
                'HTTP/1.1 101 Switching Protocols\r\n'
                'Upgrade: websocket\r\n'
                'Connection: Upgrade\r\n'
                f'Sec-WebSocket-Accept: {accept}\r\n\r\n'
            ).encode('ascii'))
            up.settimeout(None)
            cli.settimeout(None)
            if rest:
                cli.sendall(rest)

            def pipe(src, dst):
                try:
                    while True:
                        d = src.recv(16384)
                        if not d:
                            break
                        dst.sendall(d)
                except Exception:
                    pass
                finally:
                    for s in (src, dst):
                        try:
                            s.shutdown(socket.SHUT_RDWR)
                        except Exception:
                            pass

            t = threading.Thread(target=pipe, args=(up, cli), daemon=True)
            t.start()
            pipe(cli, up)
            t.join(timeout=2)
            try:
                up.close()
            except Exception:
                pass
            self.close_connection = True
        except Exception:
            self.send_error(502)

    @staticmethod
    def _decode(resp):
        raw = resp.read()
        charset = (resp.headers.get('Content-Type') or '').lower()
        for enc in ('utf-8', 'gbk'):
            try:
                return raw.decode(enc)
            except UnicodeDecodeError:
                continue
        if 'gbk' in charset or 'gb2312' in charset:
            try:
                return raw.decode('gbk', 'replace')
            except Exception:
                pass
        return raw.decode('utf-8', 'replace')

    def _json(self, code, obj):
        raw = json.dumps(obj, ensure_ascii=False).encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    @staticmethod
    def _cx_allowed(url_str):
        try:
            u = urllib.parse.urlparse(url_str)
            scheme = (u.scheme or '').lower()
            host = (u.hostname or '').lower()
            if scheme != 'https' or not host:
                return False
            return (host == 'chaoxing.com' or host.endswith('.chaoxing.com')
                    or host == 'xuexitong.com' or host.endswith('.xuexitong.com')
                    or host == 'cldisk.com' or host.endswith('.cldisk.com'))
        except Exception:
            return False

    @staticmethod
    def _merge_cookie_header(cookie_str, set_cookies):
        jar = {}
        for seg in str(cookie_str or '').split(';'):
            s = seg.strip()
            if '=' in s:
                k, v = s.split('=', 1)
                if k.strip():
                    jar[k.strip()] = v.strip()
        skip = {'path', 'domain', 'expires', 'max-age', 'samesite', 'secure', 'httponly'}
        core = {'uid', '_uid', 'vc3', 'uf', '_d', 'fid', 'xxtenc', 'cx_p_token', 'p_auth_token', 'dsstash_log'}
        for line in (set_cookies or []):
            parts = [p.strip() for p in str(line or '').split(';') if p.strip()]
            if not parts or '=' not in parts[0]:
                continue
            k, v = parts[0].split('=', 1)
            k = k.strip()
            v = v.strip()
            lk = k.lower()
            if not k or lk in skip:
                continue
            expired = False
            for attr in parts[1:]:
                if '=' not in attr:
                    continue
                ak, av = attr.split('=', 1)
                ak = ak.strip().lower()
                av = av.strip()
                if ak == 'max-age':
                    try:
                        if int(av) <= 0:
                            expired = True
                    except ValueError:
                        pass
                elif ak == 'expires' and ('1970' in av or '1969' in av):
                    expired = True
            empty_val = not v.strip('"\'') or v.strip('"\'').lower() in ('deleted', 'null', 'undefined')
            if expired or empty_val:
                if lk not in core:
                    jar.pop(k, None)
                continue
            if lk == 'fid' and v in ('-1', '0') and jar.get(k) not in (None, '', '-1', '0'):
                continue
            jar[k] = v
        return '; '.join(f'{k}={v}' for k, v in jar.items())

    def _cx_open(self, url, method='GET', headers=None, data=None, timeout=25, follow=True, max_hops=8):
        """受控转发超星请求：逐跳校验白名单并累积 Set-Cookie"""
        opener = urllib.request.build_opener(
            _NoRedirect,
            urllib.request.HTTPSHandler(context=ssl.create_default_context())
        )
        cur_url = url
        cur_method = method
        cur_data = data
        req_headers = dict(headers or {})
        all_cookies = []
        cookie_key = next((k for k in req_headers if k.lower() == 'cookie'), 'Cookie')
        cur_cookie = req_headers.get(cookie_key, '')
        hops = max(0, min(12, int(max_hops))) if follow else 0
        status, resp_headers, raw_bytes = 0, {}, b''
        for step in range(hops + 1):
            if not self._cx_allowed(cur_url):
                return 403, cur_url, {'set-cookie': all_cookies}, b'', 'host not allowed'
            h = {k: v for k, v in req_headers.items() if k.lower() not in ('content-length', 'host')}
            if cur_cookie:
                h[cookie_key] = cur_cookie
            if not any(k.lower() == 'user-agent' for k in h):
                h['User-Agent'] = (
                    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) '
                    'AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36')
            host = (urllib.parse.urlparse(cur_url).hostname or '').lower()
            if host.endswith('.cldisk.com') or host == 'cldisk.com':
                h['Referer'] = 'https://pan-yz.chaoxing.com/'
            req = urllib.request.Request(cur_url, data=cur_data, headers=h, method=cur_method)
            try:
                with opener.open(req, timeout=timeout) as resp:
                    status = resp.status
                    resp_headers = resp.headers
                    raw_bytes = resp.read()
            except urllib.error.HTTPError as e:
                status = e.code
                resp_headers = e.headers or {}
                raw_bytes = e.read()
            sc = resp_headers.get_all('Set-Cookie') if hasattr(resp_headers, 'get_all') else []
            if sc:
                all_cookies.extend(sc)
                cur_cookie = self._merge_cookie_header(cur_cookie, sc)
            loc = resp_headers.get('Location') if hasattr(resp_headers, 'get') else None
            if follow and step < hops and status in (301, 302, 303, 307, 308) and loc:
                next_url = urllib.parse.urljoin(cur_url, loc)
                if next_url.startswith('http://'):
                    next_url = 'https://' + next_url[7:]
                cur_url = next_url
                if status in (301, 302, 303):
                    cur_method = 'GET'
                    cur_data = None
                    for ck in list(req_headers.keys()):
                        if ck.lower() == 'content-type':
                            del req_headers[ck]
                continue
            break
        hdrs = {
            'content-type': resp_headers.get('Content-Type') if hasattr(resp_headers, 'get') else '',
            'content-disposition': resp_headers.get('Content-Disposition') if hasattr(resp_headers, 'get') else '',
            'location': resp_headers.get('Location') if hasattr(resp_headers, 'get') else '',
            'set-cookie': all_cookies,
        }
        return status, cur_url, hdrs, raw_bytes, None

    def _cx_proxy(self):
        """POST /cx_proxy {url, method, headers, body, form, binary, followRedirects, maxHops, timeout}"""
        if os.environ.get('HFUTBOX_OFFLINE'):
            self._json(503, {'error': 'offline (HFUTBOX_OFFLINE)'})
            return
        length = int(self.headers.get('Content-Length') or 0)
        raw = self.rfile.read(length) if length else b''
        try:
            p = json.loads(raw.decode('utf-8')) if raw else {}
        except ValueError:
            self._json(400, {'error': 'bad json'})
            return
        url = str(p.get('url') or '')
        if not self._cx_allowed(url):
            self._json(403, {'error': 'host not allowed'})
            return
        method = str(p.get('method') or 'GET').upper()
        binary = bool(p.get('binary'))
        follow = p.get('followRedirects', True) is not False
        max_hops = int(p.get('maxHops') or 8)
        timeout = min(60, max(3, int(p.get('timeout') or 25000) // 1000))
        headers = {str(k): str(v) for k, v in (p.get('headers') or {}).items() if str(k).lower() != 'content-length'}
        data = None
        if p.get('form') is not None and method != 'GET':
            data = urllib.parse.urlencode(p['form']).encode('utf-8')
            if not any(k.lower() == 'content-type' for k in headers):
                headers['Content-Type'] = 'application/x-www-form-urlencoded; charset=UTF-8'
        elif p.get('body') is not None and method != 'GET':
            b = p.get('body')
            if isinstance(b, (dict, list)):
                data = json.dumps(b, ensure_ascii=False).encode('utf-8')
                if not any(k.lower() == 'content-type' for k in headers):
                    headers['Content-Type'] = 'application/json; charset=utf-8'
            else:
                data = str(b).encode('utf-8')
        try:
            status, final_url, hdrs, raw_bytes, err = self._cx_open(
                url, method=method, headers=headers, data=data,
                timeout=timeout, follow=follow, max_hops=max_hops
            )
            if err:
                self._json(403, {'error': err})
                return
            out = {'status': status, 'url': final_url, 'headers': hdrs}
            if binary:
                out['b64'] = base64.b64encode(raw_bytes).decode('ascii')
            else:
                out['body'] = WebVpnSession._decode(raw_bytes, {'Content-Type': hdrs.get('content-type') or ''})
            self._json(200, out)
        except Exception as e:
            self._json(200, {'status': 0, 'error': str(e), 'headers': {'set-cookie': []}})

    def _cx_download_ticket(self):
        """POST /cx_download_ticket {url, cookie, referer, fileName} -> {ticket}（60s 单次流式下载票据）"""
        if os.environ.get('HFUTBOX_OFFLINE'):
            self._json(503, {'error': 'offline (HFUTBOX_OFFLINE)'})
            return
        length = int(self.headers.get('Content-Length') or 0)
        raw = self.rfile.read(length) if length else b''
        try:
            p = json.loads(raw.decode('utf-8')) if raw else {}
        except ValueError:
            self._json(400, {'error': 'bad json'})
            return
        url = str(p.get('url') or '')
        if not self._cx_allowed(url):
            self._json(403, {'error': 'host not allowed'})
            return
        tk = secrets.token_urlsafe(18)
        now = time.time()
        with _CX_DL_LOCK:
            for k in [k for k, v in _CX_DL_TICKETS.items() if now - v[4] > 60]:
                del _CX_DL_TICKETS[k]
            _CX_DL_TICKETS[tk] = (
                url,
                str(p.get('cookie') or ''),
                str(p.get('referer') or 'https://mooc2-ans.chaoxing.com/'),
                str(p.get('fileName') or 'download.bin'),
                now,
            )
        self._json(200, {'ticket': tk})

    def _cx_download(self):
        """GET /cx_download?ticket=...  64KB 流式透传超星课件（规避大文件 Base64 爆内存）"""
        qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
        tk = (qs.get('ticket') or [''])[0]
        with _CX_DL_LOCK:
            entry = _CX_DL_TICKETS.pop(tk, None)
        if not entry:
            self.send_error(404)
            return
        url, cookie, referer, file_name, _ = entry
        opener = urllib.request.build_opener(
            _NoRedirect,
            urllib.request.HTTPSHandler(context=ssl.create_default_context())
        )
        cur_url = url
        cur_cookie = cookie
        cur_ref = referer
        resp = None
        try:
            for _ in range(8):
                if not self._cx_allowed(cur_url):
                    self.send_error(403)
                    return
                host = (urllib.parse.urlparse(cur_url).hostname or '').lower()
                if host.endswith('.cldisk.com') or host == 'cldisk.com':
                    cur_ref = 'https://pan-yz.chaoxing.com/'
                headers = {
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
                    'Referer': cur_ref,
                }
                if cur_cookie:
                    headers['Cookie'] = cur_cookie
                req = urllib.request.Request(cur_url, headers=headers, method='GET')
                try:
                    resp = opener.open(req, timeout=45)
                except urllib.error.HTTPError as e:
                    if e.code in (301, 302, 303, 307, 308) and e.headers and e.headers.get('Location'):
                        sc = e.headers.get_all('Set-Cookie') if hasattr(e.headers, 'get_all') else []
                        if sc:
                            cur_cookie = self._merge_cookie_header(cur_cookie, sc)
                        nxt = urllib.parse.urljoin(cur_url, e.headers.get('Location'))
                        if nxt.startswith('http://'):
                            nxt = 'https://' + nxt[7:]
                        cur_url = nxt
                        continue
                    self.send_error(e.code)
                    return
                break
            if resp is None:
                self.send_error(502)
                return
            try:
                safe_name = re.sub(r'[\\/:*?"<>|\r\n\t]+', '_', file_name).strip()[:120] or 'download.bin'
                ct = resp.headers.get('Content-Type') or 'application/octet-stream'
                cl = resp.headers.get('Content-Length')
                self.send_response(200)
                self.send_header('Content-Type', ct)
                if cl and cl.isdigit():
                    self.send_header('Content-Length', cl)
                self.send_header(
                    'Content-Disposition',
                    f"attachment; filename=\"download\"; filename*=UTF-8''{urllib.parse.quote(safe_name)}"
                )
                self.end_headers()
                while True:
                    chunk = resp.read(65536)
                    if not chunk:
                        break
                    self.wfile.write(chunk)
            finally:
                resp.close()
        except Exception:
            try:
                self.send_error(502)
            except Exception:
                pass

    def do_GET(self):
        if self.path.startswith('/ykt_ws'):
            self._ykt_ws_relay()
            return
        if self.path.startswith('/cx_download'):
            self._cx_download()
            return
        super().do_GET()

    def do_POST(self):
        if self.path == '/hx_proxy':
            self._proxy()
        elif self.path == '/webvpn_proxy':
            _webvpn_handler(self)
        elif self.path == '/xl_proxy':
            self._xl_proxy()
        elif self.path == '/ykt_proxy':
            self._ykt_proxy()
        elif self.path == '/ykt_ws_ticket':
            self._ykt_ws_ticket()
        elif self.path == '/cx_proxy':
            self._cx_proxy()
        elif self.path == '/cx_download_ticket':
            self._cx_download_ticket()
        else:
            self.send_error(404)

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()


import urllib.parse  # noqa: E402  (_proxy/_webvpn 使用)

if __name__ == '__main__':
    print(f'工大盒子开发服务器  http://127.0.0.1:{PORT}')
    print(f'接口转发目标        {UPSTREAM}')
    print(f'webvpn 转发目标     {WEBVPN_UPSTREAM}  (jar: {WEBVPN_JAR})')
    srv = http.server.ThreadingHTTPServer(('0.0.0.0', PORT), Handler)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
