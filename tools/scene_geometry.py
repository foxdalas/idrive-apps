"""Cross-check G4.1 local scene transforms and texture coordinates. No display output."""
import argparse
import json
from pathlib import Path
import re
import struct
from scene_inventory import ROOT, read_verified

DIGEST = 'f03f2e960a4d4570fd1ec480ef95a09cf0e2d665c4ec8dbc3b41fd392b436a9d'
GROUP = 'FAS|NavigationContainer|'
RIGHT = 'revmeter|RevPanelContainer|ContentOnTop|'
PATHS = ('Navigation|NaviMask','Navigation|NaviMask|navicontent',
         'Navigation|NaviMask|junctionview_mesh','FSR_SA|fsr_plane',
         GROUP+'NaviBBGuidingLabels', GROUP+'NaviBBGuidingLabelsDCS', GROUP+'NaviBBLaneGuiding',
         RIGHT+'RightContentWidgetBBM', RIGHT+'RightContentListeBBM')


def buffers(pack):
    table, = struct.unpack_from('<Q',pack,49)
    count, = struct.unpack_from('<I',pack,table)
    for i in range(count):
        kind,key,size,compressed,pos,length = struct.unpack_from('<I16s4I',pack,table+4+36*i)
        if kind==1 and not compressed and size in (32,48):
            yield key,pack[pos+length-size:pos+length]


def geometry(scene, resources, shape):
    # Join the geometry handle to its consecutive vertex and UV bindings.
    suffix = ('|'+shape+'_Geometry').encode()
    if scene.count(suffix)!=1:
        raise ValueError('Ambiguous geometry '+shape)
    handle, = struct.unpack_from('<I',scene,scene.index(suffix)+len(suffix)+20)
    marker = struct.pack('<II',handle,1)
    pairs = []
    for hit in re.finditer(re.escape(marker),scene):
        p = hit.end()
        if scene[p+24:p+32] != struct.pack('<II',handle,2):
            continue
        pos = resources.get(scene[p:p+16])
        uv = resources.get(scene[p+32:p+48])
        if pos and uv:
            pairs.append((pos,uv))
    (pos,uv), = pairs
    vertices = list(struct.iter_unpack('<fff',pos))
    if len(vertices)!=4 or len(uv)!=32:
        raise ValueError('Unexpected plane format')
    x,_,z = zip(*vertices)
    return dict(span=[max(x)-min(x),max(z)-min(z)],uv=list(struct.iter_unpack('<ff',uv)))


def translations(scene):
    # Inferred record layout for this verified export. A path's node handle
    # indexes the pair table, not the vector stream directly.
    seed = struct.pack('<IIfffIIfff',2,0,-0.,0.,-0.,2,1,-0.,0.,-0.)
    if scene.count(seed)!=1:
        raise ValueError('Ambiguous transform sequence')
    begin = scene.index(seed)
    transforms = {}
    last = -1
    for p in range(begin,len(scene)-19,20):
        kind,index,x,y,z = struct.unpack_from('<IIfff',scene,p)
        if kind>2 or index<last:
            break
        if index>last+1 or kind in transforms.setdefault(index,{}):
            raise ValueError('Invalid transform group')
        transforms[index][kind]=[x,y,z]
        last=index
    pairs = dict(struct.iter_unpack('<II',scene[begin-8*len(transforms):begin]))
    if len(pairs)!=len(transforms) or set(pairs.values())!=set(transforms):
        raise ValueError('Transform mapping is not one to one')
    result={}
    for name in PATHS:
        path=ROOT+name.encode()
        token=struct.pack('<I',len(path))+path
        if scene.count(token)!=1:
            raise ValueError('Ambiguous scene path '+name)
        node,=struct.unpack_from('<I',scene,scene.index(token)+len(token))
        result[name]=transforms[pairs[node]][0]
    return result


def audit(path):
    data=read_verified(path,DIGEST)
    cursor=0x20002+77*64
    resources,scenes={},{}
    for p in range(0x20002,cursor,64):
        size=int.from_bytes(data[p:p+4],'big')
        name=data[p+4:p+64].split(b'\0')[0].decode().split('/')[-1]
        item=data[cursor:cursor+size]
        cursor+=size
        if name.endswith('.ramres'):
            for key,raw in buffers(item):
                if resources.setdefault(key,raw)!=raw:
                    raise ValueError('Conflicting resource contents')
        if name.endswith('_Main.ramscene'):
            scenes[name]=item
    result={}
    for name,scene in scenes.items():
        mask='navimask_MSPORTShape' if name.startswith('M_GmbH') else 'navimaskShape'
        result[name]=dict(localVectors=translations(scene),planes={
            key:geometry(scene,resources,shape) for key,shape in [
                ('map','navicontentShape'),('mask',mask),('junction','junctionview_meshShape'),
                ('assistance','fsr_planeShape')]})
    return dict(variants=result,vehicleVerified=False,sourceTransform=None)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('resources',type=Path)
    print(json.dumps(audit(parser.parse_args().resources),indent=2))
