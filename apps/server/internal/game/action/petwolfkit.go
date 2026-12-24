/*
===========================================================================
petwolfkit.go - port-only wolf attack stacks and manual howl.

Transient combat memory never rewrites learned ranks or native reference rows.
The division owns attacks; the howl store protects cross-session stat readers.
===========================================================================
*/
package action

import (
	"encoding/binary"
	"sync"

	"opensro.online/server/internal/game/combat"
	"opensro.online/server/internal/game/companion"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/paramkeeper"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
wolfKitState / wolfHowl / wolfHowlStore
================
*/
type wolfKitState struct {
	blood       [2]wolfBloodStack
	hunt        wolfHuntState
	howlUntil   int64
	howlPercent float64
	// howlHoldUntil keeps the wolf still while its pet-howl clip plays.
	howlHoldUntil int64
}

// Port-only: the wolf holds still for most of the client's 1.6 s pet-howl clip.
const wolfHowlHoldMs int64 = 1400

// petHowlLifetime: a Hunting Howl lasts 8 s; the client refuses a longer remaining time.
const petHowlLifetime int64 = 8000

type wolfHowl struct {
	book    uint8
	until   int64
	percent float64
	members map[uint32]string
}
type wolfHowlStore struct {
	sync.Mutex
	rows   map[petOwnerKey]wolfHowl
	arcane map[petOwnerKey]penguinMagicGrant
}

/*
================
wolfBonusDamage
================
*/
func wolfBonusDamage(hit *combat.Result, percent float64) {
	if !hit.Blocked && hit.Damage > 0 && percent > 0 {
		hit.Damage = uint32(min(float64(wire.MaxSkillActionDamage), float64(hit.Damage)*(1+percent/100)))
	}
}

/*
================
castWolfHowl

No target or fear. The normal row timer and native action-speed projection
own the buff; party membership/range is snapshotted. Like Bear Roar, the wolf
stops and the emote (the skill ID) plays the client's pet-howl clip.
================
*/
func (rt *Runtime) castWolfHowl(division string, owner *enterworld.Character, gid uint32, skill companion.SkillDef, now int64) OpResult {
	step, ok := rt.wolfCompanion(division, owner, gid, now)
	if !ok {
		return petTrainingReceipt("Hunting Howl requires a living nearby wolf outside town.")
	}
	mods := companion.ModifiersFor(step.pet)
	level := companion.EffectiveLevel(step.pet, skill, mods)
	if !rt.deps.Update(owner, "wolf-hunting-howl", func() bool {
		live := owner.CompanionByGID(gid)
		if live == nil || !companion.RowReady(&live.Training, skill.Row, now) {
			return false
		}
		companion.StartRow(&live.Training, skill.Row, skill, level, now, mods)
		live.Training.Queued = 0
		return true
	}) {
		return petTrainingReceipt("The howl could not be cast.")
	}
	howl := wolfHowl{book: skill.ID, until: now + petHowlLifetime, percent: skill.ValueAt(level), members: make(map[uint32]string)}
	if skill.Option >= 2 {
		howl.members[enterworld.ObjectIDForCharacter(step.snapshot)] = owner.Name
	}
	if skill.Option == 3 {
		from := rt.liveSpawn(simulation.WorldKey(division, owner.Name), step.snapshot, now)
		for gid := range rt.auraParty(division, step.snapshot) {
			member := rt.characterSnapshot(division, rt.findCharacterByGid(division, gid))
			if member == nil || !enterworld.CharacterAlive(member) || !rt.petExpansionAllowed(member, step.pet) || rt.inTown(division, member) {
				continue
			}
			at := rt.liveSpawn(simulation.WorldKey(division, member.Name), member, now)
			if samePlaneAdjacent(from, at) && areaDistance(from, at) <= 20*petAreaPerMeter {
				howl.members[gid] = member.Name
			}
		}
	}
	step.state.wolf.howlUntil, step.state.wolf.howlPercent = howl.until, howl.percent
	step.state.wolf.howlHoldUntil = now + wolfHowlHoldMs
	rt.wolfHowls.Lock()
	if rt.wolfHowls.rows == nil {
		rt.wolfHowls.rows = make(map[petOwnerKey]wolfHowl)
	}
	rt.wolfHowls.rows[step.key] = howl
	rt.wolfHowls.Unlock()
	var public []wire.Frame
	for _, frame := range step.state.mover.AnyFollower().Stop(now) {
		public = append(public, wire.Frame{Opcode: frame.Opcode, Payload: frame.Payload})
	}
	public = append(public, rt.wolfHowlFrames(division, howl)...)
	public = append(public, wire.Frame{Opcode: wire.OpActionEmote, Payload: wire.ActionEmotePush{Gid: gid, Action: skill.ID}.Encode()})
	public = append(public, wire.ActionSpeedFrame(gid, petActionDuration(cosParameter(step.ref, step.pet, rt.cosAbnormal(division, owner.Name, gid), actionSpeedParameter), rt.petAttackSpeed(step))))
	return OpResult{Frames: append(append([]wire.Frame{}, public...), rt.petTrainingStateFrames(owner.CompanionByGID(gid), now, owner)...), Broadcast: public}
}

/*
================
wolfHowlWrites

Multiple wolves contribute the strongest living grant, never a product.
No authority reads here: stat projections also run inside character writes.
================
*/
func (rt *Runtime) wolfHowlWrites(division string, c *enterworld.Character) []paramkeeper.Write {
	howl := rt.wolfHowlFor(division, c)
	if howl.percent <= 0 {
		return nil
	}
	return []paramkeeper.Write{{Parameter: actionSpeedParameter, Channel: paramkeeper.FactorProduct, Source: 0x7ffffd00, Value: float32(100 / howl.attackRate())}}
}

/*
================
wolfHowlFor

The stat keeper and owner indicator share the strongest eligible grant.
================
*/
func (rt *Runtime) wolfHowlFor(division string, c *enterworld.Character) wolfHowl {
	if c == nil || !enterworld.CharacterAlive(c) {
		return wolfHowl{}
	}
	// No howl row anywhere is no grant anywhere: the owner checks below
	// read the live spawn and walk the equipment, and every character's
	// appearance snapshot asks this once a tick (#4587).
	rt.wolfHowls.Lock()
	held := len(rt.wolfHowls.rows)
	rt.wolfHowls.Unlock()
	if held == 0 {
		return wolfHowl{}
	}
	if !rt.petExpansionOwnerAllowed(c) || rt.inTown(division, c) {
		return wolfHowl{}
	}
	now, selected := rt.Now().UnixMilli(), (wolfHowl{})
	rt.wolfHowls.Lock()
	for key, howl := range rt.wolfHowls.rows {
		if key.division == division && howl.until > now && howl.members[enterworld.ObjectIDForCharacter(c)] == c.Name {
			if howl.percent > selected.percent || howl.percent == selected.percent && howl.until > selected.until {
				selected = howl
			}
		}
	}
	rt.wolfHowls.Unlock()
	return selected
}

/*
================
wolfHowlFrames
================
*/
func (rt *Runtime) wolfHowlFrames(division string, howl wolfHowl) []wire.Frame {
	var frames []wire.Frame
	for gid, name := range howl.members {
		frames = append(frames, wire.ActionSpeedFrame(gid, rt.EntryActionSpeed(division, name)))
		active := rt.wolfHowlFor(division, rt.characterSnapshotCast(division, rt.findCharacter(division, name)))
		frames = append(frames, wolfHowlFrame(gid, active, rt.Now().UnixMilli()))
	}
	return frames
}

/*
================
advanceWolfKit

No timers/goroutines: the existing pet tick expires stacks and howl grants.
================
*/
func (rt *Runtime) advanceWolfKit(key petOwnerKey, now int64) []simulation.Frame {
	return rt.advanceWolfKitSession(key, rt.petSessionFor(key.division, key.name, key.gid), now)
}

/*
================
advanceWolfKitSession
================
*/
func (rt *Runtime) advanceWolfKitSession(key petOwnerKey, state *petSession, now int64) []simulation.Frame {
	if state == nil {
		return nil
	}
	step, eligible := rt.wolfCompanion(key.division, state.character, key.gid, now)
	run := &state.wolf
	if !eligible {
		*run = wolfKitState{}
	} else {
		mods := companion.ModifiersFor(step.pet)
		_, _, hunting := companion.Passive(step.pet, "Blood Hunt", mods)
		run.hunt.ready = hunting && now >= run.hunt.reuseAt
		s, _, slotted := companion.Passive(step.pet, "Bloodscent", mods)
		for i, stack := range run.blood {
			if !slotted || stack.book != s.ID || stack.until <= now {
				run.blood[i] = wolfBloodStack{}
			} else if mob, ok := rt.Monsters.Get(key.division, stack.target); !ok || mob.CurrentHP == 0 {
				run.blood[i] = wolfBloodStack{}
			}
		}
	}
	rt.wolfHowls.Lock()
	howl, found := rt.wolfHowls.rows[key]
	if found && (!eligible || howl.until <= now) {
		delete(rt.wolfHowls.rows, key)
	} else {
		found = false
	}
	rt.wolfHowls.Unlock()
	if !found {
		return nil
	}
	run.howlUntil, run.howlPercent = 0, 0
	frames := rt.wolfHowlFrames(key.division, howl)
	if eligible {
		frames = append(frames, wire.ActionSpeedFrame(key.gid, petActionDuration(cosParameter(step.ref, step.pet, rt.cosAbnormal(key.division, key.name, key.gid), actionSpeedParameter), rt.petAttackSpeed(step))))
	}
	// The simulation route includes the recipient itself and its own viewers.
	for _, frame := range frames {
		rt.queueMonsterLegFrames([]simulation.DivisionFrames{{DivisionID: key.division, SourceGID: binary.LittleEndian.Uint32(frame.Payload), ExceptCharacterID: state.character.ID, Frames: simFrames([]wire.Frame{frame})}})
	}
	return simFrames(frames)
}

/*
================
wolfHowlActionMs

Use the attack bonus for basic attacks and the cast bonus for skill
windup and recovery. Projectile flight and authored reuse tails are separate.
================
*/
func (rt *Runtime) wolfHowlActionMs(division string, c *enterworld.Character, ms uint32, basic bool) int64 {
	howl := rt.wolfHowlFor(division, c)
	rate := howl.castRate()
	if basic {
		rate = howl.attackRate()
	}
	return int64(float64(ms) / rate)
}

/*
================
wolfHowl.attackRate
================
*/
func (h wolfHowl) attackRate() float64 {
	return 1 + h.percent/100
}

/*
================
wolfHowl.castRate

Scale the skill bonus with the book: the strongest book gives the full cast bonus.
================
*/
func (h wolfHowl) castRate() float64 {
	rules := companion.D.Rules
	return 1 + min(1, h.percent/rules.HowlAttackCap)*rules.HowlCastCap/100
}
