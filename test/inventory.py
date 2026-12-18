from pathlib import Path
import subprocess
import json
import tempfile

def header(version):
    return '<header xmlns="test"><SD SI="ProcessClass">swfl</SD><SD SI="Identifier">000056e8</SD>' + \
        '<SD SI="Version">'+version+'</SD></header>'

with tempfile.TemporaryDirectory() as directory:
    path = Path(directory) / 'header.xml'
    command = ['python3','tools/inventory.py',path,'--fields','-']
    lines = ('DisplayDataServer2/1/FunctionalLibraryData/LdmAccBars\n'
             'DisplayDataServer/1/FunctionalLibraryData/CruiseCtrlSpeedHUD\n'
             'DisplayDataServer2/1/FunctionalLibraryData/LdmIconStateFake\n')
    for version, expected in [('030_016_002',['CruiseCtrlSpeedHUD']),
                              ('036_010_004',['LdmAccBars']),('999_000_000',None)]:
        path.write_text(header(version))
        result = json.loads(subprocess.check_output(command,input=lines.encode()))
        assert result.get('present') == expected and not result['vehicleVerified']
    path.write_text(header('036_010_004').replace('</header>','<SD SI="Version">030_016_002</SD></header>'))
    assert subprocess.run(command, input=b'',capture_output=True).returncode != 0
print('Version separation, missing fields and ambiguous header checks passed')

# Identical names in neighboring manager definitions must not leak across lists.
import runpy
inventory = runpy.run_path('tools/scene_inventory.py')
interfaces = inventory['FIELDS']
proxies = {'test.'+key:'*' for key in interfaces}
bundle = ''
for key in interfaces:
    fields = ['projectedGuidanceActive']
    if key == 'AndroidAutoProjectedManager':
        fields.append('isVideoStreaming')
    values = ','.join('{n:"'+x+'"}' for x in fields)
    bundle += 'this.if_name="test.'+key+'",this.valueNames=['+values+']'
inspect = inventory['selected_fields']
result = inspect(proxies, bundle)
assert result['CarPlayManager']['bundleFields'] == ['projectedGuidanceActive']
assert 'isVideoStreaming' in result['AndroidAutoProjectedManager']['bundleFields']
for invalid in ('', bundle+bundle):
    try:
        inspect(proxies, invalid)
    except ValueError:
        continue
    raise AssertionError('Missing or ambiguous stock interface')
print('Projection fields isolated by manager and ambiguous definitions rejected')
