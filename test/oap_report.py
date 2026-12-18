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
assert set(report['projectionStates']) == {'AVAILABLE','INITIALIZING_STREAM','STREAMING','ERROR','UNAVAILABLE'}
assert set(report['channelStates']) == {'READY','ENABLED','VALID','INVALID','HALTED','CHANNEL_ERROR',
                                        'INVALID_COMMAND','VIDEO_RESOLUTION_CHANGED'}
signals = report['longitudinal']
for name, width in [('displayGapChoice',4),('valueRequestSpeed',12),('displayRequestSpeed',4)]:
    assert signals[name] == dict(bits=width, default=2**width-1, labels=[])
assert 'XCC_AKTIV' in signals['activeFunctionDriverAssistenceSystemLDM']['labels']
for name in ['KombiIF','FASuS']:
    assert report['roles'][name]['methodCount']==0
assert report['roles']['RemoteHmiApplication']['dashboardDeclared']
print('Distinct projection and channel states, display defaults and package roles verified')
import runpy
reader = runpy.run_path('tools/acc_observations.py')
for field,bits in reader['WIDTHS'].items():
    assert signals[field]['bits']==bits and signals[field]['default']==2**bits-1
assert reader['FUNCTIONS'] <= set(signals[reader['FUNCTION']]['labels'])
scene=report['assistanceScene']
assert scene['ego']['members']['accState']=='Acc'
assert scene['cruise']['members']==dict(accState='AccState', desiredDistanceSteps='AccDesiredDistance',
                                        desiredDistance='Float', actualDistance='Float', followingState='FollowingState')
assert set(scene['displayState'])=={'DISPLAY','DISPLAY_REDUCED','DO_NOT_DISPLAY'}
assert set(scene['assistViewSize'])=={'FULLSCREEN','SPLITSCREEN'}
assert set(scene['desiredDistanceSteps'])=={'ONE_STEP','TWO_STEPS','THREE_STEPS','FOUR_STEPS','INVALID'}
assert 'TAKE_OVER_REQUEST' in scene['accState'] and 'TAKE_OVER_REQUEST' in scene['followingState']
assert not report['roles']['SichtAbsicht']['stockDeclarations']
assert {'assistViewChecked','roadbookChecked','mapChecked'} <= fields['SichtAbsicht.widgetConfiguration']['shape']['members'].keys()
print('Assistance scene, ACC fields, view sizes and widget flags verified')
assert scene['inputModality']==['Touch','ZBE']
assert set(scene['splitTypes'])=={'de.bmw.infotainment.navigation.'+suffix for suffix in (
    'MapControlTypes.MapType','MapKMLContentTypes.MapType','externalize.mapcontroltypes.MapControlTypes.MapType',
    'SichtAbsichtTypes.AssistViewSize')}
assert set(fields['SichtAbsicht.assistViewStatus']['shape']['members'])=={
    'plotSituationCounter','assistViewVisible','assistViewSize','assistViewContent','inputModality',
    'focusedParkingSlotID','extensions'}

selection=fields['KombiIF.statusConfigurationKombi5']
operation=fields['KombiIF.operationConfigKombi']
assert selection['getter'] and selection['notification'] and not selection['setter']
assert operation['setter'] and not operation['getter'] and not operation['notification']
assert {name for name,value in selection['declarations'].items() if value=='listed'}=={
    'oap-cdc-2018@3.31.43','oap-cdc-2018@3.32.51'}
assert set(operation['declarations'].values())=={'no interface','omitted'}
assert not fields['SichtAbsicht.widgetConfiguration']['setter']
for name,prefix,action in [('statusConfigurationKombi5','status','ANZEIGE'),
                           ('operationConfigKombi','operation','BEDIENUNG')]:
    choices=report['clusterChoices'][name]
    assert len(choices)==6
    for field,items in [('NavigationDisplayType',['AUS','FAHRZEUGUMGEBUNG','KARTENANSICHT','TAFELANSICHT']),
                        ('ActivationPreselectInstrumentPack2',['BERUHIGT','INDIVIDUAL','M_ANSICHT','STANDARD']),
                        ('EntertainmentSTGDisplay',['HUD','KOMBI']),('DZMorPowermeterDisplay',['DZM','PWR'])]:
        # The catalogue shares an operation-labelled gauge enum across both directions.
        verb='BEDIENUNG' if field=='DZMorPowermeterDisplay' else action
        assert set(choices[prefix+field])=={verb+'_RADIOBUTTON_'+item+'_AKTIV' for item in items} | {
            'KEINE_AENDERUNG','SIGNAL_UNBEFUELLT'}
print('Cluster configuration choices, separate status and operation fields and declarations verified')

widget=report['widgetContracts']
for name in ['HMIContext','HMIContext2']:
    for field in widget[name].values():
        assert field['getter'] and field['notification'] and not field['setter']
        assert field['declarations'][dashboard]==('omitted' if name=='HMIContext' else 'no interface')
        assert {k for k,v in field['declarations'].items() if v=='wildcard'}=={
            'oap-cdc-2018@3.31.43','oap-cdc-2018@3.32.51'}
assert widget['HMIContext']['currentICWidget']['type']=='UInt32'
visual=widget['HMIContext2']['currentICWidget']
assert visual['shape']['members']=={'StateID':'Int32','AppletID':'Int32'}
assert widget['HMIContext2']['currentICGraphicalContext']['shape']['members']['VisualContext']==visual['type']
assert widget['cycle']['inputs']==['initiator']
assert {'NOT_ALLOWED','NO_CHANGE','OK'}<=set(widget['cycle']['outcomes'])
assert report['roles']['HMIControl']['stockDeclarations']==0
assert not report['roles']['HMIControl']['dashboardDeclared']
entry=widget['entryPoint']
assert entry['categories']==['CONFIG','ENTRY_POINT','PREVIEW']
assert entry['keyType']=='Utf8D' and {'RESOURCEHANDLE','UTF8STRING'}<=set(entry['resources'])
assert not entry['legacyMethod'] and report['roles']['EntryPoint']['dashboardDeclared']
assert not report['roles']['EntryPoint2']['dashboardDeclared']
print('IC widget identity, next-widget request and entry-point slots checked independently')

media=widget['media']
assert media['basic']['members']==dict(title='Utf16D',subtitle='Utf16D',image='ricResourceId',
                                      timebar='ricModelId',valid='ricBool')
assert media['extended']['members']==dict(mediaPadData='MediaPadData',extraInfo='Utf16D')
assert media['embedsBasic'] and media['sharedWithList'] and not media['sharedWithGuidance']
for name in ['RICService2018','RICServiceList','RICServiceGuidance']:
    assert not report['roles'][name]['dashboardDeclared'] and not report['roles'][name]['stockDeclarations']
print('Remote cluster media payloads and sample proxy declarations verified')

reference=json.loads(Path('tools/rhmi_properties.json').read_text())
assert report['sdk'][dashboard]==reference['sdk']
support=report['rhmiProperties']
assert set(support)==set(report['sdk'])-{dashboard}
counts={'24.10.2':17,'26.23.1':21,'50.23.1':23,'50.24.2':23}
assert {report['sdk'][app] for app in support}==set(counts)
for app,info in support.items():
    sdk=report['sdk'][app]
    props=info['componentProperties']
    assert info['checksName'] and not info['legacyLabels']
    assert len(props)==counts[sdk] and len(set(props.values()))==len(props)
    assert not {'PositionOffsetX','PositionOffsetY','Width','Height','BackgroundVisible'} & set(props)
    if sdk==reference['sdk']:
        assert props==reference['componentProperties']
print('Six RHMI property guards and four SDK versions checked against Dashboard')
