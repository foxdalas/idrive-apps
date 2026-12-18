"""Compare local BMW software headers and exported display field names, without a vehicle."""
import argparse
import json
from pathlib import Path
import re
from xml.etree import ElementTree

KNOWN = {
    '000056E8': {'030_016_002': 'DisplayDataServer', '036_010_004': 'DisplayDataServer2'},
    '00005C57': {'160_002_002': 'cluster'},
    '00005C58': {'160_002_002': 'cluster'}
}
FIELDS = {
    'DisplayDataServer': ('CruiseCtrlSpeedHUD', 'LdmSymColor', 'ActiveCruiseControl/AccBarsHUD',
                          'ActiveCruiseControl/BarsColorACC', 'ActiveCruiseControl/SymbolACC'),
    'DisplayDataServer2': ('LdmSetSpeed/LdmSetSpeedValue', 'LdmSetSpeed/LdmSetSpeedColour',
                           'LdmAccBars', 'AssistData/LdmAssistSymbolACC', 'LdmIconState')
}


def identify(path):
    header = ElementTree.parse(path).getroot()
    values = {}
    for item in header.iter():
        key = item.get('SI')
        if key in ('Identifier', 'Version', 'ProcessClass'):
            value = (item.text or '').strip().upper()
            if key in values and values[key] != value:
                raise ValueError('Ambiguous software header')
            values[key] = value
    if values.get('ProcessClass') != 'SWFL':
        raise ValueError('Expected a SWFL header')
    ident, version = values['Identifier'], values['Version']
    if not re.fullmatch('[0-9A-F]{8}', ident) or not re.fullmatch(r'\d{3}_\d{3}_\d{3}', version):
        raise ValueError('Invalid software identifiers')
    return {'swfl':ident, 'version':version, 'reference':KNOWN.get(ident, {}).get(version)}


def compare(header, strings=None):
    info = identify(header)
    service = info['reference']
    if strings and service in FIELDS:
        suffix = service + '/1/FunctionalLibraryData/'
        names = {line.strip().split(suffix,1)[1] for line in strings if suffix in line}
        info['present'] = sorted(names.intersection(FIELDS[service]))
        info['missing'] = sorted(set(FIELDS[service])-names)
    info['vehicleVerified'] = False
    return info


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('header', type=Path)
    parser.add_argument('--fields', type=argparse.FileType('r'))
    args = parser.parse_args()
    print(json.dumps(compare(args.header, args.fields),indent=2))
