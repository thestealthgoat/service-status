#!/usr/bin/env python3
"""Promote the Beta version to Stable: everyone (not just computers set to Updates -> Beta) gets it.

    python3 tools/promote.py              the signed feeds (2.2+ installs): update/v3/beta.json -> update/v3/latest.json
    python3 tools/promote.py --legacy     the old unsigned feeds (2.1.x installs): update/beta.json -> update/latest.json

The signed Stable feed is re-signed for the Stable channel (the channel is part of what's signed, so a Beta signature
can't be reused). Needs the signing key (see tools/feedsign.js). Refuses when Beta isn't newer than Stable, and on a
Saturday or Sunday unless --weekend-ok. Commit and push after.
"""
import datetime, json, pathlib, subprocess, sys
ROOT = pathlib.Path(__file__).resolve().parent.parent
flags = set(sys.argv[1:])
if flags - {'--legacy', '--weekend-ok'}:
    sys.exit(__doc__)
vt = lambda v: tuple(int(x) for x in str(v).split('.'))
if datetime.datetime.now().weekday() >= 5 and '--weekend-ok' not in flags:
    sys.exit('ERROR: it\'s the weekend. Don\'t promote on a Saturday or Sunday. Use --weekend-ok only for an emergency fix.')

if '--legacy' in flags:
    beta, stable = ROOT / 'update' / 'beta.json', ROOT / 'update' / 'latest.json'
    if not beta.exists():
        sys.exit('Nothing on legacy Beta.')
    b, s = json.loads(beta.read_text()), json.loads(stable.read_text())
    if vt(b['version']) <= vt(s['version']):
        sys.exit(f"Beta {b['version']} isn't newer than Stable {s['version']}: nothing to promote.")
    if set(b.get('files') or {}) != {'server.js', 'index.html'}:
        sys.exit('Beta feed is missing files; not promoting.')
    stable.write_text(beta.read_text())
    print(f"Legacy Stable is now {b['version']} (was {s['version']}). Commit and push update/latest.json.")
    sys.exit(0)

v3 = ROOT / 'update' / 'v3'
beta, stable = v3 / 'beta.json', v3 / 'latest.json'
if not beta.exists():
    sys.exit('Nothing on Beta: publish with  python3 tools/publish_update.py <version> "notes" --beta  first.')
sign = lambda cmd, p: subprocess.run(['node', str(ROOT / 'tools' / 'feedsign.js'), cmd, str(p)]).returncode == 0
if not sign('verify', beta):
    sys.exit('Beta feed\'s signature doesn\'t check out; not promoting.')
b = json.loads(beta.read_text())
s = json.loads(stable.read_text()) if stable.exists() else {'version': '0.0.0'}
if vt(b['version']) <= vt(s['version']):
    sys.exit(f"Beta {b['version']} isn't newer than Stable {s['version']}: nothing to promote.")
if set(b.get('files') or {}) != {'server.js', 'index.html'}:
    sys.exit('Beta feed is missing files; not promoting.')
sig = pathlib.Path(str(stable) + '.sig')
old_feed = stable.read_bytes() if stable.exists() else None
old_sig = sig.read_bytes() if sig.exists() else None
b['channel'] = 'stable'
b['promoted'] = datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0).isoformat()
stable.write_text(json.dumps(b, indent=2) + '\n')
if not sign('sign', stable):
    if old_feed is None: stable.unlink(missing_ok=True)
    else: stable.write_bytes(old_feed)
    if old_sig is None: sig.unlink(missing_ok=True)
    else: sig.write_bytes(old_sig)
    sys.exit('ERROR: signing failed; Stable is unchanged.')
print(f"Stable is now {b['version']} (was {s['version']}), signed. Commit and push update/v3/latest.json and latest.json.sig.")
