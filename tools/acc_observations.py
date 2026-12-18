"""Review normalized longitudinal display samples offline, without converting units."""
import argparse
import json
from pathlib import Path
from statistics import median

# Bounds and declared defaults for the 036_010_004 catalogue only.
WIDTHS = {'displayGapChoice':4, 'displayRequestSpeed':4, 'valueRequestSpeed':12, 'displayXCC':12}
FUNCTION = 'activeFunctionDriverAssistenceSystemLDM'
FUNCTIONS = {'KEINE_LAENGSDYNAMIKFUNKTION_AKTIV', 'XCC_AKTIV', 'HDC_AKTIV', 'SLD_AKTIV'}


def summarize(trace):
    if not isinstance(trace, dict) or trace.get('software') != '036_010_004':
        raise ValueError('Unverified catalogue version')
    rows = trace.get('samples')
    if not isinstance(rows, list) or not rows:
        raise ValueError('Missing display samples')
    spans, changes, events = [], [], []
    previous = None
    for row in rows:
        if not isinstance(row, dict):
            raise ValueError('Invalid sample')
        time, epoch = row.get('at'), row.get('epoch')
        if type(time) is not int or time < 0 or type(epoch) is not int or epoch < 1:
            raise ValueError('Invalid monotonic time or epoch')
        values, defaults = {}, []
        for field, bits in WIDTHS.items():
            value = row.get(field)
            maximum = (1 << bits) - 1
            if value is not None and (type(value) is not int or not 0 <= value <= maximum):
                raise ValueError(f'Invalid {field} at {time}')
            if value == maximum:
                defaults.append(field)
                value = None
            values[field] = value
        function = row.get(FUNCTION)
        if not isinstance(function,str) or function not in FUNCTIONS:
            function = None
        report = dict(at=time,epoch=epoch,function=function,raw=values,defaults=defaults)
        if previous:
            if time <= previous['at'] or epoch < previous['epoch']:
                raise ValueError('Time must increase and epoch cannot decrease')
            if epoch == previous['epoch']:
                spans.append(time-previous['at'])
                for field in WIDTHS:
                    old = previous['raw'][field]
                    if old is not None and values[field] is not None and values[field] != old:
                        changes.append(dict(at=time,epoch=epoch,field=field))
        events.append(report)
        previous = report
    return dict(samples=events, rawChanges=changes,
                medianInterarrivalMs=median(spans) if spans else None,
                speedUnit=None, actualRangeMetres=None, adaptiveCruiseActive=None,
                transportLatencyMs=None, vehicleVerified=False)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('trace',type=Path)
    try:
        print(json.dumps(summarize(json.loads(parser.parse_args().trace.read_text())),indent=2))
    except ValueError as error:
        parser.error(str(error))
