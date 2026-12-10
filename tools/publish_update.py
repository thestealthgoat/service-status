#!/usr/bin/env python3
"""Publish a new app-code version for the built-in updater.

    python3 tools/publish_update.py 2.2.1 "What changed" --beta     Beta first (the booth Mac)
    python3 tools/promote.py                                        later: Beta -> Stable
    python3 tools/publish_update.py 2.2.1 "What changed"            straight to Stable

Copies src/server.js + src/index.html into update/files/<version>/ (index.html rewritten for older phones by
tools/compat.js) and writes the SIGNED feed update/v3/beta.json (or latest.json) with their SHA-256 checksums,
plus its signature (.sig), made with the private key in ~/.config/service-status/feed-signing-key.pem
(or $SS_FEED_SIGNING_KEY; make it once with  node tools/make_feed_key.js). 2.2+ installs read only these signed feeds,
download in the background, and install by themselves on a quiet weeknight (never Saturday noon through Sunday,
never near a service), or when someone chooses Install and restart now.

Options:
  [min_shell]     third argument: the oldest installer that can run this code (default 2.2.0)
  --legacy        ALSO write the old unsigned feed (update/latest.json or beta.json) read by 2.1.x installs.
                  2.1.x installs use it from their next restart, whatever the day, so never do this on a weekend.
  --weekend-ok    publish on a Saturday or Sunday anyway (normally refused).
Commit and push after.
"""
import datetime, hashlib, json, pathlib, shutil, subprocess, sys
ROOT = pathlib.Path(__file__).resolve().parent.parent
RAW = 'https://raw.githubusercontent.com/thestealthgoat/service-status/main/'
flags = {a for a in sys.argv[1:] if a.startswith('--')}
args = [a for a in sys.argv[1:] if not a.startswith('--')]
unknown = flags - {'--beta', '--legacy', '--weekend-ok'}
if unknown or not args:
    sys.exit(__doc__ if not unknown else 'unknown option: ' + ', '.join(sorted(unknown)))
BETA, LEGACY = '--beta' in flags, '--legacy' in flags
ver, notes = args[0], (args[1] if len(args) > 1 else '')
vt = lambda v: tuple(int(x) for x in str(v).split('.'))
try:
    vt(ver)
except ValueError:
    sys.exit(f'ERROR: version must look like 2.2.1, not {ver!r}')
min_shell = args[2] if len(args) > 2 else '2.2.0'
if vt(min_shell) < (2, 2, 0):
    print(f'note: the signed feed is only read by 2.2.0+ installs, so min_shell {min_shell} -> 2.2.0', file=sys.stderr)
    min_shell = '2.2.0'

if datetime.datetime.now().weekday() >= 5 and '--weekend-ok' not in flags:
    sys.exit('ERROR: it\'s the weekend. Don\'t publish updates on a Saturday or Sunday (the booth Mac is about to run a service). '
             'Use --weekend-ok only for an emergency fix.')

channel = 'beta' if BETA else 'stable'
v3 = ROOT / 'update' / 'v3'
feed_path = v3 / ('beta.json' if BETA else 'latest.json')
if feed_path.exists():
    cur = json.loads(feed_path.read_text()).get('version', '0.0.0')
    if vt(ver) <= vt(cur):
        sys.exit(f'ERROR: {ver} isn\'t newer than {cur} on {channel.title()}. Installs ignore an older or equal version; publish a newer number.')

out = ROOT / 'update' / 'files' / ver
out_existed = out.exists()
out.mkdir(parents=True, exist_ok=True)
for f in ('server.js', 'index.html'):
    shutil.copyfile(ROOT / 'src' / f, out / f)
# older Android/iPhone browsers don't understand ?. and ?? -- ship the page's script rewritten for them
try:
    subprocess.run(['node', str(ROOT / 'tools' / 'compat.js'), str(ROOT / 'src' / 'index.html'), str(out / 'index.html')], check=True)
except Exception as e:
    print('WARNING: compat step skipped (' + str(e) + ') -- shipping the page as written', file=sys.stderr)
# checksums are taken AFTER the compat step so they match the files actually shipped
files = {f: {'url': RAW + f'update/files/{ver}/{f}', 'sha256': hashlib.sha256((out / f).read_bytes()).hexdigest()}
         for f in ('server.js', 'index.html')}

# the signed feed (2.2+ installs): channel and version are inside what's signed
signed = {'format': 3, 'channel': channel, 'version': ver, 'min_shell': min_shell,
          'published': datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0).isoformat(), 'notes': notes, 'files': files}
v3.mkdir(parents=True, exist_ok=True)
sig_path = pathlib.Path(str(feed_path) + '.sig')
old_feed = feed_path.read_bytes() if feed_path.exists() else None
old_sig = sig_path.read_bytes() if sig_path.exists() else None
feed_path.write_text(json.dumps(signed, indent=2) + '\n')
r = subprocess.run(['node', str(ROOT / 'tools' / 'feedsign.js'), 'sign', str(feed_path)])
if r.returncode != 0:      # never leave an unsigned (or mismatched) feed behind: put the old one back
    if old_feed is None: feed_path.unlink(missing_ok=True)
    else: feed_path.write_bytes(old_feed)
    if old_sig is None: sig_path.unlink(missing_ok=True)
    else: sig_path.write_bytes(old_sig)
    if not out_existed: shutil.rmtree(out, ignore_errors=True)
    sys.exit('ERROR: signing failed; nothing was published.')
print(json.dumps(signed, indent=2))
print(f'wrote {feed_path.relative_to(ROOT)} + .sig ({channel.title()}, signed)')

if LEGACY:   # the old unsigned feed, read by 2.1.x installs
    legacy = {'version': ver, 'min_shell': args[2] if len(args) > 2 else '2.0.0', 'notes': notes, 'files': files}
    lp = ROOT / 'update' / ('beta.json' if BETA else 'latest.json')
    lp.write_text(json.dumps(legacy, indent=2) + '\n')
    print(f'wrote {lp.relative_to(ROOT)} (UNSIGNED, for 2.1.x installs: they use it from their next restart, any day)')
