"""Synthetic selection, call and restoration. Numbers have no vehicle meaning."""
import runpy

summarize=runpy.run_path('tools/widget_observations.py')['summarize']


def sample(at,applet=1,state=2,epoch=1,occupant='widget',label='media'):
    obs=dict(at=at,epoch=epoch,AppletID=applet,StateID=state)
    return dict(at=at,epoch=epoch,widget=obs,visual=obs.copy(),occupant=occupant,label=label)


call=sample(2,occupant='call')
call['visual']['StateID']=3
stale=sample(6)
stale['widget']['at']=5
invalid=sample(7,applet=True)
missing=sample(8,epoch=2)
missing['visual']['epoch']=1
trace=dict(software='036_010_004',samples=[
    sample(1),call,sample(3,applet=4,occupant='call'),sample(4,applet=4,label='trip'),
    sample(5,label='efficiency'),stale,invalid,missing,sample(9,state=2**31,epoch=2)])
result=summarize(trace)
assert result['unclassified']==3
first,second,third=result['groups']
assert first['visibleLabels']==['efficiency','media'] and first['multipleLabels']
assert first['differentContext']==1 and first['sameContext']==2
assert second['visibleLabels']==['trip'] and second['seenDuringInterruption']
assert third['unknownContext']==1 and not third['seenDuringInterruption']
for bad in [dict(trace,software='001_034_044'),dict(trace,samples=[sample(1),sample(1)]),
            dict(trace,samples=[sample(1,epoch=2),sample(2)])]:
    try:
        summarize(bad)
    except ValueError:
        continue
    raise AssertionError('Invalid widget trace accepted')
print('Widget identity, optical conflicts, stale observations and session boundaries passed')
