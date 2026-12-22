/*
===========================================================================

playerdeferred.go - a player's deferred vital instruction at swing end

The player twin of monsterdeferred.go. A skill whose pmhp block carries
the deferred mode queues the instruction on its caster when it engages
(enterworld/skilldeferred.go); the swing's end applies it: the caster
takes the queued hit from nobody, and its HP recovery latch stays down
for the instruction's duration, which is what stops the carrier's
natural recovery meanwhile (naturalrecovery.go reads the latch). The
latches live on the caster's recovery session, beside the monster
store's records (monsterstate_vitals.go): both are the actor's, reset
at spawn, and a missing session reads both up.

The one shipped v1.150 carrier is the anti-bot bomb, and a player holds
it only transformed: the mask monster's first default skill, struck
through the ordinary cast pipeline (skillcombat.go, pvpstrike.go). Kind
1 and the MP twin have no shipped carrier row, so, exactly as on the
monster host, only the vital-hit slot is ever served.

===========================================================================
*/

package action

import (
	"strings"

	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
playerDeferredHost

The deferred executor's host for one player. The projection fills only
the vital-hit slot (combat slot 0), so the parameter-write, motion and
equipment callbacks have no populated slot to serve; they stay inert
rather than inventing a write. The hit's amount is captured and
committed by the caller, never inside the callback.
================
*/
type playerDeferredHost struct {
	character *enterworld.Character
	nowMs     int64
	damage    int32
}

/*
================
playerDeferredHost.NowMillis
================
*/
func (h *playerDeferredHost) NowMillis() uint32 {
	return uint32(h.nowMs)
}

/*
================
playerDeferredHost.CurrentHP
================
*/
func (h *playerDeferredHost) CurrentHP() uint32 {
	if hp := enterworld.CurrentHP(h.character); hp > 0 {
		return uint32(hp)
	}
	return 0
}

/*
================
playerDeferredHost.CurrentMP
================
*/
func (h *playerDeferredHost) CurrentMP() uint32 {
	if mp := enterworld.CurrentMP(h.character); mp > 0 {
		return uint32(mp)
	}
	return 0
}

/*
================
playerDeferredHost.IsPlayer
================
*/
func (h *playerDeferredHost) IsPlayer() bool {
	return true
}

/*
================
playerDeferredHost.ApplyHit

Records the queued hit; playerDeferredApplication.applyInDoor commits it.
================
*/
func (h *playerDeferredHost) ApplyHit(damage int32) {
	h.damage = damage
}

/*
================
playerDeferredHost.ConsumeResources

Slots 4 and 5 are never populated by the projection.
================
*/
func (h *playerDeferredHost) ConsumeResources(hp, mp int32) {
}

/*
================
playerDeferredHost.WriteParameter

Only a kind-1 slot writes a parameter; the projection pins kind 0 alone.
================
*/
func (h *playerDeferredHost) WriteParameter(id, channel uint32, value float32) {
}

/*
================
playerDeferredHost.SendParameterStats

Only a kind-1 slot serves a player; the projection pins kind 0 alone.
================
*/
func (h *playerDeferredHost) SendParameterStats() {
}

/*
================
playerDeferredHost.CancelActionsAndRetireSkills

Slot 6 is never populated by the projection.
================
*/
func (h *playerDeferredHost) CancelActionsAndRetireSkills() {
}

/*
================
playerDeferredHost.SetMotion

Slot 6 is never populated by the projection.
================
*/
func (h *playerDeferredHost) SetMotion(seconds float32) {
}

/*
================
playerDeferredHost.DamageEquipment

Slot 7 is never populated by the projection.
================
*/
func (h *playerDeferredHost) DamageEquipment(kind, probability uint32) {
}

/*
================
playerVitalLatches

The resident's deferred vital latches as they stand at nowMs: a latch
is down while its restore instant is still ahead, and comes back on
its own once that instant passes. No session reads as freshly spawned
(both up).
================
*/
func (rt *Runtime) playerVitalLatches(division, name string, nowMs int64) combat.DeferredVitalLatches {
	rt.recoveryMu.Lock()
	defer rt.recoveryMu.Unlock()
	state := rt.recoverySessions[recoveryKey{division, strings.ToLower(name)}]
	if state == nil {
		return combat.NewDeferredVitalLatches()
	}
	return combat.DeferredVitalLatches{
		HP: nowMs >= state.vitalLatchHPDownUntilMs,
		MP: nowMs >= state.vitalLatchMPDownUntilMs,
	}
}

/*
================
setPlayerVitalLatchDownUntil

Put a resident's latch down until the given instant (zero leaves that
latch as it stands). No session, no write: the caster of a settling
skill is a resident, so the record is there to be written.
================
*/
func (rt *Runtime) setPlayerVitalLatchDownUntil(division, name string, hpUntilMs, mpUntilMs int64) {
	rt.recoveryMu.Lock()
	defer rt.recoveryMu.Unlock()
	state := rt.recoverySessions[recoveryKey{division, strings.ToLower(name)}]
	if state == nil {
		return
	}
	if hpUntilMs != 0 {
		state.vitalLatchHPDownUntilMs = hpUntilMs
	}
	if mpUntilMs != 0 {
		state.vitalLatchMPDownUntilMs = mpUntilMs
	}
}

/*
================
playerDeferredApplication

One swing's queued instruction, in the monster applier's three beats:
the latches are read before the strike's door (the recovery store's
lock never nests inside it), the executor runs against the caster
inside the door once the strike has committed, and a latch the
executor put down is written back after the door has committed.
================
*/
type playerDeferredApplication struct {
	rt       *Runtime
	division string
	name     string
	skill    enterworld.SkillRow
	nowMs    int64
	latches  combat.DeferredVitalLatches
	latched  bool // the executor put the HP latch down
	public   []wire.Frame
	private  []wire.Frame
}

/*
================
beginPlayerDeferred

Start the caster's queued instruction, or nil when the settling skill
carries none.
================
*/
func (rt *Runtime) beginPlayerDeferred(division string, c *enterworld.Character, skill enterworld.SkillRow, nowMs int64) *playerDeferredApplication {
	if c == nil || !skill.DeferredVital.Present {
		return nil
	}
	return &playerDeferredApplication{rt: rt, division: division, name: c.Name, skill: skill, nowMs: nowMs,
		latches: rt.playerVitalLatches(division, c.Name, nowMs)}
}

/*
================
playerDeferredApplication.applyInDoor

Run the executor against the caster and commit what it queued. The
caller holds the caster's door; the swing has landed.
================
*/
func (a *playerDeferredApplication) applyInDoor(c *enterworld.Character) {
	if a == nil {
		return
	}
	block := [4]uint32{a.skill.DeferredVital.DurationMs, a.skill.DeferredVital.Base, a.skill.DeferredVital.Percent, 0}
	var descriptor combat.DeferredInstructions
	descriptor.Parameters[0] = &block
	descriptor.StartedAt = uint32(a.nowMs)
	host := &playerDeferredHost{character: c, nowMs: a.nowMs}
	wasUp := a.latches.HP
	descriptor.Advance(host, &a.latches)
	a.latched = wasUp && !a.latches.HP
	if host.damage <= 0 {
		return
	}
	a.public, a.private = a.rt.debitPlayerDeferredHit(a.division, c, uint32(host.damage), a.nowMs)
}

/*
================
playerDeferredApplication.commitLatch

Write back a latch the executor put down: it stays down until the
instruction's duration has run from the swing. Called once the
strike's door has committed, in the monster applier's order.
================
*/
func (a *playerDeferredApplication) commitLatch() {
	if a == nil || !a.latched {
		return
	}
	a.rt.setPlayerVitalLatchDownUntil(a.division, a.name, a.nowMs+int64(a.skill.DeferredVital.DurationMs), 0)
}

/*
================
playerDeferredApplication.frames

The hit's publication, split as the strike settles split theirs:
public for every viewer, private for the caster alone.
================
*/
func (a *playerDeferredApplication) frames() (public, private []wire.Frame) {
	if a == nil {
		return nil, nil
	}
	return a.public, a.private
}

/*
================
debitPlayerDeferredHit

Take the queued hit out of the caster inside its door, in the shape
the murderer drain's debit takes (murdererdrain.go): the vitals move
at once, and a hit that spends the last of the HP settles the death
with nobody credited (deathKiller{}), as a monster killed by its own
instruction is nobody's kill.
================
*/
func (rt *Runtime) debitPlayerDeferredHit(division string, c *enterworld.Character, damage uint32, nowMs int64) (public, private []wire.Frame) {
	stats, _, err := rt.playerCombatStats(division, c)
	if err != nil {
		return nil, nil
	}
	maxHP, _, currentHP, currentMP := keeperVitalsFrom(c, stats, nil)
	if currentHP <= 0 {
		return nil, nil
	}
	nextHP := max(currentHP-int64(damage), 0)
	rt.noteEnragedWound(division, c, deathKiller{}, hpLoss{maximum: maxHP, before: currentHP, after: nextHP})
	c.CurrentHP = &nextHP
	gid := enterworld.ObjectIDForCharacter(c)
	if nextHP != 0 {
		vitals := simulation.Vitals{CurrentHP: uint32(nextHP), CurrentMP: uint32(currentMP)}
		private = append(private, wire.Frame{Opcode: simulation.OpVitalsUpdate,
			Payload: simulation.VitalsRefreshPayload(gid, vitals)})
		public = append(public, wire.Frame{Opcode: simulation.OpVitalsUpdate,
			Payload: simulation.HPRefreshPayload(gid, 0, uint32(nextHP))})
		return public, private
	}
	effects, progression := rt.settlePlayerDeathInDoor(division, c, deathKiller{}, nowMs)
	public = append(public, effects...)
	private = append(private, progression...)
	if owner := rt.clearPlayerAbnormalInDoor(division, c, nowMs); owner != nil {
		owner.fatal = true
		public = append(public, rt.playerAbnormalPublication(division, c, owner).public...)
		return public, private
	}
	life := beginFatalLifePublication(gid)
	baseline := life.publishDeathBaseline()
	dead := life.publishDead()
	public = append(public,
		wire.Frame{Opcode: baseline.opcode, Payload: baseline.payload},
		wire.Frame{Opcode: dead.opcode, Payload: dead.payload})
	return public, private
}
