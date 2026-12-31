/*
===========================================================================

monsterselfeffect.go - monster self buffs and their child effects

===========================================================================
*/

package action

import (
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
	"sync/atomic"
)

/*
================
beginMonsterSelfEffect

A chosen self effect whose target is in reach. One that asks for no target
is refused while the monster carries an effect of its groups, and the
monster chooses again; one that asks for a target is cast all the same and
lands on whoever is free of them.
================
*/
func (rt *Runtime) beginMonsterSelfEffect(division string, instance monster.Instance, enemy monsterCastRecipient, skill enterworld.SkillRow, now int64) simulation.MonsterAttackResult {
	if !skill.TargetRequired && instance.OverlapHeld(skill.MonsterSelfEffect.Overlap) {
		return simulation.MonsterAttackResult{TargetAlive: true, Refusal: simulation.MonsterAttackCommandRejected}
	}
	if skill.ActionCastingTimeMs > 0 {
		return rt.prepareMonsterCast(division, instance, enemy, skill, now)
	}
	return rt.releaseMonsterSelfEffect(division, instance, enemy.gid, skill, now, nil)
}

/*
================
releaseMonsterSelfEffect

Called under the division action door, after enemy contact admission or
owned self-cast preparation. The recipient is the caster, not the enemy.

The buff attaches under its own token, so its expiry (B6A0) never names the
cast. The cast closes with its own mode-2 B505 when its action ends, as a
player's timed self effect does (acceptTimedSelfEffect). The client keeps a
cast until it is cancelled (client CIDecoSkill_Update 8DC440 returns 0 only after
+D0), so without the close every self-buff stayed in each observer's cast
table until the monster left view.

A group effect also lands on every other monster that fights the target. Its
cast plays even when the caster itself keeps a running effect of its groups.
================
*/
func (rt *Runtime) releaseMonsterSelfEffect(division string, instance monster.Instance, targetGid uint32, skill enterworld.SkillRow, now int64, pending *pendingMonsterCast) simulation.MonsterAttackResult {
	result := simulation.MonsterAttackResult{TargetAlive: true}
	if !skill.MonsterSelfEffect.Pinned {
		return result
	}
	token := uint32(0)
	if pending != nil {
		token = pending.token
	} else {
		token = atomic.AddUint32(&rt.castTokenCounter, 1)
	}
	effectToken := atomic.AddUint32(&rt.castTokenCounter, 1)
	effect := monster.SelfEffect{SkillID: skill.ID, Token: effectToken, Tag: skill.MonsterSelfEffect.Tag, First: skill.MonsterSelfEffect.First, Second: skill.MonsterSelfEffect.Second, StartedAtMs: now, UntilMs: now + int64(skill.EffectDurationMs),
		Overlap: skill.MonsterSelfEffect.Overlap}
	if !rt.Monsters.InstallMonsterSelfEffect(division, instance.Gid, effect, now) {
		if !skill.MonsterSelfEffect.Group || !instance.OverlapHeld(effect.Overlap) {
			return result
		}
		effectToken = 0
	}
	var frames []wire.Frame
	if pending == nil {
		frames = append(frames, wire.SkillCastSelfFrame(wire.SkillCastSuccess{SkillId: skill.ID, CasterGid: instance.Gid, InstanceToken: token}))
	}
	frames = append(frames, rt.landMonsterSelfCast(division, instance.Gid, skill, token, effectToken, now)...)
	if skill.MonsterSelfEffect.Group {
		frames = append(frames, rt.strengthenComrades(division, instance.Gid, targetGid, skill, effect, now)...)
	}
	for _, f := range frames {
		result.Frames = append(result.Frames, simulation.Frame{Opcode: f.Opcode, Payload: f.Payload, Current: f.Current, OnceKey: f.OnceKey, Scope: f.Scope})
	}
	result.Accepted = true
	return result
}

/*
================
strengthenComrades

The caster's effect on the other monsters of its target's squad, each under
a token of its own.
================
*/
func (rt *Runtime) strengthenComrades(division string, caster, targetGid uint32, skill enterworld.SkillRow, effect monster.SelfEffect, now int64) []wire.Frame {
	var frames []wire.Frame
	for _, gid := range rt.Monsters.TargetSquad(division, targetGid) {
		if gid == caster {
			continue
		}
		effect.Token = atomic.AddUint32(&rt.castTokenCounter, 1)
		if rt.Monsters.InstallMonsterComradeEffect(division, gid, effect, now) {
			frames = append(frames, monsterEffectAttachedFrame(gid, skill, effect.Token))
		}
	}
	return frames
}

/*
================
attachMonsterTargetEffect

Another actor's effect on a monster, with the frames its observers see: the
instance it replaces ends and the new one attaches. Nothing when the monster
cannot take it.
================
*/
func (rt *Runtime) attachMonsterTargetEffect(division string, gid uint32, skill enterworld.SkillRow, effect monster.SelfEffect, now int64) []wire.Frame {
	replaced, ok := rt.Monsters.InstallMonsterTargetEffect(division, gid, effect, now)
	if !ok {
		return nil
	}
	var frames []wire.Frame
	if replaced != 0 {
		ended, err := (wire.EndedEffectInstances{InstanceTokens: []uint32{replaced}}).Encode()
		if err != nil {
			panic(err)
		}
		frames = append(frames, wire.Frame{Opcode: wire.OpEndedEffectInstances, Payload: ended})
	}
	return append(frames, monsterEffectAttachedFrame(gid, skill, effect.Token))
}

/*
================
monsterEffectAttachedFrame

What a monster's observers read when an effect begins on it.
================
*/
func monsterEffectAttachedFrame(gid uint32, skill enterworld.SkillRow, token uint32) wire.Frame {
	payload, err := (wire.AttachedEffect{GID: gid, SkillID: skill.ID, InstanceToken: token, Phase: 2}).Encode(
		wire.AttachedEffectLayout{Status: skill.SpawnStatus, Rider: skill.EffectRider})
	if err != nil {
		panic(err)
	}
	return wire.Frame{Opcode: wire.OpAttachedEffect, Payload: payload}
}

/*
================
landMonsterSelfCast

The wire side of a monster's self cast landing, once its buff is
installed: the cast's release, the buff attached under its own token (0 when
the caster took none), and the cast's close queued for when its action ends.
================
*/
func (rt *Runtime) landMonsterSelfCast(division string, gid uint32, skill enterworld.SkillRow, token, effectToken uint32, now int64) []wire.Frame {
	rt.queueSkillFinalize(division, monsterCastOwner(gid), gid, now+int64(skill.ActionDurationMs), wire.SkillCastFinalizeFrame(token))
	frames := []wire.Frame{wire.SkillCastReleaseFrame(token, 0)}
	if effectToken != 0 {
		frames = append(frames, monsterEffectAttachedFrame(gid, skill, effectToken))
	}
	return frames
}

/*
================
monsterEventCast

A self cast an event begins on a monster (the Roc's hour mark), not its
AI: begun at once, landing when its casting time has passed.
================
*/
type monsterEventCast struct {
	gid         uint32
	skill       enterworld.SkillRow
	token       uint32
	releaseAtMs int64
}

/*
================
beginMonsterStackingCast

Starts an event's stacking self buff (the v1.188 server's indirect
skill begin, no target): the observers see the cast begin, and it lands
after the row's casting time (landMonsterStackingCast). Only a row the
mom parse pinned is cast. The caller holds the division lock.
================
*/
func (rt *Runtime) beginMonsterStackingCast(gid uint32, codename string, now int64) (monsterEventCast, wire.Frame, bool) {
	skill, found := rt.skillByCodename(codename)
	if !found || !skill.MonsterStackingEffect.Pinned {
		return monsterEventCast{}, wire.Frame{}, false
	}
	cast := monsterEventCast{gid: gid, skill: skill, token: atomic.AddUint32(&rt.castTokenCounter, 1),
		releaseAtMs: now + int64(skill.ActionCastingTimeMs)}
	return cast, wire.SkillCastSelfFrame(wire.SkillCastSuccess{SkillId: skill.ID, CasterGid: gid, InstanceToken: cast.token}), true
}

/*
================
landMonsterStackingCast

Installs a begun stacking cast's buff on its still-living caster and
answers the frames its observers see. False when the caster died or
already carries the buff. The caller holds the division lock.
================
*/
func (rt *Runtime) landMonsterStackingCast(division string, cast monsterEventCast, now int64) ([]wire.Frame, bool) {
	effectToken := atomic.AddUint32(&rt.castTokenCounter, 1)
	stacking := cast.skill.MonsterStackingEffect
	effect := monster.SelfEffect{SkillID: cast.skill.ID, Token: effectToken, Tag: enterworld.TagMonsterStacking,
		First: stacking.PeriodMs, Second: stacking.StepValue, StartedAtMs: now}
	if rt.Monsters == nil || !rt.Monsters.InstallMonsterStackingEffect(division, cast.gid, effect, now) {
		return nil, false
	}
	return rt.landMonsterSelfCast(division, cast.gid, cast.skill, cast.token, effectToken, now), true
}

func (rt *Runtime) retireMonsterSelfEffects(now int64) []simulation.DivisionFrames {
	if rt.Monsters == nil {
		return nil
	}
	var frames []simulation.DivisionFrames
	for _, row := range rt.Monsters.RetireMonsterSelfEffects(now) {
		payload, err := (wire.EndedEffectInstances{InstanceTokens: row.Tokens}).Encode()
		if err != nil {
			panic(err)
		}
		// The reference server sends the retired-buff
		// packet through its nearby-session broadcast. The
		// summon is absent from shownMonsters only on the before-hook that
		// creates it; RunMonsterLeg admits it before the next hook.
		frames = append(frames, simulation.DivisionFrames{DivisionID: row.DivisionID, SourceGID: row.GID, Frames: []simulation.Frame{{Opcode: wire.OpEndedEffectInstances, Payload: payload}}})
	}
	return frames
}
