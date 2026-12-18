"""Regression checks for the exact local OAP catalogue and stock archives."""
import hashlib
import json
from pathlib import Path
import sys

report = json.loads(Path(sys.argv[1]).read_text())
assert report['catalogSHA256'] == 'a892d3143d75477fe573718beec33e837f7ac6a64a900dbb122ce20660ab2f61'
assert report['archiveSHA256'] == hashlib.sha256(Path('build/dashboard-source.tar.gz').read_bytes()).hexdigest()
assert not report['vehicleVerified'] and report['runtimeAccess'] == 'unknown'
names = report['dashboardNamesInCatalog']
assert len(names['proxies']) == 9 and len(names['services']) == 1
assert all(all(row.values()) for row in names.values())
dashboard, = [name for name in report['sdk'] if name.startswith('foxdalas_dashboard@')]
assert len(report['sdk']) == 7
fields = report['fields']
for field in fields.values():
    assert field['declarations'][dashboard] == 'no interface'
for label in ['projectedGuidanceActive','projectedGuidanceMetadataAvailable']:
    assert fields['CarPlayManager.'+label]['type']=='Bool'
video = fields['ProjectedModeGuiding.videoStatus']
assert list(video['declarations'].values()).count('omitted') == 2
assert set(video['declarations'].values()) == {'omitted','no interface'}
longitudinal = fields['FASuS.displayDriverAssistenceSystemLongitudinalGuidance']
assert longitudinal['notification'] and not longitudinal['getter']
assert {'displayGapChoice','valueRequestSpeed'} <= longitudinal['shape']['members'].keys()
assert set(report['safeArea']['members']) == {'polygon','rect'}
assert set(report['config']['members']) == {'renderSize','categoryRect','safeArea'}
assert set(report['command']['members']) == {'requestStream','resizeStream','stopStream'}
print('Verified six stock manifests, staged Dashboard, projection geometry and display types')
assert report['polygon']['members']=={'pointList':'ScreenPos'}
assert {'directionToFollow','directionsToFollow','otherDirections','isHighlighted','additionalLaneInfo'} == set(report['lane']['members'])
assert {'RIGHT','LEFT','STRAIGHT_ON'} <= set(report['directions'])
