"""Stage the locally built source package in an isolated host directory."""
import hashlib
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

# Run the stricter trace contract against the same eight synthetic video frames.
reviews = {}
records = json.loads(subprocess.check_output([
    'node','test/observed.js','--fixture']))
for codec in ('h264','hevc'):
    clip = root / ('build/sample.'+codec)
    trace = root / ('build/observed-'+codec+'.json')
    trace.write_text(json.dumps(dict(schema=1,sha256=hashlib.sha256(clip.read_bytes()).hexdigest(),
                                     frames=records),indent=2))
    with tempfile.TemporaryDirectory() as tmp:
        output = Path(tmp)/'frames'
        cmd = ['node','tools/bench.js','--observed',codec,clip,trace,output]
        subprocess.run(cmd,check=True,stdout=subprocess.DEVNULL)
        report = json.loads((output/'report.json').read_text())
        assert report['outputs']==['Guidance','Hidden','Hidden','Map','Hidden','Hidden','Hidden','Guidance']
        assert sorted(p.name for p in output.glob('*.svg'))==['0.svg','3.svg','7.svg']
        assert 'id="guidance"' not in (output/'3.svg').read_text()
        assert 'id="guidance"' in (output/'7.svg').read_text()
        assert 'lane-arrows' in (output/'7.svg').read_text()
        limited = json.loads(trace.read_text())
        limited['frames'][0]['evidence']['metadataAvailable'] = False
        limited['frames'][7]['state']['guidanceData']['maneuver']['epoch'] = 1
        check = Path(tmp)/'limited.json'
        check.write_text(json.dumps(limited))
        target = Path(tmp)/'limited'
        subprocess.run(cmd[:-2]+[check,target],check=True,stdout=subprocess.DEVNULL,timeout=15)
        for index in (0,7):
            svg = (target/f'{index}.svg').read_text()
            assert 'id="guidance"' not in svg and 'Exit 12' not in svg
        geometry = json.loads(trace.read_text())
        for index, depth in [(0,42),(7,43)]:
            config = geometry['frames'][index]['evidence']['streamConfig']
            points = [(0,0),(410,0),(420,depth),(668,depth),(678,0),(1088,0),(1088,480),(0,480)]
            config['safeArea'] = {'polygon':{'pointList':[dict(posX=x,posY=y) for x,y in points]}}
        check.write_text(json.dumps(geometry))
        target = Path(tmp)/'geometry'
        subprocess.run(cmd[:-2]+[check,target],check=True,stdout=subprocess.DEVNULL,timeout=15)
        result = json.loads((target/'report.json').read_text())['review']
        assert result[0]['output']=='Guidance' and result[7]['reason']=='clearance'
        assert result[7]['output']=='Map' and 'id="guidance"' not in (target/'7.svg').read_text()
        assistance = json.loads(trace.read_text())
        for index,row in enumerate(assistance['frames']):
            link = row['evidence']
            split = index==0
            acc = dict(accState='ACTIVE',followingState='TAKE_OVER_REQUEST' if index==3 else 'FOLLOWING',
                       desiredDistanceSteps='THREE_STEPS',desiredDistance=32,actualDistance=28)
            link['assistance'] = dict(epoch=link['epoch'],observed=link['observed'],
                assistViewStatus=dict(assistViewVisible=split,assistViewSize='SPLITSCREEN'),
                scene=dict(displayState='DISPLAY_REDUCED' if split else 'DO_NOT_DISPLAY',
                           egoVehicle=dict(accState=acc)))
        probe = root/f'build/assistance-{codec}.json'
        probe.write_text(json.dumps(assistance,indent=2))
        target = Path(tmp)/'assistance'
        subprocess.run(cmd[:-2]+[probe,target],check=True,stdout=subprocess.DEVNULL,timeout=15)
        result = json.loads((target/'report.json').read_text())['review']
        assert all(result[i]['reason']=='assistance-scene' for i in [0,3])
        assert sorted(p.name for p in target.glob('*.svg'))==['7.svg']
        assert result[7]['output']=='Guidance'
        shutil.copy(target/'report.json',root/f'build/assistance-{codec}-report.json')
        # Hold view and scene inactive throughout. Only the cluster delay veto changes.
        for index,row in enumerate(assistance['frames']):
            data = row['evidence']['assistance']
            data['assistViewStatus']['assistViewVisible'] = False
            data['scene']['displayState'] = 'DO_NOT_DISPLAY'
            data['scene']['egoVehicle']['accState']['followingState'] = 'FOLLOWING'
            data['clusterSA'] = dict(epoch=data['epoch'],observed=data['observed'],
                                     visible=False,latency='Exceeded' if index==3 else 'Okay')
        probe = root/f'build/cluster-delay-{codec}.json'
        probe.write_text(json.dumps(assistance,indent=2))
        target = Path(tmp)/'cluster-delay'
        subprocess.run(cmd[:-2]+[probe,target],check=True,stdout=subprocess.DEVNULL,timeout=15)
        result = json.loads((target/'report.json').read_text())['review']
        assert result[3]['reason']=='assistance-scene' and result[3]['output']=='Hidden'
        assert sorted(p.name for p in target.glob('*.svg'))==['0.svg','7.svg']
        assert all(result[i]['output']=='Guidance' for i in [0,7])
        shutil.copy(target/'report.json',root/f'build/cluster-delay-{codec}-report.json')
        middle = json.loads(trace.read_text())
        for index,row in enumerate(middle['frames']):
            link = row['evidence']
            link['middle'] = dict(epoch=link['epoch'],observed=link['observed'],owner='Navi',
                timelineMode='ReducedView',timeline='Shown' if index==0 else 'Hidden',
                lanes='Hidden',sa='Hidden',latency='SceneNormal',errorImage=index==3,junctionVisible=False)
        probe = root/f'build/middle-{codec}.json'
        probe.write_text(json.dumps(middle,indent=2))
        target = Path(tmp)/'middle'
        subprocess.run(cmd[:-2]+[probe,target],check=True,stdout=subprocess.DEVNULL,timeout=15)
        result = json.loads((target/'report.json').read_text())['review']
        assert result[0]['output']=='Map' and 'id="guidance"' not in (target/'0.svg').read_text()
        assert result[3]['reason']=='middle-busy' and result[3]['output']=='Hidden'
        assert sorted(p.name for p in target.glob('*.svg'))==['0.svg','7.svg']
        assert result[7]['output']=='Guidance' and 'id="guidance"' in (target/'7.svg').read_text()
        shutil.copy(target/'report.json',root/f'build/middle-{codec}-report.json')
        crops = json.loads(trace.read_text())
        for index, x in [(0,416),(7,336)]:
            link = crops['frames'][index]['evidence']
            link['sourceCrop'] = dict(profile='AZV_HIGH',epoch=link['epoch'],observed=link['observed'],
                                      confirmed=True,scale=1,frameWidth=1920,frameHeight=900,
                                      x=x,y=210,width=1088,height=480)
        probe = root/f'build/source-crop-{codec}.json'
        probe.write_text(json.dumps(crops,indent=2))
        target = Path(tmp)/'source-crop'
        subprocess.run(cmd[:-2]+[probe,target],check=True,stdout=subprocess.DEVNULL,timeout=15)
        result = json.loads((target/'report.json').read_text())['review']
        assert result[0]['output']=='Map' and result[0]['reason']=='clearance'
        assert result[7]['output']=='Guidance'
        assert 'id="guidance"' not in (target/'0.svg').read_text()
        assert 'id="guidance"' in (target/'7.svg').read_text()
        shutil.copy(target/'report.json',root/f'build/source-crop-{codec}-report.json')
        projection = json.loads(trace.read_text())
        projection['frames'] = json.loads(subprocess.check_output(['node','test/observed.js','--projection']))
        probe = root/f'build/projection-{codec}.json'
        probe.write_text(json.dumps(projection,indent=2))
        target = Path(tmp)/'projection'
        subprocess.run(cmd[:-2]+[probe,target],check=True,stdout=subprocess.DEVNULL,timeout=15)
        result = json.loads((target/'report.json').read_text())
        assert result['outputs']==['Hidden','Guidance','Hidden','Hidden','Map','Hidden','Hidden','Hidden']
        assert sorted(p.name for p in target.glob('*.svg'))==['1.svg','4.svg']
        shutil.copy(target/'report.json',root/f'build/projection-{codec}-report.json')
        shutil.copy(output/'report.json',root/f'build/observed-{codec}-report.json')
        reviews[codec] = report['review']
        if codec == 'h264':
            for index in (0, 3):
                shutil.copy(output/f'{index}.svg', root/f'build/observed-{index}.svg')
        legacy = Path(tmp)/'legacy.json'
        legacy.write_text(json.dumps(rows))
        bad = subprocess.run(cmd[:-2]+[legacy,Path(tmp)/'legacy'],capture_output=True,timeout=10)
        assert bad.returncode and b'Expected observation trace' in bad.stderr
        cmd[4]=root/'build/map.png'
        cmd[-1]=Path(tmp)/'wrong'
        bad=subprocess.run(cmd,capture_output=True,timeout=10)
        assert bad.returncode and b'Clip digest mismatch' in bad.stderr and not cmd[-1].exists()
print('Clip-bound synthetic observations passed for H.264 and HEVC')

assert reviews['h264'] == reviews['hevc']
coexist=reviews['h264'][4]
assert coexist['mapping']==dict(map='background',assistance='foreground',panel='none',media='none',mapCheck='mapped',occupiedMatches=1)
assert coexist['output']=='Hidden' and coexist['reason']=='assistance'
scenarios = ['Fresh map and maneuver', 'Main display video', 'Mapped but invisible',
             'BMW cue active', 'Both slots mapped', 'Previous connection',
             'Observation predates reconnect', 'Fresh replacement']
summary = ['# Dashboard replay', '', 'Synthetic inputs. H.264 and HEVC produced the same decisions.',
           'Hidden means the Dashboard layer was withdrawn.', '',
           'Slot assignments alone cannot establish optical visibility.', '',
           '| Time (ms) | Scenario | Map | Assistance | Map check | Decision | Output |',
           '|---:|---|---|---|---|---|---|']
for label, item in zip(scenarios, reviews['h264']):
    summary.append('| {at} | ' + label + ' | {mapping[map]} | {mapping[assistance]} | {mapping[mapCheck]} | {reason} | {output} |')
    summary[-1] = summary[-1].format(**item)
summary.extend(['', '## Dashboard cue', '', '![Map with exit cue](observed-0.svg)', '',
                '## BMW cue active', '', '![Map layer alone](observed-3.svg)', '',
                'The underlying BMW cue is outside this layer.', ''])
(root/'build/observed-review.md').write_text('\n'.join(summary))
