"""Private loopback transport for the WebView2 host, never a static file server."""
import http.server
import os
import secrets
import sys
import threading
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
os.environ["HFUTBOX_PROFILE"] = os.getcwd()
import server

key = sys.stdin.readline().strip()
if not key:
    raise SystemExit(1)


class Backend(server.Handler):
    def do_HEAD(self):
        self.send_error(405)

    def do_GET(self):
        # Single-use, 60s tickets are issued by the authenticated POST below.
        if self.path.startswith('/ykt_ws?') and self.headers.get('Origin') == 'https://hfutbox.local':
            self._ykt_ws_relay()
        elif self.path.startswith('/cx_download?') and secrets.compare_digest(self.headers.get('X-Box', ''), key):
            self._cx_download()
        else:
            self.send_error(403)

    def do_POST(self):
        if not secrets.compare_digest(self.headers.get('X-Box', ''), key):
            return self.send_error(403)
        if os.getenv('HFUTBOX_OFFLINE'):
            length = int(self.headers.get('Content-Length') or 0)
            if length > 0:
                self.rfile.read(min(length, 65536))
            return self._json(503, {'error': 'offline'})
        super().do_POST()

    def log_message(self, *args):
        pass


with http.server.ThreadingHTTPServer(('127.0.0.1', 0), Backend) as srv:
    print(srv.server_port, flush=True)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    sys.stdin.read(1)  # The write handle also closes if the host crashes.
    srv.shutdown()
