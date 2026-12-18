"""Generate two GOPs. Compare every decoded frame before and after RTP replay."""
import os
import re
import struct
import subprocess
from pathlib import Path

ffmpeg = [os.environ.get('FFMPEG', 'ffmpeg'), '-v', 'error', '-xerror']
out = Path('build')


def hashes(codec, data):
    raw = subprocess.check_output(ffmpeg + ['-f', codec, '-i', '-', '-f', 'framemd5', '-'], input=data)
    return [line.split(b',')[-1] for line in raw.splitlines() if not line.startswith(b'#')]


def render(codec, path, status=0):
    run = subprocess.run(['python3', 'tools/video.py', codec, path, 'test/fixtures/exit.json'],
                         stdout=subprocess.PIPE)
    assert run.returncode == status
    if status:
        assert not run.stdout
    else:
        assert b'id="guidance"' in run.stdout
        (out / (codec + '.svg')).write_bytes(run.stdout)


def packets(data):
    groups = []
    for nal in re.split(b'\x00\x00\x00?\x01', data):
        if not nal:
            continue
        if nal[0] & 31 == 9:
            groups.append([])
        if len(nal) <= 500:
            groups[-1].append(nal)
            continue
        for offset in range(1, len(nal), 498):
            flags = (128 if offset == 1 else 0) | (64 if offset + 498 >= len(nal) else 0)
            groups[-1].append(bytes([(nal[0] & 224) | 28, flags | (nal[0] & 31)]) +
                              nal[offset:offset + 498])
    assert len(groups) == 8
    return groups


def track(groups, drop=None, reconnect=None):
    records = bytearray()
    seq = 65530
    for i, group in enumerate(groups):
        if i == reconnect:
            seq = 40777
        for j, payload in enumerate(group):
            seq = (seq + 1) & 65535
            if (i, j) == drop:
                continue
            pt = 224 if j == len(group) - 1 else 96
            source = 2 if reconnect is not None and i >= reconnect else 1
            records.extend(struct.pack('!HBBHII', len(payload)+12, 128, pt, seq, i*18000, source))
            records.extend(payload)
    return bytes(records)


for codec, encoder in [('h264', 'x264'), ('hevc', 'x265')]:
    path = out / ('sample.' + codec)
    params = 'aud=1:keyint=4:min-keyint=4:scenecut=0:repeat-headers=1:bframes=0'
    if codec == 'hevc':
        params += ':pools=none:frame-threads=1:log-level=error'
    subprocess.run(ffmpeg + ['-y', '-loop', '1', '-framerate', '5', '-i', 'build/map.png',
                            '-vf', 'drawbox=x=180:y=180:w=40:h=40:color=white:t=fill:enable=mod(n\\,2)',
                            '-frames:v', '8', '-pix_fmt', 'yuv420p', '-c:v', 'lib'+encoder,
                            '-preset', 'ultrafast', '-threads', '1', '-'+encoder+'-params', params,
                            '-f', codec, str(path)], check=True)
    data = path.read_bytes()
    expected = hashes(codec, data)
    assert len(expected) == 8 and expected[0] != expected[1]
    render(codec, path)
    if codec == 'hevc':
        continue
    groups = packets(data)
    index = next(j for j, p in enumerate(groups[0]) if p[0] & 31 == 28 and p[1] == 5)
    for stream, wanted, changes in [(track(groups), expected, 0),
                           (track(groups, drop=(0, index)), expected[4:], 0),
                           (track(groups, reconnect=2), expected[:2]+expected[4:], 1),
                           (track(groups, drop=(2, 0)), expected[:2]+expected[4:], 0)]:
        run = subprocess.run(['build/replay'], input=stream, capture_output=True, check=True)
        assert ('ssrc_changes=%d' % changes).encode() in run.stderr.split()
        assert hashes(codec, run.stdout) == wanted
    # Alternate recording convention: the marker flags configuration packets.
    source = track(groups)
    recording32 = bytearray()
    while source:
        size = int.from_bytes(source[:2], 'big')
        packet = bytearray(source[2:2+size])
        source = source[2+size:]
        packet[1] = 224 if packet[12] & 31 in (7, 8) else 96
        recording32.extend(struct.pack('<I', size) + packet)
    timed = subprocess.run(['build/replay', '--le32-timestamps'],
                           input=recording32, capture_output=True)
    assert timed.returncode == 2  # last group still open
    assert hashes(codec, timed.stdout) == expected[:-1]
    for broken in [recording32[:-1], b'\0\0\1\0', b'\0\0\0']:
        assert subprocess.run(['build/replay','--le32-timestamps'], input=broken,
                              capture_output=True).returncode == 1
    recording = out / 'sample.rtp'
    recording.write_bytes(track(groups, reconnect=6))
    render('rtp-h264', recording, 2)
    recording.write_bytes(track(groups))
    render('rtp-h264', recording)
    for invalid in [b'\x00', track(groups)[:-1]]:
        assert subprocess.run(['build/replay'], input=invalid, stdout=subprocess.DEVNULL).returncode == 1
print('Video replay, loss, source switch, withdrawal and both decoders passed')
