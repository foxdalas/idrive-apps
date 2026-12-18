"""Compare the Dashboard reader to the verified offline 036 catalogue and SDK."""
import io
import json
from pathlib import Path
import subprocess
import sys
import tarfile
import zlib

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
from projection_contract import IMAGE, read_verified, single, stock_clients


def check(path, archive=None):
    data = read_verified(path, IMAGE)
    catalog = json.loads(zlib.decompress(data[10937317:]))
    types = catalog['datatypes']
    spec = json.loads(subprocess.check_output([
        'node', '-p', "JSON.stringify(require('./apps/foxdalas_dashboard/src/navigation_status'))"]))

    def verify_enum(ref, label):
        assert ref.split('.')[-1] == label, ref
        if ref == 'Bool':
            return
        values = {}
        while ref:
            record = types[ref]
            values.update(record['items'])
            ref = record.get('extends')
        assert values == {v: i for i, v in enumerate(spec['enums'][label])}, label

    count = 0
    for interface, fields in spec['fields'].items():
        source = single(v for k, v in catalog['interfaces'].items() if k.endswith('.' + interface))
        for field, expected in fields.items():
            entry = source['fields'][field]
            assert 'getter' in entry, field
            ref = entry['dataRef']
            if isinstance(expected, str):
                verify_enum(ref, expected)
            else:
                members = {m['name']: m['dataRef'] for m in types[ref]['members']}
                for key, label in expected.items():
                    verify_enum(members[key], label)
            count += 1
    assert count == 10
    clients, _ = stock_clients(data)
    for name, client in clients.items():
        optional = client['Guidance']['optional']
        assert ('guidanceStateWithReason' in optional) == name.endswith('@3.32.51')
        assert {'visualizationInKombiNonNaviEnabled', 'junction3dViewInKombiEnabled',
                'guidingPopupsEnabled'} <= set(optional)

    if archive:
        with tarfile.open(archive, mode='r:gz') as package:
            proxies = json.load(package.extractfile(
                'apps/foxdalas_dashboard/package/manifest.json'))['proxies']
        base = json.loads(Path('apps/foxdalas_dashboard/package/manifest.json').read_text())['proxies']
        added = proxies.keys() - base.keys()
        assert {k.split('.')[-1] for k in added} == {'Guidance', 'CarPlayManager'}
        assert len(added) == 2
        for key in added:
            entry = proxies[key]
            short = key.split('.')[-1]
            for client in clients.values():
                assert entry['instances'] == [client[short]['instance']]
            assert not entry['methods']
            for field, mode in entry['attributes'].items():
                assert mode == 'r' and field in spec['fields'][short]
                assert 'getter' in catalog['interfaces'][key]['fields'][field]
        print('Staged instance names match both CDC bundles and all requested fields have getters')

    with tarfile.open(fileobj=io.BytesIO(zlib.decompress(data[16647186:])), mode='r:gz') as package:
        assert json.load(package.extractfile('package.json'))['dependencies']['oap-sdk'] == '24.10.2'
        sdk = package.extractfile('javascript/app.js').read()
        assert b'require("oap-sdk/src/someip/someipBuilders").buildTypedProxy' in sdk
        for marker in (b'proxy.init=', b'proxy.waitUntilAvailable=', b'proxy.shutdown='):
            assert marker in sdk
        assert b'attributeData.getter&&(proxy[attributeName].getValue=(timeoutMs=>' in sdk
        assert b'proxy._someIpProxy.getValue(attributeName,timeoutMs)' in sdk
    print('Ten catalogue getters, enum values, optional CDC fields and SDK getter shape verified')


if __name__ == '__main__':
    check(Path(sys.argv[1]), *sys.argv[2:])
