"""Offline cross-check of BMW navigation declarations and CarPlay diagnostics."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import zlib

IMAGES = {
    '030_016_002': '57352fa4baee52b96fc42ed2dc3d0c9f4b274be3234e6169cebd597ac980419a',
    '036_010_004': '9cadb8169b8f8f0d5f11ac8bdd4a4473e2e53e60e7dfb0ab165c084c7ead23e2',
}
CATALOG = '960014da9e2c8fb39f03e992c90aba26cdb83e711785571564d9df27671ce3eb'
NAV = 'de.bmw.infotainment.navigation.'
T = NAV + 'GuidingTypes.'


def verified(path, digest):
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError('Unrecognized image ' + path.name)
    return data


def check(condition, message):
    if not condition:
        raise ValueError(message)


def member(types, ref, name):
    while ref:
        item = types[ref]
        for field in item.get('members', []):
            if field['name'] == name:
                return field['dataRef']
        ref = item.get('extends')
    raise ValueError('Missing field ' + name)


def contract(catalog):
    interfaces, types = catalog['interfaces'], catalog['datatypes']
    guidance = interfaces[NAV + 'guiding.Guidance']['fields']
    projected = interfaces[NAV + 'projectedmodeguiding.ProjectedModeGuiding']
    dart = guidance['conclusiveDart']
    check('getter' in dart and 'notifier' in dart, 'No observable dart')
    union = member(types, dart['dataRef'], 'maneuver')
    argument, = projected['methods']['updateEventsOnRoute']['inputs']
    check(argument['dimension'] == 1 and argument['dataRef'] == union == T+'GuidanceEventUnion',
          'Different event types')
    lanes = projected['fields']['currentLaneGuiding']
    check('getter' in lanes and lanes['dataRef'] == guidance['currentLaneGuiding']['dataRef']
          == T+'CurrentLaneGuiding', 'Lane contract changed')
    variants = {}
    for kind, field in [('intersection','direction'), ('branch','branchType'), ('roundabout','exitNumber')]:
        ref = member(types, union, kind)
        check(types[ref]['extends'] == T+'GuidancePanel', 'Missing panel base')
        uid = member(types, ref, 'uid')
        check(types[uid]['dataRef'] == 'UInt64', 'Unexpected identifier')
        for key in ('unreliable', 'combinedManeuverType', 'maneuverRestriction'):
            member(types, ref, key)
        distance = member(types, ref, 'formattedDistance')
        unit = member(types, distance, 'unit')
        check(unit == NAV+'CommonTypes.DistanceUnit', 'Wrong unit namespace')
        variants[kind] = {field: member(types, ref, field).split('.')[-1]}
    return dict(variants=variants, displayUnits=types[unit]['items'],
                externalUnits=types[NAV+'externalize.commontypes.CommonTypes.DistanceUnit']['items'],
                projectedDartField='conclusiveDart' in projected['fields'])


def evidence(data):
    path = b'/usr/bin/carplay\0'
    check(data.count(path) == 1, 'Ambiguous CarPlay program')
    program = zlib.decompress(memoryview(data)[data.index(path)+len(path)+27:])
    names = re.findall(rb'[ -~]{6,}', program)
    def same(*terms):
        return any(all(term in name for term in terms) for name in names)
    for converter in (b'cinemoToCapi(', b'cinemoToRoundabout('):
        check(same(b'navi_handler::', converter, b'IapRouteGuidanceUpdate&',
                   b'IapRouteGuidanceManeuverInformation&', b'ManeuverOrdinal',
                   b'GuidingTypes::GuidanceEventID', b'GuidingTypes::GuidanceEventUnion&'),
              'Unconfirmed converter signature')
    check(same(b'CINEMO_IAP_ROUTE_GUIDANCE_DISPLAY_UNITS', b'navigation::CommonTypes::DistanceUnit&'),
          'Unconfirmed distance conversion')
    for kind in (b'Branch', b'Intersection', b'Roundabout'):
        check(same(b'fillFormattedDistanceOfOtherGuidancePanel', b'GuidingTypes::'+kind+b']'),
              'Missing panel distance evidence')
    return dict(converterSignatures=True, updateMarker=b'updateEventsOnRouteAsync' in names,
                laneConversion=same(b'convert to CAPI LaneGuiding', b'eventOnRoute'),
                remainingDistance=same(b'distanceRemainingToNextManeuver'),
                intervalDistance=same(b'distanceBetweenManeuver'),
                dartLiteral=b'ConclusiveDart' in program)


def audit(image, directory):
    catalog = json.loads(zlib.decompress(verified(image, CATALOG)[10937317:]))
    result = contract(catalog)
    result['programs'] = {build: evidence(verified(directory/('swfl_000056e8.bin.'+build), digest))
                          for build, digest in IMAGES.items()}
    result['liveDeliveryVerified'] = False
    return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('catalog_image', type=Path)
    parser.add_argument('carplay_directory', type=Path)
    args = parser.parse_args()
    print(json.dumps(audit(args.catalog_image, args.carplay_directory), indent=2))
