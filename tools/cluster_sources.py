"""Compare selected literal AVB source labels without inferring active video streams."""
import argparse
import json
from pathlib import Path
import re
import zlib

from scene_inventory import read_verified

IMAGES={
    '030_016_002':'1897b1ac3547d33d01908b46d20f1748a0945cc2f210b0f9f128bb10d16b72c5',
    '036_010_004':'d0de764ca251f753ebb7a18b1a3a10c35286cf3a63149eefdb1dde90e637d4f8'
}


def audit(directory):
    results={}
    for build,digest in IMAGES.items():
        data=read_verified(directory/f'swfl_000056e5.bin.{build}',digest)
        results[build]={}
        for name in ('logInfo.bin','AVBSourceSinkMGU.bin'):
            path=('/usr/share/audiomanager/'+name+'\0').encode()
            if data.count(path)!=1:
                raise ValueError('Ambiguous source record')
            payload=zlib.decompress(memoryview(data)[data.index(path)+len(path)+27:])
            # Stop at the known suffix. The next serialized field can start
            # with a printable byte, which is not part of the name.
            sources=re.findall(rb'AVB_MGU_[a-zA-Z0-9_]+?_Kombi',payload)
            results[build][name]=dict(clusterLabels=sorted({x.decode() for x in sources}),
                widgetLabel=bool(re.search(rb'AVB_MGU_[a-zA-Z0-9_]*widget',payload,re.I)))
    return results


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory',type=Path)
    print(json.dumps(audit(parser.parse_args().directory),indent=2))
