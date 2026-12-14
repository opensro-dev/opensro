"""
gacha_week.py - seven complete 04:00 UTC days on a single-shard state.db.

Prefer an offline backup. Aggregate only. Price signals invite investigation,
never block listings. Hour buckets measure ground pickups, not boss kills.
"""
import argparse
import datetime as dt
import json
import re
import sqlite3
from collections import Counter, defaultdict
from contextlib import closing
from pathlib import Path
from statistics import median

DAY = 86400000
RESET = 4 * 3600000
TIERS = {"A": "Star", "B": "Moon", "C": "Sun"}
REVIEW = {"Moon": 50_000_000, "Sun": 350_000_000}
SEAL = re.compile(r"ITEM_(EVENT_)?(?:CH|EU)_.+_09_(?:[A-Z]+_)?([ABC])_RARE$")
CARD = "ITEM_MALL_GACHA_CARD"
DAYS = 7


def concentration(amounts):
    total = sum(amounts.values())
    return dict(characters=len(amounts), units=total,
                largest_share_pct=round(100 * max(amounts.values()) / total, 1) if total else None)


def day(ms):
    return dt.datetime.fromtimestamp(ms / 1000, dt.timezone.utc).date().isoformat()


def inputs(db, start, end):
    draws, wins, pickups, grants = Counter(), Counter(), Counter(), Counter()
    rows = db.execute("""
        SELECT char_id,door,item,count FROM item_ledger WHERE at_ms>=? AND at_ms<?
        AND ((door='gacha-roll' AND item=? AND count<0)
        OR (door='gacha-exchange' AND count>0 AND item GLOB 'ITEM_EVENT_*_RARE'))
    """, (start, end, CARD))
    for actor, door, code, units in rows:
        if door == "gacha-roll":
            draws[actor] -= units
            continue
        match = SEAL.fullmatch(code)
        if match:
            grants[TIERS[match[2]]] += units
            wins[actor] += units
    for actor, units in db.execute("""
        SELECT char_id,total FROM item_ledger_char_hours WHERE hour_ms>=? AND hour_ms<?
        AND item=? AND door IN ('cos-ground-item','pickup-item') AND total>0
    """, (start, end, CARD)):
        pickups[actor] += units
    return dict(cards_spent=concentration(draws), ground_cards=concentration(pickups),
                d9_redemptions=dict(grants), d9_recipients=concentration(wins))


def prices(by_day, tier):
    all_prices = [price for daily in by_day.values() for price in daily]
    daily = {date: dict(n=len(values), median=median(values)) for date, values in sorted(by_day.items())}
    result = dict(n=len(all_prices), median=median(all_prices), daily=daily)
    if tier in REVIEW:
        result["days_below_review_level"] = [date for date, row in daily.items() if row["median"] < REVIEW[tier]]
    return result


def report(db, until):
    end = (until - RESET) // DAY * DAY + RESET
    start = end - DAYS * DAY
    samples = defaultdict(lambda: defaultdict(list))
    pairs, flags = Counter(), Counter()
    rows = db.execute("""
        SELECT s.at_ms,s.price,s.fee,s.codename,s.buyer_account,l.seller_account,l.item
        FROM market_sales s LEFT JOIN market_listings l ON l.id=s.listing_id
        WHERE s.at_ms>=? AND s.at_ms<? AND s.currency='gold'
    """, (start, end))
    for stamp, price, fee, code, buyer, seller, raw in rows:
        match = SEAL.fullmatch(code)
        if not match:
            continue
        tier = TIERS[match[2]]
        group = "ordinary"
        if match[1]:
            if not raw or not json.loads(raw).get("rewardSale"):
                flags["unverified_event_sale"] += 1
                continue
            group = "earned"
            pairs[tuple(sorted((buyer, seller)))] += 1
            flags["one_gold"] += int(price == 1)
            flags["same_account"] += int(seller == buyer)
            flags["fees_removed"] += fee
            flags["gross_gold"] += price
        samples[group, tier][day(stamp - RESET)].append(price)
    flags["repeat_pairs"] = sum(n > 1 for n in pairs.values())
    return dict(start_04_utc=day(start), end_exclusive_04_utc=day(end),
                **inputs(db, start, end), earned_d9=dict(flags),
                d9_gold={f"{kind}_{tier}": prices(data, tier) for (kind, tier), data in samples.items()})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database", type=Path)
    parser.add_argument("--until", type=dt.date.fromisoformat, help="Exclusive YYYY-MM-DD at 04:00 UTC")
    args = parser.parse_args()
    now = dt.datetime.now(dt.timezone.utc)
    if args.until:
        now = dt.datetime.combine(args.until, dt.time(4), dt.timezone.utc)
    with closing(sqlite3.connect(args.database.resolve().as_uri() + "?mode=ro", uri=True)) as db:
        db.execute("PRAGMA query_only=ON")
        db.execute("BEGIN")
        print(json.dumps(report(db, int(now.timestamp() * 1000)), indent=2, sort_keys=True))


if __name__ == "__main__":
    main()
