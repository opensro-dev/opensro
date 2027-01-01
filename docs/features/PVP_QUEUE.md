# Ranked duel queue (PvP Kings)

`SRO_PVP_QUEUE` (Nomad `pvp_queue`), off by default. Port-only, custom: neither
the v1.150 client nor the v1.188 server has a ranked duel. Owner request
2026-12-11.

Off is native: the server ignores the duel request (0x7FE1) and sends no duel
event (0x3FE1), no tick step runs, no relation, death or rebirth rule changes,
the client shows no duel icon, and `/public/v1/leaderboards/pvp` answers 404.

## Queue

- **1v1:** any character may queue alone. A party member may queue 1v1 too.
- **2v2:** only the leader of a party of exactly two may queue. Both members
  must be able to fight.
- **Who can't queue:** a character who is dead, trading, keeping a stall, in an
  instance or an event, applied to the Battle Arena or registered for the Flag
  War, mounted, below level 20 (the PvP floor), or in a job suit. The answer is
  a top-center notice naming the reason.
- **Matching:**
  - The matcher pairs entries within an Elo window: ±100 at first, widening by
    50 every 10 s up to ±500, oldest entry first.
  - It never pairs two characters of one account, and never the same pair again
    within 10 minutes.
- **Staying queued:**
  - Every second the queue checks each entry again. A logout, a busy state or a
    party change (a member joins, leaves, is kicked, or the party disbands)
    drops the entry, with a notice.
  - If a found match can't move one side, that side is dropped and the other
    goes back to the queue with its wait kept.
- **The estimate** is the median of the last 20 waits in the rating bracket,
  or 60 s before there are any.

## Match

1. **Trip out:** both sides go to a free spot from a table of 20 open field
   spots (`action/pvpduel_spots.go`). Each spot is:
   - in a battlefield region;
   - on walkable ground, outside closed objects;
   - at least 60 m from every monster nest.

   The sides stand 15 m apart, and everyone is healed.
2. **Countdown:** 30 s in which nobody can hit anybody. Each fighter has a Ready
   button (0x7FE1 command 9); 5 s after the last one pressed it, the round
   begins. One who doesn't press keeps the whole 30 s, and in 2v2 all four must.
3. **Rounds:**
   - A round ends when one side has nobody standing.
   - If both sides go down together, the round is replayed.
   - A round lasting 120 s goes to the side with the larger share of its health
     left. If both stand within 10% of each other (per fighter), it goes to the
     side that dealt more damage in the round. Only health really lost counts:
     not what a shield absorbed. A tie in both replays it.
   - Between rounds there's a 5 s protected reset: the dead stand up where they
     fell, and everyone is healed. A fighter who stands outside the 50 m
     radius then goes back to their own mark, so a death out there costs the
     round, never the match.
4. **Verdict:**
   - The first side to win 3 rounds takes the match.
   - After 9 rounds, the side with more round wins takes it, and a tie is a
     void draw.
   - The verdict shows for 10 s. Then everyone stands up, is healed, and goes
     back to where they stood when the match began.

While a match runs:

- **Who can hit whom:**
  - opponents are enemies only during a round;
  - teammates are allies;
  - nobody outside the match can hit, heal or buff a fighter, and a fighter
    can't do any of that to them.
- **Monsters** leave fighters alone: no monster picks a fighter as a target,
  chases them, strikes them or catches them in an area attack, from the trip
  out until they go home (owner decision, 2026-12-11).
- **Deaths** are team deaths, as in the Battle Arena: no EXP loss, no drop, no
  murder, no PK points.
- **Rebirth:** a fighter's own rebirth request is consumed (the reset stands
  them up). Return and reverse return scrolls are refused.
- **Leash:** a fighter who leaves the 50 m radius, or the world, is warned. If
  they don't come back within 5 s, their side forfeits. An opponent's hit pushes
  nobody out: a knockdown or knockback ends at most 1 m inside the radius.
- **Surrender:** after the first fight began, a fighter can give the match up
  (0x7FE1 command 8, the button under the score, pressed twice). Their side
  forfeits. In 2v2 one fighter's surrender ends the match for both.
- **Logout:** a fighter who logs out forfeits for their side and is saved at
  home.
- **Server stop:** the stop voids every match (no Elo moves) and saves each
  fighter at home. A crash leaves fighters on their field spot.

## Elo

The ledger is `platform/pvprating`, `pvp-rating.db` beside the shard's
authority state.

- Everyone starts at 1000.
- K is 32 for a character's first 30 matches, then 24.
- In 2v2, each side's rating is its members' average, and each member moves by
  their own K against the other side's average.
- Every result moves a rating by at least 1.

## Boards

The in-game PvP Kings board (0x7FE1 command 4) and
`GET /public/v1/leaderboards/pvp?mode=1v1|2v2&page=N` rank the same list:

- the ledger's rated characters, minus deleted and public-hidden ones
  (`pvprating.Visible`);
- ordered by Elo, then wins, then the earlier update.

The in-game page holds 10 rows plus your own row; the public page holds 25.

## Server Missions

With `SRO_SERVER_MISSIONS` on, each match the duel completes (a win or a
void draw; never a forfeit) counts one match for the PvP Championship
mission (`docs/features/SERVER_MISSIONS.md`). It
changes nothing in the queue, the match, the Elo or the honor paid.

## PvP daily quest

Port-only, custom. With `SRO_DAILY_QUESTS` and `SRO_PVP_QUEUE` on, the
Daily Quest Manager in Donwhang (`NPC_WC_DAYMISSION`) offers
`QSP_PORT_DAILY_WC_PVP_QUEUE` (id 30003) from level 20: fight five matches
to the end, then turn it in for 10,000,000 gold and 5 Activity Honor. It
counts on the same rule as the mission above: each match the duel
completes counts one for every fighter still in it, whatever the verdict
(win, loss or void draw); a forfeit counts for nobody, and a match fought
before the acceptance does not count. With `SRO_PVP_QUEUE` off the daily
is closed (an accepted one still turns in). The row lives in
`apps/server/internal/game/quest/dailyquests/daily-quests.json` (objective
kind `pvp`, its `count` the number of matches).
