"""Offline regression and negative checks against local verified SWFL images."""
import json
from pathlib import Path
import sys
import zlib

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
from projection_contract import GUIDANCE, IMAGE, PROJECTED, audit, check_contract, read_verified


def main(image, directory):
    report = audit(image, directory)
    assert report['providerObservable'] and report['providerValues']['CAR_PLAY'] == 1
    assert len(report['jsLiteralCounts']) == 6
    assert report['screenInputs']['requestProjectedScreen'] == {'url': 'Utf8D'}
    assert report['screenInputs']['configureScreen'] == {
        'widthPixels': 'UInt16', 'heightPixels': 'UInt16'}
    for name, counts in report['jsLiteralCounts'].items():
        client = report['stockClients'].get(name)
        for key in ('requestProjectedScreen', 'configureScreen'):
            assert counts[key] == int(client is not None)
            if client:
                assert key in client['CarPlayManager']['methods']
        for key in ('requestStream', 'resizeStream', 'setStreamStatus', 'setVideoStatus',
                    'alternateDisplayUuid', 'GetDisplaySource', 'instrumentcluster/map', 'showETA'):
            assert counts[key] == 0
    for client in report['stockClients'].values():
        assert client['guidanceWildcard']
        assert client['Guidance']['methods'] == client['ProjectedModeGuiding']['methods'] == []
        assert {'streamStatusChanged', 'guidingProvider'} <= set(client['Guidance']['optional'])
        assert 'streamCommandChanged' in client['ProjectedModeGuiding']['optional']
    markers = report['carplayMarkers']
    assert all(m['commandEvent'] and m['alternateHandler'] and m['h264AvbLiteral']
               for m in markers.values())
    assert not markers['030_016_002']['videoAttribute']
    assert markers['036_010_004']['videoAttribute']

    catalog = json.loads(zlib.decompress(read_verified(image, IMAGE)[10937317:]))
    guidance = catalog['interfaces'][GUIDANCE]
    projected = catalog['interfaces'][PROJECTED]
    other, = [k for k in catalog['datatypes'] if k.endswith('.ProjectedModeStreamConfig')
              and 'androidauto' in k]
    for obj, replacement in (
        (guidance['methods']['requestStream']['inputs'][0], other),
        (projected['fields']['videoStatus'], report['matchedTypes']['setStreamStatus']),
        (guidance['events']['streamStatusChanged']['outputs'][0], report['matchedTypes']['setVideoStatus']),
    ):
        original = obj['dataRef']
        obj['dataRef'] = replacement
        try:
            check_contract(catalog)
        except ValueError:
            pass
        else:
            raise AssertionError('Accepted unrelated type ' + replacement)
        finally:
            obj['dataRef'] = original
    print('Projection contract OK, three incompatible type substitutions rejected')


if __name__ == '__main__':
    main(Path(sys.argv[1]), Path(sys.argv[2]))
