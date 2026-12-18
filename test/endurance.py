"""Repeat codec fixtures and switch ownership over a longer synthetic timeline."""
from pathlib import Path
import json
import subprocess
import tempfile

rows = json.loads(Path('build/timeline.json').read_text())
for codec in ['h264','hevc']:
    with tempfile.TemporaryDirectory() as name:
        work = Path(name)
        stream = work / 'clip'
        stream.write_bytes(Path('build/sample.'+codec).read_bytes()*30)
        timeline = work / 'states.json'
        timeline.write_text(json.dumps([dict(row,at=row['at']+i*600)
                                        for i in range(30) for row in rows]))
        directory = work / 'output'
        subprocess.run(['node','tools/bench.js',codec,stream,timeline,directory],
                       stdout=subprocess.DEVNULL, check=True, timeout=90)
        report = json.loads((directory / 'report.json').read_text())
        reference = json.loads(Path('build/bench-'+codec+'.json').read_text())
        assert report['closed'] and report.pop('outputs') == reference['outputs']*30
        assert report['clears'] == 90
        print(report)
        Path('build/endurance-'+codec+'.json').write_text(json.dumps(report,indent=2))
