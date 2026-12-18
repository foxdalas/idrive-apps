"""Read the entry mapping signature from the exact local 036 reference image."""
import argparse
import hashlib
import io
import json
from pathlib import Path
import tarfile
import zlib


def verify(data, expected, label):
    digest = hashlib.sha256(data).hexdigest()
    if digest != expected:
        raise SystemExit(f'Unexpected {label} SHA-256 {digest}')
    print(label, digest)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('image', type=Path)
    args = parser.parse_args()
    image = args.image.read_bytes()
    verify(image, '960014da9e2c8fb39f03e992c90aba26cdb83e711785571564d9df27671ce3eb', 'SWFL')
    # This offset is specific to the verified image and the x_call 4.25.3 record.
    archive = zlib.decompress(image[16647186:])
    with tarfile.open(fileobj=io.BytesIO(archive), mode='r:gz') as package:
        metadata = json.load(package.extractfile('package.json'))
        script = package.extractfile('javascript/app.js').read()
    verify(script, '3c6c4543e06b5c1b3ce8e013426513c426d46485b50aa1ef9619658590499385', 'app.js')
    print('oap-sdk', metadata['dependencies']['oap-sdk'])
    start = script.index(b'mapEntryState(entryUuid,remoteState){')
    end = script.index(b',logPrefix=', start)
    line = script.count(b'\n', 0, start) + 1
    column = len(script[script.rfind(b'\n', 0, start)+1:start].decode()) + 1
    print(f'javascript/app.js line {line}, column {column}, byte {start}')
    print(script[start:end].decode())


if __name__ == '__main__':
    main()
