"""Cross-check label evidence across three distinct firmware families."""
import json
from pathlib import Path
import sys

legacy,programs,cluster=[json.loads(Path(arg).read_text()) for arg in sys.argv[1:]]
assert legacy['build']=='001_034_044' and legacy['runtimeMapping'] is None
assert (legacy['nonempty'],legacy['empty'],legacy['literalMatches'])==(173,1,[])
rows=legacy['templates']
assert [r['record'] for r in rows]==[49455,49458,49475,49492,49503,50095]
assert [r['children'] for r in rows]==[[49445],[49488],[49457,49485,49448,49471],[49499],[49495],[50096]]
assert [r['package'] for r in rows]==['uicardriveinfo.pba']*5+['hmiicwidgetmedia.pba']
assert rows[3]['labels']==rows[4]['labels']==['LT_Table_IC_SportInstruments_GForce']
assert rows[0]['labels']==['LT_Table_IC_DriveInfoWidget']
assert rows[1]['labels']==['LT_Table_IC_EfficiencyConsumptionWidget']
assert 'LT_Label_IC_ConsumptionHistory_Figure' in rows[2]['labels']
assert rows[5]['labels']==['LT_Table_IC_MediaWidget']
markers=lambda build:programs['diagnostics'][build]['widgetMarkers']
assert not any(markers('030_016_002').values())
assert {k for k,v in markers('036_010_004').items() if v}=={
    'Get CurrentICWidget','Get CurrentICGraphicalContext','HMIContext2Proxy','VisualContext2'}
assert cluster['widgetMarkers']==dict(AppletID=False,StateID=True,currentICWidget=False,
                                     LT_State_IC_Widget=False,RightContentWidgetBBM=True)
print('Six legacy records, two CarPlay builds and G4.1 right panel labels verified separately')
