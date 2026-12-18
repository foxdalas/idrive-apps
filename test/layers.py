"""CPU reference compositor for the native texture selection contract."""
import os
import subprocess
from pathlib import Path
from PIL import Image, ImageChops

out = Path('build')
script = """
const {cue}=require('./apps/foxdalas_dashboard/src/map');
const turn=require('./test/fixtures/exit.json').turn;
process.stdout.write('<svg xmlns="http://www.w3.org/2000/svg" width="460" height="96" '+
  'viewBox="314 58 460 96">'+cue(turn,true)+'</svg>');
"""
svg = subprocess.check_output(['node','-e',script])
subprocess.run(['rsvg-convert','-o',out/'cue.png'],input=svg,check=True)
cue = Image.open(out/'cue.png').convert('RGBA')
assert cue.size == (460,96)
assert cue.getpixel((0,0))[3] == 0
rows = [tuple(map(int,x.split())) for x in subprocess.check_output([out/'layers']).splitlines()]
assert [r[:2] for r in rows] == [(1,2),(1,2),(0,0),(1,0),(1,2),(1,0),(0,0),(1,0)]
size = (1088,480)
stride = 3*size[0]*size[1]
ff = [os.environ.get('FFMPEG','ffmpeg'),'-v','error','-xerror']
for fmt in ('h264','hevc'):
    frames = subprocess.check_output(ff+['-f',fmt,'-i',out/('sample.'+fmt),
                                         '-pix_fmt','rgb24','-f','rawvideo','-'])
    assert len(frames) == len(rows)*stride
    canvas = Image.new('RGBA',size)
    for i,(video,overlay,x,y) in enumerate(rows):
        frame = Image.frombytes('RGB',size,frames[i*stride:(i+1)*stride])
        if video:
            canvas.paste(frame,(0,0))
        else:
            canvas.paste((0,0,0,0),(0,0,*size))
        if overlay:
            canvas.alpha_composite(cue,(x,y))
        if not video:
            assert canvas.getbbox() is None
            continue
        diff = ImageChops.difference(canvas.convert('RGB'),frame).getbbox()
        if overlay:
            assert diff == (314,58,774,154), diff
        else:
            assert diff is None
    print(fmt, 'separate cue, expiry and complete withdrawal verified in pixels')
