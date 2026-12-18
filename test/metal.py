"""Conformance test for the macOS GPU path using local synthetic inputs only."""
from io import BytesIO
import hashlib
import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

from PIL import Image, ImageChops

build = Path('build')
renderer = build / 'metal-replay'
ff = [os.environ.get('FFMPEG', 'ffmpeg'), '-v', 'error', '-xerror', '-y']
size = (1088, 480)
stride = 4 * size[0] * size[1]


def artwork(compact):
    js = """
const {cue}=require('./apps/foxdalas_dashboard/src/map');
const turn=require('./test/fixtures/exit.json').turn;
process.stdout.write('<svg xmlns="http://www.w3.org/2000/svg" width="460" height="96" '+
  'viewBox="314 58 460 96">'+cue(turn,true,process.argv[1]==='compact')+'</svg>');
"""
    svg = subprocess.check_output(['node', '-e', js, 'compact' if compact else 'full'])
    return Image.open(BytesIO(subprocess.check_output(['rsvg-convert'], input=svg))).convert('RGBA')


# Each expected outcome is independent of the C++ layer decision.
# 0 means transparent, 1 map only, 2 detailed, 3 compact.
cases = [
    (2, {}), (3, {'cue': 3}), (1, {'phoneClear': 0}), (1, {'stockClear': 0}),
    (0, {'assist': 1}), (0, {'warning': 1}), (0, {'grant': 0}), (2, {}),
    (0, {'bmw': 1}), (1, {'cueAge': 430}), (0, {'videoAge': 650}),
    (0, {'sampleAge': 300}), (1, {'inset': 43}), (2, {'inset': 42}),
    (0, {'epoch': 2, 'videoEpoch': 1}), (1, {'epoch': 2, 'cueEpoch': 1}),
    (3, {'epoch': 2, 'cue': 3}), (0, {'epoch': 2, 'fresh': 0}),
    (1, {'epoch': 2, 'routeClear': 0}), (2, {'epoch': 2}),
    (1, {'epoch': 2, 'guiding': 0, 'cue': 0})
]


def row(index, *, epoch=1, videoEpoch=None, cueEpoch=None, grant=1, fresh=1,
        guiding=1, bmw=0, assist=0, warning=0, routeClear=1, phoneClear=1,
        stockClear=1, inset=40, cue=2, videoAge=0, sampleAge=0, cueAge=0):
    now = 1000 + index * 200
    fields = [now, epoch, now-sampleAge, grant, fresh, 1, guiding, 1, bmw, assist, warning,
              0, inset, 1088, 480-inset, routeClear, phoneClear, stockClear,
              videoEpoch or epoch, now-videoAge, cue, cueEpoch or epoch, now-cueAge, 650, 300, 430]
    return (' '.join(map(str, fields)) + '\n').encode()


def movie(source, codec, output):
    subprocess.run(ff + ['-r', '5', '-f', codec, '-i', source, '-c:v', 'copy',
                         '-tag:v', 'hvc1' if codec == 'hevc' else 'avc1', output], check=True)


def encode_png(image):
    data = BytesIO()
    image.save(data, format='PNG')
    payload = data.getvalue()
    digest = hashlib.sha256(payload).hexdigest()
    (root/(digest+'.png')).write_bytes(payload)
    return digest


def describe(options):
    reasons = [
        ('phoneClear', 0, 'Phone cue present'),
        ('stockClear', 0, 'BMW cue present'),
        ('assist', 1, 'Assistance view'),
        ('warning', 1, 'Warning takeover'),
        ('grant', 0, 'Display grant lost'),
        ('bmw', 1, 'BMW route active'),
        ('cueAge', 430, 'Turn expired at 430 ms'),
        ('videoAge', 650, 'Video expired at 650 ms'),
        ('sampleAge', 300, 'Ownership expired at 300 ms'),
        ('inset', 43, 'Only 15 px above turn'),
        ('inset', 42, '16 px above turn'),
        ('videoEpoch', 1, 'Video from previous session'),
        ('cueEpoch', 1, 'Turn from previous session'),
        ('fresh', 0, 'Cluster state unknown'),
        ('routeClear', 0, 'Route crosses turn area'),
        ('guiding', 0, 'Free drive'),
        ('cue', 3, 'Compact guidance')
    ]
    return next((label for key, value, label in reasons if options.get(key) == value), 'Detailed guidance')


def verify(work, name, sequence):
    reference = work / 'source.bgra'
    rendered = work / 'rendered.rgba'
    timeline = b''.join(row(i, **options) for i, (_, options) in enumerate(sequence))
    args = [renderer, work/'clip.mov', work/'atlas.rgba', reference]
    with rendered.open('wb') as out:
        subprocess.run(args, input=timeline, stdout=out, check=True, timeout=30)
    assert reference.stat().st_size == rendered.stat().st_size == len(sequence)*stride
    review = []
    with reference.open('rb') as original, rendered.open('rb') as output:
        for i, (mode, _) in enumerate(sequence):
            raw = original.read(stride)
            decoded = Image.frombytes('RGBA', size, raw, 'raw', 'BGRA')
            expected = decoded.copy() if mode else Image.new('RGBA', size)
            if mode >= 2:
                expected.alpha_composite(cues[mode], (314, 58))
            actual = Image.frombytes('RGBA', size, output.read(stride))
            extrema = ImageChops.difference(expected, actual).getextrema()
            assert extrema[3][1] == 0 and max(high for low, high in extrema[:3]) <= int(mode >= 2), (name, i, extrema)
            if name == 'hevc':
                review.append(dict(reason=describe(sequence[i][1]),
                                   layer=['Cleared','Map only','Map + turn','Map + turn'][mode],
                                   source=encode_png(decoded), output=encode_png(actual)))
    print(name, len(sequence), 'GPU frames matched the CPU reference')
    if name == 'hevc':
        # Use the verified synthetic images only.
        subprocess.run(ff + ['-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', '1088x480', '-r', '2',
                             '-i', rendered, '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
                             '-movflags', '+faststart', work/'preview.mp4'], check=True)
        shifted = timeline.replace(b'\n1200 ', b'\n1201 ', 1)
        assert shifted != timeline
        for bad in (timeline.splitlines()[0]+b' trailing\n', row(0)+row(0), row(0),
                    timeline+row(len(sequence)), shifted):
            result = subprocess.run(args, input=bad, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, timeout=30)
            assert result.returncode == 1, result.stderr
            if bad == shifted:
                assert b'timestamps differ' in result.stderr
        (work/'review.json').write_text(json.dumps(review))


cues = {2: artwork(False), 3: artwork(True)}
with TemporaryDirectory(dir=build) as temp:
    root = Path(temp)
    (root/'atlas.rgba').write_bytes(cues[2].tobytes()+cues[3].tobytes())
    for fmt in ['h264', 'hevc']:
        movie(build/('drive.'+fmt), fmt, root/'clip.mov')
        verify(root, fmt, cases)
    with (build/'sample.rtp').open('rb') as packets, (root/'replay.h264').open('wb') as stream:
        subprocess.run([build/'replay'], stdin=packets, stdout=stream, check=True)
    movie(root/'replay.h264', 'h264', root/'clip.mov')
    verify(root, 'RTP replay', cases[:8])
    frames = build/'metal-frames'
    frames.mkdir(exist_ok=True)
    for image in root.glob('*.png'):
        image.replace(frames/image.name)
    (root/'preview.mp4').replace(build/'metal-preview.mp4')
    (root/'review.json').replace(build/'metal-review.json')
