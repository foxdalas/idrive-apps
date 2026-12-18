"""Compare synchronized HMIContext2 observations with independent panel annotations."""
import argparse
import json
from pathlib import Path


def identity(value, row):
    # A missing or retired observation cannot be carried across an interruption.
    if not isinstance(value,dict) or any(type(value.get(k)) is not int or value[k]!=row[k]
                                         for k in ('epoch','at')):
        return None
    pair=(value.get('AppletID'),value.get('StateID'))
    if all(type(n) is int and -(2**31)<=n<2**31 for n in pair):
        return pair
    return None


def summarize(trace):
    if not isinstance(trace,dict) or trace.get('software')!='036_010_004':
        raise ValueError('Expected the 036_010_004 catalogue')
    samples=trace.get('samples')
    if not isinstance(samples,list) or not samples:
        raise ValueError('Missing samples')
    groups={}
    unknown=0
    previous=-1
    epoch=0
    for row in samples:
        if (not isinstance(row,dict) or type(row.get('at')) is not int or row['at']<=previous
                or type(row.get('epoch')) is not int or row['epoch']<max(1,epoch)):
            raise ValueError('Invalid host time or epoch')
        previous,epoch=row['at'],row['epoch']
        selected=identity(row.get('widget'),row)
        context=identity(row.get('visual'),row)
        occupant=row.get('occupant')
        if selected is None or occupant not in ('widget','call','list','message','blank'):
            unknown+=1
            continue
        key=(epoch,)+selected
        group=groups.setdefault(key,dict(epoch=epoch,AppletID=selected[0],StateID=selected[1],
                                         visibleLabels=set(),interruptions=set(),sameContext=0,
                                         differentContext=0,unknownContext=0,missingLabel=0))
        if occupant=='widget':
            label=row.get('label')
            if isinstance(label,str) and label.strip():
                group['visibleLabels'].add(label.strip())
            else:
                group['missingLabel']+=1
        else:
            group['interruptions'].add(occupant)
        if context is None:
            group['unknownContext']+=1
        elif context==selected:
            group['sameContext']+=1
        else:
            group['differentContext']+=1
    for group in groups.values():
        for key in ('visibleLabels','interruptions'):
            group[key]=sorted(group[key])
        group['multipleLabels']=len(group['visibleLabels'])>1
        group['seenDuringInterruption']=bool(group['interruptions'])
    return dict(unclassified=unknown,groups=list(groups.values()))


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('trace',type=Path)
    print(json.dumps(summarize(json.loads(parser.parse_args().trace.read_text())),indent=2))
