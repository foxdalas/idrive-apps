"""Audit IC widget template labels in a verified legacy HMI data image."""
import argparse
import json
from pathlib import Path
import re
import subprocess
import zlib

from scene_inventory import read_verified

DIGEST='170d93d6aada02bbf4ea7b12137577f16a660be5c773ee6d8d65339f09260988'
LABEL=b'LT_State_IC_Widget'


def audit(image):
    data=read_verified(image,DIGEST)
    scanned=empty=0
    templates=[]
    hits=set()
    for path in re.finditer(rb'/mnt/dataro/data/hmi/app/([^\0]{1,140}\.pba)\0',data):
        size=int.from_bytes(data[path.start()-76:path.start()-72],'little')
        if not size:
            empty+=1
            continue
        payload=zlib.decompress(memoryview(data)[path.end()+27:])
        if len(payload)!=size:
            raise ValueError('HMI record length mismatch')
        scanned+=1
        for label in (b'RightContentWidgetBBM', b'currentICWidget', b'AppletID'):
            if label in payload:
                hits.add(label.decode())
        if LABEL not in payload:
            continue
        # The schema is not supplied. Field 2 is a candidate local identifier,
        # never a verified runtime StateID. Preserve hierarchy and duplicates.
        raw=subprocess.check_output(['protoc','--decode_raw'],input=payload)
        for block in raw.split(b'\n1 {'):
            if LABEL not in block:
                continue
            parent,=re.findall(rb'^  2: (\d+)$',block,re.M)
            children=re.findall(rb'^      2: (\d+)$',block,re.M)
            labels=sorted(set(x.decode() for x in re.findall(rb'LT_(?:Table|Label)_IC_\w+',block)))
            if not labels or not children:
                raise ValueError('Unrecognized widget hierarchy')
            templates.append(dict(package=Path(path[1].decode()).name,record=int(parent),
                                  children=list(map(int,children)),labels=labels))
    return dict(build='001_034_044',nonempty=scanned,empty=empty,literalMatches=sorted(hits),
                templates=sorted(templates,key=lambda t:t['record']),runtimeMapping=None)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('image',type=Path)
    print(json.dumps(audit(parser.parse_args().image),indent=2))
