"""Cross-check local vectors and plane bindings in all six resource variants."""
import json
from pathlib import Path
import sys

report=json.loads(Path(sys.argv[1]).read_text())
assert report['sourceTransform'] is None and not report['vehicleVerified']
scenes=list(report['variants'].values())
assert len(scenes)==6 and all(item==scenes[0] for item in scenes)
for key,span in [('map',[1088,480]),('mask',[1088,480]),('junction',[506,420]),('assistance',[704,480])]:
    plane=scenes[0]['planes'][key]
    assert plane['span']==span and plane['uv']==[[0,0],[1,0],[1,1],[0,1]]
vectors=scenes[0]['localVectors']
labels='FAS|NavigationContainer|NaviBBGuidingLabels'
assert vectors[labels]==vectors[labels+'DCS']==[-253,0,-179]
assert vectors['Navigation|NaviMask']==[6,0,0]
assert vectors['Navigation|NaviMask|navicontent']==[0,0,-14]
assert vectors['FSR_SA|fsr_plane']==[0,0,-20]
print('Six variants, 24 full texture bindings and matching local guidance vectors verified')
model=scenes[0]['translationOnly']
assert model['mapXZ']==model['maskXZ']==[0,0,1088,480]
assert model['guardXZ']==[298,42,790,170] and model['flippedGuardXZ']==[298,310,790,438]
assert model['junction']==dict(rectXZ=[291,5,797,425],mapOverlap=[506,420],
    guardOverlap=[492,128],flippedGuardOverlap=[492,115],widestSide=291,tallestEnd=55,guardFitsElsewhere=False)
assert model['assistance']==dict(rectXZ=[186,-6,890,474],mapOverlap=[704,474],
    guardOverlap=[492,128],flippedGuardOverlap=[492,128],widestSide=198,tallestEnd=6,guardFitsElsewhere=False)
print('Translation-only model checked for both vertical orientations and alternate cue positions')
