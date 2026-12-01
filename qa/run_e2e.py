#!/usr/bin/env python3
"""Run the isolated v1.1 acceptance suite against an already built local image."""
import argparse
import json
import os
from pathlib import Path
import secrets
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time
from urllib.error import URLError

sys.dont_write_bytecode = True
from acceptance import Client, check, seed, verify_restored
from fixture import generate
from tls_front import make_server

QA = Path(__file__).resolve().parent
IMAGE = 'tvplayhub:v1.1'


def docker(*args, required=True):
    result = subprocess.run(['docker', *map(str, args)], text=True, capture_output=True)
    if result.returncode and required:
        raise RuntimeError(f'docker {args[0]}: {result.stderr.strip()}')
    return result.stdout.strip()


def run(root, browser, cert_path, key_path, browser_http=False):
    prefix = 'playhub-e2e-' + secrets.token_hex(6)
    label = 'tvplayhub.qa.run=' + prefix
    password = secrets.token_urlsafe(16)
    media = root/'media'
    generate(media)
    cert, key = cert_path or root/'loopback.crt', key_path or root/'loopback.key'
    if not cert_path:
        subprocess.run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
                        '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1',
                        '-keyout', str(key), '-out', str(cert)], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    with socket.socket() as port_socket:
        port_socket.bind(('127.0.0.1', 0))
        backend_port = port_socket.getsockname()[1]
    assert backend_port != 18090
    proxy = make_server(media, backend_port, cert, key)
    origin = 'https://localhost:' + str(proxy.server_port)
    worker = threading.Thread(target=proxy.serve_forever, daemon=True)
    worker.start()
    browser_origin = origin
    http_front = None
    if browser_http:
        http_front = make_server(media, backend_port, None, None)
        threading.Thread(target=http_front.serve_forever, daemon=True).start()
        browser_origin = f'http://localhost:{http_front.server_port}'
    created_containers, volumes = [], []
    network = None
    app = None

    def start(volume):
        cid = docker('run', '-d', '--pull=never', '--label', label, '--network', prefix,
                     '-p', f'127.0.0.1:{backend_port}:18080', '-e', 'PLAYHUB_DATA_DIR=/opt/playhub/data',
                     '-e', 'FORWARD_HEADERS_STRATEGY=framework',
                     '-v', f'{volume}:/opt/playhub/data', IMAGE)
        created_containers.append(cid)
        client = Client(origin, cert)
        for _ in range(120):
            try:
                data = client.request('/api/auth/status')
                if 'initialized' in data:
                    return cid
            except (URLError, AssertionError, ConnectionError):
                pass
            time.sleep(0.5)
        raise RuntimeError('Application readiness timed out at /api/auth/status')

    def stop(cid):
        docker('stop', '-t', '15', cid)
        docker('rm', cid)
        created_containers.remove(cid)

    try:
        print('QA run', prefix, 'image', docker('image', 'inspect', '-f', '{{.Id}}', IMAGE), flush=True)
        network = docker('network', 'create', '--label', label, prefix)
        for suffix in ('original', 'migrated'):
            volumes.append(docker('volume', 'create', '--label', label, prefix+'-'+suffix))
        fixture = docker('run', '-d', '--pull=never', '--label', label, '--network', prefix, '--network-alias', 'fixture',
                         '-e', 'MEDIA_BASE='+browser_origin+'/fixture-media', '-v', f'{QA}/fixture.py:/fixture.py:ro',
                         '-v', f'{media}:/media:ro', '--entrypoint', 'python3', IMAGE, '/fixture.py', 'serve', '/media')
        created_containers.append(fixture)
        app = start(volumes[0])
        active = seed(origin, cert, password)
        stop(app)
        app = start(volumes[0])
        verify_restored(origin, cert, password, active, 'same-volume rebuild')
        stop(app)
        # Both mounts are fresh, run-owned Docker volumes. Copy only after graceful stop.
        docker('run', '--rm', '--pull=never', '--network', 'none', '--label', label, '--user', '0:0',
               '-v', f'{volumes[0]}:/original:ro', '-v', f'{volumes[1]}:/migrated',
               '--entrypoint', 'cp', IMAGE, '-a', '/original/.', '/migrated/')
        app = start(volumes[1])
        verify_restored(origin, cert, password, active, 'new-volume cold migration')
        if browser:
            manifest = root/'browser.json'
            manifest.write_text(json.dumps({'origin': browser_origin, 'username': 'qa-alice', 'password': password,
                                            'expectedTitle': 'QA星河-B'}, ensure_ascii=False))
            manifest.chmod(0o600)
            proof = root/'browser-proof.json'
            print(f'BROWSER READY  manifest={manifest}  proof={proof}', flush=True)
            deadline = time.monotonic()+900
            while not proof.exists() and time.monotonic() < deadline:
                time.sleep(0.5)
            if not proof.exists():
                raise TimeoutError('Browser did not complete within 15 minutes')
            evidence = json.loads(proof.read_text())
            check(evidence['episode'] == '第2集' and evidence['before'] > 0 and evidence['after'] >= 17 and
                  evidence['frames'] > 0 and evidence['mediaRequests'] > 0, 'real browser selected, decoded and sought episode 2')
            alice = Client(origin, cert)
            alice.login('qa-alice', password)
            h = alice.request('/api/me/history')['watchHistory']
            check(any(w.get('episodeName') == '第2集' and w.get('currentTime', 0) >= 17 and w.get('title') == 'QA星河-B'
                      for w in h), 'seek position reached a fresh login on another client')
            print('BROWSER EVIDENCE', json.dumps(evidence, ensure_ascii=False), flush=True)
    finally:
        for cid in reversed(created_containers):
            docker('rm', '-f', cid, required=False)
        if network:
            docker('network', 'rm', network, required=False)
        for volume in volumes:
            docker('volume', 'rm', volume, required=False)
        if http_front:
            http_front.shutdown()
            http_front.server_close()
        proxy.shutdown()
        proxy.server_close()
        worker.join(timeout=5)
        still_present = [docker(*cmd) for cmd in [('ps','-aq'),('volume','ls','-q'),('network','ls','-q')]
                         for cmd in [(*cmd,'--filter','label='+label)]]
        check(not any(still_present), 'run-owned Docker containers, volumes and network removed')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--browser', action='store_true', help='wait for the browser evidence after migration')
    parser.add_argument('--browser-http', action='store_true', help='test the real browser over isolated loopback HTTP; API tests still use TLS')
    parser.add_argument('--tls-cert', type=Path, help='optional trusted loopback TLS certificate')
    parser.add_argument('--tls-key', type=Path)
    args = parser.parse_args()
    if bool(args.tls_cert) != bool(args.tls_key):
        parser.error('supply both certificate and key')
    docker('image', 'inspect', '-f', '{{.Id}}', IMAGE)  # no pulls/builds; fail before creating resources
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))
    with tempfile.TemporaryDirectory(prefix='tvplayhub-e2e-') as work:
        run(Path(work), args.browser or args.browser_http, args.tls_cert, args.tls_key, args.browser_http)
