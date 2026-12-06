import asyncio
import importlib.util
import os
from pathlib import Path
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

from aiohttp.test_utils import TestClient, TestServer


module_path = Path(__file__).with_name('server.py')
spec = importlib.util.spec_from_file_location('asset_server', module_path)
server = importlib.util.module_from_spec(spec)
spec.loader.exec_module(server)


class AssetServerTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name) / 'assets'
        self.root.mkdir()
        (self.root / 'data').mkdir()
        (self.root / 'data' / 'small.bin').write_bytes(b'0123456789')
        (self.root / 'large.bin').write_bytes(b'x' * (4 * 1024 * 1024 + 1))
        (self.root / 'zero.bin').touch()
        (Path(self.temp.name) / 'secret.txt').write_text('private-secret')
        app = server.create_app(self.root, 'test-password')
        self.client = TestClient(TestServer(app))
        await self.client.start_server()

    async def asyncTearDown(self):
        await self.client.close()
        self.temp.cleanup()

    async def login(self):
        response = await self.client.post('/assets/v1/session', json={'password': 'test-password'})
        self.assertEqual(response.status, 200)
        data = await response.json()
        self.assertEqual(data['folderId'], 'root')
        self.assertRegex(data['sessionToken'], r'^[A-Za-z0-9_-]{32,128}$')
        return data, {'Authorization': 'Bearer ' + data['sessionToken']}

    async def listing(self, headers, parent='root', **params):
        return await self.client.get('/assets/v1/files', headers=headers, params={
            'q': "'%s' in parents and trashed = false" % parent,
            'fields': 'nextPageToken,incompleteSearch,files(id,name,mimeType,size,capabilities(canDownload))',
            **params,
        })

    async def file(self, headers, name='small.bin'):
        response = await self.listing(headers)
        entries = (await response.json())['files']
        if name == 'small.bin':
            parent = next(item for item in entries if item['name'] == 'data')['id']
            entries = (await (await self.listing(headers, parent)).json())['files']
        return next(item for item in entries if item['name'] == name)

    async def media(self, headers, item, byte_range='bytes=2-5'):
        return await self.client.get('/assets/v1/files/' + item['id'],
            params={'alt': 'media'}, headers={**headers, **({'Range': byte_range} if byte_range else {})})

    async def test_packed_engine_is_authenticated_and_tied_to_the_original(self):
        import gzip
        source = self.root / 'b' / 'build' / 'game.wasm'
        source.parent.mkdir(parents=True)
        source.write_bytes(b'payload' * 1024)
        parts = source.relative_to(self.root).parts
        packed = server.packed_path(self.root, parts, server.fingerprint(source.stat()))
        packed.parent.mkdir()
        packed.write_bytes(gzip.compress(source.read_bytes()))
        _, headers = await self.login()
        async def child(parent, name):
            listing = await (await self.listing(headers, parent)).json()
            return next(item for item in listing['files'] if item['name'] == name)
        folder = await child('root', 'b')
        build = await child(folder['id'], 'build')
        item = await child(build['id'], 'game.wasm')
        self.assertTrue(item['packedEngine'])
        url = '/assets/v1/files/' + item['id'] + '?alt=engine'
        self.assertEqual((await self.client.get(url)).status, 401)
        response = await self.client.get(url, headers=headers)
        self.assertEqual(response.headers['Content-Encoding'], 'gzip')
        self.assertEqual(await response.read(), source.read_bytes())
        source.write_bytes(b'replaced')
        self.assertEqual((await self.client.get(url, headers=headers)).status, 409)

    async def test_shared_read_enforces_session_and_range(self):
        _, auth = await self.login()
        item = await self.file(auth)
        url = '/assets/v1/read'
        payload = {'id': item['id']}
        headers = {**auth, 'Range': 'bytes=2-5'}
        self.assertEqual((await self.client.post(url, json=payload)).status, 401)
        response = await self.client.post(url, json=payload, headers=headers)
        original = await self.media(auth, item)
        self.assertEqual(response.status, 206)
        self.assertEqual(response.headers['Content-Range'], original.headers['Content-Range'])
        self.assertEqual(await response.read(), await original.read())
        self.assertEqual((await self.client.post(url, json=payload, headers=auth)).status, 416)
        self.assertEqual((await self.client.post(url, json={'id': '../other'}, headers=headers)).status, 400)

    async def test_password_required_and_secrets_not_returned(self):
        for path in ['/assets/v1/files/root', '/assets/v1/files']:
            response = await self.client.get(path)
            self.assertEqual(response.status, 401)
        response = await self.client.post('/assets/v1/session', json={'password': 'wrong'})
        self.assertEqual(response.status, 401)
        self.assertNotIn('test-password', await response.text())
        data, _ = await self.login()
        self.assertAlmostEqual(data['expiresAt'] - time.time() * 1000, 21600000, delta=2000)

    async def test_expiry_and_disconnect_revoke_tokens(self):
        data, headers = await self.login()
        with patch('time.time', return_value=data['expiresAt'] / 1000 + 1):
            self.assertEqual((await self.client.get('/assets/v1/files/root', headers=headers)).status, 401)
        _, headers = await self.login()
        self.assertEqual((await self.client.post('/assets/v1/disconnect', headers=headers)).status, 204)
        self.assertEqual((await self.client.get('/assets/v1/files/root', headers=headers)).status, 401)

    async def test_password_attempts_are_throttled(self):
        statuses = []
        for _ in range(11):
            response = await self.client.post('/assets/v1/session', json={'password': 'wrong'})
            statuses.append(response.status)
        self.assertEqual(statuses[:10], [401] * 10)
        self.assertEqual(statuses[10], 429)
        self.assertIn('Retry-After', response.headers)

    async def test_malformed_password_and_large_bodies_rejected_cleanly(self):
        for payload in [[], {}, {'password': 7}, {'password': '\ud800'}]:
            response = await self.client.post('/assets/v1/session', json=payload)
            self.assertIn(response.status, (400, 401))
        response = await self.client.post('/assets/v1/session', data='{broken')
        self.assertEqual(response.status, 400)
        response = await self.client.post('/assets/v1/session', json={'password': 'x' * 3000})
        self.assertEqual(response.status, 413)

    async def test_changed_listing_and_cross_directory_page_tokens_rejected(self):
        _, headers = await self.login()
        page = await (await self.listing(headers, pageSize='1')).json()
        parent = page['files'][0]['id']
        response = await self.listing(headers, parent, pageToken=page['nextPageToken'])
        self.assertEqual(response.status, 400)
        (self.root / 'extra.bin').write_bytes(b'extra')
        response = await self.listing(headers, pageToken=page['nextPageToken'])
        self.assertEqual(response.status, 409)

    async def test_partial_read_fails_before_success_headers(self):
        _, headers = await self.login()
        item = await self.file(headers)
        real_read = os.read

        def truncate_during_read(fd, count):
            data = real_read(fd, min(count, 2))
            (self.root / 'data' / 'small.bin').write_bytes(b'0')
            return data

        with patch.object(server.os, 'read', side_effect=truncate_during_read):
            response = await self.media(headers, item)
        self.assertEqual(response.status, 409)
        self.assertNotIn('Content-Range', response.headers)

    async def test_range_concurrency_is_bounded_and_does_not_block_metadata(self):
        _, headers = await self.login()
        headers['Origin'] = 'https://jarsonfreakabob.github.io'
        item = await self.file(headers)
        release = threading.Event()
        entered = 0
        lock = threading.Lock()
        read_range = server.Assets.read_range

        def delayed_read(assets, identifier, value):
            nonlocal entered
            with lock:
                entered += 1
            if not release.wait(10):
                raise RuntimeError('Test did not release reads')
            return read_range(assets, identifier, value)

        with patch.object(server.Assets, 'read_range', delayed_read):
            pending = [asyncio.create_task(self.media(headers, item)) for _ in range(8)]
            try:
                async with asyncio.timeout(5):
                    while entered < 8:
                        await asyncio.sleep(0.01)
                response = await self.client.get('/assets/v1/files/root', headers=headers)
                self.assertEqual(response.status, 200)
                response = await self.media(headers, item)
                self.assertEqual(response.status, 503)
                self.assertEqual(response.headers['Retry-After'], '1')
                self.assertEqual(response.headers['Access-Control-Allow-Origin'], headers['Origin'])
                self.assertIn('Retry-After', response.headers['Access-Control-Expose-Headers'])
                self.assertEqual(entered, 8)
            finally:
                release.set()
                responses = await asyncio.gather(*pending)
                for response in responses:
                    self.assertEqual(response.status, 206)
                    self.assertEqual(await response.read(), b'2345')

    async def test_cli_loads_windows_utf8_bom_password_config(self):
        config = Path(self.temp.name) / 'private-config.json'
        config.write_text('{"join_password":"test-password"}', encoding='utf-8-sig')
        args = ['server.py', '--root', str(self.root), '--password-config', str(config)]
        with patch('sys.argv', args), patch.object(server.web, 'run_app') as run:
            try:
                server.main()
            except SystemExit:
                self.fail('CLI rejected a valid UTF-8 BOM password configuration')
        self.assertEqual(run.call_args.kwargs['host'], '127.0.0.1')
        self.assertEqual(run.call_args.kwargs['port'], 8015)
        async with TestClient(TestServer(run.call_args.args[0])) as client:
            response = await client.post('/assets/v1/session', json={'password': 'test-password'})
            self.assertEqual(response.status, 200)
            self.assertEqual((await response.json())['folderId'], 'root')

    async def test_cors_only_allows_pages_and_exposes_range(self):
        origin = 'https://jarsonfreakabob.github.io'
        response = await self.client.options('/assets/v1/files/root', headers={
            'Origin': origin, 'Access-Control-Request-Method': 'GET',
            'Access-Control-Request-Headers': 'authorization,range'})
        self.assertEqual(response.status, 204)
        self.assertEqual(response.headers['Access-Control-Allow-Origin'], origin)
        self.assertIn('Content-Range', response.headers['Access-Control-Expose-Headers'])
        response = await self.client.post('/assets/v1/session', json={'password': 'test-password'}, headers={'Origin': 'https://evil.example'})
        self.assertEqual(response.status, 403)
        self.assertNotIn('Access-Control-Allow-Origin', response.headers)
        response = await self.client.get('/assets/v1/files/root', headers={'Origin': origin})
        self.assertEqual(response.status, 401)
        self.assertEqual(response.headers['Access-Control-Allow-Origin'], origin)
        self.assertEqual(response.headers['Cache-Control'], 'no-store')

    async def test_directory_metadata_and_pagination_match_adapter(self):
        _, headers = await self.login()
        root = await (await self.client.get('/assets/v1/files/root', headers=headers)).json()
        self.assertEqual(root['id'], 'root')
        self.assertEqual(root['name'], 'assets')
        self.assertEqual(root['mimeType'], 'application/vnd.google-apps.folder')
        response = await self.listing(headers, pageSize='2')
        page = await response.json()
        self.assertEqual([x['name'] for x in page['files']], ['data', 'large.bin'])
        self.assertFalse(page['incompleteSearch'])
        response = await self.listing(headers, pageSize='2', pageToken=page['nextPageToken'])
        last = await response.json()
        self.assertEqual([x['name'] for x in last['files']], ['zero.bin'])
        self.assertNotIn('nextPageToken', last)
        item = await self.file(headers)
        self.assertEqual(item['size'], '10')
        self.assertTrue(item['capabilities']['canDownload'])
        self.assertRegex(item['id'], r'^[A-Za-z0-9_-]+$')
        self.assertNotIn('small.bin', item['id'])

    async def test_exact_bounded_ranges_and_empty_files(self):
        _, headers = await self.login()
        item = await self.file(headers)
        response = await self.media(headers, item)
        self.assertEqual(response.status, 206)
        self.assertEqual(response.headers['Content-Range'], 'bytes 2-5/10')
        self.assertEqual(response.headers['Content-Length'], '4')
        self.assertEqual(await response.read(), b'2345')
        big = await self.file(headers, 'large.bin')
        response = await self.media(headers, big, 'bytes=0-4194303')
        self.assertEqual(response.status, 206)
        self.assertEqual(len(await response.read()), 4194304)
        response = await self.media(headers, await self.file(headers, 'zero.bin'), 'bytes=0-0')
        self.assertEqual(response.status, 416)
        self.assertEqual(response.headers['Content-Range'], 'bytes */0')

    async def test_invalid_unbounded_oversize_ranges_and_missing_ids(self):
        _, headers = await self.login()
        item = await self.file(headers)
        for value in [None, 'bytes=0-', 'bytes=-4', 'bytes=5-2', 'bytes=0-10', 'bytes=0-1,3-4', 'nonsense']:
            with self.subTest(value=value):
                self.assertEqual((await self.media(headers, item, value)).status, 416)
        self.assertEqual((await self.media(headers, await self.file(headers, 'large.bin'), 'bytes=0-4194304')).status, 416)
        self.assertEqual((await self.client.get('/assets/v1/files/doesnotexist', headers=headers)).status, 404)

    async def test_query_and_path_traversal_rejected(self):
        _, headers = await self.login()
        for query in ["'../secret.txt' in parents and trashed = false", "'root' in parents or true", "'root' in parents", '']:
            response = await self.client.get('/assets/v1/files', params={'q': query}, headers=headers)
            self.assertEqual(response.status, 400)
        for value in ['..%2Fsecret.txt', '%2Fetc%2Fpasswd', '..%5Csecret.txt']:
            response = await self.client.get('/assets/v1/files/' + value, headers=headers)
            self.assertEqual(response.status, 404)
            self.assertNotIn('private-secret', await response.text())
        response = await self.listing(headers, pageToken='../../secret.txt')
        self.assertEqual(response.status, 400)

    async def test_removed_or_changed_file_never_returns_mixed_bytes(self):
        _, headers = await self.login()
        item = await self.file(headers)
        (self.root / 'data' / 'small.bin').write_bytes(b'abcdefghij')
        self.assertEqual((await self.media(headers, item)).status, 409)
        item = await self.file(headers)
        (self.root / 'data' / 'small.bin').unlink()
        self.assertEqual((await self.media(headers, item)).status, 404)

    async def test_symlinks_and_directory_replacements_cannot_escape_root(self):
        outside = Path(self.temp.name) / 'outside'
        outside.mkdir()
        (outside / 'small.bin').write_bytes(b'private-secret')
        try:
            (self.root / 'linked').symlink_to(outside, target_is_directory=True)
            (self.root / 'secret-link').symlink_to(Path(self.temp.name) / 'secret.txt')
        except OSError as error:
            self.skipTest('OS does not permit test symlinks: ' + str(error))
        _, headers = await self.login()
        entries = (await (await self.listing(headers)).json())['files']
        self.assertNotIn('linked', [x['name'] for x in entries])
        self.assertNotIn('secret-link', [x['name'] for x in entries])
        item = await self.file(headers)
        (self.root / 'data').rename(self.root / 'old-data')
        (self.root / 'data').symlink_to(outside, target_is_directory=True)
        response = await self.media(headers, item)
        self.assertEqual(response.status, 404)
        self.assertNotIn('private-secret', await response.text())


if __name__ == '__main__':
    unittest.main()
