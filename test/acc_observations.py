"""Synthetic catalogue samples. No captured vehicle identifiers or measurements."""
import json
from pathlib import Path
import runpy

module = runpy.run_path('tools/acc_observations.py')
summarize = module['summarize']
base = {'epoch':1,'at':0,module['FUNCTION']:'XCC_AKTIV',
        'valueRequestSpeed':420,'displayGapChoice':2,'displayRequestSpeed':1,'displayXCC':12}
trace = dict(software='036_010_004',samples=[
    base, dict(base,at=20,displayGapChoice=3),
    dict(base,at=50,valueRequestSpeed=4095,displayGapChoice=15,displayXCC=4095,
         displayRequestSpeed=15,activeFunctionDriverAssistenceSystemLDM='SIGNAL_UNBEFUELLT'),
    dict(base,at=70), dict(base,epoch=2,at=801,valueRequestSpeed=0),
    dict(at=820,epoch=2)])
result = summarize(trace)
assert result['medianInterarrivalMs']==20
assert result['rawChanges']==[dict(at=20,epoch=1,field='displayGapChoice')]
assert len(result['samples'][2]['defaults'])==4 and result['samples'][2]['function'] is None
assert result['samples'][4]['raw']['valueRequestSpeed']==0
assert all(x is None for x in result['samples'][5]['raw'].values())
for key in ['actualRangeMetres','speedUnit','adaptiveCruiseActive','transportLatencyMs']:
    assert result[key] is None
for bad in [dict(trace,software='030_016_002'),dict(trace,samples=[base,base]),
            dict(trace,samples=[dict(base,at=10),dict(base,epoch=0,at=20)])] + [
    dict(trace,samples=[dict(base,**{field:value})]) for field,bits in module['WIDTHS'].items()
    for value in [-1,1<<bits,True,0.1,'1']]:
    try:
        summarize(bad)
    except ValueError:
        continue
    raise AssertionError('Invalid trace accepted')
Path('build/acc-synthetic.json').write_text(json.dumps(trace,indent=2))
print('ACC raw bounds, catalogue defaults and within-session timing passed')
