"""Compare selected catalogue types and declarations with the staged Dashboard archive."""
import argparse
import hashlib
import io
import json
from pathlib import Path
import tarfile
import zlib

from scene_inventory import read_verified

IMAGE = '960014da9e2c8fb39f03e992c90aba26cdb83e711785571564d9df27671ce3eb'
STOCK = (15416452, 16037828, 16647186, 17216617, 17735977, 18627580)
FIELDS = {
    'CarPlayManager': ['projectedGuidanceActive', 'projectedGuidanceMetadataAvailable'],
    'ProjectedModeGuiding': ['videoStatus', 'currentLaneGuiding', 'currentRoad', 'waypoints'],
    'SichtAbsicht': ['assistViewStatus','widgetConfiguration','operatingState'],
    'KombiIF': ['statusKombiExternalDisplay', 'statusKombiSelection', 'basicConfigKombi',
                'operationConfigKombi','statusConfigurationKombi5'],
    'FASuS': ['displayDriverAssistenceSystemLongitudinalGuidance'],
}


def selected(proxies, interface, field):
    entry = proxies.get(interface)
    if entry == '*':
        return 'wildcard'
    if entry is None:
        return 'no interface'
    if field in entry.get('attributes', {}):
        return 'listed'
    return 'omitted'


def describe(package, prefix):
    def load(name):
        return json.load(package.extractfile(prefix + name))
    meta = load('package.json')
    declaration = load('manifest.json')
    return (meta['name'] + '@' + meta['version'], meta['dependencies']['oap-sdk'], declaration)


def shape(types, ref):
    record = types.get(ref, {})
    return dict(kind=record.get('type', ref), members={
        x['name']: x['dataRef'].split('.')[-1] for x in record.get('members', [])})


def audit(image, archive):
    data = read_verified(image, IMAGE)
    raw = zlib.decompress(data[10937317:])
    catalog = json.loads(raw)
    interfaces, types = catalog['interfaces'], catalog['datatypes']
    apps = []
    for offset in STOCK:
        with tarfile.open(fileobj=io.BytesIO(zlib.decompress(data[offset:])), mode='r:gz') as package:
            apps.append(describe(package, 'package/' if offset == 17216617 else ''))
    with tarfile.open(archive, mode='r:gz') as package:
        dashboard = describe(package, 'apps/foxdalas_dashboard/package/')
        apps.append(dashboard)
    if len(set(name for name, _, _ in apps)) != len(apps):
        raise ValueError('Ambiguous package names')
    details = {}
    for short, fields in FIELDS.items():
        name, = [k for k in interfaces if k.split('.')[-1] == short]
        for field in fields:
            item = interfaces[name]['fields'][field]
            ref = item['dataRef']
            details[short + '.' + field] = dict(
                type=ref.split('.')[-1], getter=bool(item.get('getter',{}).get('id')),
                setter=bool(item.get('setter',{}).get('id')),
                notification=bool(item.get('notifier',{}).get('id')),
                shape=shape(types, ref),
                declarations={key:selected(m['proxies'], name, field) for key, _, m in apps})
    projected, = [v for k, v in interfaces.items() if k.endswith('.ProjectedModeGuiding')]
    command, = projected['events']['streamCommandChanged']['outputs']
    command_type = command['dataRef']
    config_refs = {member['dataRef'] for branch in types[command_type]['members']
                   for member in types[branch['dataRef']]['members'] if member['name'] == 'config'}
    config, = config_refs
    area, = [m['dataRef'] for m in types[config]['members'] if m['name'] == 'safeArea']
    # Follow the event and field references so similarly named types in
    # another namespace cannot silently supply the geometry or lane shape.
    def member(ref, key):
        value, = [m['dataRef'] for m in types[ref]['members'] if m['name'] == key]
        return value
    row = member(projected['fields']['currentLaneGuiding']['dataRef'], 'rows')
    lane = member(row, 'lanes')
    # Method input status and observed channel status have separate types.
    projection, = projected['methods']['setStreamStatus']['inputs']
    channel = member(projected['fields']['videoStatus']['dataRef'], 'streamStatusState')
    fas = interfaces['de.bmw.infotainment.fasus.FASuS']
    longitudinal = fas['fields']['displayDriverAssistenceSystemLongitudinalGuidance']['dataRef']
    signals = {}
    for field in types[longitudinal]['members']:
        if field['name'] not in ('activeFunctionDriverAssistenceSystemLDM','displayGapChoiceMode',
                                 'displayGapInformation','displayGapChoice','displayRequestSpeed',
                                 'valueRequestSpeed','displayXCC'):
            continue
        signals[field['name']] = dict(bits=field['bitWidth'], default=field['defaultValue'],
                                      labels=sorted(types.get(field['dataRef'], {}).get('items', {})))
    assistance = interfaces['de.bmw.infotainment.navigation.sichtabsicht.SichtAbsicht']
    update, = assistance['events']['cyclicSceneUpdate']['outputs']
    scene = update['dataRef']
    ego = member(scene,'egoVehicle')
    cruise = member(ego,'accState')
    status = assistance['fields']['assistViewStatus']['dataRef']
    scene_types = dict(scene=shape(types,scene), ego=shape(types,ego), cruise=shape(types,cruise),
                       timestamp=shape(types,member(scene,'sourceTimeStamp')))
    for parent,key in [(scene,'displayState'),(cruise,'accState'),(cruise,'desiredDistanceSteps'),
                       (cruise,'followingState'),(status,'assistViewSize'),(status,'assistViewContent')]:
        scene_types[key] = sorted(types[member(parent,key)]['items'])
    scene_types['inputModality'] = sorted(types[member(status,'inputModality')]['items'])
    scene_types['splitTypes'] = sorted(name for name, record in types.items()
                                       if 'SPLITSCREEN' in record.get('items', {}))
    kombi, = [v for k,v in interfaces.items() if k.endswith('.KombiIF')]
    choices={}
    for field in ('operationConfigKombi','statusConfigurationKombi5'):
        ref=kombi['fields'][field]['dataRef']
        choices[field]={m['name']:sorted(types.get(m['dataRef'],{}).get('items',{}))
                        for m in types[ref]['members']}
    roles = {}
    for short in ('CarPlayManager','ProjectedModeGuiding','FASuS','KombiIF','RemoteHmiApplication','SichtAbsicht'):
        interface, = [name for name in interfaces if name.split('.')[-1] == short]
        roles[short] = dict(methodCount=len(interfaces[interface]['methods']),
                            dashboardDeclared=interface in dashboard[2]['proxies'],
                            stockDeclarations=sum(interface in m['proxies'] for _,_,m in apps[:-1]))
    declared = {kind:{name: name in interfaces for name in dashboard[2][kind]}
                for kind in ('proxies','services')}
    return dict(catalogSHA256=hashlib.sha256(raw).hexdigest(),
                archiveSHA256=hashlib.sha256(archive.read_bytes()).hexdigest(),
                sdk={name:sdk for name,sdk,_ in apps}, dashboardNamesInCatalog=declared,
                fields=details, command=shape(types, command_type), config=shape(types,config),
                safeArea=shape(types,area), polygon=shape(types,member(area,'polygon')),
                lane=shape(types,lane), directions=sorted(types[member(lane,'directionToFollow')]['items']),
                assistanceScene=scene_types, clusterChoices=choices,
                projectionStates=sorted(types[projection['dataRef']]['items']),
                channelStates=sorted(types[channel]['items']), longitudinal=signals, roles=roles,
                runtimeAccess='unknown', vehicleVerified=False)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('image', type=Path)
    parser.add_argument('--archive', type=Path, default=Path('build/dashboard-source.tar.gz'))
    args = parser.parse_args()
    print(json.dumps(audit(args.image, args.archive), indent=2))
