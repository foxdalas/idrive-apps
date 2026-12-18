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

props=legacy['properties']
assert props['LT_State_IC_Widget']==['BackgroundVisible','PositionOffsetX','PositionOffsetY']
media,=rows[5]['labels']
assert len(props[media])==12
assert {'Text1stRow_Text','Text2ndRow_Text','Text2ndRow_Visible','Text3rdRow_Text',
        'Coverart_Graphic','CoverBackgroundVisible','Progress_Progress','Progress_TimeTag'}<=set(props[media])
assert props['LT_Progressbar_IC_MediaWidget_TrackProgress']==['Opacity','Progress','TimeStamp_Text']
assert {'Distance_TextValueNumber','AVGSpeed_TextValueNumber'}<=set(props[rows[0]['labels'][0]])
assert 'ConsumptionScale' in props[rows[1]['labels'][0]]
assert {'GForceVisible','GraphicPower_Small','GraphicBoost_Small'}<=set(props[rows[3]['labels'][0]])
for suffix in ('Small','Big'):
    assert props['LT_Table_MediaWidget'+suffix]!=props[media]
print('Widget offsets and separate cluster media, trip, consumption and sport property names verified')

offsets=legacy['offsetTemplates']
assert len(offsets)==len(set(offsets))==32
assert sorted(t.removeprefix('LT_State_IC_') for t in offsets if t.startswith('LT_State_IC_'))==[
    'Call','Detail','Popup','SourceBar','Speech','Widget','XOffroad']
assert props['LT_State_IC_Overlay']==['BackgroundOverlayVisible']
assert props['LT_Label_Nav_LaneGuidance']==['Graphic','GraphicVisible']
assert {'FontSize','IndentLeft','LaneGuidanceVisible'}<=set(props['LT_Label_Nav_MainMap_CurrentRoad_And_LaneGuidance'])
assert not any('Roadbook' in t or 'LaneGuidance' in t for t in offsets)
print('Legacy offsets distinguished from lane guidance and IC overlay properties')
