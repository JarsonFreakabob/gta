"""Prepare gzip engine copies outside the served tree. Run after updating game assets."""
import argparse
import gzip
import os
import shutil
import tempfile
from pathlib import Path

from server import Assets, fingerprint, packed_path


def prepare(root):
    assets = Assets(root)
    assets.start()
    try:
        for path in sorted((assets.root / 'b').glob('*/*.wasm')):
            parts = path.relative_to(assets.root).parts
            with assets.opened(parts) as fd, os.fdopen(os.dup(fd), 'rb') as source:
                version = fingerprint(os.fstat(fd))
                if version[3] < 4 * 1024 * 1024:
                    continue
                dest = packed_path(assets.root, parts, version)
                dest.parent.mkdir(mode=0o755, exist_ok=True)
                if dest.exists():
                    continue
                with tempfile.NamedTemporaryFile(dir=dest.parent, delete=False) as temp:
                    staging = Path(temp.name)
                try:
                    with staging.open('wb') as out, gzip.GzipFile(fileobj=out, mode='wb', compresslevel=6, mtime=0) as encoded:
                        shutil.copyfileobj(source, encoded, 1024 * 1024)
                    if fingerprint(os.fstat(fd)) != version:
                        raise ValueError('Engine changed during compression')
                    staging.chmod(0o644)
                    staging.replace(dest)
                    print(path.name, version[3], dest.stat().st_size, flush=True)
                finally:
                    staging.unlink(missing_ok=True)
    finally:
        assets.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('root')
    prepare(parser.parse_args().root)
