"""Stage the same Dashboard app with an explicit read-only navigation action."""
import json
from pathlib import Path
import shutil
import subprocess
import tarfile
import tempfile

app = Path('apps/foxdalas_dashboard')
with tempfile.TemporaryDirectory(dir='build') as temp:
    root = Path(temp)
    stage = root / app
    shutil.copytree(app, stage, ignore=shutil.ignore_patterns('.DS_Store'))
    shutil.copyfile('tools/navigation_profile.js', stage / 'src/navigation_profile.js')
    profile = (stage / 'src/navigation_profile.js').resolve()
    extra = json.loads(subprocess.check_output(
        ['node', '-p', 'JSON.stringify(require(process.argv[1]).manifest())', str(profile)]))
    path = stage / 'package/manifest.json'
    manifest = json.loads(path.read_text())
    if set(extra).intersection(manifest['proxies']):
        raise ValueError('Refusing to overwrite an existing proxy')
    manifest['proxies'].update(extra)
    path.write_text(json.dumps(manifest, indent=2) + '\n')
    path = stage / 'mgu-app.json'
    meta = json.loads(path.read_text())
    meta['sdk'].append('oap-sdk/src/someip/someipBuilders')
    path.write_text(json.dumps(meta, indent=2) + '\n')
    subprocess.run(['node', 'test/navigation_profile.js', str(stage.resolve())], check=True)
    with tarfile.open(root / 'source.tar.gz', 'w:gz') as archive:
        archive.add('mgu-repo.json')
        archive.add(stage, arcname=str(app))
    (root / 'source.tar.gz').replace('build/dashboard-navigation-source.tar.gz')
