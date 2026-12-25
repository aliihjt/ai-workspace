#!/usr/bin/env python3
"""Currency and gold prices in Iran's free market, from tgju.org (an Iranian site, so it also works when others don't):

  prices.py            the prices, new when the saved ones are older than 20 minutes
  prices.py --json     the same for the desktop
  prices.py --saved    only what is saved, without the internet

Kept in $DATA/prices.json. The site gives rials; people count in tomans, so that is what is shown."""
import json
import os
import sys
import time
import urllib.request

DATA = os.path.join(os.environ.get("XDG_DATA_HOME") or os.path.expanduser("~/.local/share"), "aiworkspace")
FILE = os.path.join(DATA, "prices.json")
SOURCE = os.environ.get("AIW_PRICES") or "https://call1.tgju.org/ajax.json"
OLD_S = 20 * 60
ITEMS = [("usd", "price_dollar_rl", "US dollar"), ("eur", "price_eur", "Euro"), ("gbp", "price_gbp", "Pound"), ("aed", "price_aed", "Dirham"),
         ("try", "price_try", "Lira"), ("gold", "geram18", "Gold 18k, 1 g"), ("coin", "sekee", "Emami coin")]
MOST = 4_000_000


def number(text):
    try:
        n = float(str(text).replace(",", ""))
    except ValueError:
        return None
    return n if n > 0 else None


def read(answer):
    """{"usd": {name, toman, percent}} from the site's answer; what looks wrong is left out"""
    now, out = answer.get("current") or {}, {}
    for key, theirs, name in ITEMS:
        row = now.get(theirs) or {}
        rial = number(row.get("p"))
        if rial is None:
            continue
        try:
            percent = abs(float(row.get("dp") or 0)) * (-1 if row.get("dt") == "low" else 1)
        except (TypeError, ValueError):
            percent = 0
        out[key] = {"name": name, "toman": round(rial / 10), "percent": round(percent, 2), "day": str(row.get("ts") or "")[:10]}
    return out


def saved():
    try:
        with open(FILE, encoding="utf-8") as f:
            got = json.load(f)
        return got if isinstance(got.get("items"), dict) else None
    except (OSError, ValueError, AttributeError):
        return None


def fetch():
    ask = urllib.request.Request(SOURCE, headers={"User-Agent": "Mozilla/5.0", "Accept-Encoding": "gzip"})
    with urllib.request.urlopen(ask, timeout=20) as r:
        data = r.read(MOST)
        if r.headers.get("Content-Encoding") == "gzip":
            import gzip
            data = gzip.decompress(data)
    items = read(json.loads(data))
    if not items:
        raise ValueError("no prices in the answer")
    got = {"at": int(time.time()), "items": items}
    os.makedirs(DATA, exist_ok=True)
    with open(FILE + ".new", "w", encoding="utf-8") as f:
        json.dump(got, f, ensure_ascii=False)
    os.replace(FILE + ".new", FILE)
    return got


def main(args):
    got = saved()
    if "--saved" not in args and (not got or time.time() - got.get("at", 0) > OLD_S):
        try:
            got = fetch()
        except (OSError, ValueError) as e:
            if not got:
                print(f"The prices could not be loaded: {e}", file=sys.stderr)
                return 1
    if not got:
        return 1
    if "--json" in args:
        print(json.dumps(got, ensure_ascii=False))
        return 0
    for row in got["items"].values():
        print(f"{row['name']}: {row['toman']:,} toman" + (f" ({row['percent']:+}%)" if row["percent"] else "") + (f"  [{row['day']}]" if row["day"] else ""))
    print(f"From tgju.org, asked at {time.strftime('%Y-%m-%d %H:%M', time.localtime(got['at']))}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
