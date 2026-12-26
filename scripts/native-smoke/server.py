# Fixture server on 127.0.0.1: serves files (query strings ignored), delays /slow/... by 5 s, and logs
# every request with its User-Agent and Referer so direct (non-Kinora) requests would show up.
import http.server, sys, time, os, re
root, port, log = sys.argv[1], int(sys.argv[2]), sys.argv[3]
class H(http.server.SimpleHTTPRequestHandler):
    def __init__(s, *a, **k): super().__init__(*a, directory=root, **k)
    def do_GET(s):
        with open(log, 'a') as f: f.write(f"{time.time():.2f} GET {s.path} ua={s.headers.get('User-Agent')} referer={s.headers.get('Referer')} origin={s.headers.get('Origin')}\n")
        path = s.path.split('?')[0]
        # Only authored fixed playback paths are eligible for a sanitized
        # response receipt; this is the emitted HTTP status, not proof of a
        # completed body or native decoder success. Preserve slow prefix.
        s.playback_receipt_path = path if re.fullmatch(r'/(?:master\.m3u8|progressive\.mp4|drm\.m3u8|(?:slow/)?hls/(?:index\.m3u8|seg[0-9]{2}\.ts)|aes/(?:index\.m3u8|seg[0-9]{2}\.ts|key\.bin)|missing/(?:index\.m3u8|seg[0-9]{2}\.ts))', path) else None
        # Isolated #090 authored WAV fixture: precise validated Range, optional
        # pacing, and an explicit provider-refusal/offline switch. The ordinary
        # fixture server remains unchanged for every other path.
        if path in ('/download-090-resume.wav', '/download-090-cancel.wav',
                    '/download-090-retained.wav', '/download-090-retry.wav'):
            filename = os.path.join(root, path[1:])
            if os.path.exists(os.path.join(root, 'download-090-offline')):
                s.send_error(503, 'Authored media withheld')
                return
            if path == '/download-090-retry.wav' and not os.path.exists(os.path.join(root, 'download-090-retry-allowed')):
                s.send_error(403, 'Authored provider refusal')
                return
            if not os.path.isfile(filename):
                s.send_error(404)
                return
            size = os.path.getsize(filename)
            etag = '"fixture-090-' + path[1:-4] + '"'
            range_header = s.headers.get('Range', '')
            if_range = s.headers.get('If-Range', '')
            matched = re.fullmatch(r'bytes=(\d+)-(\d*)', range_header)
            partial = bool(matched and if_range == etag)
            start, end = 0, size - 1
            if partial:
                start = int(matched.group(1))
                end = min(end, int(matched.group(2))) if matched.group(2) else end
                if start > end:
                    s.send_response(416)
                    s.send_header('Content-Range', f'bytes */{size}')
                    s.send_header('Content-Length', '0')
                    s.end_headers()
                    return
            with open(log, 'a') as f:
                f.write(f'090-WAV {path} range={range_header!r} if_range={if_range!r} status={206 if partial else 200} start={start} end={end}\n')
            s.send_response(206 if partial else 200)
            s.send_header('Content-Type', 'audio/wav')
            s.send_header('Content-Length', str(end - start + 1))
            s.send_header('Accept-Ranges', 'bytes')
            s.send_header('ETag', etag)
            if partial:
                s.send_header('Content-Range', f'bytes {start}-{end}/{size}')
            s.end_headers()
            paced = path in ('/download-090-resume.wav', '/download-090-cancel.wav') and not partial
            try:
                with open(filename, 'rb') as f:
                    f.seek(start)
                    remaining = end - start + 1
                    while remaining:
                        chunk = f.read(min(32768, remaining))
                        if not chunk:
                            break
                        s.wfile.write(chunk)
                        s.wfile.flush()
                        remaining -= len(chunk)
                        if paced:
                            time.sleep(.35)
            except (BrokenPipeError, ConnectionResetError):
                pass
            return
        if path.startswith('/slow/'):
            time.sleep(5); path = path[5:]
        if path == '/live/index.m3u8' or path == '/live-dvr/index.m3u8':  # sliding window over 10 minutes of 2 s segments
            seq = int(time.time() / 2)
            depth = 35 if path == '/live-dvr/index.m3u8' else 7
            start = seq - depth
            lines = ['#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-TARGETDURATION:2', f'#EXT-X-MEDIA-SEQUENCE:{start}']
            lines.append(f'#EXT-X-DISCONTINUITY-SEQUENCE:{(start + 299) // 300}')
            for n in range(start, seq + 1):
                if n % 300 == 0: lines.append('#EXT-X-DISCONTINUITY')
                lines += ['#EXTINF:2.0,', f'/long/seg{n % 300:03d}.ts']
            body = ('\n'.join(lines) + '\n').encode()
            s.send_response(200); s.send_header('Content-Type', 'application/vnd.apple.mpegurl'); s.send_header('Content-Length', str(len(body))); s.end_headers()
            s.wfile.write(body)
            return
        s.path = path
        super().do_GET()
    def log_request(s, code='-', size='-'):
        route = getattr(s, 'playback_receipt_path', None)
        if s.command == 'GET' and route is not None and str(code).isdigit():
            with open(log, 'a') as f: f.write(f'{time.time():.2f} RESP {route} {int(code)}\n')
    def log_message(s, *a): pass
http.server.ThreadingHTTPServer(('127.0.0.1', port), H).serve_forever()
