/*
===========================================================================

fellow_combat.go - readied Fellow spells, gear specials and milestones

===========================================================================
*/
package action

import (
	"fmt"
	"slices"
	"strings"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/companion"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/paramkeeper"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	fellowPulseMs          = 1000
	fellowMilestoneReuseMs = 60_000
	fellowRevivalReuseMs   = 600_000
	fellowEffectSource     = 0x7ffa0000
	fellowOwnerHP          = 0x6d6870
	fellowOwnerHPP         = 0x6d687070
	fellowOwnerMP          = 0x6d6d70
	fellowPetHP            = 0x706870
	fellowPetHPP           = 0x70687070
	fellowOwnerBuff        = 0x6d6266
	fellowOwnerDebuff      = 0x6d646266
)

const fellowOwnerReviveCooldownGroup uint32 = 0x101

func (rt *Runtime) fellowProgram(id uint32) (enterworld.FellowSkillProgram, bool) {
	source, ok := rt.deps.SkillData().(interface {
		FellowProgram(uint32) (enterworld.FellowSkillProgram, bool)
	})
	if !ok {
		return enterworld.FellowSkillProgram{}, false
	}
	return source.FellowProgram(id)
}

func (rt *Runtime) fellowSkill(pet *domain.CharacterCOS, pos int) (enterworld.SkillRow, bool) {
	if pet.Fellow == nil || pos < 0 {
		return enterworld.SkillRow{}, false
	}
	if pos < domain.FellowSkillSlots {
		if pos >= int(fellowUnlocked(pet.Level)) || pet.Fellow.Readied[pos] == "" || pet.Fellow.DisabledSkills&(1<<pos) != 0 {
			return enterworld.SkillRow{}, false
		}
		book, ok := rt.deps.ItemReferences().ItemRefByCodename(pet.Fellow.Readied[pos])
		if !ok || !fellowBook(book) || !fellowLoadoutRequirement(book, pet) {
			return enterworld.SkillRow{}, false
		}
		return rt.skillByCodename(book.AssociatedSkillCodename)
	}
	role := companion.FellowRoleOf(pet.Codename)
	level := 30 * (pos - domain.FellowSkillSlots + 1)
	if role < companion.FellowAssault || role > companion.FellowEnchantment || int(pet.Level) < level {
		return enterworld.SkillRow{}, false
	}
	return rt.skillByCodename(fmt.Sprintf("P2SKILL_SOCKET_%s_A%03d", [...]string{"ASS", "PRO", "ENC"}[role-companion.FellowAssault], level))
}

// A book keeps the reuse of its role-tree family when moved to another slot.
func fellowReuseIndex(row enterworld.SkillRow, position int) int {
	if position < domain.FellowSkillSlots && len(row.Codename) > 0 {
		grade := row.Codename[len(row.Codename)-1]
		if grade >= 'A' && grade <= 'F' {
			return int(grade - 'A')
		}
	}
	return position
}

func fellowHealthBelow(current, maximum int64, threshold uint32) bool {
	return maximum > 0 && current*100 <= maximum*int64(threshold)
}

func (rt *Runtime) fellowBuffReady(division string, owner *enterworld.Character, pet *domain.CharacterCOS, ref *enterworld.CharacterRef, row enterworld.SkillRow, now int64, fighting bool) (bool, bool) {
	p, _ := rt.fellowProgram(row.ID)
	hp, mp, currentHP, currentMP := rt.playerKeeperVitals(division, owner)
	switch p.Trigger {
	case fellowOwnerHP, fellowOwnerHPP:
		return fellowHealthBelow(currentHP, hp, p.Threshold), false
	case fellowOwnerMP:
		return fellowHealthBelow(currentMP, mp, p.Threshold), false
	case fellowPetHP, fellowPetHPP:
		return fellowHealthBelow(int64(pet.CurrentHP), int64(ref.MaxHP), p.Threshold), true
	case fellowOwnerBuff:
		return fighting || owner.BattleUntilMs > now, false
	case fellowOwnerDebuff:
		if strings.HasPrefix(row.Codename, "P2SKILL_PRO_") {
			return fellowHealthBelow(currentHP, hp, 50), false
		}
		block := rt.playerAbnormal(division, owner.Name)
		return block != nil && block.Mask != 0, false
	}
	return false, false
}

// fellowAttackSkill selects an equipped assault action for a monster fight.
// The released cast owns its normal animation, target selection and damage.
func (rt *Runtime) fellowAttackSkill(step petCombatStep, intent *petCombatIntent) (enterworld.SkillRow, bool) {
	if !rt.FellowLoadout || step.pet.Fellow == nil || step.nowMs < intent.nextAttackMs || !rt.fellowCombatAllowed(step.snapshot, step.pet) {
		return enterworld.SkillRow{}, false
	}
	for pos := 0; pos < int(fellowUnlocked(step.pet.Level)); pos++ {
		skill, ok := rt.fellowSkill(step.pet, pos)
		program, supplied := rt.fellowProgram(skill.ID)
		if !ok || !supplied || !skill.Attack.Present || !skill.TargetRequired || skill.ActionRange <= 0 ||
			step.pet.Fellow.ReadyAt[fellowReuseIndex(skill, pos)] > step.nowMs {
			continue
		}
		if program.Trigger == 0x616c6c && !slices.Contains(
			rt.Monsters.TargetSquad(step.key.division, enterworld.ObjectIDForCharacter(step.snapshot)), intent.target) {
			continue
		}
		if program.Trigger == fellowPetHP &&
			!fellowHealthBelow(int64(step.pet.CurrentHP), int64(step.ref.MaxHP), program.Threshold) {
			continue
		}
		intent.fellowSlot = byte(pos + 1)
		intent.skillID = skill.ID
		intent.intervalMs = uint32(max(1000, skill.ActionCastingTimeMs))
		return skill, true
	}
	return enterworld.SkillRow{}, false
}

func (rt *Runtime) finishFellowAttack(step petCombatStep, intent *petCombatIntent, skill enterworld.SkillRow) {
	if intent.fellowSlot == 0 {
		return
	}
	pos := intent.fellowSlot - 1
	intent.fellowSlot, intent.skillID = 0, 0
	rt.deps.UpdateDeferred(step.state.character, "fellow-attack-reuse", func() bool {
		pet := step.state.character.CompanionByGID(step.pet.GID)
		if pet == nil || pet.Fellow == nil {
			return false
		}
		next := *pet.Fellow
		next.ReadyAt[fellowReuseIndex(skill, int(pos))] = step.nowMs + max(1000, int64(skill.CoolTimeMs))
		pet.Fellow = &next
		return true
	})
}

func (rt *Runtime) advanceFellow(key petOwnerKey, state *petSession, now int64) []simulation.Frame {
	if !rt.FellowLoadout || state == nil || now < state.fellowNextPulse {
		return nil
	}
	state.fellowNextPulse = now + fellowPulseMs
	owner := rt.characterSnapshotCompanionAdmitted(key.division, state.character, func(live *enterworld.Character) bool {
		pet := live.CompanionByGID(key.gid)
		return pet != nil && pet.Summoned && !pet.Mounted && pet.CurrentHP > 0 && rt.fellowCombatAllowed(live, pet)
	})
	if owner == nil {
		return nil
	}
	pet := owner.CompanionByGID(key.gid)
	ref, valid := rt.cosReference(pet, owner)
	if !valid {
		return nil
	}
	if !enterworld.CharacterAlive(owner) {
		return rt.fellowRevive(key, state, pet, owner, now)
	}
	frames := rt.expireFellowEffects(key, state, pet, now)
	berserk := owner.NativeBodyStatus == 1 && rt.fellowGearSpecial(pet, 5, "P2SKILL_SPECIAL_HWAN_ACTIVE_A")
	nextBody := uint8(0)
	if berserk {
		nextBody = 1
	}
	if pet.NativeBodyStatus != nextBody && rt.deps.UpdateDeferred(state.character, "fellow-berserk", func() bool {
		if live := state.character.CompanionByGID(key.gid); live != nil {
			live.NativeBodyStatus = nextBody
			return true
		}
		return false
	}) {
		frames = append(frames, simFrames([]wire.Frame{bodyStatusFrame(key.gid, nextBody)})...)
	}
	for pos := range pet.Fellow.ReadyAt {
		if pos == domain.FellowSkillSlots {
			continue
		}
		row, ok := rt.fellowSkill(pet, pos)
		if !ok || row.Attack.Present || pet.Fellow.ReadyAt[fellowReuseIndex(row, pos)] > now {
			continue
		}
		if ready, self := rt.fellowBuffReady(key.division, owner, pet, ref, row, now, state.combat != nil); ready {
			return append(frames, rt.commitFellowBuff(key, state, row, pos, self, now)...)
		}
	}
	return frames
}

// expireFellowEffects republishes the owner gauges at the first pulse past
// expiry. The stat projection already ignores the expired contributions.
func (rt *Runtime) expireFellowEffects(key petOwnerKey, state *petSession, pet *domain.CharacterCOS, now int64) []simulation.Frame {
	expired := false
	for _, effect := range pet.Fellow.Effects {
		expired = expired || effect.ID != 0 && effect.Until <= now
	}
	if !expired {
		return nil
	}
	c := state.character
	var frame wire.Frame
	if !rt.deps.UpdateDeferred(c, "fellow-effect-expiry", func() bool {
		live := c.CompanionByGID(key.gid)
		if live == nil || live.Fellow == nil {
			return false
		}
		next := *live.Fellow
		for pos, effect := range next.Effects {
			if effect.Until <= now {
				next.Effects[pos] = domain.FellowEffect{}
			}
		}
		live.Fellow = &next
		frame = rt.fellowOwnerVitals(key.division, c)
		return true
	}) {
		return nil
	}
	state.public = append(state.public, frame)
	return simFrames([]wire.Frame{frame})
}

// fellowOwnerVitals clamps the saved gauges to the live guarded modifiers
// before making the normal vitals publication.
func (rt *Runtime) fellowOwnerVitals(division string, c *enterworld.Character) wire.Frame {
	_, _, hp, mp := rt.playerKeeperVitals(division, c)
	if enterworld.CharacterAlive(c) {
		c.CurrentHP, c.CurrentMP = &hp, &mp
	}
	return wire.Frame{Opcode: simulation.OpVitalsUpdate, Payload: simulation.VitalsRefreshPayload(enterworld.ObjectIDForCharacter(c), rt.publishedVitals(division, c))}
}

func (rt *Runtime) fellowRevive(key petOwnerKey, state *petSession, pet *domain.CharacterCOS, owner *enterworld.Character, now int64) []simulation.Frame {
	pos := domain.FellowSkillSlots
	if itemCooldownUntil(owner, nil, fellowOwnerReviveCooldownGroup) > now || pet.Fellow.ReadyAt[pos] > now || !bondRevivalTarget(owner, int64(pet.Level)+10, now) {
		return nil
	}
	if _, ok := rt.fellowSkill(pet, pos); !ok {
		return nil
	}
	maxHP, _, _, _ := rt.playerKeeperVitals(key.division, owner)
	var revived revivedWhereDead
	if !rt.deps.UpdateDeferred(state.character, "fellow-milestone-revival", func() bool {
		live := state.character.CompanionByGID(key.gid)
		if live == nil || !rt.fellowCombatAllowed(state.character, live) ||
			itemCooldownUntil(state.character, nil, fellowOwnerReviveCooldownGroup) > now || live.Fellow.ReadyAt[pos] > now || !bondRevivalTarget(state.character, int64(live.Level)+10, now) {
			return false
		}
		next := *live.Fellow
		next.ReadyAt[pos] = now + fellowRevivalReuseMs
		armItemCooldown(state.character, nil, fellowOwnerReviveCooldownGroup, next.ReadyAt[pos])
		live.Fellow = &next
		revived = rt.reviveWhereDead(key.division, state.character, resurrectionOffer{hp: max(0, maxHP*30/100-1)}, now)
		return true
	}) {
		return nil
	}
	rt.resurrections.drop(key.division, state.character.Name)
	actor, peers := rt.revivalFrames(key.division, state.character, revived, now)
	state.public = append(state.public, peers...)
	return simFrames(actor)
}

func (rt *Runtime) commitFellowBuff(key petOwnerKey, state *petSession, row enterworld.SkillRow, pos int, self bool, now int64) []simulation.Frame {
	c := state.character
	p, _ := rt.fellowProgram(row.ID)
	reuse := fellowReuseIndex(row, pos)
	cooldown := max(fellowMilestoneReuseMs, int64(row.CoolTimeMs))
	var effect []wire.Frame
	if !rt.deps.UpdateDeferred(c, "fellow-readied-effect", func() bool {
		pet := c.CompanionByGID(key.gid)
		if pet == nil || !rt.fellowCombatAllowed(c, pet) || !enterworld.CharacterAlive(c) ||
			pet.Fellow.ReadyAt[reuse] > now {
			return false
		}
		next := *pet.Fellow
		next.ReadyAt[reuse] = now + cooldown
		if row.Heal.Present || p.HealHP != 0 || p.HealHPPercent != 0 || p.HealMP != 0 || p.HealMPPercent != 0 {
			hp, mp, curHP, curMP := rt.playerKeeperVitals(key.division, c)
			block := rt.playerAbnormal(key.division, c.Name)
			if block == nil || block.Mask&abnormal.Zombie.Bit() == 0 {
				newHP := min(hp, curHP+int64(p.HealHP)+hp*int64(p.HealHPPercent)/100)
				newMP := min(mp, curMP+int64(p.HealMP)+mp*int64(p.HealMPPercent)/100)
				c.CurrentHP, c.CurrentMP = &newHP, &newMP
			}
		} else if p.Duration > 0 {
			next.Effects[pos] = domain.FellowEffect{ID: row.ID, Until: now + int64(p.Duration), Pet: self}
		}
		pet.Fellow = &next
		effect = append(effect, wire.Frame{Opcode: simulation.OpVitalsUpdate, Payload: simulation.VitalsRefreshPayload(enterworld.ObjectIDForCharacter(c), rt.publishedVitals(key.division, c))})
		return true
	}) {
		return nil
	}
	state.public = append(state.public, effect...)
	return simFrames(effect)
}

func (rt *Runtime) fellowPlayerWrites(c *enterworld.Character, writes []paramkeeper.Write) []paramkeeper.Write {
	if !rt.FellowLoadout {
		return writes
	}
	now := rt.Now().UnixMilli()
	for _, pet := range c.Companions() {
		if pet.Summoned && pet.CurrentHP > 0 && rt.fellowCombatAllowed(c, pet) {
			for pos, effect := range pet.Fellow.Effects {
				if !effect.Pet && effect.ID != 0 && effect.Until > now {
					if program, ok := rt.fellowProgram(effect.ID); ok {
						writes = fellowProgramWrites(writes, program, fellowEffectSource+uint32(pos))
					}
				}
			}
		}
	}
	return writes
}

func fellowProgramWrites(writes []paramkeeper.Write, p enterworld.FellowSkillProgram, source uint32) []paramkeeper.Write {
	for id, value := range [...]uint32{0, p.Strength, p.Intellect, p.MaxHP, p.MaxMP, p.PhysicalDefense, p.MagicalDefense, 0, 0, p.Evasion, 0, 0, p.Critical, p.PhysicalAttack, p.PhysicalAttack, p.MagicalAttack, p.MagicalAttack} {
		if value != 0 {
			writes = append(writes, paramkeeper.Write{Parameter: uint16(id), Channel: paramkeeper.Flat, Source: source, Value: float32(value)})
		}
	}
	for _, entry := range [...]struct {
		id    uint16
		value uint32
	}{{5, p.PhysicalDefensePercent}, {13, p.PhysicalAttackPercent}, {14, p.PhysicalAttackPercent}} {
		if entry.value != 0 {
			writes = append(writes, paramkeeper.Write{Parameter: entry.id, Channel: paramkeeper.PercentSum, Source: source, Value: float32(entry.value)})
		}
	}
	return writes
}
