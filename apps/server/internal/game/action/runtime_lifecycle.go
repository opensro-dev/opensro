/*
===========================================================================

runtime_lifecycle.go - the action runtime's tick hooks

===========================================================================
*/

package action

import (
	"strings"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/loot"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

/*
==================
MonsterActionTickHook

MonsterActionTickHook settles accepted monster actions before the next AI
decision. A delayed coordinator tick can cross both release and Timer-10
expiry; the old post-AI-only hook then made a valid next command collide
with a stale pending cast. Player action ordering remains in TickHook.
==================
*/
func (rt *Runtime) MonsterActionTickHook() simulation.TickHook {
	return func(nowMs int64) []simulation.DivisionFrames {
		// Monster casts and skill finalizes commit deaths and EXP; their
		// private tails are captured under the gate (sealTickPrivate).
		// The wait is the tick gate's bounded wait (#2294): a cut hook
		// settles nothing this tick — summons release on an absolute
		// ReleaseAtMs, self-effects retire on expiry, casts release on
		// releaseAtMs and finalizes on dueAtMs, so the next served pass
		// settles the same work before that tick's division AI. Only
		// completion shifts by a tick while the gate is held.
		gate := rt.Steps.Begin("monsterPublicationGate")
		defer gate.End()
		if !rt.acquirePublicationForHook(&rt.monsterGateCuts) {
			return nil
		}
		defer rt.releaseTickGate()
		gate.End()
		rt.beginTickSnapshots()
		defer rt.endTickSnapshots()
		if rt.Monsters != nil {
			rt.Steps.Time("advanceSummons", func() { rt.Monsters.AdvanceSummons(nowMs) })
			rt.Steps.Time("advanceMonsterStackingEffects", func() { rt.Monsters.AdvanceMonsterStackingEffects(nowMs) })
			rt.Steps.Time("advanceMonsterVitals", func() { rt.Monsters.AdvanceMonsterVitals(nowMs) })
		}
		var out []simulation.DivisionFrames
		rt.Steps.Time("retireMonsterSelfEffects", func() { out = rt.retireMonsterSelfEffects(nowMs) })
		rt.Steps.Time("advanceMonsterCasts", func() { out = append(out, rt.advanceMonsterCasts(nowMs)...) })
		rt.Steps.Time("monsterSkillFinalizes", func() { out = append(out, rt.drainSelectedSkillFinalizes(nowMs, true)...) })
		rt.Steps.Time("sealMonsterPrivate", func() { out = rt.sealTickPrivate(out) })
		return out
	}
}

/*
================
TickHook

Owns gameplay lifecycles on one simulation clock. Linked attack pulses settle
before abnormal-state updates, allowing their newly applied statuses to enter
the same actor update without another health authority.
Each step runs under rt.Steps, so a slow tick names the subsystem that
held it rather than only this hook.
================
*/
func (rt *Runtime) TickHook() simulation.TickHook {
	return func(nowMs int64) []simulation.DivisionFrames {
		var out []simulation.DivisionFrames
		sealed := 0
		// One copy per character serves every step of this hook
		// (tick_snapshots.go); the bracket closes even when a step
		// panics and the ticker recovers it.
		rt.beginTickSnapshots()
		defer rt.endTickSnapshots()
		// Once a tick: drop EntryActionSpeed copies no session read
		// over the last full tick (keptCastCopy).
		defer rt.rotateKeptCasts()
		// Every step commits inside character doors and routes its private
		// tail later. Each step holds the publication gate over its commit
		// and the capture of its recipients (sealTickPrivate), ordering
		// them against entry bootstraps (#713): without it a resumed
		// entry's snapshot could land between them and the client would
		// apply a grant twice, or a fresh entry would miss one. The gate is
		// per step, so a request or bootstrap waits at most one step, and
		// between steps they interleave exactly as before. The deferred
		// release also covers a step panic the ticker recovers.
		//
		// The WAIT for the gate is timed as its own step
		// (tickPublicationGate), outside the step's timer: a step stuck
		// behind an entry bootstrap or a request op used to read as slow
		// itself, naming the waiter instead of the holder (#1820 E). The
		// holder's side of the same stall is the publication_holds report.
		//
		// The wait is bounded (acquireTickGate). A step that loses it cuts
		// the rest of this hook, so the steps after it run next tick in
		// their usual order instead of out of order now. Each is due-based
		// and already survives a tick the ticker dropped under an overrun.
		cut := false
		step := func(name string, run func()) {
			if cut {
				return
			}
			// The gate wait and the step are timed as spans, not as
			// timed(name, func() {...}) closures: a timing closure
			// boxes its captures on every step of every tick (#2030).
			// The gate span ends explicitly so a lost wait is recorded
			// before the cut and the wait never swallows the step's
			// own span; its End is also deferred as a backstop so a
			// panicking gate wait still records (and closes its
			// zone), exactly as StepTimer.Time's defer did - End
			// records at most once, so the calm path is unchanged.
			// The step span's End is deferred for the same reason,
			// still ahead of the gate release below.
			gate := rt.Steps.Begin("tickPublicationGate")
			defer gate.End()
			acquired := rt.acquireTickGate()
			gate.End()
			if !acquired {
				cut = true
				return
			}
			defer rt.releaseTickGate()
			span := rt.Steps.Begin(name)
			defer span.End()
			run()
			out = append(out[:sealed], rt.sealTickPrivate(out[sealed:])...)
			sealed = len(out)
		}
		frames := func(name string, advance func(int64) []simulation.DivisionFrames) {
			step(name, func() { out = append(out, advance(nowMs)...) })
		}
		step("retireGroundApproaches", rt.retireGroundApproaches)
		step("advanceResidentRegions", func() { rt.advanceResidentRegions(nowMs) })
		step("advanceSookArena", func() { rt.advanceSookArena(nowMs) })
		step("tickInstanceWorlds", func() { rt.tickInstanceWorlds(nowMs) })
		step("advanceWalkIns", func() { rt.advanceWalkIns(nowMs) })
		if rt.AdvanceQuestCalendar != nil {
			step("AdvanceQuestCalendar", func() { rt.AdvanceQuestCalendar(nowMs) })
		}
		step("advanceDepartures", func() { rt.advanceDepartures(nowMs) })
		step("advanceReturnScrolls", func() { rt.advanceReturnScrolls(nowMs) })
		step("reportReverseCounts", func() { rt.reportReverseCounts(nowMs) })
		step("advanceJobDresses", func() { rt.advanceJobDresses(nowMs) })
		step("advanceFortressPhases", func() { rt.advanceFortressPhases(nowMs) })
		step("advanceFortressHonor", func() { rt.advanceFortressHonor(nowMs) })
		frames("advanceSiegeCorpses", rt.advanceSiegeCorpses)
		step("paySiegeDeeds", func() { rt.paySiegeDeeds(nowMs) })
		frames("drainStructureDeaths", rt.drainStructureDeaths)
		step("advanceFortressStructures", func() { rt.advanceFortressStructures(nowMs) })
		frames("advanceFortressStructurePulses", rt.advanceFortressStructurePulses)
		frames("advanceEnragedDebuffs", rt.advanceEnragedDebuffs)
		step("advanceFortressStructureAppearances", func() { rt.advanceFortressStructureAppearances() })
		frames("advanceFortressStructureAuras", rt.advanceFortressStructureAuras)
		step("advanceFortressRosters", func() { rt.advanceFortressRosters(nowMs) })
		step("advanceFortressForges", func() { rt.Fortresses.AdvanceItemForges(nowMs) })
		step("advanceGuildVotes", func() { rt.advanceGuildVotes(nowMs) })
		step("drainAchievements", func() { rt.drainAchievements(nowMs) })
		step("advanceHalloweenWaves", rt.advanceHalloweenWaves)
		step("advanceWinterMissions", rt.advanceWinterMissions)
		frames("drainWinterGauge", rt.drainWinterGauge)
		frames("advancePandoraBoxes", rt.advancePandoraBoxes)
		frames("advanceEventGroups", rt.advanceEventGroups)
		frames("advanceWeather", rt.advanceWeather)
		frames("advanceRoc", rt.advanceRoc)
		frames("advanceTempleSanctums", rt.advanceTempleSanctums)
		frames("advanceTombGate", rt.advanceTombGate)
		// Retirement is presentation-only. Reward state was already committed
		// by the fatal hit, while the zero-HP source remains resolvable through
		// the authored death-animation completion.
		step("drainMonsterDefeats", func() { rt.drainMonsterDefeats(nowMs) })
		if rt.Monsters != nil {
			step("ExpireMonsterLifetimes", func() { rt.Monsters.ExpireMonsterLifetimes(nowMs) })
		}
		step("advanceSiegeObjects", func() { rt.advanceSiegeObjects(nowMs) })
		step("retireMonsterCriticals", func() { rt.advanceMonsterCriticals(nowMs) })
		if rt.Monsters != nil {
			step("AdvancePopulation", func() { rt.Monsters.AdvancePopulation(nowMs) })
		}
		// One tick is one action-owner transaction. Snapshot the actors that
		// own an open B245 bracket before closing due brackets, then exclude
		// those owners from repeat admission for the rest of this turn. This
		// makes B505 an observable release boundary: a staged native move can
		// flush and supersede the retained engage before a later tick admits
		// another B245. Closing and reopening in this same turn kept client
		// motion-state 2 continuously owned and could strand click movement.
		var openActionOwners map[string]bool
		step("openSkillCastOwnerSnapshot", func() { openActionOwners = rt.openSkillCastOwnerSnapshot() })
		frames("advanceBerserk", rt.advanceBerserk)
		frames("advanceSpirits", rt.advanceSpirits)
		frames("advanceBalloons", rt.advanceBalloons)
		frames("advancePlayerAggressions", rt.advancePlayerAggressions)
		frames("advanceBattleStates", rt.advanceBattleStates)
		frames("drainSkillFinalizes", rt.drainSkillFinalizes)
		frames("advanceProjectileCasts", rt.advanceProjectileCasts)
		// A cancel-active-effect request only clears the server effect's live
		// flag. Character-effect retirement and its counted instance teardown
		// broadcast are a distinct update phase in retail (the reference server's
		// effect retirement / B072; v1.150 client opcode B6A0).
		step("checkpointOnlineSkillJobs", func() { rt.checkpointOnlineSkillJobs(nowMs) })
		step("advanceLinkedEffects", func() { rt.advanceLinkedEffects(nowMs) })
		frames("advancePartyAuras", rt.advancePartyAuras)
		frames("advanceWalls", rt.advanceWalls)
		frames("advancePeriodicEffects", rt.advancePeriodicEffects)
		frames("advanceHawks", rt.advanceHawks)
		frames("advancePulseAreas", rt.advancePulseAreas)
		// A heal over time pulses before expiry: its last pulse lands on
		// the instant its effect's duration is reached.
		frames("advanceHealsOverTime", rt.advanceHealsOverTime)
		step("effects.Expire", func() { rt.effects.Expire(nowMs) })
		step("drainStoppedCharacterEffects", func() { out = append(out, rt.drainStoppedCharacterEffects()...) })
		// The native abnormal update per actor: expiry, damage over time, detonation, mask.
		frames("advanceMonsterAbnormals", rt.advanceMonsterAbnormals)
		step("drainMonsterLegRecipients", func() { out = append(out, rt.drainMonsterLegRecipients()...) })
		frames("advancePlayerAbnormals", rt.advancePlayerAbnormals)
		frames("advanceCosAbnormals", rt.advanceCosAbnormals)
		frames("advanceQueuedActionSessions", rt.advanceQueuedActionSessions)
		step("advanceBasicAttackIntents", func() {
			out = append(out, rt.advanceBasicAttackIntents(nowMs, openActionOwners)...)
		})
		frames("advanceNaturalRecovery", rt.advanceNaturalRecovery)
		frames("advancePets", rt.advancePets)
		// The steps since the first drain queue frames on the monster leg
		// too: above all a pet's result-less hits (a bonus hit, gear poison,
		// the brood's burst), whose HP frame carries the HP the hit left.
		// The second drain sends them in the tick that committed them. Held
		// for the next tick's first drain, they went out behind the hits
		// that tick commits first (a prepared cast's release), with an HP
		// those hits had already lowered.
		step("drainMonsterLegRecipientsAfterPets", func() { out = append(out, rt.drainMonsterLegRecipients()...) })
		// The caravan tick after the pets: a fired caravan reads the transport's
		// cargo and live position as this tick left them.
		step("advanceCaravans", func() { rt.advanceCaravans(nowMs) })
		step("advancePetSkillWindows", func() { rt.advancePetSkillWindows(nowMs) })
		// Port-only (#1849): entry wanted states and the seven-day lapse
		// for tracked holders; a no-op while SRO_MOST_WANTED is off.
		step("advanceMostWanted", func() { rt.advanceMostWanted(nowMs) })
		step("advanceParamJobs", func() { rt.advanceParamJobs(nowMs) })
		// Port-only (killstats.go): online-time accrual and the rollup
		// flush; a no-op while SRO_KILL_STATS is off.
		step("advanceKillStats", func() { rt.advanceKillStats(nowMs) })
		// Port-only (sealpity.go): the pity rollup's flush; a no-op
		// while SRO_SEAL_PITY is off.
		step("advanceSealPityStats", func() { rt.advanceSealPityStats(nowMs) })
		step("advancePKRecords", rt.advancePKRecords)
		step("advanceMercenaryCooldowns", func() { rt.advanceMercenaryCooldowns(nowMs) })
		// Pending pickups take the gate themselves (publishPendingPickup).
		if !cut {
			out, sealed = rt.runPendingPickups(nowMs, out, sealed)
		}
		step("advanceBodyRestores", func() { rt.advanceBodyRestores(nowMs) })
		step("advanceCompoundJobs", func() { rt.advanceCompoundJobs(nowMs) })
		frames("ReleaseExpiredOwnership", rt.ReleaseExpiredOwnership)
		frames("SweepExpired", rt.SweepExpired)
		step("retireActionSessions", func() { out = append(out, rt.retireActionSessions()...) })
		frames("advanceFlagWar", rt.advanceFlagWar)
		frames("advanceFlagWarMatches", rt.advanceFlagWarMatches)
		// Port-only (#3648): the Styria Clash schedule and matches;
		// a nil step while SRO_STYRIA_CLASH is off.
		frames("advanceStyriaClash", rt.advanceStyriaClash)
		// Port-only: match rewards that wait for bag room (heldreward.go),
		// after the matches that add them.
		// Port-only (#4575): Shining Stones for the tick's job honor.
		step("advanceJobStones", rt.advanceJobStones)
		step("advanceHeldRewards", func() { rt.advanceHeldRewards(nowMs) })
		// Port-only (#3910): the Battle Arena windows' notices; a nil
		// step while SRO_BATTLE_ARENA is off.
		frames("advanceBattleArena", rt.advanceBattleArena)
		// Port-only, custom: the ranked duel queue and its matches; a
		// nil step while SRO_PVP_QUEUE is off (pvpduel_match.go).
		frames("advancePvpDuel", rt.advancePvpDuel)
		// After every step that can change a monster's HP or status, so
		// the vitals a holder receives carry this tick's changes
		// (monstervitals.go).
		// A holder that a moving monster left beyond its range holds it no
		// more, before this tick's vitals pick their holders.
		step("retireDistantHolders", func() { rt.retireDistantHolders(nowMs) })
		frames("publishMonsterVitals", rt.publishMonsterVitals)
		// Last, so a notice any step above queued leaves this same tick.
		frames("drainAnnouncements", rt.drainAnnouncements)
		return out
	}
}

/*
================
runPendingPickups

TickHook's pending-pickup span, scoped in a method so its End can be
deferred: an explicit end alone would lose the record (and leave the
zone open) when advancePendingPickups panics, where StepTimer.Time's
own defer kept both. The helper is a plain method, not a closure, so
the span conversion's zero-allocation property holds (#2030).
================
*/
func (rt *Runtime) runPendingPickups(nowMs int64, out []simulation.DivisionFrames, sealed int) ([]simulation.DivisionFrames, int) {
	span := rt.Steps.Begin("advancePendingPickups")
	defer span.End()
	out = append(out, rt.advancePendingPickups(nowMs)...)
	out = append(out[:sealed], coalesceDivisionFrames(out[sealed:])...)
	return out, len(out)
}

/*
================
acquireTickGate

Takes the publication gate for one TickHook step into rt.tickGate, or
returns false when the bound ran out and the hook should cut. A cut hook's last wait counts once per tick, and
past maxTickGateCuts cut ticks the wait is unbounded again. Only the tick
goroutine touches tickGateCuts.
================
*/
func (rt *Runtime) acquireTickGate() bool {
	return rt.acquirePublicationForHook(&rt.tickGateCuts)
}

/*
================
acquirePublicationForHook

Count consecutive deferrals per hook. The monster, skill and action
hooks can all hit the same login hold within one tick. Sharing the
counter made the sixth attempt block in just the second tick. A
free gate in another hook could also erase a real starvation streak.
================
*/
func (rt *Runtime) acquirePublicationForHook(cuts *int) bool {
	if *cuts >= maxTickGateCuts {
		*cuts = 0
		rt.waitTickPublication()
		return true
	}
	if !rt.tryLockTickPublication(tickGateBound) {
		(*cuts)++
		// The wait is under the slow threshold, so name each cut here or
		// the live re-measure could not see this path run.
		if rt.Steps.Slow != nil {
			rt.Steps.Slow("tickGateCut", tickGateBound)
		}
		return false
	}
	*cuts = 0
	return true
}

/*
==================
advancePendingPickups

advancePendingPickups is the authoritative arrival half of a ground-item
click. Native object-action processing owns the walk and invokes inventory
pickup after reach succeeds; it does not require the client to replay the
original target packet. Each due entry is revalidated under the same
per-division operation lock as request-time pickup, then the actor and peer
packet halves are routed without duplicating the public frames to the actor.

Approach deadlines (armApproach) and GroundWalk stepping (EnableGroundWalk)
both run against wall-clock rt.Now(), whereas simulation.Ticker.run passes the
buffered <-ticker.C timestamp as nowMs. When a tick overruns 100ms, nowMs lags
behind rt.Now() and would strand a walk that has already arrived until the
next scheduled tick. Clamp now forward to rt.Now() so maturity and liveSpawn
share the same clock as armApproach and GroundWalk.
==================
*/
func (rt *Runtime) advancePendingPickups(nowMs int64) []simulation.DivisionFrames {
	var recipients []simulation.DivisionFrames
	now := rt.pendingPickupNow(nowMs)
	for _, pending := range rt.Pending.Due(now) {
		recipients = append(recipients, rt.publishPendingPickup(pending, now)...)
	}
	return recipients
}

/*
================
pendingPickupNow

Return the maturity clock for pending ground pickups: at least the scheduled
tick timestamp nowMs, and at least rt.Now() when wall-clock time has advanced
ahead of a buffered ticker tick.
================
*/
func (rt *Runtime) pendingPickupNow(nowMs int64) time.Time {
	now := time.UnixMilli(nowMs)
	if rt.Now != nil {
		if wall := rt.Now(); wall.After(now) {
			return wall
		}
	}
	return now
}

/*
================
publishPendingPickup

Keep one division's commit and all private receipts ordered against request
handlers. Queue admission runs after the operation lock is released so a
slow consumer can close and reenter gameplay cleanup safely.
================
*/
func (rt *Runtime) publishPendingPickup(pending grounditem.Pending, now time.Time) []simulation.DivisionFrames {
	unlockPublication := rt.LockPublication(pending.DivisionID, "pendingPickup")
	defer unlockPublication()
	var publishActor func([]wire.Frame)
	var publishRecipients []func([]wire.Frame)
	result, character := func() (OpResult, *enterworld.Character) {
		unlock := rt.lockDivision(pending.DivisionID)
		defer unlock()
		result, character := rt.completePendingPickup(pending, now)
		if rt.CaptureCharacterFrames == nil {
			return result, character
		}
		// The commit is complete, but relocation cannot replace its scene
		// until all recipients have been captured and this lock is released.
		owners := make(map[int64]func([]wire.Frame))
		if character != nil && len(result.Frames) > 0 {
			publishActor = rt.CaptureCharacterFrames(pending.DivisionID, character.Name)
			owners[character.ID] = publishActor
		}
		publishRecipients = make([]func([]wire.Frame), len(result.Recipients))
		for index, recipient := range result.Recipients {
			if len(recipient.Frames) == 0 {
				continue
			}
			if publish, found := owners[recipient.CharacterID]; found {
				publishRecipients[index] = publish
				continue
			}
			var owner *enterworld.Character
			if character != nil && character.ID == recipient.CharacterID {
				owner = character
			} else if source, ok := rt.deps.(domain.CharacterLookup); ok {
				owner = source.CharacterByID(pending.DivisionID, recipient.CharacterID)
			} else {
				for _, candidate := range rt.deps.CharactersForDivision(pending.DivisionID) {
					if candidate != nil && candidate.ID == recipient.CharacterID {
						owner = candidate
						break
					}
				}
			}
			var publish func([]wire.Frame)
			if owner != nil {
				publish = rt.CaptureCharacterFrames(pending.DivisionID, owner.Name)
			}
			owners[recipient.CharacterID] = publish
			publishRecipients[index] = publish
		}
		return result, character
	}()
	// Preserve native publication order even when the actor also receives a
	// party receipt: actor burst, public pickup, then recipient-private tails.
	if publishActor != nil {
		publishActor(result.Frames)
	}
	if character != nil {
		if rt.CaptureCharacterFrames == nil && rt.PushCharacterFrames != nil && len(result.Frames) > 0 {
			rt.PushCharacterFrames(pending.DivisionID, character.Name, result.Frames)
		}
		if rt.PushDivisionPeerFrames != nil && len(result.Broadcast) > 0 {
			rt.PushDivisionPeerFrames(pending.DivisionID, character.Name, result.Broadcast)
		}
	}
	if rt.CaptureCharacterFrames == nil {
		// Transport-free runtimes retain the existing returned routing contract.
		return recipientDivisionFrames(pending.DivisionID, result.Recipients)
	}
	for index, publish := range publishRecipients {
		if publish != nil {
			publish(result.Recipients[index].Frames)
		}
	}
	return nil
}

/*
================
completePendingPickup

Revalidate ownership and live approach range before committing inventory.
================
*/
func (rt *Runtime) completePendingPickup(pending grounditem.Pending, now time.Time) (OpResult, *enterworld.Character) {
	now = rt.pendingPickupNow(now.UnixMilli())
	character := rt.findCharacter(pending.DivisionID, pending.CharacterName)
	if character == nil {
		rt.Pending.Clear(pending.Key)
		return OpResult{}, nil
	}
	if rt.approachStopQueued(pending) {
		return OpResult{}, character
	}
	matured, _ := rt.Pending.TakeMatured(pending.Key, pending.ItemGid, now)
	if !matured {
		return OpResult{}, character
	}
	snapshot := rt.characterSnapshot(pending.DivisionID, character)
	if snapshot == nil || snapshot.DeletePending {
		return pickupRefusal(wire.ErrCodeInvalidRequest), character
	}
	groundItem, ok := rt.characterGround(pending.DivisionID, snapshot, pending.ItemGid)
	if !ok {
		return pickupRefusal(wire.ErrCodeTargetGone), character
	}
	if groundItem.OwnerJID != 0 &&
		groundItem.OwnerJID != enterworld.ObjectIDForCharacter(snapshot) &&
		!rt.ownedDropShared(pending.DivisionID, snapshot, groundItem) {
		// The native pickup owner gate (0x1812): the drop is another's for now.
		return pickupRefusal(wire.ErrCodeLockedByOther), character
	}
	// Port-only (forge.go, issue #1980): a bound forged drop is its
	// forger's for good, not just for the reservation window.
	if groundItem.ForgeBound && !strings.EqualFold(groundItem.DroppedBy, snapshot.Name) {
		return pickupRefusal(wire.ErrCodeLockedByOther), character
	}

	worldKey := simulation.WorldKey(pending.DivisionID, character.Name)
	live := rt.liveSpawn(worldKey, snapshot, now.UnixMilli())
	from := grounditem.Point{RegionID: live.RegionID, X: float32(live.X), Z: float32(live.Z)}
	if !grounditem.SameWorld(from, groundItem.Position) {
		// Another plane: the presser's world holds no such object, the
		// same answer the native pickup check seeds (3) before its lookup resolves nothing.
		return pickupRefusal(wire.ErrCodeTargetGone), character
	}
	worldSnapshot := rt.Worlds.Snapshot(worldKey, func() simulation.WorldState {
		return simulation.SeedWorldState(snapshot)
	})
	approach := grounditem.PlanApproach(from, groundItem.Position, worldSnapshot.MovementMode)
	if !approach.InRange && rt.keepHeldApproach(pending, character, now) {
		return OpResult{}, character
	}
	if !approach.InRange {
		return rt.armApproach(
			pending.DivisionID,
			worldKey,
			pending.Key,
			character,
			groundItem,
			approach,
			now,
			rt.tickDoors(),
		), character
	}
	return rt.grantPickup(pending.DivisionID, worldKey, character, snapshot, groundItem, rt.tickDoors()), character
}

/*
==================
coalesceDivisionFrames

coalesceDivisionFrames preserves authoritative phase order while joining
only ADJACENT batches with the exact same route. The old global key map
could move a later public batch ahead of an intervening actor-private tail:
public(A), private(A), public(B) became public(A+B), private(A). That broke
the native causal boundary this helper was meant to preserve.
==================
*/
func coalesceDivisionFrames(in []simulation.DivisionFrames) []simulation.DivisionFrames {
	out := make([]simulation.DivisionFrames, 0, len(in))
	for _, routed := range in {
		if routed.Deliver != nil {
			// A captured send keeps its own slot.
			out = append(out, routed)
			continue
		}
		if len(out) > 0 {
			last := &out[len(out)-1]
			// A queue receipt belongs only to its own send, even on an identical route.
			if last.Deliver == nil && last.OnQueue == nil && routed.OnQueue == nil && last.DivisionID == routed.DivisionID &&
				last.SourceGID == routed.SourceGID &&
				last.ExceptSessionID == routed.ExceptSessionID &&
				last.ExceptCharacterID == routed.ExceptCharacterID &&
				last.OnlyCharacterID == routed.OnlyCharacterID {
				last.Frames = append(last.Frames, routed.Frames...)
				continue
			}
		}
		if len(routed.Frames) == 0 {
			continue
		}
		out = append(out, routed)
	}
	return out
}

/*
================
sealTickPrivate

Coalesces a span of tick batches, then turns each character-private batch
into a captured send while the caller still holds the publication gate
(lockTickPublication): the recipients and their scene revisions are fixed
now, in the same gated span as the commit. A capture taken before an entry
bootstrap is refused once that bootstrap begins, because its snapshot
already holds the commit; one taken after reaches the entering session too,
which the tick-start world-ready list did not. Batches that carry object
scope keep the ticker's routing.
================
*/
func (rt *Runtime) sealTickPrivate(in []simulation.DivisionFrames) []simulation.DivisionFrames {
	out := coalesceDivisionFrames(in)
	if rt.CaptureObjectFrames == nil {
		return out
	}
	for i, routed := range out {
		if routed.Deliver != nil || routed.OnlyCharacterID == 0 || routed.ExceptSessionID != "" ||
			routed.SourceGID != 0 || scopedFrames(routed.Frames) {
			continue
		}
		publish := rt.CaptureObjectFrames(routed.DivisionID, simulation.PlayerObjectID(routed.OnlyCharacterID))
		frames := make([]wire.Frame, len(routed.Frames))
		for j, frame := range routed.Frames {
			frames[j] = wire.Frame{Opcode: frame.Opcode, Payload: frame.Payload, Current: frame.Current, OnceKey: frame.OnceKey, Scope: frame.Scope}
		}
		out[i] = simulation.DivisionFrames{DivisionID: routed.DivisionID, Deliver: func() {
			if publish != nil {
				publish(frames)
			}
		}}
	}
	return out
}

/*
================
scopedFrames

Whether a batch publishes a single-object scope change, which only the
ticker's routing records.
================
*/
func scopedFrames(frames []simulation.Frame) bool {
	for _, frame := range frames {
		if frame.ScopeGID != 0 {
			return true
		}
	}
	return false
}

// ---- Session-close cleanup ----

/*
==================
ForgetCharacter

ForgetCharacter is THE per-character cleanup path: it releases every
runtime plane keyed by division:name - the live world state (shared with
the movement lane), any pickup approach in flight, the open skill bracket,
combat intent, object selection, and active effects.
Division-scoped
state (the ground registry) deliberately
stays: drops outlive the dropper. The transport's session-close hook
must call this; without it every character who ever moved or dropped an
item leaks a world entry for the life of the process.

The division operation lock serializes cleanup against in-flight handlers
on this lane. Idempotent: a double close or never-seen character is a no-op.
==================
*/
func (rt *Runtime) ForgetCharacter(divisionID, characterName string) {
	unlock := rt.lockDivision(divisionID)
	defer unlock()
	rt.forgetCharacterLocked(divisionID, characterName)
}

/*
================
ForgetCharacterSession

Reject teardown from an owner displaced by a newer logical session, and hand
the character back to a displaced session that is still open when its
replacement retires first (#4780). Socket resume keeps the same session and
never calls this.
================
*/
func (rt *Runtime) ForgetCharacterSession(divisionID, characterName string, session uint64) {
	unlock := rt.lockDivision(divisionID)
	defer unlock()
	key := simulation.WorldKey(divisionID, characterName)
	if value, exists := rt.characterAdmissions.Load(key); exists {
		owner := value.(populationAdmission)
		if owner.session != session {
			rt.settleDisplacedClose(key, owner, session)
			return
		}
		if len(owner.displaced) > 0 {
			rt.handBackAdmission(divisionID, characterName, owner)
			return
		}
		rt.forgetCharacterLocked(divisionID, characterName)
		return
	}
	rt.petMu.Lock()
	state := rt.petSessions[petOwnerKey{division: divisionID, name: strings.ToLower(characterName)}]
	stale := state != nil && state.session != session
	rt.petMu.Unlock()
	if stale {
		return
	}
	rt.forgetCharacterLocked(divisionID, characterName)
}

/*
================
forgetCharacterLocked

Release actor-owned runtime state while the division operation lock is held.
================
*/
func (rt *Runtime) forgetCharacterLocked(divisionID, characterName string) {
	rt.periodicEffects.StopSource(divisionID, characterName)
	rt.disposalQuotes.Delete(simulation.WorldKey(divisionID, characterName))
	rt.returnCasts.Delete(simulation.WorldKey(divisionID, characterName))
	rt.teleportArrivals.Delete(simulation.WorldKey(divisionID, characterName))
	rt.playerDisplacements.Delete(simulation.WorldKey(divisionID, characterName))
	rt.jobDresses.Delete(simulation.WorldKey(divisionID, characterName))
	rt.jobActivations.Delete(simulation.WorldKey(divisionID, characterName))
	rt.berserkActors.Delete(simulation.WorldKey(divisionID, characterName))
	rt.spiritActors.Delete(simulation.WorldKey(divisionID, characterName))
	rt.balloonActors.Delete(simulation.WorldKey(divisionID, characterName))
	rt.battleActors.Delete(simulation.WorldKey(divisionID, characterName))
	rt.aggressionActors.Delete(simulation.WorldKey(divisionID, characterName))
	rt.gmSpeeds.Delete(simulation.WorldKey(divisionID, characterName))
	rt.leavePopulationSession(divisionID, characterName)
	rt.forgetCriticalCharacter(divisionID, characterName)
	rt.freeSpells.Delete(simulation.WorldKey(divisionID, characterName))
	var departedGID uint32
	if c := rt.findCharacter(divisionID, characterName); c != nil {
		departedGID = enterworld.ObjectIDForCharacter(c)
		rt.noteLastSeen(c)
		// The learned rank rows are content-keyed; dropping them only frees memory.
		combat.ForgetRankRows(c.ID)
		rt.releaseGuildStorage(divisionID, c.Name)
		rt.retirePremiumSpend(divisionID, c, rt.Now().UnixMilli())
	}
	if rt.Monsters != nil {
		rt.Monsters.ForgetAbnormalSource(divisionID, departedGID, characterName)
	}
	rt.forgetPlayerAbnormalSource(divisionID, characterName, departedGID)
	// Storage retains the character across sessions; native actor destruction
	// does not. Runtime body state must not survive that actor lifetime.
	if c := rt.findCharacter(divisionID, characterName); c != nil {
		rt.deps.Update(c, "forget-body-status", func() bool {
			changed := rt.rememberSeparatedCart(divisionID, c)
			changed = changed || c.NativeTeleportMode != 0
			// Retire the actor at its last collision-accepted pose. Its requested
			// destination must never become the next login's starting point.
			stored := simulation.SeedWorldState(c)
			world := rt.Worlds.Snapshot(simulation.WorldKey(divisionID, characterName), func() simulation.WorldState {
				return stored
			})
			if stored.Spawn != world.PersistedSpawn() || stored.MovementMode != world.MovementMode || stored.SpawnSet != world.SpawnSet {
				writeBackWorld(c, world)
				changed = true
			}
			c.NativeTeleportMode = 0
			c.BerserkUntilMs = 0
			// Natively the runtime state reset zeroes the death
			// kind (+0x1CB4) and the last EXP loss (+0x1CE0) with the actor: a
			// relogged corpse takes the town rule and no earlier loss's refund.
			changed = c.DeathKind != 0 || c.LastExpLoss != 0 || c.SiegeDeathAtMs != 0 || changed
			c.DeathKind, c.LastExpLoss, c.SiegeDeathAtMs = 0, 0, 0
			changed = len(c.Aggressions) != 0 || changed
			c.Aggressions = nil
			changed = c.TransitionBodyStatus(domain.BodyStatusTransition{}) || changed
			if rows := rt.effects.Snapshot(divisionID, characterName); len(rows) > 0 {
				changed = rt.checkpointSkillJobs(c, rows, rt.Now().UnixMilli()) || changed
			}
			for _, pet := range c.Companions() {
				if pet.NativeBodyStatus == 0 {
					continue
				}
				pet.NativeBodyStatus = 0
				changed = true
			}
			return changed
		})
	}

	rt.forgetPetSession(divisionID, characterName)
	rt.retirePetShields(divisionID, characterName)
	rt.forgetRecoverySession(divisionID, characterName)
	rt.forgetSookArena(divisionID, characterName)
	rt.battleArenaLogoutLeave(divisionID, characterName)
	rt.styriaLogoutLeave(divisionID, characterName)
	rt.pvpDuelLogoutLeave(divisionID, characterName)
	rt.Worlds.Forget(simulation.WorldKey(divisionID, characterName))
	rt.groundApproachStops.Delete(simulation.WorldKey(divisionID, characterName))
	rt.Pending.Clear(grounditem.PendingKey(divisionID, characterName))
	rt.Selected.Clear(divisionID, characterName)
	rt.closeStorageSession(divisionID, characterName)
	rt.NpcDialogs.Clear(divisionID, characterName)
	rt.ClearCombatIntent(divisionID, characterName)
	rt.clearSkillFinalizes(divisionID, characterName)
	rt.effects.Forget(divisionID, characterName)
	rt.clearCompoundJob(compoundKey{divisionID, characterName})
}

/*
==================
GroundRefItemCodenames

GroundRefItemCodenames names the division's ground-drop codenames for the
bootstrap refItemSnapshot seam (Deps.ExtraRefItemCodenames): drops possibly
from other characters' rosters must resolve records on a fresh client too.
==================
*/
func (rt *Runtime) GroundRefItemCodenames(divisionID string) []string {
	// The seam names codenames only; the registry reads them under its
	// lock without the deep copy of every drop All would pay (#2030).
	return rt.Ground.Codenames(divisionID)
}

/*
==================
StaticRefItemCodenames

StaticRefItemCodenames names the item references every viewer needs whatever
the division holds: the small starter drop seed, the alchemy outputs, the
Magic Pop rewards, all three v1.150 Magic Pop ticket states and, with
SRO_ATTENDANCE on, the attendance tiers' rewards. They are
published once in the content-addressed browser references
(Deps.StaticRefItemCodenames), not repeated in every login. Higher-level
loot is introduced by immutable reference deltas before live spawn, not by
preloading its catalog.
==================
*/
func (rt *Runtime) StaticRefItemCodenames() []string {
	candidates := loot.MonsterDropRefItemCodenames()
	if rt.sookArena != nil {
		candidates = append(candidates, sookDamageScroll, sookShockBomb, sookBox)
	}
	candidates = append(candidates, rt.alchemyOutputCodenames()...)
	candidates = append(candidates, rt.GachaCatalog.RewardCodenames()...)
	candidates = append(candidates, attendanceRewardCodenames()...)
	if catalog := rt.GachaCatalog; catalog != nil {
		candidates = append(candidates, catalog.Card.Codename, catalog.WinCard.Codename, catalog.LoseCard.Codename)
	}
	seen := make(map[string]bool, len(candidates))
	out := make([]string, 0, len(candidates))
	for _, codename := range candidates {
		if seen[codename] {
			continue
		}
		seen[codename] = true
		out = append(out, codename)
	}
	return out
}
