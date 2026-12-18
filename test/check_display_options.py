"""Check the two local MGU CarPlay programs and both 036 option sets."""
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
from mgu_layouts import alternate_evidence, measure, presentation_options


def main(directory):
    report = measure(directory)
    options = report['options036']
    assert options['carplay.conf'] == options['carplay_bmw_m.conf'] == {
        'drawOutsideSafeArea': False,
        'showUI': {'showCompass': 'user', 'showETA': 'yes', 'showSpeedLimit': 'no'}}
    for build, entry in report['diagnostics'].items():
        evidence = entry['alternate']
        assert evidence['operations'] == ['GetDisplaySource', 'ShowUI', 'StopUI', 'ForceKeyframe']
        older = build == '030_016_002'
        for key in ('phoneCapability', 'clusterVariant', 'routeStart', 'routeStop', 'videoStop'):
            assert entry['lifecycle'][key], (build, key)
        for key in ('nativeGuidance', 'nativeContextClose', 'decoderTimeout',
                    'keyFrameTimeout', 'recoveryLimit'):
            assert entry['lifecycle'][key] != older, (build, key)
        for key in ('repositoryUrl', 'safeResolution'):
            assert evidence[key] == older
        for key in ('memberUrl', 'areaProvider', 'rightHandConfig', 'showUiOptions'):
            assert evidence[key] != older

    split = alternate_evidence(b'p->ShowUI(mShowUiUrl.c_str())\0alternateDisplayUuid()\0')
    assert not split['operations'] and not split['memberUrl']
    for value in ('showETA=yes&showETA=no', 'showETA=', 'showETA', ''):
        try:
            presentation_options({'SHOW_UI_OPTIONS': value, 'DRAW_UI_OUTSIDE_SAFE_AREA': False})
        except ValueError:
            continue
        raise AssertionError('Accepted malformed options')
    print('Both MGU programs, both option sets and five negative cases passed')


if __name__ == '__main__':
    main(Path(sys.argv[1]))
