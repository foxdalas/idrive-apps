"""Summarize named display groups from the two exact local reference files."""
import argparse
import hashlib
import io
import json
from pathlib import Path
import re
import tarfile
import zlib

ROOT = b'|HIGH|RL0|ID7|ki_3d_high_ID7|displayAdjust|'
GROUPS = ('Navigation', 'FAS|NavigationContainer', 'FSR_SA',
          'speedometer|ACCContainer', 'FAS|ACCBars_MinStatus_SA',
          'revmeter|RevPanelContainer|ContentOnTop', 'FAS|CCPanelContainer',
          'KI_2D|KI_2D_Telltales')


def read_verified(path, expected):
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != expected:
        raise ValueError(f'Unrecognized reference file {path}')
    return data


def summarize(variants):
    common = set.intersection(*variants.values())
    union = set.union(*variants.values())
    groups = {}
    for branch in GROUPS:
        prefix = branch + '|'
        groups[branch] = {
            'sharedDescendants': sum(p.startswith(prefix) for p in common),
            'distinctDescendants': sum(p.startswith(prefix) for p in union),
            'sharedChildren': sorted(p[len(prefix):] for p in common
                                     if p.startswith(prefix) and '|' not in p[len(prefix):])
        }
    bars = {}
    for root, suffix in [('speedometer|ACCContainer', ''), ('FAS|ACCBars_MinStatus_SA', '_min')]:
        bars[root] = [i for i in range(1, 5) if any(
            p.startswith(root+'|') and p.endswith(f'|bar_{i}{suffix}') for p in common)]
    return dict(variants={k:len(v) for k,v in variants.items()}, common=len(common),
                groups=groups, sharedBarNumbers=bars)


def cluster(path):
    data = read_verified(path, 'f03f2e960a4d4570fd1ec480ef95a09cf0e2d665c4ec8dbc3b41fd392b436a9d')
    # The local resource export has 77 directory records followed by their members.
    variants = {}
    cursor = 0x20002 + 77*64
    for pos in range(0x20002, cursor, 64):
        size = int.from_bytes(data[pos:pos+4], 'big')
        name = data[pos+4:pos+64].split(b'\0')[0].decode().split('/')[-1]
        cursor += size
        if not name.endswith('_Main.ramscene'):
            continue
        member = data[cursor-size:cursor]
        paths = set()
        for match in re.finditer(re.escape(ROOT), member):
            length = int.from_bytes(member[match.start()-4:match.start()], 'little')
            if len(ROOT) < length < 900:
                paths.add(member[match.end():match.start()+length].decode())
        variants[name] = paths
    return summarize(variants)


FIELDS = {
    'CarPlayManager': ('projectedGuidanceActive', 'projectedGuidanceMetadataAvailable',
                       'isVideoStreaming'),
    'AndroidAutoProjectedManager': ('projectedGuidanceActive', 'projectedGuidanceMetadataAvailable',
                                    'isVideoStreaming'),
    'KombiIF': ('statusKombiExternalDisplay', 'statusKombiSelection',
                'statusKombiSelectionAvailability'),
    'FASuS': ('displayDriverAssistenceSystemLongitudinalGuidance',
              'displayDrivingAssistentSystemsMode', 'statusDisplayFASManeuver'),
}


def selected_fields(proxies, bundle):
    # The syntax is specific to these two verified stock bundles. Keep each
    # value list scoped to its exact interface, even for shared field names.
    definitions = re.findall(r'this.if_name="([^"]+)",this.valueNames=\[(.*?)\]', bundle)
    result = {}
    for short, candidates in FIELDS.items():
        matches = [(name, fields) for name, fields in definitions
                   if name.endswith('.' + short) and name in proxies]
        if len(matches) != 1:
            raise ValueError(f'Cannot isolate {short}')
        name, fields = matches[0]
        names = set(re.findall(r'\{n:"([^"]+)"', fields))
        entry = proxies[name]
        result[short] = dict(bundleFields=sorted(names.intersection(candidates)),
                             manifestFields='*' if entry == '*' else
                             sorted(set(entry['attributes']).intersection(candidates)))
    return result


def declarations(path):
    data = read_verified(path, '960014da9e2c8fb39f03e992c90aba26cdb83e711785571564d9df27671ce3eb')
    proxy = 'de.bmw.infotainment.navigation.projectedmodeguiding.ProjectedModeGuiding'
    result = {}
    for offset in (15416452, 16037828):
        with tarfile.open(fileobj=io.BytesIO(zlib.decompress(data[offset:])), mode='r:gz') as package:
            meta = json.load(package.extractfile('package.json'))
            manifest = package.extractfile('manifest.json').read()
            bundle = package.extractfile('bundle.js').read()
        proxies = json.loads(manifest)['proxies']
        entry = proxies[proxy]
        result[meta['version']] = dict(manifestSHA256=hashlib.sha256(manifest).hexdigest(),
                                      sdk=meta['dependencies']['oap-sdk'],
                                      bundleSHA256=hashlib.sha256(bundle).hexdigest(),
                                      interfaces=selected_fields(proxies, bundle.decode()),
                                      attributes=sorted(entry['attributes']),
                                      broadcasts=entry['broadcasts'], methods=entry['methods'])
    return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('resources', type=Path)
    parser.add_argument('telematics', type=Path)
    args = parser.parse_args()
    print(json.dumps(dict(cluster=cluster(args.resources), projectedGuidance=declarations(args.telematics),
                          vehicleVerified=False), indent=2))
