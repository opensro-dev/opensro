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
HOUR = 3600000
RESET = 4 * HOUR
TIERS = {"A": "Star", "B": "Moon", "C": "Sun"}
REVIEW = {"Moon": 50_000_000, "Sun": 350_000_000}
SEAL = re.compile(r"ITEM_(EVENT_)?(?:CH|EU)_.+_(09|10)_(?:[A-Z]+_)?([ABC])_RARE$")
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
    redemptions, recipients = Counter(), Counter()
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
        if not match:
            continue
        if match[2] == "10":
            redemptions[TIERS[match[3]]] += units
            recipients[actor] += units
        else:
            grants[TIERS[match[3]]] += units
            wins[actor] += units
    for actor, units in db.execute("""
        SELECT char_id,total FROM item_ledger_char_hours WHERE hour_ms>=? AND hour_ms<?
        AND item=? AND door IN ('cos-ground-item','pickup-item') AND total>0
    """, (start, end, CARD)):
        pickups[actor] += units
    return dict(cards_spent=concentration(draws), ground_cards=concentration(pickups),
                d9_redemptions=dict(grants), d9_recipients=concentration(wins),
                d10_redemptions=dict(redemptions), d10_recipients=concentration(recipients))


def prices(by_day, tier, degree):
    all_prices = [price for daily in by_day.values() for price in daily]
    daily = {date: dict(n=len(values), median=median(values)) for date, values in sorted(by_day.items())}
    result = dict(n=len(all_prices), median=median(all_prices), daily=daily)
    if degree == 9 and tier in REVIEW:
        result["days_below_review_level"] = [date for date, row in daily.items() if row["median"] < REVIEW[tier]]
    return result


def seal_funding(attempts, delivered):
    """Separate plays from payouts. A redemption can belong to a past week."""
    totals = defaultdict(lambda: defaultdict(Counter))
    for row in attempts:
        match = SEAL.fullmatch(row["target"])
        if not match:
            continue
        key = f"d{int(match[2])}_{TIERS[match[3]]}"
        summary = totals[key][row["source"]]
        summary.update(attempts=row["attempts"], wins=row["wins"], won_units=row["won_units"])
        summary["expected_wins"] += row["attempts"] * row["chance"]
    for row in delivered:
        match = SEAL.fullmatch(row["reward"])
        if not match:
            continue
        key = f"d{int(match[2])}_{TIERS[match[3]]}"
        summary = totals[key][row["source"]]
        summary.update(redeemed_units=row["units"], vouchers=row["vouchers"],
                       missing_roll=row["missing_roll"], earlier_roll=row["earlier_roll"])
    return totals


def card_history(db, start, end, ledger):
    """Filter each stage by its own clock. Join earlier facts across resets."""
    if not db.execute("SELECT 1 FROM sqlite_schema WHERE name='gacha_card_events'").fetchone():
        return dict(available=False, untracked_rolls=ledger["cards_spent"]["units"],
                    untracked_seals=seal_totals(ledger))
    issued = dict(db.execute("""
        SELECT source,count(*) FROM gacha_card_events
        WHERE stage='issue' AND at_ms>=? AND at_ms<? GROUP BY source
    """, (start, end)))
    rolls = db.execute("""
        SELECT COALESCE(i.source,'unknown'),r.target,r.target_ref,r.entry_id,r.win_chance,
               count(*),sum(r.won),sum(CASE WHEN r.won THEN r.quantity ELSE 0 END)
        FROM gacha_card_events r LEFT JOIN gacha_card_events i
          ON i.division=r.division AND i.card_id=r.card_id AND i.stage='issue'
        WHERE r.stage='roll' AND r.at_ms>=? AND r.at_ms<?
        GROUP BY 1,2,3,4,5 ORDER BY 1,2,3,4,5
    """, (start, end))
    attempts = [dict(source=src, target=target, target_ref=ref, entry=entry,
                     chance=chance, attempts=n, wins=wins, won_units=units)
                for src, target, ref, entry, chance, n, wins, units in rolls]
    payouts = db.execute("""
        SELECT COALESCE(i.source,'unknown'),x.reward,x.reward_ref,x.won,
               count(*),sum(x.quantity),sum(r.card_id IS NULL),
               sum(CASE WHEN r.at_ms<? THEN 1 ELSE 0 END),
               sum(CASE WHEN r.reward_ref<>x.reward_ref OR r.quantity<>x.quantity
                     OR r.won<>x.won THEN 1 ELSE 0 END)
        FROM gacha_card_events x LEFT JOIN gacha_card_events r
          ON r.division=x.division AND r.card_id=x.card_id AND r.stage='roll'
        LEFT JOIN gacha_card_events i
          ON i.division=x.division AND i.card_id=x.card_id AND i.stage='issue'
        WHERE x.stage='redeem' AND x.at_ms>=? AND x.at_ms<?
        GROUP BY 1,2,3,4 ORDER BY 1,2,3,4
    """, (start, start, end))
    delivered = []
    gaps = seal_totals(ledger)
    for src, code, ref, won, vouchers, units, missing, earlier, mismatch in payouts:
        delivered.append(dict(source=src, reward=code, reward_ref=ref, won=bool(won),
                              vouchers=vouchers, units=units, missing_roll=missing,
                              earlier_roll=earlier, mismatches=mismatch))
        match = SEAL.fullmatch(code)
        if match:
            gaps[f"d{int(match[2])}_{TIERS[match[3]]}"] -= units
    drops = db.execute("""
        SELECT target_ref, target, count(*) FROM gacha_card_events
        WHERE stage='drop' AND at_ms>=? AND at_ms<?
        GROUP BY target_ref, target ORDER BY 3 DESC, 2, 1
    """, (start, end))
    by_monster = [dict(monster_ref=ref, monster=code or "unknown", cards=n)
                  for ref, code, n in drops]
    return dict(available=True, issued=issued, unique_cards_by_monster=by_monster,
                unique_cards_dropped=sum(row["cards"] for row in by_monster),
                seal_funding=seal_funding(attempts, delivered), rolls=attempts, redemptions=delivered,
                untracked_rolls=ledger["cards_spent"]["units"] - sum(r["attempts"] for r in attempts),
                untracked_seals={key: n for key, n in gaps.items() if n},
                unknown_rolls=sum(r["attempts"] for r in attempts if r["source"] == "unknown"))


def seal_totals(ledger):
    return Counter({f"d{degree}_{tier}": n for degree in (9, 10)
                    for tier, n in ledger[f"d{degree}_redemptions"].items()})


def transfers(db, start, end):
    """Count outgoing seals once. Barter and bundles have no inferred unit price."""
    claims = db.execute("""
        SELECT coalesce(sum(count),0) FROM item_ledger WHERE at_ms>=? AND at_ms<?
        AND door='prize-sibling-claim' AND item GLOB 'ITEM_EVENT_*_RARE' AND count>0
    """, (start, end)).fetchone()[0]
    if not db.execute("SELECT 1 FROM sqlite_schema WHERE name='trade_history'").fetchone():
        return dict(sibling_claims=claims, direct=None)
    rows = db.execute("""
        SELECT account_id,other_account_id,items_given,items_received,gold_paid,gold_received
        FROM trade_history WHERE kind='exchange' AND at_ms>=? AND at_ms<?
        AND items_given LIKE '%"finalTransfer"%'
    """, (start, end))
    counts, pairs, prices = Counter(), Counter(), []
    for owner, peer, given, received, paid, gold in rows:
        items = json.loads(given)
        n = sum(item.get("finalTransfer") is True for item in items)
        if not n:
            continue
        pairs[owner, peer] += 1
        counts["pieces"] += n
        if json.loads(received) or paid or len(items) != 1:
            counts["mixed_pieces"] += n
        elif gold:
            counts["gold_sales"] += 1
            counts["one_gold"] += int(gold == 1)
            prices.append(gold)
        else:
            counts["gifts"] += 1
    counts["repeat_outgoing_pairs"] = sum(n > 1 for n in pairs.values())
    return dict(sibling_claims=claims, direct=dict(counts),
                single_prize_median_gold=median(prices) if prices else None)


def report(db, until, hours=None):
    if hours is None:
        end = (until - RESET) // DAY * DAY + RESET
        start = end - DAYS * DAY
        window = dict(start_04_utc=day(start), end_exclusive_04_utc=day(end))
    else:
        end = until // HOUR * HOUR
        start = end - hours * HOUR
        window = dict(start_utc=dt.datetime.fromtimestamp(start / 1000, dt.timezone.utc).isoformat(),
                      end_exclusive_utc=dt.datetime.fromtimestamp(end / 1000, dt.timezone.utc).isoformat())
    samples = defaultdict(lambda: defaultdict(list))
    pairs, flags = defaultdict(Counter), defaultdict(Counter)
    rows = db.execute("""
        SELECT s.at_ms,s.price,s.fee,s.codename,s.buyer_account,l.seller_account,l.item
        FROM market_sales s LEFT JOIN market_listings l ON l.id=s.listing_id
        WHERE s.at_ms>=? AND s.at_ms<? AND s.currency='gold'
    """, (start, end))
    for stamp, price, fee, code, buyer, seller, raw in rows:
        match = SEAL.fullmatch(code)
        if not match:
            continue
        degree, tier = int(match[2]), TIERS[match[3]]
        group = "ordinary"
        if match[1]:
            if not raw or not json.loads(raw).get("rewardSale"):
                flags[degree]["unverified_event_sale"] += 1
                continue
            group = "earned"
            pairs[degree][tuple(sorted((buyer, seller)))] += 1
            flags[degree]["one_gold"] += int(price == 1)
            flags[degree]["same_account"] += int(seller == buyer)
            flags[degree]["fees_removed"] += fee
            flags[degree]["gross_gold"] += price
        samples[degree, group, tier][day(stamp - RESET)].append(price)
    ledger = inputs(db, start, end)
    result = dict(**window, **ledger, attribution=card_history(db, start, end, ledger),
                  transfers=transfers(db, start, end))
    for degree in (9, 10):
        flags[degree]["repeat_pairs"] = sum(n > 1 for n in pairs[degree].values())
        result[f"earned_d{degree}"] = dict(flags[degree])
        result[f"d{degree}_gold"] = {
            f"{kind}_{tier}": prices(data, tier, degree)
            for (d, kind, tier), data in samples.items() if d == degree}
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database", type=Path)
    parser.add_argument("--until", type=dt.date.fromisoformat, help="Exclusive YYYY-MM-DD at 04:00 UTC")
    parser.add_argument("--hours", type=int, help="Last N complete UTC hours instead of the seven game days")
    args = parser.parse_args()
    if args.hours is not None and args.hours <= 0:
        parser.error("--hours must be positive")
    now = dt.datetime.now(dt.timezone.utc)
    if args.until:
        now = dt.datetime.combine(args.until, dt.time(4), dt.timezone.utc)
    with closing(sqlite3.connect(args.database.resolve().as_uri() + "?mode=ro", uri=True)) as db:
        db.execute("PRAGMA query_only=ON")
        db.execute("BEGIN")
        print(json.dumps(report(db, int(now.timestamp() * 1000), args.hours), indent=2, sort_keys=True))


if __name__ == "__main__":
    main()
