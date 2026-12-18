"""Generate short looping route clips without the flashing marker used by decoder tests."""
import os
from pathlib import Path
import subprocess

ffmpeg = os.environ.get('FFMPEG', 'ffmpeg')
source = Path('test/fixtures/map.svg').read_text()
path = 'M450 337Q450 278 504 266L845 198'
frames = []
for i in range(20):
    pulse = (f'<path d="{path}" fill="none" stroke="#adf1ff" stroke-width="8" '
             f'stroke-dasharray="30 70" stroke-linecap="round" stroke-dashoffset="{-5*i}"/>')
    svg = source.replace('</svg>', pulse+'</svg>')
    frames.append(subprocess.check_output(['rsvg-convert'], input=svg.encode()))
# The terminal sample is separate from the animated route loop.
free = source.replace('id="routeLine"', 'id="routeLine" display="none"').replace(
    'id="vehicleMarker"', 'id="vehicleMarker" display="none"').replace(
    'id="positionDot" display="none"', 'id="positionDot"')
frames.append(subprocess.check_output(['rsvg-convert'], input=free.encode()))
for fmt, encoder in [('h264','libx264'), ('hevc','libx265')]:
    extra = ['-x265-params', 'pools=none:frame-threads=1:log-level=error:bframes=0'] if fmt == 'hevc' else []
    subprocess.run([ffmpeg, '-v', 'error', '-y', '-f', 'image2pipe', '-framerate', '5',
                    '-c:v', 'png', '-i', '-', '-pix_fmt', 'yuv420p', '-c:v', encoder,
                    '-threads', '1', '-preset', 'ultrafast', *extra, '-f', fmt, 'build/drive.'+fmt],
                   input=b''.join(frames), check=True)
