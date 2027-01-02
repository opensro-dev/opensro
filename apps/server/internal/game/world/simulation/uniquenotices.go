/*
===========================================================================

uniquenotices.go - the shard's unique appearance and death notices

A grade-3 unique's spawn and death are told to the whole division
(0x3058, kinds 5 and 6), and only its kill is recorded: the v1.188
server builds both notices for grade 3 alone (monster.RarityAnnounces),
so a grade-8 boss spawns, dies and falls unannounced (#4921). Each population queues its own notices; the tick
drains them once per division. The overworld population always speaks.
An instance layer speaks only when its world announces its uniques
(AnnounceUniqueWorld): the v1.188 reference server asks each world
(IsControlNotifySpawnUniqueMonsterMsg), the Roc's two world classes answer
no control, and the data-driven worlds read a per-world switch the port
does not model, so every other layer keeps its notices to itself.

The one switch the port does model is the Forgotten World's: its 22 band
worlds take the shard's notices over (temple.SilencesUniqueNotices), so a
boss slain there is not recorded either. The shard never hears of it, and
the community kill record and leaderboard follow (#5632).

===========================================================================
*/

package simulation

import (
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/temple"
)

// The 0x3058 kinds: a unique appeared, a unique fell.
const (
	uniqueNoticeAppear = 5
	uniqueNoticeDeath  = 6
)

// The Enraged appearance tail's build byte (port-only, custom: F37).
const (
	enragedNoticeSTR = 1
	enragedNoticeINT = 2
)

/*
================
uniqueNotice

v1.150 74d451 registers 3058 -> 7508c0. Subtypes 5/6 read a reference ID,
followed for death by a length-prefixed narrow killer name.
================
*/
func uniqueNotice(kind uint8, ref uint32, killer string) Frame {
	w := wire.NewWriter(32).U8(kind).U32(ref)
	if kind == uniqueNoticeDeath {
		w.U16(uint16(len([]byte(killer)))).Bytes([]byte(killer))
	}
	return Frame{Opcode: 0x3058, Payload: w.Payload()}
}

/*
================
enragedAppearNotice

Port-only, custom (SRO_SERVER_MISSIONS, F37): an Enraged unique's
appearance is the native kind-5 notice with a tail the native one never
carries - the build byte and the native name of the region
(textzonename) - so the client reads "[STR] Enraged Tiger Girl has
appeared in Taklamakan Desert!" in the native banner. No coordinate
rides it. An ordinary unique's notice stays the native five bytes.
================
*/
func enragedAppearNotice(ref uint32, build monster.UniqueBuild, zone string) Frame {
	buildByte := uint8(enragedNoticeINT)
	if build == monster.UniqueBuildSTR {
		buildByte = enragedNoticeSTR
	}
	w := wire.NewWriter(32).U8(uniqueNoticeAppear).U32(ref).U8(buildByte)
	w.U16(uint16(len([]byte(zone)))).Bytes([]byte(zone))
	return Frame{Opcode: 0x3058, Payload: w.Payload()}
}

// UniqueKillerNames keeps the private reward key separate from the
// label that was safe to show when the unique died.
type UniqueKillerNames struct {
	Owner   string
	Display string
}

/*
================
RecordUniqueKiller

Stores the private owner once. Only the display name reaches the notice.
Repeated hits and visibility changes cannot announce the same death twice.
Returns the announced reference id on the first announcement: the unique's
own, or its base's for one of a pair (unique_pairs.go).
================
*/
func (s *MonsterState) RecordUniqueKiller(division string, gid uint32, owner, display string) (uint32, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	state := s.populationForObject(division, gid)
	instance, ok := state.instances.lookup(gid)
	if !ok || instance.Arena || instance.CurrentHP != 0 || !instance.Announces() || state.uniqueDeaths[gid] {
		return 0, false
	}
	if populationSilencesUniques(state) {
		return 0, false
	}
	if state.uniqueDeaths == nil {
		state.uniqueDeaths = map[uint32]bool{}
	}
	state.uniqueDeaths[gid] = true
	if owner == "" {
		owner = "???"
	}
	if display == "" {
		display = "???"
	}
	if state.uniqueKillers == nil {
		state.uniqueKillers = map[uint32]UniqueKillerNames{}
	}
	told := state.toldUniqueRef(&instance)
	state.uniqueKillers[gid] = UniqueKillerNames{Owner: owner, Display: display}
	state.uniqueNotices = append(state.uniqueNotices, uniqueNotice(uniqueNoticeDeath, told, display))
	return told, true
}

/*
================
populationSilencesUniques

Whether the world that owns a population takes the unique notices over
(temple.SilencesUniqueNotices): its uniques' deaths are not recorded. A
population whose lease names no world (the zero state
populationForObject answers with when nothing holds the gid) is not
silenced.
================
*/
func populationSilencesUniques(state *divisionMonsterState) bool {
	definition, ok := instance.Lookup(state.lease.ID.Definition())
	return ok && temple.SilencesUniqueNotices(definition.CodeName)
}

/*
================
UniqueKiller

The killer RecordUniqueKiller retained for a slain unique, for
owners that judge a kill after the fact (the EventBot's Random
Unique, #3537). False while the unique stands, fell unnamed, or
its population is gone.
================
*/
func (s *MonsterState) UniqueKiller(division string, gid uint32) (UniqueKillerNames, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	state, ok := s.divs[division]
	if !ok || state == nil {
		return UniqueKillerNames{}, false
	}
	names, ok := state.uniqueKillers[gid]
	return names, ok && names.Owner != ""
}

/*
================
AnnounceUniqueWorld

Lets an instance world's layers tell the division of their uniques (on),
or keeps them silent again (off, the default for every world).
================
*/
func (s *MonsterState) AnnounceUniqueWorld(world instance.DefinitionID, on bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !on {
		delete(s.uniqueNoticeWorlds, world)
		return
	}
	if s.uniqueNoticeWorlds == nil {
		s.uniqueNoticeWorlds = map[instance.DefinitionID]bool{}
	}
	s.uniqueNoticeWorlds[world] = true
}

/*
================
DrainUniqueNotices

One tick-owned drain fans events out to the division, including distant
viewers. Bootstrap/reference reads never replay appearance notifications.
The overworld's notices come first, then each announcing layer's, in the
population keys' order.
================
*/
func (s *MonsterState) DrainUniqueNotices(division string) []Frame {
	s.mu.Lock()
	defer s.mu.Unlock()
	var frames []Frame
	if state := s.divs[division]; state != nil {
		frames, state.uniqueNotices = state.uniqueNotices, nil
	}
	if len(s.uniqueNoticeWorlds) == 0 {
		return frames
	}
	for _, key := range s.populationKeys() {
		if key.division != division || !s.uniqueNoticeWorlds[key.lease.ID.Definition()] {
			continue
		}
		if state := s.worldPopulations[key]; state != nil && len(state.uniqueNotices) != 0 {
			frames = append(frames, state.uniqueNotices...)
			state.uniqueNotices = nil
		}
	}
	return frames
}
