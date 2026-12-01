#!/usr/bin/env python3
"""Generate a deterministic two-episode VOD and serve two TVBox catalogues."""
import argparse
import json
import os
import re
import shutil
import subprocess
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

ORIGIN = 'http://fixture:9090'


def generate(root):
    root.mkdir(exist_ok=True, parents=True)
    for ep, color, tone in [(1, 'navy', 440), (2, 'teal', 660)]:
        out = root / f'ep{ep}'
        out.mkdir(exist_ok=True)
        subprocess.run(['ffmpeg', '-nostdin', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i',
                        f'color=c={color}:s=320x180:r=12', '-f', 'lavfi', '-i', f'sine=f={tone}:r=44100',
                        '-t', '32', '-c:v', 'libx264', '-threads', '1', '-preset', 'ultrafast', '-pix_fmt',
                        'yuv420p', '-g', '24', '-sc_threshold', '0', '-c:a', 'aac', '-b:a', '48k',
                        '-hls_time', '2', '-hls_playlist_type', 'vod', '-hls_segment_filename',
                        str(out / 'seg%02d.ts'), str(out / 'index.m3u8')], check=True)


def serve(root):
    class Handler(BaseHTTPRequestHandler):
        def send_json(self, data):
            body = json.dumps(data, ensure_ascii=False).encode()
            self.send_response(200)
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            parsed = urlsplit(self.path)
            match = re.fullmatch(r'/(A|B)/(config\.json|api)', parsed.path)
            if match:
                tag, mode = match.groups()
                if mode == 'config.json':
                    return self.send_json({'sites': [{'key': 'qa-site', 'name': f'QA站{tag}', 'type': 1,
                        'api': f'{ORIGIN}/{tag}/api', 'searchable': 1, 'quickSearch': 1, 'filterable': 0}]})
                title = f'QA星河-{tag}'
                # Both catalogues deliberately share the site key and movie id.
                # The title identifies which source actually answered the request.
                query = parse_qs(parsed.query)
                found = not query.get('wd') or query['wd'][0].casefold() in title.casefold()
                media_origin = ORIGIN if tag == 'A' else os.environ['MEDIA_BASE']
                video = {'vod_id': 'qa-series', 'vod_name': title, 'vod_pic': '', 'vod_remarks': '全2集',
                         'type_name': '剧集', 'vod_content': f'本地验收片库 {tag}', 'vod_play_from': 'QA线路',
                         'vod_play_url': '#'.join(f'第{i}集${media_origin}/ep{i}/index.m3u8' for i in (1, 2))}
                return self.send_json({'class': [{'type_id': '1', 'type_name': '剧集'}], 'page': 1,
                                       'pagecount': 1, 'list': [video] if found else []})
            if re.fullmatch(r'/ep[12]/(index\.m3u8|seg\d\d\.ts)', parsed.path):
                media = root / parsed.path[1:]
                if media.is_file():
                    self.send_response(200)
                    self.send_header('Content-Type', 'application/vnd.apple.mpegurl' if media.suffix == '.m3u8' else 'video/mp2t')
                    self.send_header('Content-Length', str(media.stat().st_size))
                    self.end_headers()
                    with media.open('rb') as stream:
                        shutil.copyfileobj(stream, self.wfile)
                    return
            self.send_error(404)

    ThreadingHTTPServer(('0.0.0.0', 9090), Handler).serve_forever()


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('action', choices=['generate', 'serve'])
    parser.add_argument('directory', type=Path)
    args = parser.parse_args()
    (generate if args.action == 'generate' else serve)(args.directory)
