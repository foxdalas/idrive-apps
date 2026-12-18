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


def mappings(data):
    path=b'/mnt/dataro/data/hmi/app/hmimappings/mappings.pbm\0'
    if data.count(path)!=1:
        raise ValueError('Ambiguous HMI mapping resource')
    raw=zlib.decompress(data[data.index(path)+len(path)+27:])
    text=subprocess.check_output(['protoc','--decode_raw'],input=raw)
    # Keep the enclosing template name. Generic media, HUD and IC templates
    # have similar property names but are distinct records.
    wanted={'LT_State_IC_Widget','LT_Table_IC_MediaWidget','LT_Progressbar_IC_MediaWidget_TrackProgress',
            'LT_Table_IC_DriveInfoWidget','LT_Table_IC_EfficiencyConsumptionWidget',
            'LT_Table_IC_SportInstruments_GForce','LT_Table_MediaWidgetSmall','LT_Table_MediaWidgetBig'}
    result={}
    offsets=[]
    for block in re.split(rb'\n(?=\d+ \{)',text):
        match=re.search(rb'^  3 \{\n    2: "(\w+)"\n  \}',block,re.M)
        if not match:
            continue
        name=match[1].decode()
        labels={x.decode() for x in re.findall(rb'^      2: "(\w+)"$',block,re.M)}
        if {'PositionOffsetX','PositionOffsetY'}<=labels:
            offsets.append(name)
        if name not in wanted and not name.startswith(('LT_State_IC_', 'LT_State_HUDH_')) and not any(
                term in name for term in ('Roadbook','LaneGuidance','GuidingPanel')):
            continue
        if name in result:
            raise ValueError('Duplicate template '+name)
        result[name]=sorted(labels)
    return result,sorted(offsets)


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
    properties,offsets=mappings(data)
    return dict(build='001_034_044',properties=properties,offsetTemplates=offsets,nonempty=scanned,empty=empty,literalMatches=sorted(hits),
                templates=sorted(templates,key=lambda t:t['record']),runtimeMapping=None)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('image',type=Path)
    print(json.dumps(audit(parser.parse_args().image),indent=2))
