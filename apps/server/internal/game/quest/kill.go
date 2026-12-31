package quest

import (
	"fmt"

	"opensro.online/server/internal/game/collectionbook"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
objectiveRequired

The count that completes the objective: a kill target, a collect count, or
a Collection Book theme's CompleteNum.
================
*/
func objectiveRequired(def *Definition) uint32 {
	switch def.Objective {
	case ObjectiveKill, ObjectivePvpMatch, ObjectivePlayerKill:
		return def.KillCount
	case ObjectiveJobWar:
		return jobWarObjectiveCount
	case ObjectiveCollectionTheme:
		// The loader refuses a theme the book does not name, so the unknown
		// arm cannot stand for a loaded quest.
		if theme, ok := collectionTheme(def); ok {
			return uint32(theme.CompleteNum)
		}
		return uint32(collectionbook.SlotsPerTheme)
	}
	return def.CollectCount
}

// KillUpdater runs once on the accepted fatal transition, inside the same
// character transaction as EXP/SP. No per-frame roster scan or client kill
// packet can advance progress. Target identity comes from the monster owner.
func (rt *Runtime) KillUpdater() func(*enterworld.Character, string, uint8) ([]wire.Frame, bool) {
	return func(character *enterworld.Character, codename string, rarity uint8) ([]wire.Frame, bool) {
		if character == nil || character.DeletePending {
			return nil, false
		}
		frames := rt.NoteKillChains(character, codename)
		frames = append(frames, rt.CreditKillQuests(character, codename, rarity, nil)...)
		return frames, len(frames) > 0
	}
}

/*
================
NoteKillChains

The authored chains' watchers on one kill (the Rahid, General's Order,
East-EU, Goria and Hwan chains, Ivy's blood grant and Baekryoung 12's
gem burn). These belong to the killing
character's own event: when a party shares the kill (CreditKillQuests
under a DivideType), the chains still watch only the killer's blow.
================
*/
func (rt *Runtime) NoteKillChains(character *enterworld.Character, codename string) []wire.Frame {
	rt.noteRahid6Kill(character, codename)
	rt.noteGeneralOrder4Kill(character, codename)
	rt.noteBaekryoung17Kill(character, codename)
	rt.noteEasteu21Kill(character, codename)
	rt.noteGoria7Kill(character, codename)
	rt.noteHwanKill(character, codename)
	frames := rt.noteIvy3Kill(character, codename)
	frames = append(frames, rt.grantHwanShell(character, codename)...)
	frames = append(frames, rt.noteBaekryoung12Kill(character, codename)...)
	return append(frames, rt.ivy3BloodGrant(character, codename)...)
}

/*
================
CreditKillQuests

The mission loop of one kill event for a single character: every active
kill quest refreshes (or, when only names some, just those RefIDs). A
shared kill (the native DivideType fan-out) credits members by RefID
through this entry; the solo killer passes nil and takes all of his.
A party quest (DivideType 1) refreshes only while its holder stands
in a party sharing experience and items: in the fan-out every
credited member does by construction, so the gate bites exactly on
the solo lane and on a holder whose party is gone or not sharing.

The exchange is not part of the restriction: it runs for every quest
the event reaches, matching or not, exactly as the solo loop runs it -
the server's handler tests the mask after its mission loop. A shared
kill narrows whose missions count, never whose exchanges run.
================
*/
func (rt *Runtime) CreditKillQuests(character *enterworld.Character, codename string, rarity uint8, only map[uint32]bool) []wire.Frame {
	var frames []wire.Frame
	for i, record := range character.ActiveQuests {
		def, ok := rt.Defs.ByRefID(record.RefID)
		if ok {
			def, ok = definitionAtStage(def, record.Stage)
		}
		if !ok || def.TimeLimitSeconds > 0 && timedSecondsLeft(record) == 0 || (def.Objective != ObjectiveKill && def.Objective != ObjectiveParallel) {
			continue
		}
		if (only == nil || only[record.RefID]) && (!def.StartParty() || rt.inSharingParty(character)) {
			updated, changed := refreshMissions(character, def, record, codename, rarity)
			if changed {
				character.ActiveQuests[i] = updated
				frames = append(frames, missionProgressFrames(def, record, updated)...)
			}
		}
		frames = append(frames, rt.applyKillExchange(character, def, i)...)
	}
	return frames
}

/*
================
KillTaker

One quest of a character that takes a single kill: its RefID, its
DivideType (the kill-share mode) and whether it gathers from the kill
(a MonsterDrop mission) instead of counting it.
================
*/
type KillTaker struct {
	RefID      uint32
	DivideType uint8
	Drop       bool
}

/*
================
KillTakers

The quests of character that take a kill of (codename, rarity): an
unfilled kill mission matches, or a gather mission drops from it. The
party's kill fan-out builds its holder lists from these.
================
*/
func (rt *Runtime) KillTakers(character *enterworld.Character, codename string, rarity uint8) []KillTaker {
	var out []KillTaker
	for _, record := range character.ActiveQuests {
		def, ok := rt.Defs.ByRefID(record.RefID)
		if ok {
			def, ok = definitionAtStage(def, record.Stage)
		}
		if !ok || def.TimeLimitSeconds > 0 && timedSecondsLeft(record) == 0 || waitingBranch(def, record) {
			continue
		}
		if killQuestTakes(def, record, codename, rarity) {
			out = append(out, KillTaker{RefID: def.RefID, DivideType: def.DivideType, Drop: def.Objective == ObjectiveCollect && def.MonsterDrop != nil})
		}
	}
	return out
}

/*
================
killQuestTakes

Whether one quest takes the kill: an unfilled kill mission names the
monster, or a gather mission drops from it (species and grade rules as
the drop itself reads them; the held cap is the roll's, not the list's).
================
*/
func killQuestTakes(def *Definition, record enterworld.ActiveQuestRecord, codename string, rarity uint8) bool {
	for i := 0; i < missionCount(def); i++ {
		m := missionDefinition(def, i)
		if m.Objective == ObjectiveKill && killTargetMatches(m, codename, rarity) && recordProgress(missionRecord(record, m)) < m.KillCount {
			return true
		}
	}
	if def.Objective != ObjectiveCollect || def.MonsterDrop == nil {
		return false
	}
	return monsterDropMatches(def.MonsterDrop, codename, rarity)
}

// The action owner already checks the selected NPC/session and liveness.
// Completion rechecks objective truth in the character transaction.
func (rt *Runtime) CompleteNpcQuest(character *enterworld.Character, codename string) (OpResult, error) {
	def, ok := rt.Defs.ByCodename(codename)
	if !ok {
		return OpResult{}, fmt.Errorf("quest completion: unknown %s", codename)
	}
	if def.Objective == ObjectiveTalk {
		return rt.CompleteTalkQuest(character, codename)
	}
	if def.EndNpcCodename == "" {
		return OpResult{}, fmt.Errorf("quest completion: %s has no NPC completion contract", codename)
	}
	return rt.completeReward(character, def)
}
