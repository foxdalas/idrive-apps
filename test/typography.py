"""Measure SVG text against local Liberation Sans fonts. No fonts are bundled."""
import json
from pathlib import Path
import subprocess
import sys
import xml.etree.ElementTree as ET
from PIL import ImageFont

font_dir = Path(sys.argv[1])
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
