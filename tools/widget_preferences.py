"""Check the shape of the widget preference schema in a verified offline MGU image."""
import argparse
import json
from pathlib import Path
import zlib

from scene_inventory import read_verified

DIGEST='b391b20d04b7bc4c1254a9d37986a373bdf0a3af20d23b783c30213102931922'


def audit(image):
    data=read_verified(image,DIGEST)
    path=b'/usr/share/persistency.d/hmi/hmi_5000/hmi_icwidgets_1.0.json\0'
    if data.count(path)!=1:
        raise ValueError('Ambiguous widget preference schema')
    schema=json.loads(zlib.decompress(data[data.index(path)+len(path)+27:]))
    widgets=schema['properties']['WidgetConfiguration']
    item=widgets['items']
    return dict(build='036_010_004',collection=widgets['type'],item=item['type'],
                fields={key:value['type'] for key,value in item['properties'].items()},
                required=sorted(item['required']),observedValues=None)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('image',type=Path)
    print(json.dumps(audit(parser.parse_args().image),indent=2))
