/*
===========================================================================

naturalrecovery.go - natural HP / MP recovery ticks

Authenticated residents own the recovery clock. Each pulse reads equipment,
active effects and posture through the ordinary keeper before committing HP
and MP. Quest minute callbacks share residency, not the recovery cadence.

===========================================================================
*/

package action

import (
	"sort"
	"strings"

	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/recovery"
	"opensro.online/server/internal/game/item/statuseffect"
	"opensro.online/server/internal/game/paramkeeper"
	"opensro.online/server/internal/game/world/simulation"
)

// Later GameServer: a four-second callback is registered, the motion
// state selects 0.8/8 percent for standing/sitting, and the tick applies it.
const (
	naturalRecoveryIntervalMs int64 = 4000
	questMinuteIntervalMs     int64 = 60000
	// questSecondIntervalMs is the timed-quest countdown cadence: the
	// holder's tick takes one second off per in-world second (#5740).
	questSecondIntervalMs int64   = 1000
	questItemIntervalMs   int64   = 1000
	standingRecoveryRate  float32 = 0.8
	sittingRecoveryRate   float32 = 8
	recoveryPostureSource uint32  = 2
)

/*
================
recoveryKey
================
*/
type recoveryKey struct{ division, name string }

/*
================
recoverySession

Replacement sessions start fresh clocks; repeat admission preserves phase.
================
*/
type recoverySession struct {
	session   uint64
	character *enterworld.Character
	// abnormalKey and effectsKey are the resident's folded lookup
	// keys (playerAbnormalKey, statuseffect.OwnerKey), folded once
	// when the session is created (resident binding, or the potion
	// admission that can precede it): while someone in the world
	// holds a block or a buff, the stores are populated, and a pulse
	// reads its resident's entries by the held keys instead of
	// folding fresh ones (#2033).
	abnormalKey, effectsKey string
	// vitalLatchHPDownUntilMs and vitalLatchMPDownUntilMs are the
	// resident's deferred vital latches (playerdeferred.go): each
	// gauge's latch is down while its instant is still ahead, and
	// natural recovery skips that gauge meanwhile. Zero reads up,
	// the spawn state; a fresh session starts unlatched, as the
	// native actor initializer writes both latches to one.
	vitalLatchHPDownUntilMs int64
	vitalLatchMPDownUntilMs int64
	nextMs                  int64
	questNextMs             int64
	// questSecondNextMs is the timed-quest countdown's next due
	// instant (#5740), one second after the last.
	questSecondNextMs          int64
	questItemNextMs            int64
	potions                    recovery.Queue
	potionNextMs, potionLastMs int64
}

/*
================
BindRecoverySession

Only authenticated world residents receive natural recovery and quest pulses.
================
*/
func (rt *Runtime) BindRecoverySession(division string, c *enterworld.Character, session uint64) {
	if c == nil || session == 0 {
		return
	}
	unlock := rt.lockDivision(division)
	defer unlock()
	key := recoveryKey{division, strings.ToLower(c.Name)}
	rt.recoveryMu.Lock()
	defer rt.recoveryMu.Unlock()
	if old := rt.recoverySessions[key]; old != nil && old.session == session && old.character == c {
		return
	}
	if rt.recoverySessions == nil {
		rt.recoverySessions = make(map[recoveryKey]*recoverySession)
	}
	now := rt.Now().UnixMilli()
	rt.recoverySessions[key] = &recoverySession{session: session, character: c,
		abnormalKey: playerAbnormalKey(division, c.Name), effectsKey: statuseffect.OwnerKey(division, c.Name),
		nextMs: now + naturalRecoveryIntervalMs, questNextMs: now + questMinuteIntervalMs}
	rt.recoverySessions[key].questSecondNextMs = now + questSecondIntervalMs
	rt.recoverySessions[key].questItemNextMs = now + questItemIntervalMs
	rt.recoverySessions[key].potionNextMs = now + potionRecoveryIntervalMs
}

/*
================
forgetRecoverySession

The caller holds the division door before taking the collection lock.
================
*/
func (rt *Runtime) forgetRecoverySession(division, name string) {
	rt.recoveryMu.Lock()
	key := recoveryKey{division, strings.ToLower(name)}
	state := rt.recoverySessions[key]
	delete(rt.recoverySessions, key)
	rt.recoveryMu.Unlock()
	if state != nil && rt.ForgetQuestItem != nil {
		rt.ForgetQuestItem(state.character)
	}
}

/*
================
naturalRecoveryAmount

Natively the tick reads the evaluated recovery rate, truncates the gauge product and
clamps each pulse to half the maximum. Posture and buffs are already composed.
================
*/
func naturalRecoveryAmount(maximum int64, rate float32) int64 {
	if maximum <= 0 {
		return 0
	}
	// Native converts the unsigned maximum to float32 before x87 multiply
	// and truncation. Do not replace this with rounded integer percentages.
	cap := float64(float32(maximum))
	return min(max(int64(cap*float64(rate)/100), 1), int64(cap*0.5))
}

/*
================
advanceNaturalRecovery

Snapshot due keys before entering division doors so collection readers never
hold the recovery lock while waiting for a gameplay operation. The snapshot
refills the runtime's key scratch instead of rebuilding per tick (#2033):
the tick step list is the only caller, the pass consumes the keys in line,
and nothing retains the slice past the pass.
================
*/
func (rt *Runtime) advanceNaturalRecovery(nowMs int64) []simulation.DivisionFrames {
	rt.recoveryMu.Lock()
	keys := rt.recoveryKeys[:0]
	for key, state := range rt.recoverySessions {
		if nowMs >= state.potionNextMs || nowMs >= state.nextMs || rt.AdvanceQuestMinute != nil && nowMs >= state.questNextMs ||
			rt.AdvanceQuestSecond != nil && nowMs >= state.questSecondNextMs ||
			rt.AdvanceQuestItem != nil && nowMs >= state.questItemNextMs {
			keys = append(keys, key)
		}
	}
	rt.recoveryKeys = keys
	rt.recoveryMu.Unlock()
	sort.Slice(keys, func(i, j int) bool {
		if keys[i].division != keys[j].division {
			return keys[i].division < keys[j].division
		}
		return keys[i].name < keys[j].name
	})
	var out []simulation.DivisionFrames
	for _, key := range keys {
		out = rt.advanceNaturalRecoveryInDivision(key, nowMs, out)
	}
	return out
}

/*
================
advanceNaturalRecoveryInDivision
================
*/
func (rt *Runtime) advanceNaturalRecoveryInDivision(key recoveryKey, nowMs int64, out []simulation.DivisionFrames) []simulation.DivisionFrames {
	unlock := rt.lockDivision(key.division)
	defer unlock()
	out = append(out, rt.recoverPotionResident(key, nowMs)...)
	out = append(out, rt.advanceResidentQuestItem(key, nowMs)...)
	out = append(out, rt.advanceResidentQuestMinute(key, nowMs)...)
	out = append(out, rt.advanceResidentQuestSecond(key, nowMs)...)
	return rt.recoverResident(key, nowMs, out)
}

/*
================
advanceResidentQuestItem

Short tool timers share authenticated residency but keep their one-second
cadence separate from the capture-minute and natural recovery clocks.
================
*/
func (rt *Runtime) advanceResidentQuestItem(key recoveryKey, nowMs int64) []simulation.DivisionFrames {
	if rt.AdvanceQuestItem == nil {
		return nil
	}
	rt.recoveryMu.Lock()
	state := rt.recoverySessions[key]
	if state == nil || nowMs < state.questItemNextMs {
		rt.recoveryMu.Unlock()
		return nil
	}
	state.questItemNextMs += questItemIntervalMs
	c := state.character
	rt.recoveryMu.Unlock()
	frames := rt.AdvanceQuestItem(c, nowMs)
	if len(frames) == 0 {
		return nil
	}
	return []simulation.DivisionFrames{{DivisionID: key.division, OnlyCharacterID: c.ID, Frames: simFrames(frames)}}
}

/*
==================
advanceResidentQuestMinute

The same admitted actor owns recovery and quest pulses. Natively the spawn
registers a 60-second minute pulse that raises quest event 14.
Preserve one callback per update and residual phase.
==================
*/
func (rt *Runtime) advanceResidentQuestMinute(key recoveryKey, nowMs int64) []simulation.DivisionFrames {
	if rt.AdvanceQuestMinute == nil {
		return nil
	}
	rt.recoveryMu.Lock()
	state := rt.recoverySessions[key]
	if state == nil || nowMs < state.questNextMs {
		rt.recoveryMu.Unlock()
		return nil
	}
	state.questNextMs += questMinuteIntervalMs
	c := state.character
	rt.recoveryMu.Unlock()
	frames := rt.AdvanceQuestMinute(c)
	if len(frames) == 0 {
		return nil
	}
	out := simulation.DivisionFrames{DivisionID: key.division, OnlyCharacterID: c.ID}
	for _, frame := range frames {
		out.Frames = append(out.Frames, simulation.Frame{Opcode: frame.Opcode, Payload: frame.Payload, Current: frame.Current, OnceKey: frame.OnceKey, Scope: frame.Scope})
	}
	return []simulation.DivisionFrames{out}
}

/*
================
advanceResidentQuestSecond

The timed-quest countdown shares the admitted actor's residency at a
one-second cadence (#5740), separate from the quest-minute pulse.
================
*/
func (rt *Runtime) advanceResidentQuestSecond(key recoveryKey, nowMs int64) []simulation.DivisionFrames {
	if rt.AdvanceQuestSecond == nil {
		return nil
	}
	rt.recoveryMu.Lock()
	state := rt.recoverySessions[key]
	if state == nil || nowMs < state.questSecondNextMs {
		rt.recoveryMu.Unlock()
		return nil
	}
	state.questSecondNextMs += questSecondIntervalMs
	c := state.character
	rt.recoveryMu.Unlock()
	frames := rt.AdvanceQuestSecond(c)
	if len(frames) == 0 {
		return nil
	}
	out := simulation.DivisionFrames{DivisionID: key.division, OnlyCharacterID: c.ID}
	for _, frame := range frames {
		out.Frames = append(out.Frames, simulation.Frame{Opcode: frame.Opcode, Payload: frame.Payload, Current: frame.Current, OnceKey: frame.OnceKey, Scope: frame.Scope})
	}
	return []simulation.DivisionFrames{out}
}

/*
================
recoverResident

An overrun consumes one period per update, including blocked pulses. A failed
stat projection leaves stored gauges untouched rather than healing at a
guessed rate that ignores equipped options or active effects. The committed
pulse appends its wrapper to the caller's frame set (out) and returns the
grown set. A gauge under a deferred vital latch (playerdeferred.go) is not
recovered while the latch stands.
================
*/
func (rt *Runtime) recoverResident(key recoveryKey, nowMs int64, out []simulation.DivisionFrames) []simulation.DivisionFrames {
	rt.recoveryMu.Lock()
	state := rt.recoverySessions[key]
	if state == nil || nowMs < state.nextMs {
		rt.recoveryMu.Unlock()
		return out
	}
	// The native timer advance subtracts one period and invokes once per owner update.
	// Keep the residual phase, including pulses skipped while moving/dead.
	state.nextMs += naturalRecoveryIntervalMs
	hpLatched := nowMs < state.vitalLatchHPDownUntilMs
	mpLatched := nowMs < state.vitalLatchMPDownUntilMs
	rt.recoveryMu.Unlock()
	c := state.character
	casting := rt.hasOpenSkillCast(key.division, c.Name)
	// The committed pulse appends its one wrapper to the caller's
	// growing frame set (out): a per-pulse wrapper slice was
	// allocated only for the caller to copy its single element
	// out of (#2033). The frame slice and payload inside stay
	// freshly owned per pulse; the tick retains them.
	var pulse simulation.DivisionFrames
	var drain *drainPulse
	committed := rt.deps.UpdateDeferred(c, "natural-recovery", func() bool {
		if c.DeletePending || !enterworld.CharacterAlive(c) {
			return false
		}
		// The drain takes the pulse whole: it comes before every recovery
		// gate, and a drained murderer does not regenerate (murdererdrain.go).
		if rt.murdererDrainApplies(key.division, c) {
			drain = &drainPulse{}
			return rt.drainMurdererInDoor(key.division, c, nowMs, drain)
		}
		if casting {
			return false
		}
		world := rt.liveWorld(simulation.WorldKey(key.division, c.Name), c, nowMs)
		if nowMs < world.PostureTransitionUntilMs || world.MovingAt(nowMs) {
			return false
		}
		rate := standingRecoveryRate
		if world.Sitting {
			rate = sittingRecoveryRate
		}
		// The native motion state writes source 2 to the flat channel. Keeping the base in
		// the common graph also admits equipment recovery magic options.
		// The lane's scratch carries the pulse's writes: the memo
		// compares them in place and clones what it keeps, so the
		// buffer is free again when the update returns (#2033). The
		// session's held keys seed the reads, so a populated abnormal
		// or effect store folds nothing for this pulse either.
		writes := append(rt.recoveryWrites[:0], rt.effects.ModifierWritesKeyed(state.effectsKey)...)
		writes = rt.statModifierWritesFrom(key.division, writes, c)
		writes = append(writes,
			paramkeeper.Write{Parameter: itemParamHPRecovery, Source: recoveryPostureSource, Value: rate},
			paramkeeper.Write{Parameter: itemParamMPRecovery, Source: recoveryPostureSource, Value: rate},
		)
		rt.recoveryWrites = writes
		stats, _, err := combat.PlayerStatsWithModifiers(c, rt.statCatalogs(), writes, rt.playerAbnormalKeyed(state.abnormalKey))
		if err != nil {
			return false
		}
		hpLimit, _ := stats.Param(itemParamMaxHP)
		mpLimit, _ := stats.Param(itemParamMaxMP)
		hpRate, _ := stats.Param(itemParamHPRecovery)
		mpRate, _ := stats.Param(itemParamMPRecovery)
		maxHP, maxMP := int64(hpLimit), int64(mpLimit)
		hp, mp := clampKeeperVital(c.CurrentHP, maxHP), clampKeeperVital(c.CurrentMP, maxMP)
		nextHP, nextMP := hp, mp
		// A gauge whose deferred vital latch stands gains nothing this
		// pulse; the latch, not the amount, is what the duration owns.
		if hp < maxHP && !hpLatched {
			nextHP = min(maxHP, hp+naturalRecoveryAmount(maxHP, hpRate))
		}
		if mp < maxMP && !mpLatched {
			nextMP = min(maxMP, mp+naturalRecoveryAmount(maxMP, mpRate))
		}
		if nextHP == hp && nextMP == mp {
			return false
		}
		c.CurrentHP, c.CurrentMP = &nextHP, &nextMP
		pulse = simulation.DivisionFrames{DivisionID: key.division, OnlyCharacterID: c.ID, Frames: []simulation.Frame{{Opcode: simulation.OpVitalsUpdate, Payload: simulation.VitalsRefreshWithSourcePayload(enterworld.ObjectIDForCharacter(c), simulation.VitalsSourceNaturalRecovery, simulation.Vitals{CurrentHP: uint32(nextHP), CurrentMP: uint32(nextMP)})}}}
		return true
	})
	if !committed {
		return out
	}
	if drain != nil {
		return append(out, rt.publishDrainPulse(key, c, nowMs, drain)...)
	}
	return append(out, pulse)
}
