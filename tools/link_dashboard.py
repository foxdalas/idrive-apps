"""Build private OAP packages offline with a pinned external Store linker."""
import argparse
import hashlib
import io
import json
from pathlib import Path
import subprocess
import tarfile
import tempfile
import zlib

from oap_audit import IMAGE, STOCK, describe, read_verified

LINKER = {
    'oap_link.js': '14ad9daf3d03d2bb183620a22ecdf519a87c456324c01c914f198964fb7343ff',
    'oap_pack.js': 'e777bf1c248d918d954c064ffb07d1b20bd9a9e3fdb51debeb1e3684241d83d9',
}
APP = 'apps/foxdalas_dashboard'
CERT = 'de.bmw.infotainment.certification.Certification'


def verify(source, output, runtime, work):
    with tarfile.open(output) as pkg:
        files = {f.name: pkg.extractfile(f).read() for f in pkg if f.isfile()}
        if len(files) != len(pkg.getmembers()):
            raise ValueError('Unexpected archive member')
    meta = json.loads(files['package.json'])
    build = json.loads(files['javascript/build.json'])
    if meta['name'] != 'foxdalas_dashboard' or meta['version'] != build['version']:
        raise ValueError('Unexpected package identity')
    config = json.loads(files['javascript/runnerConfig.json'])
    if config['JS_RELATIVE_PATH'] != './app.js' or meta['main'] != 'javascript/runner.js':
        raise ValueError('Unexpected runner layout')
    manifest = json.loads(files['manifest.json'])
    extra = manifest['proxies'].pop(CERT, None)
    if extra not in (None, '*') or manifest != json.loads((source/'package/manifest.json').read_text()):
        raise ValueError('Unexpected manifest changes')
    for f in (source/'package').rglob('*'):
        if f.is_file() and f.name not in ('package.json', 'manifest.json', '.DS_Store'):
            if files[f.relative_to(source/'package').as_posix()] != f.read_bytes():
                raise ValueError('Staged content changed')
    for name in ('app.js', 'runner.js'):
        path = work / name
        path.write_bytes(files['javascript/'+name])
        subprocess.run([runtime, '--check', path], check=True)
    subprocess.run([runtime, 'test/linked_dashboard.js', source, work/'app.js'], check=True)
    return dict(modules=build['bundle']['moduleCount'], runner=build['main']['from'],
                certificationAdded=bool(extra), sha256=hashlib.sha256(output.read_bytes()).hexdigest())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('image', type=Path)
    parser.add_argument('store', type=Path)
    parser.add_argument('runtime')
    args = parser.parse_args()
    version = subprocess.check_output([args.runtime, '-v'], text=True).strip()
    if version != 'v8.16.2':
        raise ValueError('Use Node 8.16.2 for the compatibility check')
    image = read_verified(args.image, IMAGE)
    dest = Path('build/oap')
    dest.mkdir(exist_ok=True, mode=0o700)
    report = {}
    with tempfile.TemporaryDirectory(dir=dest) as tmp:
        work = Path(tmp).resolve()
        for file, digest in LINKER.items():
            (work/file).write_bytes(read_verified(args.store/'tools'/file, digest))
        donors = {}
        for offset in STOCK:
            payload = zlib.decompress(image[offset:])
            with tarfile.open(fileobj=io.BytesIO(payload)) as pkg:
                name, sdk, _ = describe(pkg, 'package/' if offset == 17216617 else '')
            if sdk == '24.10.2':
                donors[name] = work/(name+'.tgz')
                donors[name].write_bytes(payload)
        for profile, suffix in [('standard', ''), ('navigation', '-navigation')]:
            folder = work/profile
            with tarfile.open('build/dashboard'+suffix+'-source.tar.gz') as archive:
                archive.extractall(folder, filter='data')
            source = folder/APP
            report[profile] = {}
            for name, donor in donors.items():
                output = folder/'dashboard.tgz'
                output.unlink(missing_ok=True)
                result = subprocess.run(['node', '-e', """
const [link, source, output, donor] = process.argv.slice(1);
require(link).build(source, output, {donors:[donor], epoch:1700000000});
""", work/'oap_link.js', source, output, donor], capture_output=True, text=True)
                if result.returncode:
                    if name == 'ts_battery_guard@4.22.1' and 'does not name oap-sdk/src/core/OnlineApp.js' in result.stderr:
                        report[profile][name] = dict(incompatible='OnlineApp import unresolved')
                        continue
                    raise RuntimeError(result.stderr[:1200])
                report[profile][name] = verify(source, output, args.runtime, work)
                if name == 'x_call@4.25.3':
                    output.chmod(0o600)
                    output.replace(work/(profile+'.tgz'))
        for profile in report:
            (work/(profile+'.tgz')).replace(dest/(profile+'.tgz'))
    (dest/'report.json').write_text(json.dumps(report, indent=2)+'\n')
    print('Private linked packages and donor compatibility report in', dest)


if __name__ == '__main__':
    main()
