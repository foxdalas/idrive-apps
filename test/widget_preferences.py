"""Check the widget preferences independently from layout and runtime identity."""
import json
from pathlib import Path
import sys

report=json.loads(Path(sys.argv[1]).read_text())
assert report['build']=='036_010_004' and report['observedValues'] is None
assert report['collection']=='array' and report['item']=='object'
assert report['fields']==dict(id='integer',UUID='string',ENABLED_ROAD='boolean',
                              ENABLED_SPORT='boolean',ENABLED_TRACK='boolean')
assert report['required']==sorted(report['fields'])
print('Road, Sport and Track preference flags verified without assuming live values')

sources=json.loads(Path(sys.argv[2]).read_text())
assert set(sources)=={'030_016_002','036_010_004'}
for records in sources.values():
    assert set(records)=={'logInfo.bin','AVBSourceSinkMGU.bin'}
    for item in records.values():
        assert item['clusterLabels']==['AVB_MGU_CarPlay_Kombi','AVB_MGU_JunctionView_Kombi','AVB_MGU_MapViewer_Kombi']
        assert not item['widgetLabel']
print('Two source lists and two diagnostic records agree on three cluster source labels')
