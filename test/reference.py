"""Check a pinned, independently obtained startup fixture. No network or vehicle access."""
import hashlib
import os
from pathlib import Path
import struct
import subprocess
import sys

data = Path(sys.argv[1]).read_bytes()
digest = hashlib.sha1(b'blob %d\0' % len(data) + data).hexdigest()
if digest != 'd7d59cc55454d2818ad0e84614747afe1530ac76':
    raise ValueError('Unexpected fixture revision')
result = subprocess.run(['build/replay','--le32-timestamps'],input=data,capture_output=True)
assert result.returncode == 2 and b'frames=4 restarts=1' in result.stderr
packets = []
while data:
    length, = struct.unpack_from('<I', data)
    packets.append(data[4:4+length])
    data = data[4+length:]
assert len(packets) == 10 and len(set(p[8:12] for p in packets)) == 2
assert [p[12] & 31 for p in packets if p[1] & 128] == [7,8]
frames = subprocess.check_output([os.environ.get('FFMPEG','ffmpeg'),'-v','error','-xerror',
                                  '-f','h264','-i','-','-f','framemd5','-'],input=result.stdout)
assert b'1920x900' in frames
hashes = [line.split(b',')[-1] for line in frames.splitlines() if not line.startswith(b'#')]
assert len(hashes) == 4 and len(set(hashes)) == 1
print('Startup fixture verified. Four identical frames, 1920 x 900. No confirmed map.')
