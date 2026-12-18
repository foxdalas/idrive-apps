"""Check the label groups in the verified G4.1 exports."""
import json
from pathlib import Path
import sys

states = json.loads(Path(sys.argv[1]).read_text())
assert not states['vehicleVerified']
assert states['navigationOn']==['Both','Map','Timeline']
assert states['assistanceLock']==['Lock','Unlock']
assert states['map']==['RMMiddle_Navi_Timeline','RMMiddle_Navi_WithoutTimeline']
assert states['timelineLock']==['Locked','Unlocked']
assert states['lanes']==['Extended','Reduced']
assert {'r1.LdmAcc_On.r.LdmAcc_Visible','r1.LdmAcc_On.r.LdmAcc_Invisible',
        'r2.LdmAcc_FadeInst','r2.LdmAcc_FadeNormal'} <= set(states['acc'])
assert states['filterLabels']=={'Ki':True,'Hud':True}
assert {'SmallPopupActive','BigPopupActive','WidgetActive','ListActive'} <= set(states['panel'])
assert 'Timer_RightContentLock' in states['panelLock']
print('Map and timeline, ACC visibility, lane modes and panel lock labels verified')

for key,expected in [('Timeline',['NormalView','ReducedView']),('LaneGuiding',['Extended','Reduced'])]:
    group = states['components'][key]
    assert group['modes']==expected and group['unlocks']==expected
    assert group['visibility']==['Hidden','Shown']
    assert group['assets']==['Assets_Loaded','Waiting_for_Assets']
widget=states['components']['Widget']
assert widget['modes']==[] and widget['unlocks']==['']
assert {'Widget','List','PopUp_Big','PopUp_Small'} <= set(states['revContent'])
assert all(fields==['Height','Opacity','Width'] for fields in states['rightProperties'].values())
print('Separate timeline and lane unlock modes, widget properties and popup distinctions passed')

assert states['navigationOn']==['Both','Map','Timeline']
assert states['assistanceLock']==['Lock','Unlock']

events=states['clusterEvents']
common=['Disable','Enable','Off','On']
for name in ['Map','Timeline','LaneGuiding']:
    assert events[name]==common
assert events['SA']==sorted(common+['LatencyExceeded','LatencyOkay'])
assert events['Popup']==common+['Switch_To_Big','Switch_To_Small']
assert events['Widget']==common+['with_JourneyData','without_JourneyData']
assert states['hudEvents']==['Off','On']
assert states['assistanceLimits']==['MaxDropTime','MaxSceneDrops','MaxToleranceTime','MinStabilityTime']
assert states['assistanceTimers']==['MaxToleranceTime_Expired','MinStabilityTime_Expired']
print('Cluster and HUD event families and assistance timer names verified')

assert {'Navi','SA_Popup','DCSM_SA_Proxy'} <= set(states['middleChoices'])
for name in ['Map','Timeline','SA']:
    assert states['logic'][name]==dict(Allowed=['Allowed','Disallowed'],
                                     Unlocked=['Locked','Unlocked'],Shown=['Hidden','Shown'])
    group=states['components'][name]
    assert group['availability']==['Disable','Enable']
    assert group['activability']==['Activable','not_Activable']
    assert group['visibility']==['Hidden','Shown']
assert states['components']['Map']['unlocks']==['','WithoutJunction']
assert states['junctionLock']==['Locked','Unlocked']
assert states['latencyCheck']==['SceneDegraded','SceneNormal','SlotLockedPermanent']
assert states['latencyImage']==['Hide_LatencyError','Show_LatencyError']
print('Map, Timeline and SA logic, junction lock and latency error states verified')
