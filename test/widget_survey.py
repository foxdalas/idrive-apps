"""Check the legacy positive control separately from later partial inventories."""
import json
from pathlib import Path
import sys

samples=json.loads(Path(sys.argv[1]).read_text())
assert len(samples)==19
legacy=samples['swfl_000056a7.bin.001_034_044']
assert legacy['records']==406
assert legacy['matchingRecords']=={
    'PositionOffsetX':1,'PositionOffsetY':1,'LT_State_IC_Widget':3,
    'LT_Table_IC_MediaWidget':2,'LaneGuiding_ReducedCCM':1,'mappings.pbm':2}
for build,count,total in [('030_016_002',4,1837),('036_010_004',14,4868)]:
    group={k:v for k,v in samples.items() if k.endswith(build)}
    assert len(group)==count and sum(v['records'] for v in group.values())==total
    assert not any('000056a7' in name for name in group)
    for result in group.values():
        assert result['matchingRecords']==dict.fromkeys(legacy['matchingRecords'],0)
print('Legacy positive control and 6,705 later records verified. No matching modern HMI Core image.')
