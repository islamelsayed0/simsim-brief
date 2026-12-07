#!/usr/bin/env python3
"""Prints the one line morning report for the owner, from the counts file the send script wrote.
Plain code, no model. Only integers and fixed codes are ever printed: any field that is not
exactly an integer or a short code is replaced with a question mark."""
import json, re, sys, pathlib, datetime, zoneinfo

path = pathlib.Path("/Library/SimsimBrief/state/report.json")
if not path.exists():
    path = pathlib.Path.home() / "Library/Application Support/simsim-brief/report.json"
today = datetime.datetime.now(zoneinfo.ZoneInfo("America/New_York")).date().isoformat()
code = lambda v: v if isinstance(v, str) and re.fullmatch(r"[a-z0-9_]{1,40}", v) else "?"
num = lambda v: str(v) if isinstance(v, int) and not isinstance(v, bool) and 0 <= v < 100000 else "?"

try:
    r = json.loads(path.read_text())
except Exception:
    print("Simsim Brief: no report file. The send script has not run."); sys.exit(1)
if r.get("date") != today:
    print("Simsim Brief: no run today. The send script did not report."); sys.exit(1)

line = (f"Simsim Brief {today}: {code(r.get('outcome'))}, mode {code(r.get('mode'))}. "
        f"Sent {num(r.get('sent'))}, failed {num(r.get('failed'))}, skipped {num(r.get('skipped'))}, "
        f"unsure {num(r.get('unknown'))}, rejected editions {num(r.get('rejections'))}, sheet {code(r.get('sheet'))}.")
print(line)
sys.exit(0 if r.get("healthy") is True else 1)
