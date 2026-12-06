"""Read-only, password-protected asset API for the browser range adapter.

Linux deployments anchor all operations to directory descriptors and refuse
symlinks. The Windows path fallback exists for local development/testing.
"""
import argparse
import asyncio
import base64
from collections import defaultdict, deque
from contextlib import contextmanager
import hashlib
import hmac
import json
import mimetypes
import os
from pathlib import Path
import re
import secrets
import stat
import time

from aiohttp import web

ORIGIN = 'https://jarsonfreakabob.github.io'
FOLDER_MIME = 'application/vnd.google-apps.folder'
MAX_RANGE = 4 * 1024 * 1024
SESSION_SECONDS = 6 * 60 * 60
IDENTIFIER = re.compile(r'[A-Za-z0-9_-]{1,128}')
PARENT_QUERY = re.compile(r"'([A-Za-z0-9_-]{1,128})' in parents and trashed = false")


def fingerprint(info):
    return (info.st_dev, info.st_ino, info.st_mode, info.st_size,
            info.st_mtime_ns, info.st_ctime_ns if os.name == 'posix' else 0)


def packed_path(root, parts, version):
    if len(parts) != 3 or parts[0] != 'b' or not parts[-1].endswith('.wasm'):
        return None
    key = hashlib.sha256(json.dumps([parts, version]).encode()).hexdigest()
    return root.parent / '.gta-packed' / (key + '.gz')


def safe_name(name):
    return bool(name and name not in ('.', '..') and
                not re.search(r'[\\/\x00-\x1f\x7f]', name))


class Assets:
    def __init__(self, root):
        self.root = Path(root).resolve(strict=True)
        if not self.root.is_dir():
            raise ValueError('Asset root must be a directory')
        self.key = secrets.token_bytes(32)
        self.records = {'root': ((), None)}
        self.root_fd = None

    def start(self):
        if os.name == 'posix':
            self.root_fd = os.open(self.root, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)

    def close(self):
        if self.root_fd is not None:
            os.close(self.root_fd)
            self.root_fd = None

    @contextmanager
    def opened(self, parts, directory=False):
        fd = None
        try:
            if os.name == 'posix':
                fd = os.dup(self.root_fd)
                for index, part in enumerate(parts):
                    flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
                    if directory or index < len(parts) - 1:
                        flags |= os.O_DIRECTORY
                    child = os.open(part, flags, dir_fd=fd)
                    os.close(fd)
                    fd = child
                yield fd
            else:
                path = self.root
                for part in parts:
                    path /= part
                    if path.is_symlink() or path.is_junction():
                        raise FileNotFoundError()
                path.resolve(strict=True).relative_to(self.root)
                if directory:
                    if not path.is_dir():
                        raise FileNotFoundError()
                    yield path
                else:
                    fd = os.open(path, os.O_RDONLY | os.O_BINARY)
                    yield fd
        except (OSError, ValueError):
            raise web.HTTPNotFound(text='Asset not found') from None
        finally:
            if fd is not None:
                os.close(fd)

    def record(self, identifier):
        if not IDENTIFIER.fullmatch(identifier) or identifier not in self.records:
            raise web.HTTPNotFound(text='Asset not found')
        return self.records[identifier]

    def metadata(self, parts, info):
        is_dir = stat.S_ISDIR(info.st_mode)
        if not (is_dir or stat.S_ISREG(info.st_mode)):
            raise web.HTTPNotFound(text='Asset not found')
        digest = fingerprint(info)
        if parts:
            # Include the file version so an existing client cannot silently
            # combine old cached ranges with bytes from a replaced file.
            identity = json.dumps([parts, None if is_dir else digest]).encode()
            identifier = hmac.new(self.key, identity, hashlib.sha256).hexdigest()
            self.records[identifier] = (parts, None if is_dir else digest)
        else:
            identifier = 'root'
        packed = packed_path(self.root, parts, digest)
        return {**({'sharedRanges': True} if is_dir else {}),
                **({'packedEngine': True} if packed and packed.is_file() else {}),
                'id': identifier, 'name': parts[-1] if parts else self.root.name,
                'mimeType': FOLDER_MIME if is_dir else (mimetypes.guess_type(parts[-1])[0] or 'application/octet-stream'),
                **({} if is_dir else {'size': str(info.st_size)}),
                'capabilities': {'canDownload': not is_dir}}

    def get_metadata(self, identifier):
        parts, expected = self.record(identifier)
        with self.opened(parts, directory=expected is None) as handle:
            info = os.fstat(handle) if isinstance(handle, int) else handle.stat()
            if expected is not None and fingerprint(info) != expected:
                raise web.HTTPConflict(text='Asset changed; reconnect the folder')
            return self.metadata(parts, info)

    def listing(self, identifier):
        parts, expected = self.record(identifier)
        if expected is not None:
            raise web.HTTPBadRequest(text='Parent must be a folder')
        with self.opened(parts, directory=True) as handle:
            items = []
            for name in sorted(os.listdir(handle)):
                if not safe_name(name):
                    continue
                try:
                    if isinstance(handle, int):
                        info = os.stat(name, dir_fd=handle, follow_symlinks=False)
                    else:
                        path = handle / name
                        if path.is_junction():
                            continue
                        info = path.lstat()
                except FileNotFoundError:
                    raise web.HTTPConflict(text='Folder changed; reconnect') from None
                if stat.S_ISDIR(info.st_mode) or stat.S_ISREG(info.st_mode):
                    items.append(self.metadata((*parts, name), info))
            return items

    def read_range(self, identifier, value):
        parts, expected = self.record(identifier)
        if expected is None:
            raise web.HTTPBadRequest(text='Cannot download a folder')
        with self.opened(parts) as fd:
            info = os.fstat(fd)
            if fingerprint(info) != expected:
                raise web.HTTPConflict(text='Asset changed; reconnect the folder')
            match = re.fullmatch(r'bytes=([0-9]{1,20})-([0-9]{1,20})', value or '')
            start, end = (map(int, match.groups()) if match else (-1, -1))
            if start < 0 or end < start or end >= info.st_size or end - start + 1 > MAX_RANGE:
                raise web.HTTPRequestRangeNotSatisfiable(headers={'Content-Range': f'bytes */{info.st_size}'})
            os.lseek(fd, start, os.SEEK_SET)
            count = end - start + 1
            data = bytearray()
            while len(data) < count:
                block = os.read(fd, count - len(data))
                if not block:
                    break
                data.extend(block)
            if len(data) != count or fingerprint(os.fstat(fd)) != expected:
                raise web.HTTPConflict(text='Asset changed during read; reconnect')
            return bytes(data), f'bytes {start}-{end}/{info.st_size}'

    def page_token(self, parent, offset, version):
        value = json.dumps([parent, offset, version], separators=(',', ':')).encode()
        signature = hmac.new(self.key, value, hashlib.sha256).digest()
        return base64.urlsafe_b64encode(signature + value).decode().rstrip('=')

    def page_offset(self, token, parent, version):
        try:
            if len(token) > 1024 or not IDENTIFIER.fullmatch(token[:128]) or not re.fullmatch(r'[A-Za-z0-9_-]+', token):
                raise ValueError()
            raw = base64.urlsafe_b64decode(token + '=' * (-len(token) % 4))
            signature, value = raw[:32], raw[32:]
            if not hmac.compare_digest(signature, hmac.new(self.key, value, hashlib.sha256).digest()):
                raise ValueError()
            saved_parent, offset, saved_version = json.loads(value)
            if saved_parent != parent or type(offset) is not int or offset < 0:
                raise ValueError()
            if saved_version != version:
                raise web.HTTPConflict(text='Folder changed; reconnect')
            return offset
        except (ValueError, TypeError, UnicodeError):
            raise web.HTTPBadRequest(text='Invalid page token') from None


def create_app(root, password):
    if not isinstance(password, str) or not password or len(password.encode()) > 1024:
        raise ValueError('A nonempty join password is required')
    expected_password = password.encode()
    assets = Assets(root)
    sessions = {}
    attempts = defaultdict(deque)
    all_attempts = deque()
    transfers = asyncio.Semaphore(8)

    @web.middleware
    async def guard(request, handler):
        try:
            origin = request.headers.get('Origin')
            if origin is not None and origin != ORIGIN:
                raise web.HTTPForbidden(text='Origin not allowed')
            if request.method == 'OPTIONS':
                if request.headers.get('Access-Control-Request-Method', '') not in ('GET', 'HEAD', 'POST', 'DELETE'):
                    raise web.HTTPForbidden(text='Method not allowed')
                requested = {x.strip().lower() for x in request.headers.get('Access-Control-Request-Headers', '').split(',') if x.strip()}
                if not requested <= {'authorization', 'content-type', 'range'}:
                    raise web.HTTPForbidden(text='Headers not allowed')
                return web.Response(status=204)
            if request.path != '/assets/v1/session' or request.method != 'POST':
                authorization = request.headers.get('Authorization', '')
                token = authorization[7:] if authorization.startswith('Bearer ') else ''
                expiry = sessions.get(token, 0)
                if expiry <= time.time():
                    sessions.pop(token, None)
                    raise web.HTTPUnauthorized(text='Session expired; reconnect')
            return await handler(request)
        except web.HTTPException as error:
            return web.json_response({'error': error.reason if error.status >= 500 else error.text}, status=error.status,
                headers={key: value for key, value in error.headers.items() if key.lower() != 'content-type'})

    app = web.Application(middlewares=[guard], client_max_size=2048)

    async def prepare(request, response):
        response.headers['Cache-Control'] = 'no-store'
        response.headers['X-Content-Type-Options'] = 'nosniff'
        response.headers['Vary'] = 'Origin'
        if request.headers.get('Origin') == ORIGIN:
            response.headers['Access-Control-Allow-Origin'] = ORIGIN
            if request.method == 'OPTIONS':
                response.headers['Access-Control-Max-Age'] = '7200'
            response.headers['Access-Control-Allow-Methods'] = 'GET, HEAD, POST, DELETE, OPTIONS'
            response.headers['Access-Control-Allow-Headers'] = 'Authorization, Content-Type, Range'
            response.headers['Access-Control-Expose-Headers'] = 'Content-Range, Content-Length, Accept-Ranges, Retry-After'

    async def lifecycle(app):
        assets.start()
        yield
        assets.close()

    async def session(request):
        now = time.time()
        # Only a local reverse proxy can supply the external peer address.
        peer = request.remote or 'unknown'
        if peer in ('127.0.0.1', '::1'):
            peer = request.headers.get('X-Real-IP', peer)[:128]
        for key in list(attempts):
            while attempts[key] and attempts[key][0] <= now - 60:
                attempts[key].popleft()
            if not attempts[key]:
                del attempts[key]
        while all_attempts and all_attempts[0] <= now - 60:
            all_attempts.popleft()
        if len(attempts.get(peer, ())) >= 10 or len(all_attempts) >= 100:
            raise web.HTTPTooManyRequests(text='Wait before retrying', headers={'Retry-After': '60'})
        attempts[peer].append(now)
        all_attempts.append(now)
        try:
            data = await request.json()
        except (ValueError, UnicodeError):
            raise web.HTTPBadRequest(text='Expected a JSON password') from None
        supplied = data.get('password') if isinstance(data, dict) else None
        try:
            supplied_bytes = supplied.encode() if isinstance(supplied, str) else b''
        except UnicodeError:
            raise web.HTTPBadRequest(text='Invalid password encoding') from None
        if not hmac.compare_digest(supplied_bytes, expected_password):
            raise web.HTTPUnauthorized(text='Incorrect password')
        for token, expiry in list(sessions.items()):
            if expiry <= now:
                del sessions[token]
        if len(sessions) >= 1024:
            raise web.HTTPServiceUnavailable(text='Too many sessions')
        token = secrets.token_urlsafe(32)
        sessions[token] = now + SESSION_SECONDS
        return web.json_response({'sessionToken': token, 'expiresAt': int(sessions[token] * 1000), 'folderId': 'root'})

    async def disconnect(request):
        sessions.pop(request.headers['Authorization'][7:], None)
        return web.Response(status=204)

    async def files(request):
        match = PARENT_QUERY.fullmatch(request.query.get('q', ''))
        if not match:
            raise web.HTTPBadRequest(text='Expected an exact parent query')
        try:
            page_size = int(request.query.get('pageSize', '1000'))
            if not 1 <= page_size <= 1000:
                raise ValueError()
        except ValueError:
            raise web.HTTPBadRequest(text='pageSize must be between 1 and 1000') from None
        parent = match[1]
        items = assets.listing(parent)
        version = hashlib.sha256(json.dumps(items, sort_keys=True).encode()).hexdigest()
        token = request.query.get('pageToken')
        offset = assets.page_offset(token, parent, version) if token else 0
        result = {'files': items[offset:offset + page_size], 'incompleteSearch': False}
        if offset + page_size < len(items):
            result['nextPageToken'] = assets.page_token(parent, offset + page_size, version)
        return web.json_response(result)

    async def file(request):
        identifier = request.match_info['identifier']
        if request.query.get('alt') == 'engine':
            info = assets.get_metadata(identifier)
            if not info.get('packedEngine') or 'Range' in request.headers:
                raise web.HTTPNotFound(text='Packed engine unavailable')
            parts, version = assets.record(identifier)
            path = packed_path(assets.root, parts, version)
            try:
                await asyncio.wait_for(transfers.acquire(), timeout=1)
            except TimeoutError:
                raise web.HTTPServiceUnavailable(text='Server busy; retry', headers={'Retry-After': '1'}) from None
            try:
                with path.open('rb') as packed:
                    response = web.StreamResponse(headers={
                        'Content-Type': 'application/wasm', 'Content-Encoding': 'gzip',
                        'Content-Length': str(os.fstat(packed.fileno()).st_size)})
                    await response.prepare(request)
                    if request.method != 'HEAD':
                        while chunk := await asyncio.to_thread(packed.read, 256 * 1024):
                            async with asyncio.timeout(30):
                                await response.write(chunk)
                    await response.write_eof()
                    return response
            finally:
                transfers.release()
        if request.query.get('alt') != 'media':
            return web.json_response(assets.get_metadata(identifier))
        return await send_range(request, identifier)

    async def shared_range(request):
        try:
            payload = await request.json()
        except (ValueError, UnicodeError):
            raise web.HTTPBadRequest(text='Expected a file ID') from None
        identifier = payload.get('id') if isinstance(payload, dict) else None
        if not isinstance(identifier, str) or not IDENTIFIER.fullmatch(identifier):
            raise web.HTTPBadRequest(text='Invalid file ID')
        return await send_range(request, identifier)

    async def send_range(request, identifier):
        try:
            await asyncio.wait_for(transfers.acquire(), timeout=1)
        except TimeoutError:
            raise web.HTTPServiceUnavailable(text='Server busy; retry', headers={'Retry-After': '1'}) from None
        try:
            data, content_range = await asyncio.to_thread(assets.read_range, identifier, request.headers.get('Range'))
            response = web.StreamResponse(status=206, headers={'Content-Type': 'application/octet-stream',
                'Content-Range': content_range, 'Content-Length': str(len(data)), 'Accept-Ranges': 'bytes'})
            # Keep the transfer permit until backpressure has drained the body.
            async with asyncio.timeout(30):
                await response.prepare(request)
                if request.method != 'HEAD':
                    await response.write(data)
                await response.write_eof()
            return response
        finally:
            transfers.release()

    app.cleanup_ctx.append(lifecycle)
    app.on_response_prepare.append(prepare)
    app.router.add_post('/assets/v1/session', session)
    app.router.add_post('/assets/v1/disconnect', disconnect)
    app.router.add_delete('/assets/v1/disconnect', disconnect)
    app.router.add_post('/assets/v1/read', shared_range)
    app.router.add_get('/assets/v1/files', files)
    app.router.add_get('/assets/v1/files/{identifier}', file)
    return app


def main():
    parser = argparse.ArgumentParser(description='Serve a fixed game asset directory on loopback')
    parser.add_argument('--root', required=True)
    parser.add_argument('--password-config', required=True)
    parser.add_argument('--port', type=int, default=8015)
    args = parser.parse_args()
    try:
        config = json.loads(Path(args.password_config).read_text(encoding='utf-8-sig'))
        app = create_app(args.root, config['join_password'])
    except (OSError, ValueError, KeyError, TypeError):
        parser.error('Cannot load asset root or join_password configuration')
    # Access logs are deliberately disabled: credentials are never logged.
    web.run_app(app, host='127.0.0.1', port=args.port, access_log=None)


if __name__ == '__main__':
    main()
