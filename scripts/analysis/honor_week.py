"""
===========================================================================

honor_week.py - read-only, aggregate Activity Honor and affordability review

Report the last seven complete 04:00 UTC days by default. Give --start
YYYY-MM-DD to pin a release cohort, --days 1 for a day or --current for
a partial day. Scope the DB and its sibling honor-observations files to
one GameWorld. No actor, login, pair hash or raw purchase reference leaves
the process. Empty or partial samples are explicitly flagged.

===========================================================================
"""
import argparse
import datetime as dt
import hashlib
import json
import math
import re
import sqlite3
from collections import Counter, defaultdict
from contextlib import closing
from pathlib import Path

DAY = 86400000
HOUR = 3600000
RESET = 4 * HOUR
TARGETS = (3, 5, 30, 40, 50, 60, 70, 120, 140, 200, 240, 380)


def day_start(ms):
    return (ms - RESET) // DAY * DAY + RESET


def stamp(ms):
    return dt.datetime.fromtimestamp(ms / 1000, dt.timezone.utc).isoformat()


def identity(login):
    return hashlib.sha256(("honor-v1/" + login).encode()).hexdigest()


def stats(values):
    rows = sorted(values)
    if not rows:
        return {"n": 0}
    out = {"n": len(rows), "zero": rows.count(0), "mean": round(sum(rows) / len(rows), 2)}
    for pct in (25, 50, 75, 90, 95, 99, 100):
        out["p" + str(pct)] = rows[math.ceil(pct * len(rows) / 100) - 1]
    return out


def samples(folder, start, end):
    times, events, beats = defaultdict(Counter), Counter(), set()
    bad = 0
    for path in sorted(folder.glob("????-??-??.jsonl")):
        if path.stem < stamp(start)[:10] or path.stem > stamp(end - 1)[:10]:
            continue
        with path.open(encoding="utf-8") as lines:
            for line in lines:
                try:
                    row = json.loads(line)
                    when = row["minute"] * 60000
                    if not start <= when < end:
                        continue
                    if row["events"].get("monitor/heartbeat"):
                        beats.add(when)
                    events.update(row["events"])
                    for actor, timespan in row["time"].items():
                        times[actor].update(timespan)
                except (KeyError, ValueError, TypeError):
                    bad += 1
    events.pop("monitor/heartbeat", None)
    return times, events, len(beats), bad


def affordability(credits, first, end, prices=TARGETS):
    # A character's wallet is independent of every alt. Count gross new
    # income from zero, ignoring spending and any balance at window start.
    out = {}
    for price in prices:
        elapsed, days = [], []
        mature = [0, 0]
        reached_mature = [0, 0]
        for char, amounts in credits.items():
            for i in range(2):
                mature[i] += first[char] + (i+1)*DAY <= end
            total, played = 0, set()
            for when, amount in amounts:
                total += amount
                played.add(day_start(when))
                if total >= price:
                    for i in range(2):
                        reached_mature[i] += when < first[char]+(i+1)*DAY <= end
                    elapsed.append(when - first[char])
                    days.append(len(played))
                    break
        out[price] = {
            "earning_characters": len(credits), "reached": len(elapsed),
            "observed_24h": mature[0], "reached_in_24h": reached_mature[0],
            "observed_48h": mature[1], "reached_in_48h": reached_mature[1],
            "earning_days_to_price": stats(days),
        }
    return out


def renewal_pace(active, owners, repeat, duration):
    """Best single character per sampled account. Never pool alts or omit zeros."""
    best = Counter()
    for char, entries in repeat.items():
        owner = owners[char]
        best[owner] = max(best[owner], sum(amount for _, amount in entries))
    return {
        "sampled_accounts": len(active),
        "best_character_recurring": stats(best[a] for a in active),
        "on_28_day_pace": {
            price: sum(best[a] * 28 * DAY >= price * duration for a in active)
            for price in (30, 40, 140)
        },
        "complete_week": duration == 7 * DAY,
    }


def window(db, folder, division, start, end):
    time, events, beats, bad = samples(folder, start, end)
    owners = {}
    gross, spent, rank, oneoffs = Counter(), Counter(), Counter(), Counter()
    chars, first, credits, repeat, arena = Counter(), {}, defaultdict(list), defaultdict(list), defaultdict(list)
    by_source, buyers, purchases, bosses, opponents = defaultdict(Counter), defaultdict(set), defaultdict(Counter), Counter(), Counter()
    unlinked = Counter()
    admin, rows, unclassified, legacy = 0, 0, 0, 0
    last, broken = {}, 0
    for account, char, at, source, ref, delta, weekly, balance in db.execute(
        """SELECT account_id,char_id,at_ms,source,ref,balance_delta,weekly_delta,balance_after
           FROM honor_ledger WHERE division=? AND at_ms>=? AND at_ms<? ORDER BY at_ms,seq""",
        (division, start, end),
    ):
        rows += 1
        if char in last and last[char] + delta != balance:
            broken += 1
        last[char] = balance
        if not account:
            unlinked[source] += delta
            continue
        if source == "gm":
            admin += delta
            continue
        owner = identity(account)
        if delta < 0:
            spent[owner] -= delta
            name = ref.partition("/item/")[2]
            if not re.fullmatch(r"ITEM_[A-Za-z0-9_]+", name):
                name = "legacy_or_bundle"
                legacy += 1
            buyers[name].add(owner)
            purchases[name]["transactions"] += 1
            purchases[name]["honor"] -= delta
            qty = re.search(r"/x(\d+)(?:/|$)", ref)
            if qty:
                purchases[name]["packs"] += int(qty[1])
            continue
        if delta == 0:
            continue
        owners[char] = owner
        first.setdefault(char, at)
        gross[owner] += delta
        rank[owner] += weekly
        chars[char] += delta
        credits[char].append((at, delta))
        if source.startswith("achievement-"):
            oneoffs[owner] += delta
        else:
            repeat[char].append((at, delta))
        if source in ("battlearena", "queue-duel", "ctf", "styria"):
            arena[char].append((at, delta))
        group = source
        if source in ("queue-duel", "contested-caravan"):
            parts = ref.split("/")
            if len(parts) == 4 and re.fullmatch(r"(?:trader|hunter|thief|thief-ai|pvp-\d+)", parts[2]):
                group += "/" + parts[2]
                if source == "queue-duel":
                    group += "/win" if delta == 2 else "/loss"
                # AI caravans follow fixed routes. Exclude them from player collusion counts.
                if parts[2] != "thief-ai":
                    opponents[(source, owner, parts[3])] += 1
            else:
                unclassified += 1
        if source == "nasrun-unique":
            boss = ref.split(":")
            if len(boss) > 1 and re.fullmatch("MOB_[A-Z0-9_]+", boss[1]):
                bosses[boss[1]] += 1
        by_source[group][owner] += delta
    for name in purchases:
        purchases[name]["buyers"] = len(buyers[name])
    active = {a for a, t in time.items() if t["active"] >= 60000}
    present = {a for a, t in time.items() if t["present"] >= 60000}
    hour = {a for a, t in time.items() if t["active"] >= HOUR}
    sets = {"connected": set(time), "active_1min": active, "present_1min": present, "active_1hour": hour}
    breakdown = {}
    for source, owners in sorted(by_source.items()):
        amounts = list(owners.values())
        breakdown[source] = {
            "points": sum(amounts), "per_earning_account": stats(amounts),
            "top_5_share_pct": round(100 * sum(sorted(amounts)[-5:]) / sum(amounts), 2),
        }
    expected = math.ceil((end - start) / 60000)
    warnings = []
    if beats < expected * .95 or bad:
        warnings.append("Observation gaps. Zero earners and play hours may be undercounted.")
    if set(gross) - set(time):
        warnings.append("Some earning accounts have no session sample. See unmatched count.")
    if not active:
        warnings.append("No active samples. Earner-only figures cannot estimate typical player income.")
    if broken:
        warnings.append("Wallet sequence discontinuity. Check admin adjustments, ordering or missing records.")
    return {
        "from_utc": stamp(start), "until_utc_exclusive": stamp(end),
        "coverage": {"heartbeat_minutes": beats, "window_minutes": expected, "bad_lines": bad,
                     "unmatched_earners": len(set(gross) - set(time)), "ledger_rows": rows,
                     "wallet_discontinuities": broken, "unknown_purchase_item": legacy,
                     "unclassified_rivals": unclassified, "warnings": warnings},
        "earned": sum(gross.values()), "spent": sum(spent.values()), "net": sum(gross.values()) - sum(spent.values()),
        "weekly_score_added": sum(rank.values()), "achievement_points": sum(oneoffs.values()),
        "excluded_gm_delta": admin, "excluded_missing_account_delta": unlinked,
        "per_earning_account": stats(gross.values()), "per_earning_character": stats(chars.values()),
        "per_account_including_zero": {k: stats(gross[a] for a in v) for k, v in sets.items()},
        "excluding_achievements_active": stats(gross[a] - oneoffs[a] for a in active),
        "points_per_active_hour_1h_min": stats(round(gross[a] * HOUR / time[a]["active"], 2) for a in hour),
        "minutes_covered_by_connected_accounts": round(sum(t["online"] for t in time.values()) / 60000, 2),
        "earning_sources": breakdown, "unique_credits_by_boss": bosses, "purchases": purchases,
        "payments_per_directed_rival": {s: stats(v for (k, _, _), v in opponents.items() if k == s)
                                        for s in ("contested-caravan", "queue-duel")},
        "observations": events,
        "premium_renewal_active_1min": renewal_pace(active, owners, repeat, end - start),
        "price_reach_from_first_credit": {
            "all": affordability(credits, first, end),
            "without_achievements": affordability(repeat, first, end),
            "battle_arena_ctf_styria_and_ranked_only": affordability(arena, first, end),
        },
    }


def report(db_path, division, start, end):
    folder = db_path.parent / "honor-observations"
    with closing(sqlite3.connect(db_path.resolve().as_uri() + "?mode=ro", uri=True, timeout=2)) as db:
        db.execute("PRAGMA query_only=ON")
        db.execute("BEGIN")
        if not db.execute("SELECT 1 FROM honor_ledger WHERE division=? LIMIT 1", (division,)).fetchone():
            raise ValueError("No Honor ledger for this division")
        return {"division": division, "period": window(db, folder, division, start, end),
                "days": [window(db, folder, division, d, min(end, d+DAY)) for d in range(start, end, DAY)]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database", type=Path)
    parser.add_argument("--division", default="global-official")
    parser.add_argument("--days", type=int, default=7, choices=range(1, 22))
    when = parser.add_mutually_exclusive_group()
    when.add_argument("--start", type=dt.date.fromisoformat)
    when.add_argument("--current", action="store_true")
    args = parser.parse_args()
    now = int(dt.datetime.now(dt.timezone.utc).timestamp()*1000)
    start = day_start(now) - args.days * DAY
    if args.start:
        start = int(dt.datetime.combine(args.start, dt.time(4), dt.timezone.utc).timestamp()*1000)
    if args.current:
        start = day_start(now)
    if start >= now:
        parser.error("window has not begun")
    end = min(start + args.days * DAY, now)
    print(json.dumps(report(args.database, args.division, start, end), indent=2, sort_keys=True))


if __name__ == "__main__":
    main()
