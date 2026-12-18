"""Read only cluster rectangle measurements from two verified offline 000056E8 images."""
import argparse
import hashlib
import json
from pathlib import Path
import zlib
from urllib.parse import parse_qsl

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


def presentation_options(options):
    pairs = parse_qsl(options['SHOW_UI_OPTIONS'], keep_blank_values=True, strict_parsing=True)
    if not pairs or len(dict(pairs)) != len(pairs) or any(not k or not v for k, v in pairs):
        raise ValueError('Ambiguous UI options')
    outside = options['DRAW_UI_OUTSIDE_SAFE_AREA']
    if type(outside) is not bool:
        raise ValueError('Invalid safe area policy')
    return dict(showUI=dict(pairs), drawOutsideSafeArea=outside)


def alternate_evidence(program):
    # Match each operation and the alternate display selector in the same string.
    strings = program.split(b'\0')
    def matches(operation, argument=b''):
        return any(argument in s and b'alternateDisplayUuid()' in s
                   for s in strings if b'->' + operation + b'(' in s)
    return dict(operations=[op for op in ('GetDisplaySource', 'ShowUI', 'StopUI', 'ForceKeyframe')
                            if matches(op.encode())],
                repositoryUrl=matches(b'ShowUI', b'alternateDisplayUrl()'),
                memberUrl=matches(b'ShowUI', b'mShowUiUrl.c_str()'),
                areaProvider=b'SetVideoParams(config::video::create(displayAreaProvider))' in program,
                safeResolution=b'SetVideoParams(config::video::create(safeAreaResolution))' in program,
                rightHandConfig=b'DisplayAreaProvider::setRightHandDriveConfiguration(' in program,
                showUiOptions=b'SHOW_UI_OPTIONS' in program)


def lifecycle(program):
    # Keep route updates separate from alternate video, even on a single phone.
    markers = {
        'phoneCapability': 'Alternate Displays feature not supported by Mobile Device.',
        'clusterVariant': 'The provided IC variant does not support 2nd video screen',
        'routeStart': 'RouteGuidanceService::startRouteGuidanceUpdate(',
        'routeStop': 'RouteGuidanceService::stopRouteGuidanceUpdate(',
        'videoStop': 'AlternateDisplays::stopStream(',
        'nativeGuidance': 'AlternateDisplays::onNativeGuidance(',
        'nativeContextClose': 'Closing Alternate Displays: Graphical Context= NATIVE',
        'decoderTimeout': 'AlternateDisplays::onDecoderTimeout(',
        'keyFrameTimeout': 'AlternateDisplays::onKeyFrameTimeout(',
        'recoveryLimit': 'Exceeded max. attempts to recover stream. Alternate Displays disabled.',
    }
    return {key: value.encode() in program for key, value in markers.items()}


def measure(directory):
    layouts = {}
    diagnostics = {}
    profiles036 = {}
    options036 = {}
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
            alternate=alternate_evidence(program), lifecycle=lifecycle(program),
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
            options036[name] = presentation_options(config['OPTIONS'])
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
    return dict(layouts=layouts, options036=options036, profiles036=profiles036, diagnostics=diagnostics,vehicleVerified=False)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory',type=Path)
    report = measure(parser.parse_args().directory)
    if report['layouts'] != json.loads(Path('tools/sim/layouts.json').read_text()):
        raise SystemExit('Simulator dimensions differ from the verified cluster profiles')
    print(json.dumps(report,indent=2))
