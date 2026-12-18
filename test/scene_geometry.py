"""Cross-check local vectors and plane bindings in all six resource variants."""
import json
from pathlib import Path
import sys

report=json.loads(Path(sys.argv[1]).read_text())
assert report['sourceTransform'] is None and not report['vehicleVerified']
scenes=list(report['variants'].values())
assert len(scenes)==6 and all(item==scenes[0] for item in scenes)
for key,span in [('map',[1088,480]),('mask',[1088,480]),('junction',[506,420]),('assistance',[704,480])]:
    assert scenes[0]['planes'][key]==dict(span=span,uv=[[0,0],[1,0],[1,1],[0,1]])
vectors=scenes[0]['localVectors']
labels='FAS|NavigationContainer|NaviBBGuidingLabels'
assert vectors[labels]==vectors[labels+'DCS']==[-253,0,-179]
assert vectors['Navigation|NaviMask']==[6,0,0]
assert vectors['Navigation|NaviMask|navicontent']==[0,0,-14]
assert vectors['FSR_SA|fsr_plane']==[0,0,-20]
print('Six variants, 24 full texture bindings and matching local guidance vectors verified')
