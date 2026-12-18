"""Check whether conclusions survive changes to the decoded catalogue in memory."""
import json
from pathlib import Path
import sys
import zlib
from maneuver_contract import CATALOG, NAV, T, contract, verified

catalog = json.loads(zlib.decompress(verified(Path(sys.argv[1]), CATALOG)[10937317:]))
result = contract(catalog)
assert not result['projectedDartField']
assert result['displayUnits']['METER'] == 4 and result['externalUnits']['METER'] == 3
types = catalog['datatypes']
projected = catalog['interfaces'][NAV+'projectedmodeguiding.ProjectedModeGuiding']
unit, = [m for m in types[T+'FormattedDistance']['members'] if m['name'] == 'unit']
for record, key, wrong in [
    (unit, 'dataRef', NAV+'externalize.commontypes.CommonTypes.DistanceUnit'),
    (types[T+'Intersection'], 'extends', T+'GuidanceEvent'),
    (types[T+'GuidanceEventID'], 'dataRef', 'UInt32'),
    (projected['methods']['updateEventsOnRoute']['inputs'][0], 'dimension', 0),
    (projected['fields']['currentLaneGuiding'], 'dataRef', T+'LaneGuiding'),
]:
    saved = record[key]
    try:
        record[key] = wrong
        contract(catalog)
    except ValueError:
        pass
    else:
        raise AssertionError('Accepted incompatible navigation declaration')
    finally:
        record[key] = saved
assert contract(catalog) == result
print('Five incompatible declarations rejected, original catalogue accepted')
