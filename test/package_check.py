import json
from pathlib import Path
from xml.etree import ElementTree as ET
import re

def load(path):
    return json.loads(Path(path).read_text())

component, = load('mgu-repo.json')['components']
app = Path(component['path'])
manifest = load(app / 'mgu-app.json')
package = app / manifest['tree']
meta = load(package / 'package.json')
rhmi = package / 'rhmiData'
desc = load(rhmi / 'application.json')['application']
assert component['id'] == manifest['id'] == meta['name'] == desc['name']
assert desc['version'] == meta['version'] == manifest['version']
assert component['mguHmi'] == meta['mguHmi'] == ['ID7']
for path in package.rglob('*.json'):
    load(path)
entry, = desc['entryPoints']
common = rhmi / 'variantGroups/Common'
assert load(common / 'texts/en_GB.json')[entry['textId']] == 'Dashboard'
assert (common / 'images' / entry['icon']).read_bytes().startswith(b'\x89PNG')
screen, = desc['uiDescriptions']
nodes = load(rhmi / screen['uiDescriptionFilePath'])['containers']['1']['components']
xml = ET.parse(rhmi / screen['applicationFilePath'])
assert {c.get('id'): c.get('type') for c in xml.iter('component')} == {i:v['type'] for i,v in nodes.items()}
allowed = set(manifest['sdk']) | {'./'+Path(m).name for m in manifest['modules']}
for module in manifest['modules']:
    body = (app / module).read_text()
    assert set(re.findall(r"require\('([^']+)'\)", body)) <= allowed
print('Dashboard source package metadata and module links passed')
