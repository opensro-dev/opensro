/*
===========================================================================

battlearena_score.go - the Battle Arena Score rule: hostility and points

Port-only, not native (#3910). Inside a running match the two sides are
enemies whatever their capes, jobs or PK state, and their kills settle
as special-world deaths, as the flag war's do. Points, as the reference
server keeps them (world/battlearena/result.go):

  - A participant who lands a player kill scores 6, the countdown
    included; outside the play no attack lands (battleArenaOutOfPlay).
  - A participant credited with a monster's kill scores its spot's
    points (1/3/8/60); the spot then respawns after its row's delay.
    A monster no spot raised scores nothing, and from the verdict to
    the close no monster kill counts.
  - Each award tells the scorer ("Earn [%d] points") and adds to their
    side; the team score goes out at once when more than three
    seconds have passed since the last, else on the paced tick
    (scoreChangedLocked).

The monster's credit is the participant who dealt it the most damage
(PORT INFERENCE: the later guides' "the team that dealt more damage
scores"; the reference server credits one player's points to their
side, so the strongest single contributor carries the kill).

===========================================================================
*/

package action

import (
	"sort"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
)

// errCodeArenaReturn is the reference server's 0x187A, a return scroll
// used in a Battle Arena world (returnscroll.go).
const errCodeArenaReturn uint8 = 0x7a

// battleArenaOutOfPlayRefusal answers an attack on anyone standing in a
// match's layer while the match is not in play (battleArenaOutOfPlay).
const battleArenaOutOfPlayRefusal uint16 = 0x3006

/*
================
battleArenaWorld

Whether a character stands in a Battle Arena world (any layer of
worlds 45-50), the reference server's own arena-world test for its
item and party refusals. No world is an arena with the switch off: the
definitions register only with it on.
================
*/
func battleArenaWorld(c *enterworld.Character) bool {
	if c == nil {
		return false
	}
	return simulation.BattleArenaInstance(domain.CharacterWorldInstance(c))
}

/*
================
battleArenaHostile

Two entered participants of the same match on opposite sides are
enemies until the close: the reference server's team test looks only at
the match and the sides, and the verdict leaves both standing, so the
fifteen seconds between the verdict and the close stay a fight.
================
*/
func (rt *Runtime) battleArenaHostile(division string, a, b *enterworld.Character) bool {
	if a == nil || b == nil {
		return false
	}
	match := rt.battleArenaMatchOf(division, a)
	if match == nil {
		return false
	}
	match.mu.Lock()
	defer match.mu.Unlock()
	pa := match.participants[a.ID]
	pb := match.participants[b.ID]
	if pa == nil || pb == nil || !pa.entered || !pb.entered {
		return false
	}
	if match.closeMs != 0 && rt.Now().UnixMilli() >= match.closeMs {
		return false
	}
	return pa.side != pb.side
}

/*
================
battleArenaMatch.creditLocked

Points to one participant and their side at nowMs. Both kinds of kill
score through it with no begin test: the reference server's player-
and monster-death paths ask only the manager's ended flag and the
killer's team (the points go to the killer's side, whoever fell),
never whether the countdown has run out, so a kill landed in the
countdown scores. The scorer hears {0xFF, 0x40, points} first, then the team score
follows through scoreChangedLocked, as the reference server's award
sends the scorer's frame before it books the points and decides the
team send. The caller holds mu.
================
*/
func (match *battleArenaMatch) creditLocked(characterID int64, points int, nowMs int64) []battleArenaPush {
	p := match.participants[characterID]
	if p == nil || !p.entered || points <= 0 || match.closeMs != 0 {
		return nil
	}
	p.points += points
	match.score[p.side] += points
	match.honor.creditLocked(characterID)
	pushes := []battleArenaPush{{name: p.fighter.Name, frames: []wire.Frame{{Opcode: wire.OpBattleArenaNotice,
		Payload: wire.EncodeBattleArenaPoints(uint32(points))}}}}
	return append(pushes, match.scoreChangedLocked(nowMs)...)
}

/*
================
battleArenaMatch.scoreChangedLocked

A team score changed at nowMs. Both rules' score changes (the Score
award, the Flag kill and the Flag take or placement finishing) send the
team score to every participant at once when MORE than
ScoreBroadcastEveryMs have passed since the last send, and move the
last send to now; otherwise they only mark the score dirty for the
rule's paced tick. The immediate send leaves the dirty mark as it was:
a change marked earlier still goes out on the paced tick, or at the
verdict's flush, after it. The last send starts at 0 with the match,
so a match's first change always goes out at once. The returned pushes
go out off the lock. The caller holds mu.
================
*/
func (match *battleArenaMatch) scoreChangedLocked(nowMs int64) []battleArenaPush {
	if nowMs-match.lastScoresMs <= battlearena.ScoreBroadcastEveryMs {
		match.scoresDirty = true
		return nil
	}
	match.lastScoresMs = nowMs
	return match.everyoneLocked([]wire.Frame{{Opcode: wire.OpBattleArenaNotice, Payload: match.scoresFrameLocked()}})
}

/*
================
battleArenaRecordDeath

battleArenaRecordDeathBy for a player killer, or for none (nil): the
killer's object id is the player's own.
================
*/
func (rt *Runtime) battleArenaRecordDeath(division string, victim, killer *enterworld.Character) []wire.Frame {
	var killerGID uint32
	if killer != nil {
		killerGID = enterworld.ObjectIDForCharacter(killer)
	}
	return rt.battleArenaRecordDeathBy(division, victim, killer, killerGID)
}

/*
================
battleArenaRecordDeathBy

The fatal-hit hook beside the flag war's and the Styria Clash's, for a
blow and for a status tick alike. killerGID is the object the death
event names as the killer: the fatal blow's attacker (a monster
included; a companion's blow names its owner, as the strike settles
it) or the fatal tick's source, and 0 when no object stands behind the
death (a status tick whose source has left the world). killer is the
player behind killerGID, nil for a monster.

The reference server's death dispatch hands an arena world's match a
death only when the event names both a victim player and a killer
object (killerGID 0 hands it nothing: no flag drops, no kill is booked,
no ticket rolls), and it finds the match by the world the victim fell
in, not by the victim's seat, with no begin test, so a death in the
countdown counts as one in play. The dispatch itself never asks what
the killer is; each rule's handler does:

  - Score: only a player killer counts. A player killer on a side
    scores the player kill, whoever fell (the handler asks only the
    killer's team), and any player killer rolls the arena ticket where
    the victim fell (battlearena_ticket.go), on a side or not. A
    monster's kill scores nothing and rolls nothing.
  - Flag: any killer counts, a monster too: a participant's carried
    flag falls, the other side books the kill (battleArenaFlagDeath)
    and the ticket rolls, reserved to the killer's object id.

A carrier who dies with no killer keeps the carry while dead: the
revival queue revives them at their gate still carrying, and only the
carry's 60 s sweep (FlagCarryMs, which tests no life) drops the flag
where they then stand. The ticket's frames are returned for every
observer. From the verdict on the dispatch no longer hands the
victim's match its deaths (it tests the match's ended flag, set by the
verdict, first): until the close a kill scores nothing, drops no
carried flag and rolls no ticket. Runs under the fatal-hit publish
(the division lane); the match lock nests inside it, and the scorer's
frame is queued through PushCharacterFrames, which takes no lane.
================
*/
func (rt *Runtime) battleArenaRecordDeathBy(division string, victim, killer *enterworld.Character, killerGID uint32) []wire.Frame {
	if killerGID == 0 {
		return nil
	}
	match := rt.battleArenaLayerMatch(division, victim)
	if match == nil || match.verdictGiven() {
		return nil
	}
	if match.flag != nil {
		rt.battleArenaFlagDeath(division, match, victim)
		return rt.battleArenaTicketDrop(match, rt.battleArenaDeathPlace(division, victim), killer, killerGID, rt.Now())
	}
	if killer == nil {
		return nil
	}
	match.mu.Lock()
	pushes := match.creditLocked(killer.ID, battlearena.PointsPlayerKill, rt.Now().UnixMilli())
	match.mu.Unlock()
	rt.battleArenaPushAll(division, pushes)
	return rt.battleArenaTicketDrop(match, rt.battleArenaDeathPlace(division, victim), killer, killerGID, rt.Now())
}

/*
================
battleArenaLayerMatch

The running match whose layer a character stands in, whatever their
seat: the reference server looks a death's match up by the victim's
world instance.
================
*/
func (rt *Runtime) battleArenaLayerMatch(division string, c *enterworld.Character) *battleArenaMatch {
	if rt.battleArena == nil || c == nil {
		return nil
	}
	layer := instance.ID(domain.CharacterWorldInstance(c))
	rt.battleArena.matches.mu.Lock()
	defer rt.battleArena.matches.mu.Unlock()
	for _, match := range rt.battleArena.matches.list {
		if match.division == division && match.lease.ID == layer {
			return match
		}
	}
	return nil
}

/*
================
battleArenaOutOfPlay

Whether an attack on target is refused because it stands in a Battle
Arena world whose match is not in play at nowMs. The reference server's
arena attack check first asks the manager whether the target's world
holds a match that has begun (strictly more than its start plus the
15 s countdown) and whose ended flag (set by the verdict) is clear, and
answers battleArenaOutOfPlayRefusal otherwise, before the body modes
and the teams. So no attack lands in the countdown, whatever the
arrival grace has left, nor from the verdict to the close. An arena
world no match holds refuses every attack the same way.
================
*/
func (rt *Runtime) battleArenaOutOfPlay(division string, target *enterworld.Character, nowMs int64) bool {
	if rt.battleArena == nil || !battleArenaWorld(target) {
		return false
	}
	match := rt.battleArenaLayerMatch(division, target)
	if match == nil {
		return true
	}
	match.mu.Lock()
	defer match.mu.Unlock()
	return nowMs <= match.beginMs || match.closeMs != 0
}

/*
================
battleArenaMatch.verdictGiven

Whether the clock's verdict has come (the close is then due); takes mu.
================
*/
func (match *battleArenaMatch) verdictGiven() bool {
	match.mu.Lock()
	defer match.mu.Unlock()
	return match.closeMs != 0
}

/*
================
battleArenaDeathPlace

Where a fighter fell: their live place.
================
*/
func (rt *Runtime) battleArenaDeathPlace(division string, victim *enterworld.Character) simulation.Spawn {
	return rt.liveSpawn(simulation.WorldKey(division, victim.Name), victim, rt.Now().UnixMilli())
}

/*
================
battleArenaMonsterKill

A monster's fatal hit inside a match's layer. Only the arena's own
spots' monsters count: the reference server hangs its death handler on
each monster a spot raises and returns at once for one it has no spot
for, so a stray monster scores nothing. From the verdict on, its
monster-death dispatch tests the match's ended flags (set by the
verdict) before it calls the rule, so until the close a kill scores
nothing, the monster stays on its spot's books, the spot is owed no
respawn and no ticket rolls.

The killer is the player whose blow was fatal (the settlement's actor),
not the top damage dealer: the reference server raises the monster's
death event from the hit that empties its HP, naming that hit's
attacker, and a pet's or COS's hit is struck in its owner's name before
the event is raised. A status tick's death names the fatal tick's
source the same way (rewardRoster.arenaKiller). A death with no player behind the fatal blow (a
monster's own or another monster's hit, a companion with no owner) is
dropped by the arena's death handler before the rule runs: nothing
scores, the monster stays on its spot's books and the spot is owed no
respawn. Otherwise the spot is owed its respawn, the killer scores the
spot's points if they fight on a side (the handler asks neither whether
they are alive nor whether the countdown has run out), and the kill may drop an arena ticket where the
monster died (battlearena_ticket.go); its frames are returned for every
observer. Runs inside the fatal hit's door; nothing here takes the
division lane.
================
*/
func (rt *Runtime) battleArenaMonsterKill(division string, killer *enterworld.Character, impact simulation.MonsterDamageResult, died simulation.Spawn, nowMs int64) []wire.Frame {
	if rt.battleArena == nil || !impact.Fatal || killer == nil {
		return nil
	}
	var match *battleArenaMatch
	rt.battleArena.matches.mu.Lock()
	for _, held := range rt.battleArena.matches.list {
		if held.division == division && held.lease == impact.Population {
			match = held
			break
		}
	}
	rt.battleArena.matches.mu.Unlock()
	if match == nil {
		return nil
	}
	match.mu.Lock()
	spot, spotted := match.monsters[impact.Instance.Gid]
	if !spotted || match.closeMs != 0 {
		match.mu.Unlock()
		return nil
	}
	row := match.spawns[spot]
	points := row.Points
	delete(match.monsters, impact.Instance.Gid)
	match.respawns = append(match.respawns, battleArenaRespawn{spot: spot, atMs: nowMs + int64(row.RespawnSec)*1000})
	pushes := match.creditLocked(killer.ID, points, nowMs)
	match.mu.Unlock()
	rt.battleArenaPushAll(division, pushes)
	return rt.battleArenaTicketDrop(match, died, killer, enterworld.ObjectIDForCharacter(killer), time.UnixMilli(nowMs))
}

/*
================
battleArenaMatch.scoresFrameLocked

The team score and the five strongest scorers. A row keeps its points
whatever became of its scorer: the reference server's rank list holds
each top scorer's object id and points, which no leave touches, and
reads the side and the name afresh at every send. The side comes from
the side seats, so a scorer whose logout took them off the match
(delisted) rows as 0xFF, the seat lookup's miss; the name (the job
alias in the job arena, battleArenaShownName) comes from the scorer's
live object, so one not on the server at the send rows
with an empty name, and with their own name again once they log back
in. The caller holds mu.
================
*/
func (match *battleArenaMatch) scoresFrameLocked() []byte {
	if match.flag != nil {
		totals := match.flag.Totals()
		return wire.EncodeBattleArenaFlagScores(uint32(totals[0]), uint32(totals[1]))
	}
	var rows []wire.BattleArenaRankRow
	for _, id := range match.order {
		p := match.participants[id]
		if p == nil || p.points <= 0 {
			continue
		}
		row := wire.BattleArenaRankRow{Side: uint8(p.side), Name: battleArenaShownName(match.plan.Mode, p.fighter), Points: uint32(p.points)}
		if !p.listedLocked() || p.unseated {
			row.Side = battleArenaNoSeat
		}
		if match.present != nil && !match.present(p.fighter.Name) {
			row.Name = ""
		}
		rows = append(rows, row)
	}
	sort.SliceStable(rows, func(i, j int) bool { return rows[i].Points > rows[j].Points })
	if len(rows) > battlearena.RankListSize {
		rows = rows[:battlearena.RankListSize]
	}
	return wire.EncodeBattleArenaScores(uint32(match.score[0]), uint32(match.score[1]), rows)
}
