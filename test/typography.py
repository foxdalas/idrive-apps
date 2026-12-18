"""Measure SVG text against local Liberation Sans fonts. Check the bundled files used by the bench."""
import json
from pathlib import Path
import subprocess
import sys
import xml.etree.ElementTree as ET
from PIL import ImageFont

app = Path('apps/foxdalas_dashboard')
font_dir = app / 'package/fonts'
assert (font_dir / 'LICENSE_LIBERATION').is_file()
if len(sys.argv) > 1:
    font_dir = Path(sys.argv[1])
else:
    for style in ['Regular', 'Bold']:
        actual = subprocess.check_output(['fc-match', '-f', '%{file}', 'Liberation Sans:style='+style])
        assert Path(actual.decode()).samefile(font_dir / ('LiberationSans-'+style+'.ttf')), actual
    assert subprocess.check_output([sys.executable, 'tools/metrics.py']) == (app / 'src/metrics.js').read_bytes()
regular = ImageFont.truetype(str(font_dir / 'LiberationSans-Regular.ttf'), 23)
bold = ImageFont.truetype(str(font_dir / 'LiberationSans-Bold.ttf'), 41)
assert regular.getname()[0] == bold.getname()[0] == 'Liberation Sans'
samples = ['Exit 12 · C-31', 'Avinguda de la Granvia de l’Hospitalet', 'Площадь Революции',
           'Carrer de Pau Claris', 'Via Júlia', 'Münchner Straße']
samples += [chr(i)*50 for i in [*range(33,127), *range(1040,1104)]]
script = """
const map = require('./apps/foxdalas_dashboard/src/map');
const samples = JSON.parse(require('fs').readFileSync(0,'utf8'));
for (const road of samples)
  for (const lanes of [null, 'right'])
    console.log(JSON.stringify(map.cue({kind:'exit',road,meters:999000,lanes},true)));
"""
lines = subprocess.check_output(['node','-e',script],input=json.dumps(samples).encode()).splitlines()
assert len(lines) == len(samples)*2
for i, line in enumerate(lines):
    cue = ET.fromstring(json.loads(line))
    amount, road = cue.findall('text')
    assert regular.getlength(road.text or '') <= (169 if i%2 else 280), road.text
    assert bold.getlength(amount.text) < 182
print('Measured',len(lines),'label and lane combinations')

compact = ImageFont.truetype(str(font_dir / 'LiberationSans-Bold.ttf'), 37)
script = """
const map = require('./apps/foxdalas_dashboard/src/map');
for (const meters of [0,1,99,888,999,1000,8888,9999,10000,888000,999000])
  console.log(JSON.stringify(map.cue({kind:'exit',meters,road:'Hidden',lanes:'right'},true,true)));
"""
for line in subprocess.check_output(['node','-e',script]).splitlines():
    cue=ET.fromstring(json.loads(line))
    amount,=cue.findall('text')
    assert compact.getlength(amount.text)<=146, amount.text
    assert cue.get('data-layout')=='compact'
print('Compact cue distance and unit widths passed')
