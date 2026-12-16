# Closed beta · playing together at level 90

These are the rules for the fair play candidate. Check the in-game
Changelog for the release that enables them.

## Returning to a character

* **Chinese** characters have 330 total mastery levels. **Europeans** have
  twice their level, so 200 at level 100 (at most 240). Age no longer changes the budget.
* Only an early character above budget needs a rebuild. The server refunds
  the SP spent on paid skills and mastery ranks, removes their obsolete
  shortcuts and buffs and keeps free skills. Train your preferred trees
  before fighting. Level, allocated stats and saved SP stay with you.
* Changing STR and INT is optional. Affected characters receive a bound
  Stat Recall scroll. A full bag defers delivery until a restart with room.
  If you are keeping your stats, you can discard the unused scroll through
  the merchant confirmation. This gives no gold.
* Overlapping standard and Plus service timers give one set of stats and
  alchemy bonuses. Plus takes priority. A longer standard timer can resume.

## Where to go

Open **Event Calendar** from the game menu. The queue bar refreshes about
every 15 seconds while open. Counts are registrations on this shard.
The two trial meeting times use the existing schedule and normal rewards.

| UTC | Activity | How to join |
| --- | --- | --- |
| 11:50 to 12:00 | Capture the Flag | Register at So-Ok before noon. Use the same entry to withdraw. |
| 20:00 | Behemoth | [Choose your job and meet the caravan](JOB_WAR.md). |
| Open queue | Styria Clash | Wear a job suit, leave your party and apply. Both sides need players. |
| Between events | Ranked duels | Look for a 1v1 or 2v2 queue. |

CTF still runs hourly. If a carrier cannot spawn, collect the key at that
side's monster camp. Random Battle Arena draws can split the final group
across two matches to seat more players while keeping equal teams.

## Rewards and trading

* Sell eligible [Magic POP prizes](MAGIC-POP-REWARD-TRADING.md) and marked
  unopened Honor pets for gold once through the Market. Check the item's
  sale mark before opening a pet. Free Silk pets and tickets stay bound.
  The buyer may share the item through personal storage. An alt cannot resell it.
* Withdraw an old pickup pet from personal storage to clear stuck job cargo.
  Only verified trade goods are removed. Their reference value goes to
  your gold balance. Unrelated contents remain in the pet.
* A spawned job hunter or thief can deal at most a quarter of a combat
  pet's or trade vehicle's maximum HP in direct damage per skill, including
  all its hits. Multiple attackers still add up. Player attacks are unchanged.
* When two companions share automatic recovery, the lower percentage gets
  priority. A Zombie target waits for a cure before receiving an automatic kit.

## Operator checks

Back up the shard with its ledger and receipts before the first start.
From apps/server, pipe the private character JSON stream (one character
per line) into `go run ./cmd/tools/sro-mastery-audit <textdata-dir>`.
Keep only the aggregate report. Resolve every refusal before rollout.
The rebuild runs under shard ownership before player admission. Compare the
boot counts of rebuilt characters, delivered scrolls and pending grants.
A failed transaction leaves both the builds and receipts alone. A successful
reset persists. If world validation fails before reopening admission, restore
the pre-start snapshot with the previous build and settings. After players
return, reconcile individual discrepancies instead of rewinding player progress.

### Balance review

Run `python scripts/analysis/honor_week.py <database> --days 7` with
matching activity logs on the operator host. Use seven complete 04:00 UTC
days entirely under the current reward rules. Check sample coverage and
source mix first. The renewal estimate compares recurring earnings of the
best single character per sampled active account with the 28-day price.
It includes zero earners and excludes achievement grants. It estimates pace
before spending, not actual purchases. At 70 Honor (Premium Gold Plus,
halved on 2026-12-16), the pace is 17.5 per week.
Leave prices unchanged during this measurement.

The cave comparison uses 120 five-second pulls at one, four and eight kills
per pull against identical two-nest camps on B2, B3 and B4. This isolates
refill timing. If a specific room still feels empty, collect the floor, room,
party size and time so its reachability and competing pulls can be checked.
