"""Read only cluster rectangle measurements from two verified offline 000056E8 images."""
import argparse
import hashlib
import json
from pathlib import Path
import zlib

from scene_inventory import read_verified

BUILDS = {
    '030_016_002':'57352fa4baee52b96fc42ed2dc3d0c9f4b274be3234e6169cebd597ac980419a',
    '036_010_004':'9cadb8169b8f8f0d5f11ac8bdd4a4473e2e53e60e7dfb0ab165c084c7ead23e2',
}
CONFIGS = {
    'carplay.conf':'601f8073c3ac844655e2334c15afd5226f75395e09c3b54574d675292414efb0',
    'carplay_bmw_m.conf':'0064493b34a1d00a226fafb59e1ed53ed07d681368b04a819afe99438997ced5',
}


def rectangle(area, prefix):
    return [area[prefix+'_AREA_'+field] for field in ('OFFSET_X','OFFSET_Y','RESOLUTION_X','RESOLUTION_Y')]


def measure(directory):
    layouts = {}
    diagnostics = {}
    profiles036 = {}
    for build,digest in BUILDS.items():
        data = read_verified(directory/f'swfl_000056e8.bin.{build}',digest)
        def record(name):
            path = name.encode('ascii') + b'\0'
            if data.count(path)!=1:
                raise ValueError(f'Expected one {name} record')
            return zlib.decompress(data[data.index(path)+len(path)+27:])
        program = record('/usr/bin/carplay')
        observer = record('/usr/bin/sdip-ar')
        markers = ['SichtAbsichtDataCollector','ActualDistance','DesiredDistanceSteps','AssistViewSize','DISPLAY_REDUCED']
        diagnostics[build] = dict(
            widgetMarkers={label:label.encode() in program for label in (
                'Get CurrentICWidget','Get CurrentICGraphicalContext','HMIContext2Proxy',
                'VisualContext2','LT_State_IC_Widget','RightContentWidgetBBM')},
            assistanceLabels=[label for label in markers if label.encode() in observer],
            ignoreResize=b'Ignoring resize stream command...' in program,
            nonMResize=b'Not a BMW M. Ignoring resize.' in program,
            viewportFallback=b'Safe area type is no longer Viewport. Setting default layout:' in program,
            viewSafeAreas=b'VIEW_SAFE_AREAS' in program)
        for name,expected in CONFIGS.items():
            path = '/etc/'+name
            if build=='030_016_002':
                if path.encode() in data:
                    raise ValueError('Recheck older configuration')
                continue
            raw=record(path)
            if hashlib.sha256(raw).hexdigest()!=expected:
                raise ValueError('Unrecognized display configuration')
            config = json.loads(raw)
            urls = [config['OPTIONS']['2ND_VIDEO_'+role+'_SUGGEST_URL'] for role in ('MAIN','MAP')]
            if urls != ['maps:/car/instrumentcluster','maps:/car/instrumentcluster/map']:
                raise ValueError('Review cluster URL assumptions')
            for family,profiles in config['SCREENS']['KOMBI_DISPLAY'].items():
                profile, = profiles
                for area in profile['VIEW_SAFE_AREAS']:
                    key = area.get('IC_LAYOUT_TYPE',family)
                    if key in layouts:
                        raise ValueError('Duplicate layout')
                    vx,vy,vw,vh=rectangle(area,'VIEW')
                    sx,sy,sw,sh=rectangle(area,'SAFE')
                    if min(sx-vx,sy-vy,vx+vw-sx-sw,vy+vh-sy-sh)<0:
                        raise ValueError('Safe area falls outside the source view')
                    profiles036[key]=dict(physicalSizeRaw=[profile['PHYSICAL_SIZE_X'],profile['PHYSICAL_SIZE_Y']],
                        nightMode=profile['NIGHT_MODE'],suggestedURLs=urls,
                        localSafe=[sx-vx,sy-vy,sw,sh],relativeOverflow=[max(0,sx+sw-vw),max(0,sy+sh-vh)])
                    layouts[key]=dict(frame=[profile['RESOLUTION_X'],profile['RESOLUTION_Y']],
                                      view=rectangle(area,'VIEW'),safe=rectangle(area,'SAFE'))
    return dict(layouts=layouts, profiles036=profiles036, diagnostics=diagnostics,vehicleVerified=False)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory',type=Path)
    report = measure(parser.parse_args().directory)
    if report['layouts'] != json.loads(Path('tools/sim/layouts.json').read_text()):
        raise SystemExit('Simulator dimensions differ from the verified cluster profiles')
    print(json.dumps(report,indent=2))
