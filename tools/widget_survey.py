"""Count exact widget labels in a fixed sample of offline MGU application data."""
import argparse
import json
from pathlib import Path
import re
import zlib

from scene_inventory import read_verified

LABELS=('PositionOffsetX','PositionOffsetY','LT_State_IC_Widget','LT_Table_IC_MediaWidget',
        'LaneGuiding_ReducedCCM','mappings.pbm')
RECORD=re.compile(rb'\x00\x00\x50\x12(.{2})\x00\x00\x00\x00.{82}(/[^\x00]{1,250})\x00',re.S)


def count(data):
    counts=dict.fromkeys(LABELS,0)
    total=0
    for hit in RECORD.finditer(data):
        size=int.from_bytes(data[hit.start()+16:hit.start()+20],'little')
        if not size or int.from_bytes(hit[1],'little')!=len(hit[2]):
            continue
        payload=zlib.decompress(memoryview(data)[hit.end()+27:])
        if len(payload)!=size:
            raise ValueError('Unexpected application record size')
        total+=1
        for label in counts:
            if label.encode() in payload or label.encode() in hit[2]:
                counts[label]+=1
    return dict(records=total,matchingRecords=counts)


def survey(directories):
    samples=json.loads(Path(__file__).with_name('widget_samples.json').read_text())
    report={}
    for name,digest in samples.items():
        paths={(directory/name).resolve() for directory in directories if (directory/name).is_file()}
        if len(paths)!=1:
            raise ValueError(f'Expected one copy of {name}, found {len(paths)}')
        path=paths.pop()
        report[name]=count(read_verified(path,digest))
    return report


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directories',type=Path,nargs='+')
    print(json.dumps(survey(parser.parse_args().directories),indent=2))
