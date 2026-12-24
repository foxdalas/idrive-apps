"""Extract test/fields030.json from the 030 interface catalogue.

usage: python3 -I tools/fields030.py <interfaces030.json> [interface ...]

Writes, for every interface already in test/fields030.json and every
interface named, its instance keys and what each member offers on 030:
  {"instances": [key, ...], "members": {name: member}}
  field:  {"get": bool, "notify": bool}  (a getter with id 0 is no getter)
          and with a notifier its "id" and "groups" (eventgroups)
  event:  {"event": true, "id": eventId, "groups": [eventgroup, ...]}
  method: {"method": true}
IDs and eventgroups are copied as the catalogue has them, missing or not;
test/manifest034.js validates them and checks the manifest against it.
Read-only: the catalogue is never changed.
"""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', 'test', 'fields030.json')


def members(iface):
    out = {}
    for name, f in sorted(iface.get('fields', {}).items()):
        getter = f.get('getter') or {}
        notifier = f.get('notifier') or {}
        out[name] = {'get': bool(getter) and getter.get('id', 0) != 0, 'notify': bool(notifier)}
        if notifier:
            out[name].update(id=notifier.get('id'), groups=notifier.get('eventgroups'))
    for name, e in sorted(iface.get('events', {}).items()):
        out[name] = {'event': True, 'id': e.get('eventId'), 'groups': e.get('eventgroups')}
    for name in sorted(iface.get('methods', {})):
        out[name] = {'method': True}
    return out


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    with open(sys.argv[1]) as f:
        loaded = json.load(f)
    catalogue, instances = loaded['interfaces'], loaded.get('instanceIDs', {})
    with open(OUT) as f:
        current = json.load(f)
    names = list(current) + [n for n in sys.argv[2:] if n not in current]
    out = {}
    for name in names:
        if name not in catalogue:
            sys.exit('not in the 030 catalogue: ' + name)
        out[name] = {'instances': sorted(instances.get(name, {})), 'members': members(catalogue[name])}
    with open(OUT, 'w') as f:
        json.dump(out, f, indent=1)
        f.write('\n')


if __name__ == '__main__':
    main()
