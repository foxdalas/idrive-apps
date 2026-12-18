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
