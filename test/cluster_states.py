"""Check the label groups in the verified G4.1 exports."""
import json
from pathlib import Path
import sys

states = json.loads(Path(sys.argv[1]).read_text())
assert not states['vehicleVerified']
assert states['map']==['RMMiddle_Navi_Timeline','RMMiddle_Navi_WithoutTimeline']
assert states['timelineLock']==['Locked','Unlocked']
assert states['lanes']==['Extended','Reduced']
assert {'r1.LdmAcc_On.r.LdmAcc_Visible','r1.LdmAcc_On.r.LdmAcc_Invisible',
        'r2.LdmAcc_FadeInst','r2.LdmAcc_FadeNormal'} <= set(states['acc'])
assert states['filterLabels']=={'Ki':True,'Hud':True}
assert {'SmallPopupActive','BigPopupActive','WidgetActive','ListActive'} <= set(states['panel'])
assert 'Timer_RightContentLock' in states['panelLock']
print('Map and timeline, ACC visibility, lane modes and panel lock labels verified')
