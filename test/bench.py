"""Stage the locally built source package in an isolated host directory."""
import json
from pathlib import Path
import shutil
import subprocess
import tarfile
import tempfile

root = Path.cwd()
base = json.loads(Path('test/fixtures/exit.json').read_text())
rows = [
    dict(at=1, state=base),
    dict(at=50, state=dict(base, sourceCue=True)),
    dict(at=94, state=dict(base, assistView=True)),
    dict(at=125, state=base, event='resize'),
    dict(at=167, state=base, event='confirmed'),
    dict(at=450, state=dict(base, slotLocked=True)),
    dict(at=492, state=base, event='reconnect'),
    dict(at=530, state=dict(base, bmwGuiding=True)),
]
expected = ['Guidance', 'Map', 'Hidden', 'Hidden', 'Guidance', 'Hidden', 'Guidance', 'Hidden']
timeline = root / 'build/timeline.json'
timeline.write_text(json.dumps(rows, indent=2))
with tempfile.TemporaryDirectory(prefix='dashboard-bench-') as tmp:
    stage = Path(tmp)
    with tarfile.open('build/dashboard-source.tar.gz') as archive:
        for member in archive:
            if not (member.isfile() or member.isdir()) or Path(member.name).is_absolute() or '..' in Path(member.name).parts:
                raise ValueError('Unsafe archive entry')
            archive.extract(member, stage)
    (stage / 'tools').mkdir()
    shutil.copy('tools/bench.js', stage / 'tools')
    for codec in ['h264', 'hevc']:
        output = stage / codec
        command = ['node', 'tools/bench.js', codec, root / ('build/sample.'+codec), timeline, output]
        subprocess.run(command, cwd=stage, check=True)
        report = json.loads((output / 'report.json').read_text())
        assert report['outputs'] == expected and report['closed'] and report['clears'] == 3
        for n, result in enumerate(expected):
            svg = output / f'{n}.svg'
            assert svg.exists() == (result != 'Hidden')
            if svg.exists():
                assert ('id="guidance"' in svg.read_text()) == (result == 'Guidance')
        shutil.copy(output / 'report.json', root / f'build/bench-{codec}.json')
    for n, invalid in enumerate([rows[:-1], rows+[rows[-1]], [rows[0]]*8]):
        bad = stage / 'bad.json'
        bad.write_text(json.dumps(invalid))
        output = stage / f'failed-{n}'
        failure = subprocess.run(command[:4]+[bad, output], cwd=stage, capture_output=True, timeout=15)
        assert failure.returncode and not (output / 'report.json').exists()
assert not stage.exists()
print('Source staging, replay, timeline mismatch and temporary removal passed')
