/*
===========================================================================

fortress_honor.go - the Activity Honor a fortress war pays at its end

Port-only, custom (wave 1 "Earn, Don't Buy", slice 2). While
SRO_FORTRESS_WAR_REWARD is on, every war keeps a tally per fortress of
who stood inside its world and who fought there. At the war end
(settleFortressWar) each entrant who qualifies earns:

	fortress-participant  ranked, priced by SRO_ACTIVITY_HONOR_REWARDS
	fortress-holder       unranked, on top, when the entrant stands on
	                      the side left holding the fortress (its guild,
	                      or its alliance while it stands in one)

An entrant qualifies at level 80 or above, after ten minutes inside the
fortress world during the war, with at least one kill, assist or
structure hit: the spec's guard against a union parking low-level alts
for participant honor. The holder award asks the same of its earners;
the spec names no other test, and paying a holder guild's absent alts
would undo the guard (an inference, recorded here).

Presence is sampled once a minute, so ten samples inside are the ten
minutes. Kills and assists are the war's battle credit
(creditFortressBattle with kill set, which the killer's nearby party
also receives); a structure hit is any committed hit on one of the
fortress's structures. Both awards go through honor.Engine.Earn, so an
unpriced source pays nothing and the daily caps hold.

===========================================================================
*/
package action

import (
	"fmt"
	"sync"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/honor"
	"opensro.online/server/internal/game/social/union"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
)

const (
	// fortressHonorSampleMs is the presence sample's period.
	fortressHonorSampleMs = 60_000
	// fortressHonorMinPresenceMs is the time inside the war asks for.
	fortressHonorMinPresenceMs = 10 * 60_000
	// fortressHonorMinLevel is the lowest level that earns.
	fortressHonorMinLevel = 80
	// fortressHonorRef names one war of one fortress in the honor
	// ledger: the fortress id and the war's first tally time.
	fortressHonorRef = "%d:%d"
)

/*
================
fortressHonorEntrant

One character's part in one war: time inside, whether it fought, and
its level and guild as last seen inside.
================
*/
type fortressHonorEntrant struct {
	presentMs   int64
	contributed bool
	level       int64
	guild       int64
}

/*
================
fortressHonorWar

One fortress's tally for the war under way.
================
*/
type fortressHonorWar struct {
	startMs      int64
	lastSampleMs int64
	entrants     map[int64]*fortressHonorEntrant
}

/*
================
fortressHonorKey
================
*/
type fortressHonorKey struct {
	division string
	fortress uint32
}

/*
================
fortressHonorTally

Every war under way, by division and fortress. Its own lock: the
contribution notes arrive inside character doors.
================
*/
type fortressHonorTally struct {
	mu   sync.Mutex
	wars map[fortressHonorKey]*fortressHonorWar
}

/*
================
warLocked

The fortress's war tally, begun at nowMs when this is its first note.
================
*/
func (t *fortressHonorTally) warLocked(key fortressHonorKey, nowMs int64) *fortressHonorWar {
	if t.wars == nil {
		t.wars = map[fortressHonorKey]*fortressHonorWar{}
	}
	war := t.wars[key]
	if war == nil {
		war = &fortressHonorWar{startMs: nowMs, entrants: map[int64]*fortressHonorEntrant{}}
		t.wars[key] = war
	}
	return war
}

/*
================
entrantLocked
================
*/
func (w *fortressHonorWar) entrantLocked(characterID int64) *fortressHonorEntrant {
	entrant := w.entrants[characterID]
	if entrant == nil {
		entrant = &fortressHonorEntrant{}
		w.entrants[characterID] = entrant
	}
	return entrant
}

/*
================
take

Removes and returns a fortress's tally at its war end; nil when nobody
was tallied.
================
*/
func (t *fortressHonorTally) take(key fortressHonorKey) *fortressHonorWar {
	t.mu.Lock()
	defer t.mu.Unlock()
	war := t.wars[key]
	delete(t.wars, key)
	return war
}

/*
================
advanceFortressHonor

The tick's presence sample: once a minute per fortress while its
division's war runs, every resident of the fortress world gains a
minute inside.
================
*/
func (rt *Runtime) advanceFortressHonor(nowMs int64) {
	if !rt.FortressWarHonor || rt.Fortresses == nil {
		return
	}
	for _, division := range rt.Fortresses.Divisions() {
		if !rt.Fortresses.WarActive(division) {
			continue
		}
		for fortressID, world := range rt.fortressWorlds() {
			rt.sampleFortressHonor(fortressHonorKey{division, fortressID}, world, nowMs)
		}
	}
}

/*
================
sampleFortressHonor
================
*/
func (rt *Runtime) sampleFortressHonor(key fortressHonorKey, world instance.ID, nowMs int64) {
	residents := rt.worldResidents(key.division, world)
	rt.fortressHonor.mu.Lock()
	defer rt.fortressHonor.mu.Unlock()
	war := rt.fortressHonor.warLocked(key, nowMs)
	if war.lastSampleMs != 0 && nowMs-war.lastSampleMs < fortressHonorSampleMs {
		return
	}
	war.lastSampleMs = nowMs
	for _, c := range residents {
		entrant := war.entrantLocked(c.ID)
		entrant.presentMs += fortressHonorSampleMs
		entrant.level = rewardLevel(c)
		entrant.guild = characterGuild(c)
	}
}

/*
================
noteFortressContribution

A kill, assist or structure hit in a fortress's war.
================
*/
func (rt *Runtime) noteFortressContribution(division string, fortressID uint32, c *enterworld.Character, nowMs int64) {
	if !rt.FortressWarHonor || c == nil {
		return
	}
	rt.fortressHonor.mu.Lock()
	defer rt.fortressHonor.mu.Unlock()
	war := rt.fortressHonor.warLocked(fortressHonorKey{division, fortressID}, nowMs)
	war.entrantLocked(c.ID).contributed = true
}

/*
================
noteFortressStructureHit

A committed hit on any structure of a fortress at war counts as the
attacker's contribution. Called inside the attacker's character door,
as creditStoneHit is.
================
*/
func (rt *Runtime) noteFortressStructureHit(division string, attacker *enterworld.Character, target monster.Instance, nowMs int64) {
	if !rt.FortressWarHonor || rt.Fortresses == nil || !target.Ref.Structure || !rt.Fortresses.WarActive(division) {
		return
	}
	record, _, ok := rt.structureFortress(division, target)
	if !ok {
		return
	}
	rt.noteFortressContribution(division, record.ID, attacker, nowMs)
}

/*
================
earnFortressWarHonor

The war end's honor for one fortress: every qualified entrant earns the
participant award, and the holder award on top when it stands on the
holder's side. holder is the guild left holding it (0: nobody); war
is the tally the settlement took (nil: none ran).
================
*/
func (rt *Runtime) earnFortressWarHonor(division string, fortressID uint32, holder int64, war *fortressHonorWar) {
	if war == nil || rt.HonorAwards == nil {
		return
	}
	ref := fmt.Sprintf(fortressHonorRef, fortressID, war.startMs)
	for characterID, entrant := range war.entrants {
		if !entrant.qualifies() {
			continue
		}
		rt.earnFortressHonor(characterID, honor.SourceFortressParticipant, ref)
		if rt.onFortressHolderSide(division, holder, entrant.guild) {
			rt.earnFortressHonor(characterID, honor.SourceFortressHolder, ref)
		}
	}
}

/*
================
qualifies

Level 80 or above, ten minutes inside, and a kill, assist or
structure hit.
================
*/
func (e *fortressHonorEntrant) qualifies() bool {
	return e.contributed && e.level >= fortressHonorMinLevel && e.presentMs >= fortressHonorMinPresenceMs
}

/*
================
onFortressHolderSide

Whether a guild is the holder's side: the holder's alliance while it
stands in one, else the holder guild alone.
================
*/
func (rt *Runtime) onFortressHolderSide(division string, holder, guild int64) bool {
	if holder == 0 || guild == 0 {
		return false
	}
	if alliance, allied := rt.Unions.Of(division, holder); allied {
		return union.Holds(alliance, guild)
	}
	return guild == holder
}

/*
================
earnFortressHonor

One award through the engine; a refusal is logged and dropped, since
the war end has nothing to retry from.
================
*/
func (rt *Runtime) earnFortressHonor(characterID int64, source, ref string) {
	_, err := rt.HonorAwards.Earn(honor.Earning{CharacterID: characterID, Source: source, Ref: ref})
	if err != nil {
		log.WithError(err).WithField("source", source).Warn("fortress war honor: award refused")
	}
}

/*
================
characterGuild
================
*/
func characterGuild(c *enterworld.Character) int64 {
	if c.GuildID == nil {
		return 0
	}
	return *c.GuildID
}
