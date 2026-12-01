"""Loopback-only HTTPS front door for the local application and static QA media."""
import http.client
import re
import shutil
import ssl
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

HOP = {'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade'}


def make_server(root, upstream_port, cert, key):
    class Handler(BaseHTTPRequestHandler):
        def send_media(self, parsed):
            if not re.fullmatch(r'/fixture-media/ep[12]/(index\.m3u8|seg\d\d\.ts)', parsed.path):
                return self.send_error(404)
            media = root / parsed.path.removeprefix('/fixture-media/')
            if not media.is_file():
                return self.send_error(404)
            self.send_response(200)
            self.send_header('Content-Type', 'application/vnd.apple.mpegurl' if media.suffix == '.m3u8' else 'video/mp2t')
            self.send_header('Content-Length', str(media.stat().st_size))
            self.end_headers()
            if self.command != 'HEAD':
                with media.open('rb') as stream:
                    shutil.copyfileobj(stream, self.wfile)

        def forward(self):
            parsed = urlsplit(self.path)
            if parsed.path.startswith('/fixture-media/'):
                return self.send_media(parsed)
            peer = http.client.HTTPConnection('127.0.0.1', upstream_port, timeout=90)
            headers = {k: v for k, v in self.headers.items() if k.lower() not in HOP and not k.lower().startswith('x-forwarded-')}
            headers.update({'X-Forwarded-Proto': 'https' if cert else 'http', 'X-Forwarded-Port': str(self.server.server_port),
                            'X-Forwarded-Host': self.headers['Host'], 'X-Forwarded-For': '127.0.0.1'})
            try:
                size = int(self.headers.get('Content-Length', '0'))
                peer.request(self.command, self.path, self.rfile.read(size) if size else None, headers)
                result = peer.getresponse()
                self.send_response(result.status)
                for k, v in result.getheaders():
                    if k.lower() not in HOP:
                        self.send_header(k, v)
                self.end_headers()
                if self.command != 'HEAD':
                    shutil.copyfileobj(result, self.wfile)
            except (ConnectionRefusedError, ConnectionResetError, http.client.RemoteDisconnected):
                self.send_error(502)
            finally:
                peer.close()

        def log_message(self, fmt, *args):
            # Never log cookies, passwords or search query string.
            if self.path.startswith('/fixture-media/'):
                print('MEDIA', self.command, urlsplit(self.path).path, flush=True)

        do_GET = do_HEAD = do_POST = do_PATCH = do_PUT = do_DELETE = forward

    server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    if cert:
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.load_cert_chain(cert, key)
        server.socket = context.wrap_socket(server.socket, server_side=True)
    return server
