"""Check static projection type relationships without running any MGU code."""
import argparse
import io
import json
from pathlib import Path
import re
import tarfile
import zlib

from mgu_layouts import BUILDS
from oap_audit import IMAGE, STOCK, describe
from scene_inventory import read_verified

MANAGER = 'de.bmw.infotainment.a4a.carplay.CarPlayManager'
NAV = 'de.bmw.infotainment.navigation.'
GUIDANCE = NAV + 'guiding.Guidance'
PROJECTED = NAV + 'projectedmodeguiding.ProjectedModeGuiding'


def single(values):
    value, = values
    return value


def check_contract(catalog):
    interfaces, types = catalog['interfaces'], catalog['datatypes']
    guidance, projected = interfaces[GUIDANCE], interfaces[PROJECTED]

    def argument(interface, method):
        return single(interface['methods'][method]['inputs'])['dataRef']

    def event(interface, name):
        return single(interface['events'][name]['outputs'])['dataRef']

    command = types[event(projected, 'streamCommandChanged')]
    if command['type'] != 'union':
        raise ValueError('Expected command union')
    alternatives = {m['name']: types[m['dataRef']]['members'] for m in command['members']}
    pairs = {}
    for method in ('requestStream', 'resizeStream'):
        config = single(alternatives[method])
        if config['name'] != 'config' or config['dataRef'] != argument(guidance, method):
            raise ValueError('Incompatible ' + method)
        pairs[method] = config['dataRef']
    if (guidance['methods']['stopStream']['inputs'] or
            alternatives['stopStream'] != [{'name': 'dummy', 'dataRef': 'Bool'}]):
        raise ValueError('Stop payload changed')
    pairs['setStreamStatus'] = argument(projected, 'setStreamStatus')
    pairs['setVideoStatus'] = argument(guidance, 'setVideoStatus')
    if pairs['setStreamStatus'] != event(guidance, 'streamStatusChanged'):
        raise ValueError('Stream status mismatch')
    if pairs['setVideoStatus'] != projected['fields']['videoStatus']['dataRef']:
        raise ValueError('Video status mismatch')
    provider = guidance['fields']['guidingProvider']
    content = interfaces[GUIDANCE + 'RenderedContent']['events']['viewContentChanged']['outputs']
    rendered = single(x['dataRef'] for x in content if x['dataRef'].endswith('.RenderedContent'))
    manager = interfaces[MANAGER]
    screen_inputs = {name: {p['name']: p['dataRef'] for p in manager['methods'][name]['inputs']}
                     for name in ('configureScreen', 'requestProjectedScreen', 'requestNativeScreen')}
    return dict(screenInputs=screen_inputs, matchedTypes=pairs, stopPlaceholder=True,
                providerValues=types[provider['dataRef']]['items'],
                providerObservable=all(k in provider for k in ('getter', 'notifier')),
                renderedFields=[m['name'] for m in types[rendered]['members']])


def stock_clients(data):
    clients = {}
    mentions = {}
    for offset in STOCK:
        with tarfile.open(fileobj=io.BytesIO(zlib.decompress(data[offset:])), mode='r:gz') as package:
            name, _, manifest = describe(package, 'package/' if offset == 17216617 else '')
            js = '\n'.join(package.extractfile(f).read().decode() for f in package
                           if f.isfile() and f.name.endswith('.js'))
            mentions[name] = {key: js.count(key) for key in (
                'requestStream', 'resizeStream', 'setVideoStatus', 'setStreamStatus',
                'streamCommandChanged', 'requestProjectedScreen', 'configureScreen',
                'alternateDisplayUuid', 'GetDisplaySource', 'instrumentcluster/map', 'showETA')}
            if not name.startswith('oap-cdc-2018@'):
                continue
            proxies = manifest['proxies']
            clients[name] = dict(guidanceWildcard=proxies[GUIDANCE] == '*',
                                 projectedMethods=proxies[PROJECTED]['methods'])
            for interface in (GUIDANCE, PROJECTED, MANAGER):
                short = interface.split('.')[-1]
                definition = single(re.findall('class ' + short + r'Definition\{(.*?)this.proxyType=', js))
                if '"' + interface + '"' not in definition:
                    raise ValueError('Unexpected proxy definition')
                instance = single(re.findall(
                    r'getNewProxy\(new \w+\.' + short + r'Definition,"([^"]+)"\)', js))
                clients[name][short] = dict(instance=instance,
                    methods=json.loads(single(re.findall(r'this.functionNames=(\[.*?\])', definition))),
                    events=json.loads(single(re.findall(r'this.broadcastNames=(\[.*?\])', definition))),
                    optional=re.findall(r'(\w+):!0', definition.split('this.optionalAre=')[1]))
    if len(clients) != 2:
        raise ValueError('Expected two CDC versions')
    return clients, mentions


def subscriptions(data):
    path = b'/usr/bin/carplay\0'
    if data.count(path) != 1:
        raise ValueError('Ambiguous CarPlay record')
    program = zlib.decompress(data[data.index(path)+len(path)+27:])
    # Require the proxy and its payload in one runtime type name.
    names = [s for s in re.findall(rb'[ -~]+', program)
             if s.startswith(b'N7carplay') and b'ProjectedModeGuidingProxyBase' in s]
    return dict(commandEvent=any(b'CapiEventSubscription' in s and all(
                    b'ProjectedMode' + op + b'StreamCommand' in s
                    for op in (b'Request', b'Resize', b'Stop')) for s in names),
                videoAttribute=any(b'CapiAttributeSubscription' in s and b'VideoStatusType' in s
                                   for s in names),
                alternateHandler=b'AlternateDisplays::onStreamCommandChanged(' in program,
                h264AvbLiteral=bool(re.search(rb'avb://[^\0 ]+mime_type=video/H264', program)))


def audit(image, directory):
    data = read_verified(image, IMAGE)
    result = check_contract(json.loads(zlib.decompress(data[10937317:])))
    result['stockClients'], result['jsLiteralCounts'] = stock_clients(data)
    result['carplayMarkers'] = {build: subscriptions(read_verified(
        directory / ('swfl_000056e8.bin.' + build), digest)) for build, digest in BUILDS.items()}
    return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('image', type=Path)
    parser.add_argument('directory', type=Path)
    args = parser.parse_args()
    print(json.dumps(audit(args.image, args.directory), indent=2))
