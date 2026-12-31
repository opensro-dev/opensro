"""
===========================================================================

beta_progression.py - read-only beta cohort and farm yield report

Pass one shard's authority directory and the release window in UTC epoch
milliseconds. Only surviving characters are observable. The lowest surviving
ID on the account is a proxy for a first character. Connected hours include
town, idle, party and automated play. A missing interval is not a zero.
Piles are collected gold credits, not kills. Gear includes ground pickups
by character and pet, not every generated drop. NPC sales can be delayed.
Run against a consistent snapshot for reproducible comparisons.

===========================================================================
"""
import argparse
import datetime as dt
import json
import sqlite3
import statistics
import time
from collections import defaultdict
from contextlib import closing
from pathlib import Path

HOUR = 3600000
BANDS = (60, 70, 80, 90)
MIN_PILES = 150
JOURNAL_SLACK_MS = 5000


def distribution(rows):
    values = sorted(rows)
    if not values:
        return {"n": 0}
    quartiles = statistics.quantiles(values, n=4, method="inclusive") if len(values) > 1 else values * 3
    return {"n": len(values), **{f"p{p}": round(v, 2) for p, v in zip((25, 50, 75), quartiles)}}


def opened(path):
    db = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True, timeout=2)
    db.execute("PRAGMA query_only=ON")
    return db


def sessions(history, start, end):
    grouped = defaultdict(list)
    for account, name, begin, finish in history.execute("""
            SELECT account, lower(character), start, finish FROM intervals
            WHERE finish > ? AND start < ? AND finish > start ORDER BY start""", (start, end)):
        spans = grouped[account, name]
        if spans and begin <= spans[-1][1]:
            spans[-1] = spans[-1][0], max(finish, spans[-1][1])
        else:
            spans.append((begin, finish))
    return grouped


def at_cap(history, start, end):
    # A re-level after a death must not replace the first milestone.
    result = {}
    for account, name, at, fields in history.execute("""
            SELECT account, lower(character), at, json_extract(data, '$.fields')
            FROM events WHERE kind='character_level' AND at>=? AND at<?
            AND json_extract(data,'$.fields.level')='90' ORDER BY at""", (start, end)):
        result.setdefault((account, name), []).append((at, json.loads(fields)))
    return result


def cohort(rows, spans, balances, end):
    reached = {level: 0 for level in BANDS}
    times, elapsed, sp, gold = [], [], [], []
    for key, created, milestones in rows:
        points = [created]
        for level in BANDS:
            stamp = milestones.get(str(level), 0)
            if created <= stamp < end:
                reached[level] += 1
                points.append(stamp)
        if len(points) != len(BANDS) + 1 or points != sorted(points):
            continue
        elapsed.append((points[-1] - created) / HOUR)
        for at, fields in balances.get(key, ()):
            if abs(at - points[-1]) > JOURNAL_SLACK_MS:
                continue
            if "skillPoints" in fields:
                sp.append(int(fields["skillPoints"]))
            if "gold" in fields:
                gold.append(int(fields["gold"]))
            break
        durations = [sum(max(0, min(stop, b) - max(begin, a)) for a, b in spans.get(key, ())) / HOUR
                     for begin, stop in zip(points, points[1:])]
        if all(d > 0 or a == b for a, b, d in zip(points, points[1:], durations)) and sum(durations):
            times.append(durations)
    return {
        "created": len(rows), "reached": reached, "wallHoursTo90": distribution(elapsed),
        "connectedHoursTo90": distribution(map(sum, times)),
        "missingTiming": reached[90] - len(times),
        "connectedByBand": {level: distribution(t[i] for t in times) for i, level in enumerate(BANDS)},
        "unspentSPAt90": distribution(sp), "goldAt90": distribution(gold),
    }


def farming(db, start, end, capped):
    # Exclude partial UTC buckets and hours containing the first level 90.
    first = (start + HOUR - 1) // HOUR * HOUR
    last = end // HOUR * HOUR
    rows = {}
    for hour, actor, piles, gold, sold in db.execute("""
        SELECT hour_ms,char_id,sum(CASE WHEN reason='monster_gold' THEN n ELSE 0 END),
        sum(CASE WHEN reason='monster_gold' THEN total ELSE 0 END),
        sum(CASE WHEN reason='npc_sale' THEN total ELSE 0 END)
        FROM economy_ledger_char_hours WHERE hour_ms>=? AND hour_ms<? AND reason IN ('monster_gold','npc_sale')
        GROUP BY hour_ms,char_id""", (first, last)):
        if actor in capped and capped[actor][0] <= hour and piles >= MIN_PILES:
            rows[hour, actor] = dict(piles=piles, pileGold=gold, npcSales=sold, gross=gold+sold, gear=0, rare=0)
    for hour, actor, count, rare in db.execute("""
        SELECT hour_ms,char_id,sum(total),sum(CASE WHEN item GLOB '*_RARE' THEN total ELSE 0 END)
        FROM item_ledger_char_hours WHERE hour_ms>=? AND hour_ms<? AND total>0
        AND door IN ('cos-ground-item','pickup-item') AND (item GLOB 'ITEM_CH_*' OR item GLOB 'ITEM_EU_*')
        GROUP BY hour_ms,char_id""", (first, last)):
        if (hour, actor) in rows:
            rows[hour, actor].update(gear=count, rare=rare)
    return {
        "completeHours": max(0, (last-first)//HOUR), "minPiles": MIN_PILES,
        "accounts": len({capped[actor][1] for _, actor in rows}),
        "characters": len({actor for _, actor in rows}), "characterHours": len(rows),
        "perHour": {k: distribution(r[k] for r in rows.values())
                    for k in ("piles", "pileGold", "npcSales", "gross", "gear", "rare")},
        "collectedPer1000Piles": {k: distribution(1000*r[k]/r["piles"] for r in rows.values())
                                 for k in ("gear", "rare", "pileGold")},
        "totalRare": sum(r["rare"] for r in rows.values()),
    }


def report(folder, start, end):
    if not 0 < start < end:
        raise ValueError("expected a positive, increasing UTC window")
    first, alts, seen, capped = [], [], set(), {}
    with closing(opened(folder / "history.sqlite")) as history:
        spans = sessions(history, start, end)
        balances = at_cap(history, start, end)
    with closing(opened(folder / "state.db")) as db:
        for actor, account, name, created, levels in db.execute("""
                SELECT id,json_extract(record,'$.accountId'),name_lower,json_extract(record,'$.createdAt'),
                json_extract(record,'$.levelReachedAt') FROM characters ORDER BY id"""):
            if not account:
                continue
            rows = alts if account in seen else first
            seen.add(account)
            milestones = json.loads(levels or "{}")
            if milestones.get("90"):
                capped[actor] = milestones["90"], account
            if created:
                stamp = int(dt.datetime.fromisoformat(created.replace("Z", "+00:00")).timestamp()*1000)
                if start <= stamp < end:
                    rows.append(((account, name), stamp, milestones))
        farm = farming(db, start, end, capped)
    return {"sinceMs": start, "untilMsExclusive": end, "firstSurviving": cohort(first, spans, balances, end),
            "alts": cohort(alts, spans, balances, end), "farmAfterFirst90": farm}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--authority", required=True, type=Path)
    parser.add_argument("--since-ms", type=int, required=True)
    parser.add_argument("--until-ms", type=int, default=int(time.time()*1000))
    args = parser.parse_args()
    if args.until_ms > int(time.time()*1000):
        parser.error("until-ms must not include future hours")
    print(json.dumps(report(args.authority, args.since_ms, args.until_ms), indent=2))
