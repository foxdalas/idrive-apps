import hashlib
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
# Keep both unmodified font files and their license tied to the same 2.1.5 release.
font_hashes = {
    'LiberationSans-Regular.ttf': '76d04c18ea243f426b7de1f3ad208e927008f961dc5945e5aad352d0dfde8ee8',
    'LiberationSans-Bold.ttf': '788abee4c806d660e8aee46689dd8540cd4bb98da03dcc9d171ce3efd99a9173',
    'LICENSE_LIBERATION': '93fed46019c38bbe566b479d22148e2e8a1e85ada614accb0211c37b2c61c19b',
}
for name, digest in font_hashes.items():
    path = package / 'fonts' / name
    assert hashlib.sha256(path.read_bytes()).hexdigest() == digest, f'Unexpected font release file: {path}'
assert set(meta['files']) == {'package.json','manifest.json','permissions.json','config',
                              'rhmiData','fonts','javascript'}
assert all((package / key).exists() for key in meta['files'] if key != 'javascript')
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
profile=load('tools/rhmi_properties.json')
assert profile['sdk']==meta['dependencies']['oap-sdk']
ids=profile['componentProperties']
for element in xml.iter('component'):
    properties=nodes[element.get('id')]['properties']
    assert set(properties)<=set(ids), f'Unsupported RHMI property on component {element.get("id")}'
    expected={str(ids[key]):str(prop['value']) for key,prop in properties.items()}
    actual=element.findall('property')
    assert len(actual)==len(expected) and {e.get('id'):e.get('value') for e in actual}==expected
allowed = set(manifest['sdk']) | {'./'+Path(m).name for m in manifest['modules']}
for module in manifest['modules']:
    body = (app / module).read_text()
    assert set(re.findall(r"require\('([^']+)'\)", body)) <= allowed
print('Dashboard source package metadata and module links passed')
