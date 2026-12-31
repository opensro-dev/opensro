/*
===========================================================================

combatpet_recovery.go - owner-wide combat-pet death recovery

===========================================================================
*/

package action

import (
	"fmt"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/social/chat"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
)

const combatPetDeathLockMs = 60_000

/*
==================
combatPetRecovering

A refusal leaves the item stack and all retained companions untouched.
==================
*/
func combatPetRecovering(owner *enterworld.Character, nowMs int64, result *OpResult) bool {
	until := itemCooldownUntil(owner, nil, domain.CombatPetDeathCooldownGroup)
	if until <= nowMs {
		return false
	}
	seconds := (until - nowMs + 999) / 1000
	*result = itemUseFailure(wire.ErrCodeItemReuseDelay)
	result.Frames = append(result.Frames, combatPetRecoveryFrame(until-nowMs), wire.Frame{Opcode: chat.OpChatBroadcast, Payload: chat.EncodeChatNotice(fmt.Sprintf("Your companion is recovering. Try again in %d seconds.", seconds))})
	return true
}

/*
==================
clampCombatPetVitals

Called inside the character write door when the owner?s mode changes.
Do not refill a pet when it comes back to a world that permits gear.
==================
*/
func (rt *Runtime) clampCombatPetVitals(owner *enterworld.Character) []wire.Frame {
	if !rt.AttackPetExpansion {
		return nil
	}
	var frames []wire.Frame
	for _, pet := range owner.Companions() {
		ref, valid := rt.cosReference(pet, owner)
		if !valid || ref.TidWord>>11 != attackPetBand || pet.BroodStage != 0 {
			continue
		}
		if !rt.petExpansionAllowed(owner, pet) {
			pet.ResolveStacks = 0
			pet.ArcaneMagicPercent = 0
			pet.Training.Queued = 0
		}
		if pet.CurrentHP > ref.MaxHP || pet.CurrentMP > ref.MaxMP {
			pet.CurrentHP = min(pet.CurrentHP, ref.MaxHP)
			pet.CurrentMP = min(pet.CurrentMP, ref.MaxMP)
			if pet.Summoned {
				frames = append(frames, wire.Frame{Opcode: simulation.OpVitalsUpdate, Payload: simulation.VitalsRefreshPayload(pet.GID, simulation.Vitals{CurrentHP: pet.CurrentHP, CurrentMP: pet.CurrentMP})})
			}
		}
	}
	return frames
}

/*
==================
setCombatPetWorld

Clamp at the same authority write as the world change, before a bootstrap
or any incoming action can observe mismatched pet gauges.
==================
*/
func (rt *Runtime) setCombatPetWorld(owner *enterworld.Character, world instance.ID) []combatPetModeVitals {
	allowed := rt.petExpansionOwnerAllowed(owner)
	setCharacterWorld(owner, world)
	if !allowed || rt.petExpansionOwnerAllowed(owner) {
		return nil
	}
	var previous []combatPetModeVitals
	for _, pet := range owner.Companions() {
		if ref, valid := rt.cosReferenceVerdict(pet); valid && ref.TidWord>>11 == attackPetBand && pet.BroodStage == 0 {
			previous = append(previous, combatPetModeVitals{
				pet: pet, hp: pet.CurrentHP, mp: pet.CurrentMP, resolve: pet.ResolveStacks,
				arcane: pet.ArcaneMagicPercent, queued: pet.Training.Queued,
			})
		}
	}
	rt.clampCombatPetVitals(owner)
	return previous
}

/*
==================
combatPetModeVitals

The fields a world transfer can change before it knows whether the client
can enter the destination.
==================
*/
type combatPetModeVitals struct {
	pet             *enterworld.CharacterCOS
	hp, mp          uint32
	resolve, queued uint8
	arcane          float64
}

/*
==================
restoreCombatPetModeVitals
==================
*/
func restoreCombatPetModeVitals(previous []combatPetModeVitals) {
	for _, entry := range previous {
		entry.pet.CurrentHP, entry.pet.CurrentMP = entry.hp, entry.mp
		entry.pet.ResolveStacks, entry.pet.ArcaneMagicPercent = entry.resolve, entry.arcane
		entry.pet.Training.Queued = entry.queued
	}
}

/*
==================
combatPetMaxFrames

The T dialog and macro use this authoritative maximum after a mode change.
==================
*/
func (rt *Runtime) combatPetMaxFrames(owner *enterworld.Character, nowMs int64) []wire.Frame {
	if !rt.AttackPetExpansion {
		return nil
	}
	var frames []wire.Frame
	for _, pet := range owner.Companions() {
		if pet.Summoned && pet.CurrentHP > 0 {
			frames = append(frames, rt.petEffectiveMaxFrames(pet, nowMs, owner)...)
		}
	}
	return frames
}

/*
==================
combatPetRecoveryFrame
==================
*/
func combatPetRecoveryFrame(remainingMs int64) wire.Frame {
	return wire.Frame{Opcode: wire.OpCombatPetRecovery, Payload: wire.NewWriter(4).U32(uint32(min(remainingMs, combatPetDeathLockMs))).Payload()}
}
