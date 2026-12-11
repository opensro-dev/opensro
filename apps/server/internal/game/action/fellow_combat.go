/*
===========================================================================

fellow_combat.go - readied Fellow spells, gear specials and milestones

Port-only, later-native (v1.696; SRO_FELLOW_LOADOUT, #4797). A Fellow
casts what its owner readied: an assault book strikes the monster it
fights, and a protection or enchantment book buffs, heals or guards the
owner (or the Fellow) when its pet2 trigger holds. Fellow levels 30, 60
and 90 add the role's SOCKET milestone; the level-30 one revives a dead
owner. v1.696 names the rows and their triggers; the once-a-second
pulse, the reuse floors and the revival's HP share are the port's own
(port-only, custom; each constant below says so).

===========================================================================
*/
package action

import (
	"fmt"
	"slices"
	"strings"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/companion"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/paramkeeper"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// fellowPulseMs: a Fellow checks its readied triggers once a second
	// (port-only, custom).
	fellowPulseMs = 1000
	// fellowMilestoneReuseMs floors a readied buff's reuse (port-only,
	// custom).
	fellowMilestoneReuseMs = 60_000
	// fellowRevivalReuseMs: the milestone revival's own reuse, ten
	// minutes (port-only, custom).
	fellowRevivalReuseMs = 600_000
	// fellowRevivalHPPercent is the HP share a revived owner stands with
	// (port-only, custom).
	fellowRevivalHPPercent = 30
	// fellowRevivalLevelMargin: an owner at most this many levels above
	// the Fellow may be revived (bondRevivalTarget).
	fellowRevivalLevelMargin = 10
	// fellowMinActionMs floors a Fellow strike's interval and its reuse.
	fellowMinActionMs = 1000
	// fellowGuardHPPercent: a protection book's debuff trigger guards an
	// owner at or under half HP (port-only, custom).
	fellowGuardHPPercent = 50
	// fellowSkillUnlockLevels: a readied slot opens, and a milestone
	// arrives, every 30 Fellow levels (v1.696 client 0x6e3980).
	fellowSkillUnlockLevels = 30
	// fellowEffectSource keys a readied effect's parameter writes, one
	// source per effect slot.
	fellowEffectSource = 0x7ffa0000
	// fellowOwnerReviveCooldownGroup is the revival's item-cooldown group.
	fellowOwnerReviveCooldownGroup uint32 = 0x101
	// A book's last letter is its grade; a grade keeps its reuse when the
	// book moves to another slot.
	fellowGradeFirst = 'A'
	fellowGradeLast  = 'F'
	// fellowSocketSkillFormat names a role's milestone row by level.
	fellowSocketSkillFormat = "P2SKILL_SOCKET_%s_A%03d"
	// fellowGuardBookPrefix marks the protection books.
	fellowGuardBookPrefix = "P2SKILL_PRO_"
)

// The pet2 trigger words (v1.696 P2SKILL rows).
const (
	fellowTriggerAll  = 0x616c6c   // all: the owner's squad fights the target
	fellowOwnerHP     = 0x6d6870   // mhp: the owner's HP under the threshold
	fellowOwnerHPP    = 0x6d687070 // mhpp
	fellowOwnerMP     = 0x6d6d70   // mmp: the owner's MP under the threshold
	fellowPetHP       = 0x706870   // php: the Fellow's HP under the threshold
	fellowPetHPP      = 0x70687070 // phpp
	fellowOwnerBuff   = 0x6d6266   // mbf: the owner is fighting
	fellowOwnerDebuff = 0x6d646266 // mdbf: the owner carries a bad status
)

// The parameter ids a readied effect writes (paramkeeper's native table).
const (
	fellowParamSTR          uint16 = 1
	fellowParamINT          uint16 = 2
	fellowParamMaxHP        uint16 = 3
	fellowParamMaxMP        uint16 = 4
	fellowParamPhyDefense   uint16 = 5
	fellowParamMagDefense   uint16 = 6
	fellowParamEvasion      uint16 = 9
	fellowParamCritical     uint16 = 12
	fellowParamPhyAttackMin uint16 = 13
	fellowParamPhyAttackMax uint16 = 14
	fellowParamMagAttackMin uint16 = 15
	fellowParamMagAttackMax uint16 = 16
)

// fellowSocketRoles name each role's milestone rows, from FellowAssault.
var fellowSocketRoles = [...]string{"ASS", "PRO", "ENC"}

/*
================
fellowPulse

One Fellow's once-a-second look: its owner's snapshot, the live session
and the Fellow's reference, at now.
================
*/
type fellowPulse struct {
	key   petOwnerKey
	state *petSession
	owner *enterworld.Character
	pet   *domain.CharacterCOS
	ref   *enterworld.CharacterRef
	now   int64
}

/*
================
fellowProgram

The Fellow side data of skill id (enterworld.FellowSkillProgram).
================
*/
func (rt *Runtime) fellowProgram(id uint32) (enterworld.FellowSkillProgram, bool) {
	source, ok := rt.deps.SkillData().(interface {
		FellowProgram(uint32) (enterworld.FellowSkillProgram, bool)
	})
	if !ok {
		return enterworld.FellowSkillProgram{}, false
	}
	return source.FellowProgram(id)
}

/*
================
fellowSkill

The skill at position pos: a readied book under FellowSkillSlots, a
level milestone past it.
================
*/
func (rt *Runtime) fellowSkill(pet *domain.CharacterCOS, pos int) (enterworld.SkillRow, bool) {
	if pet.Fellow == nil || pos < 0 {
		return enterworld.SkillRow{}, false
	}
	if pos < domain.FellowSkillSlots {
		return rt.readiedFellowSkill(pet, pos)
	}
	return rt.milestoneFellowSkill(pet, pos)
}

/*
================
readiedFellowSkill

The book readied at pos, while its slot is open, enabled, and the book
still fits the Fellow's role and level.
================
*/
func (rt *Runtime) readiedFellowSkill(pet *domain.CharacterCOS, pos int) (enterworld.SkillRow, bool) {
	if pos >= int(fellowUnlocked(pet.Level)) || pet.Fellow.Readied[pos] == "" || pet.Fellow.DisabledSkills&(1<<pos) != 0 {
		return enterworld.SkillRow{}, false
	}
	book, ok := rt.deps.ItemReferences().ItemRefByCodename(pet.Fellow.Readied[pos])
	if !ok || !fellowBook(book) || !fellowLoadoutRequirement(book, pet) {
		return enterworld.SkillRow{}, false
	}
	return rt.skillByCodename(book.AssociatedSkillCodename)
}

/*
================
milestoneFellowSkill

The role's SOCKET row for the milestone at pos (levels 30, 60, 90),
once the Fellow has reached it. A row the data lacks is logged once.
================
*/
func (rt *Runtime) milestoneFellowSkill(pet *domain.CharacterCOS, pos int) (enterworld.SkillRow, bool) {
	role := companion.FellowRoleOf(pet.Codename)
	level := fellowSkillUnlockLevels * (pos - domain.FellowSkillSlots + 1)
	if role < companion.FellowAssault || role > companion.FellowEnchantment || int(pet.Level) < level {
		return enterworld.SkillRow{}, false
	}
	code := fmt.Sprintf(fellowSocketSkillFormat, fellowSocketRoles[role-companion.FellowAssault], level)
	row, ok := rt.skillByCodename(code)
	if !ok {
		rt.reportMissingFellowRow(code)
	}
	return row, ok
}

/*
================
reportMissingFellowRow

A milestone row the skill data lacks never fires; say so once per row,
so a data gap is not silent.
================
*/
func (rt *Runtime) reportMissingFellowRow(code string) {
	if _, seen := rt.fellowMissingRows.LoadOrStore(code, struct{}{}); !seen {
		log.Warnf("pets: Fellow milestone %s is not in the skill data, so it never fires (%s)", code, EnvFellowLoadout)
	}
}

/*
================
fellowReuseIndex

The ReadyAt index a skill's reuse lives at: a readied book keeps the
reuse of its grade when moved to another slot.
================
*/
func fellowReuseIndex(row enterworld.SkillRow, position int) int {
	if position >= domain.FellowSkillSlots || len(row.Codename) == 0 {
		return position
	}
	grade := row.Codename[len(row.Codename)-1]
	if grade < fellowGradeFirst || grade > fellowGradeLast {
		return position
	}
	return int(grade - fellowGradeFirst)
}

/*
================
fellowHealthBelow

Whether current is at or under threshold percent of maximum.
================
*/
func fellowHealthBelow(current, maximum int64, threshold uint32) bool {
	return maximum > 0 && current*fellowPercent <= maximum*int64(threshold)
}

/*
================
fellowBuffReady

Whether a readied buff's pet2 trigger holds now, and whether it lands on
the Fellow itself rather than its owner.
================
*/
func (rt *Runtime) fellowBuffReady(p fellowPulse, row enterworld.SkillRow) (ready bool, self bool) {
	program, _ := rt.fellowProgram(row.ID)
	hp, mp, currentHP, currentMP := rt.playerKeeperVitals(p.key.division, p.owner)
	switch program.Trigger {
	case fellowOwnerHP, fellowOwnerHPP:
		return fellowHealthBelow(currentHP, hp, program.Threshold), false
	case fellowOwnerMP:
		return fellowHealthBelow(currentMP, mp, program.Threshold), false
	case fellowPetHP, fellowPetHPP:
		return fellowHealthBelow(int64(p.pet.CurrentHP), int64(p.ref.MaxHP), program.Threshold), true
	case fellowOwnerBuff:
		return p.state.combat != nil || p.owner.BattleUntilMs > p.now, false
	case fellowOwnerDebuff:
		return rt.fellowGuardDue(p, row, currentHP, hp), false
	}
	return false, false
}

/*
================
fellowGuardDue

A debuff trigger: a protection book guards a hurt owner, the others
cleanse an owner who carries a bad status.
================
*/
func (rt *Runtime) fellowGuardDue(p fellowPulse, row enterworld.SkillRow, currentHP, hp int64) bool {
	if strings.HasPrefix(row.Codename, fellowGuardBookPrefix) {
		return fellowHealthBelow(currentHP, hp, fellowGuardHPPercent)
	}
	block := rt.playerAbnormal(p.key.division, p.owner.Name)
	return block != nil && block.Mask != 0
}

/*
================
fellowAttackSkill

Selects a readied assault book for a monster fight. The released cast
owns its normal animation, target selection and damage.
================
*/
func (rt *Runtime) fellowAttackSkill(step petCombatStep, intent *petCombatIntent) (enterworld.SkillRow, bool) {
	if !rt.FellowLoadout || step.pet.Fellow == nil || step.nowMs < intent.nextAttackMs || !rt.fellowCombatAllowed(step.snapshot, step.pet) {
		return enterworld.SkillRow{}, false
	}
	for pos := 0; pos < int(fellowUnlocked(step.pet.Level)); pos++ {
		skill, ok := rt.fellowSkill(step.pet, pos)
		if !ok || !rt.fellowStrikeReady(step, intent, skill, pos) {
			continue
		}
		intent.fellowSlot = byte(pos + 1)
		intent.skillID = skill.ID
		intent.intervalMs = uint32(max(fellowMinActionMs, skill.ActionCastingTimeMs))
		return skill, true
	}
	return enterworld.SkillRow{}, false
}

/*
================
fellowStrikeReady

Whether a readied strike may fire at the intent's target: a targeted
attack off its reuse, whose pet2 trigger holds (the owner's squad
fights the target, or the Fellow is hurt enough).
================
*/
func (rt *Runtime) fellowStrikeReady(step petCombatStep, intent *petCombatIntent, skill enterworld.SkillRow, pos int) bool {
	program, supplied := rt.fellowProgram(skill.ID)
	if !supplied || !skill.Attack.Present || !skill.TargetRequired || skill.ActionRange <= 0 ||
		step.pet.Fellow.ReadyAt[fellowReuseIndex(skill, pos)] > step.nowMs {
		return false
	}
	squad := rt.Monsters.TargetSquad(step.key.division, enterworld.ObjectIDForCharacter(step.snapshot))
	if program.Trigger == fellowTriggerAll && !slices.Contains(squad, intent.target) {
		return false
	}
	return program.Trigger != fellowPetHP ||
		fellowHealthBelow(int64(step.pet.CurrentHP), int64(step.ref.MaxHP), program.Threshold)
}

/*
================
finishFellowAttack

Arms the reuse of the readied strike the intent released.
================
*/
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
		next.ReadyAt[fellowReuseIndex(skill, int(pos))] = step.nowMs + max(fellowMinActionMs, int64(skill.CoolTimeMs))
		pet.Fellow = &next
		return true
	})
}

/*
================
advanceFellow

A summoned Fellow's pulse: revive a dead owner, or expire its effects,
follow its owner's Berserk, and cast the first readied buff whose
trigger holds.
================
*/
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
	p := fellowPulse{key: key, state: state, owner: owner, pet: pet, ref: ref, now: now}
	if !enterworld.CharacterAlive(owner) {
		return rt.fellowRevive(p)
	}
	frames := append(rt.expireFellowEffects(p), rt.syncFellowBerserk(p)...)
	return append(frames, rt.castReadyFellowBuff(p)...)
}

/*
================
syncFellowBerserk

A Fellow whose necklace carries the Hwan special enters Berserk with its
owner, and leaves it with them.
================
*/
func (rt *Runtime) syncFellowBerserk(p fellowPulse) []simulation.Frame {
	nextBody := uint8(0)
	if p.owner.NativeBodyStatus == bodyStatusHwan && rt.fellowGearSpecial(p.pet, fellowPosNecklace, fellowSpecialHwan) {
		nextBody = bodyStatusHwan
	}
	if p.pet.NativeBodyStatus == nextBody {
		return nil
	}
	if !rt.deps.UpdateDeferred(p.state.character, "fellow-berserk", func() bool {
		live := p.state.character.CompanionByGID(p.key.gid)
		if live == nil {
			return false
		}
		live.NativeBodyStatus = nextBody
		return true
	}) {
		return nil
	}
	return simFrames([]wire.Frame{bodyStatusFrame(p.key.gid, nextBody)})
}

/*
================
castReadyFellowBuff

The first readied buff or milestone off its reuse whose trigger holds.
The level-30 milestone is the revival, which only fellowRevive fires.
================
*/
func (rt *Runtime) castReadyFellowBuff(p fellowPulse) []simulation.Frame {
	for pos := range p.pet.Fellow.ReadyAt {
		if pos == domain.FellowSkillSlots {
			continue
		}
		row, ok := rt.fellowSkill(p.pet, pos)
		if !ok || row.Attack.Present || p.pet.Fellow.ReadyAt[fellowReuseIndex(row, pos)] > p.now {
			continue
		}
		if ready, self := rt.fellowBuffReady(p, row); ready {
			return rt.commitFellowBuff(p, row, pos, self)
		}
	}
	return nil
}

/*
================
expireFellowEffects

Republishes the owner's gauges at the first pulse past an effect's
expiry. The stat projection already ignores the expired contributions.
================
*/
func (rt *Runtime) expireFellowEffects(p fellowPulse) []simulation.Frame {
	if !fellowEffectsExpired(p.pet.Fellow, p.now) {
		return nil
	}
	c := p.state.character
	var frame wire.Frame
	if !rt.deps.UpdateDeferred(c, "fellow-effect-expiry", func() bool {
		live := c.CompanionByGID(p.key.gid)
		if live == nil || live.Fellow == nil {
			return false
		}
		next := *live.Fellow
		clearExpiredFellowEffects(&next, p.now)
		live.Fellow = &next
		frame = rt.fellowOwnerVitals(p.key.division, c)
		return true
	}) {
		return nil
	}
	p.state.public = append(p.state.public, frame)
	return simFrames([]wire.Frame{frame})
}

/*
================
fellowEffectsExpired
================
*/
func fellowEffectsExpired(loadout *domain.FellowLoadout, now int64) bool {
	for _, effect := range loadout.Effects {
		if effect.ID != 0 && effect.Until <= now {
			return true
		}
	}
	return false
}

/*
================
clearExpiredFellowEffects
================
*/
func clearExpiredFellowEffects(loadout *domain.FellowLoadout, now int64) {
	for pos, effect := range loadout.Effects {
		if effect.Until <= now {
			loadout.Effects[pos] = domain.FellowEffect{}
		}
	}
}

/*
================
fellowOwnerVitals

Clamps the saved gauges to the live guarded modifiers before making the
normal vitals publication.
================
*/
func (rt *Runtime) fellowOwnerVitals(division string, c *enterworld.Character) wire.Frame {
	_, _, hp, mp := rt.playerKeeperVitals(division, c)
	if enterworld.CharacterAlive(c) {
		c.CurrentHP, c.CurrentMP = &hp, &mp
	}
	return rt.fellowVitalsFrame(division, c)
}

/*
================
fellowVitalsFrame

The owner's vitals publication.
================
*/
func (rt *Runtime) fellowVitalsFrame(division string, c *enterworld.Character) wire.Frame {
	payload := simulation.VitalsRefreshPayload(enterworld.ObjectIDForCharacter(c), rt.publishedVitals(division, c))
	return wire.Frame{Opcode: simulation.OpVitalsUpdate, Payload: payload}
}

/*
================
fellowRevive

The level-30 milestone raises a dead owner where they fell, at
fellowRevivalHPPercent, once per fellowRevivalReuseMs.
================
*/
func (rt *Runtime) fellowRevive(p fellowPulse) []simulation.Frame {
	pos := domain.FellowSkillSlots
	if !rt.fellowRevivalDue(p.owner, p.pet, p.now) {
		return nil
	}
	if _, ok := rt.fellowSkill(p.pet, pos); !ok {
		return nil
	}
	maxHP, _, _, _ := rt.playerKeeperVitals(p.key.division, p.owner)
	offer := resurrectionOffer{hp: max(0, maxHP*fellowRevivalHPPercent/fellowPercent-1)}
	c := p.state.character
	var revived revivedWhereDead
	if !rt.deps.UpdateDeferred(c, "fellow-milestone-revival", func() bool {
		live := c.CompanionByGID(p.key.gid)
		if live == nil || !rt.fellowCombatAllowed(c, live) || !rt.fellowRevivalDue(c, live, p.now) {
			return false
		}
		next := *live.Fellow
		next.ReadyAt[pos] = p.now + fellowRevivalReuseMs
		armItemCooldown(c, nil, fellowOwnerReviveCooldownGroup, next.ReadyAt[pos])
		live.Fellow = &next
		revived = rt.reviveWhereDead(p.key.division, c, offer, p.now)
		return true
	}) {
		return nil
	}
	rt.resurrections.drop(p.key.division, c.Name)
	actor, peers := rt.revivalFrames(p.key.division, c, revived, p.now)
	p.state.public = append(p.state.public, peers...)
	return simFrames(actor)
}

/*
================
fellowRevivalDue

Whether the revival is off both its cooldowns and owner may be raised
(bondRevivalTarget: within fellowRevivalLevelMargin of the Fellow).
================
*/
func (rt *Runtime) fellowRevivalDue(owner *enterworld.Character, pet *domain.CharacterCOS, now int64) bool {
	return itemCooldownUntil(owner, nil, fellowOwnerReviveCooldownGroup) <= now &&
		pet.Fellow.ReadyAt[domain.FellowSkillSlots] <= now &&
		bondRevivalTarget(owner, int64(pet.Level)+fellowRevivalLevelMargin, now)
}

/*
================
commitFellowBuff

Casts a readied buff: a heal restores the owner's gauges at once, a
timed effect lands on the owner or the Fellow until it expires.
================
*/
func (rt *Runtime) commitFellowBuff(p fellowPulse, row enterworld.SkillRow, pos int, self bool) []simulation.Frame {
	c := p.state.character
	program, _ := rt.fellowProgram(row.ID)
	reuse := fellowReuseIndex(row, pos)
	cooldown := max(fellowMilestoneReuseMs, int64(row.CoolTimeMs))
	var effect []wire.Frame
	if !rt.deps.UpdateDeferred(c, "fellow-readied-effect", func() bool {
		pet := c.CompanionByGID(p.key.gid)
		if pet == nil || !rt.fellowCombatAllowed(c, pet) || !enterworld.CharacterAlive(c) || pet.Fellow.ReadyAt[reuse] > p.now {
			return false
		}
		next := *pet.Fellow
		next.ReadyAt[reuse] = p.now + cooldown
		if fellowHeals(row, program) {
			rt.applyFellowHeal(p.key.division, c, program)
		} else if program.Duration > 0 {
			next.Effects[pos] = domain.FellowEffect{ID: row.ID, Until: p.now + int64(program.Duration), Pet: self}
		}
		pet.Fellow = &next
		effect = append(effect, rt.fellowVitalsFrame(p.key.division, c))
		return true
	}) {
		return nil
	}
	p.state.public = append(p.state.public, effect...)
	return simFrames(effect)
}

/*
================
fellowHeals
================
*/
func fellowHeals(row enterworld.SkillRow, p enterworld.FellowSkillProgram) bool {
	return row.Heal.Present || p.HealHP != 0 || p.HealHPPercent != 0 || p.HealMP != 0 || p.HealMPPercent != 0
}

/*
================
applyFellowHeal

A readied heal on the owner; a zombie's status turns it away.
================
*/
func (rt *Runtime) applyFellowHeal(division string, c *enterworld.Character, p enterworld.FellowSkillProgram) {
	hp, mp, currentHP, currentMP := rt.playerKeeperVitals(division, c)
	block := rt.playerAbnormal(division, c.Name)
	if block != nil && block.Mask&abnormal.Zombie.Bit() != 0 {
		return
	}
	nextHP := min(hp, currentHP+int64(p.HealHP)+hp*int64(p.HealHPPercent)/fellowPercent)
	nextMP := min(mp, currentMP+int64(p.HealMP)+mp*int64(p.HealMPPercent)/fellowPercent)
	c.CurrentHP, c.CurrentMP = &nextHP, &nextMP
}

/*
================
fellowPlayerWrites

The owner's parameter writes from the effects their summoned Fellows
cast on them.
================
*/
func (rt *Runtime) fellowPlayerWrites(c *enterworld.Character, writes []paramkeeper.Write) []paramkeeper.Write {
	if !rt.FellowLoadout {
		return writes
	}
	now := rt.Now().UnixMilli()
	for _, pet := range c.Companions() {
		if pet.Summoned && pet.CurrentHP > 0 && rt.fellowCombatAllowed(c, pet) {
			writes = rt.fellowOwnerEffectWrites(writes, pet.Fellow, now)
		}
	}
	return writes
}

/*
================
fellowOwnerEffectWrites

One Fellow's live effects on its owner, each under its own source.
================
*/
func (rt *Runtime) fellowOwnerEffectWrites(writes []paramkeeper.Write, loadout *domain.FellowLoadout, now int64) []paramkeeper.Write {
	for pos, effect := range loadout.Effects {
		if effect.Pet || effect.ID == 0 || effect.Until <= now {
			continue
		}
		if program, ok := rt.fellowProgram(effect.ID); ok {
			writes = fellowProgramWrites(writes, program, fellowEffectSource+uint32(pos))
		}
	}
	return writes
}

/*
================
fellowProgramWrites

A program's flat bonuses, then its percent bonuses.
================
*/
func fellowProgramWrites(writes []paramkeeper.Write, p enterworld.FellowSkillProgram, source uint32) []paramkeeper.Write {
	type entry struct {
		id    uint16
		value uint32
	}
	flat := [...]entry{
		{fellowParamSTR, p.Strength}, {fellowParamINT, p.Intellect}, {fellowParamMaxHP, p.MaxHP},
		{fellowParamMaxMP, p.MaxMP}, {fellowParamPhyDefense, p.PhysicalDefense},
		{fellowParamMagDefense, p.MagicalDefense}, {fellowParamEvasion, p.Evasion},
		{fellowParamCritical, p.Critical}, {fellowParamPhyAttackMin, p.PhysicalAttack},
		{fellowParamPhyAttackMax, p.PhysicalAttack}, {fellowParamMagAttackMin, p.MagicalAttack},
		{fellowParamMagAttackMax, p.MagicalAttack},
	}
	for _, e := range flat {
		if e.value != 0 {
			writes = append(writes, paramkeeper.Write{Parameter: e.id, Channel: paramkeeper.Flat, Source: source, Value: float32(e.value)})
		}
	}
	percent := [...]entry{
		{fellowParamPhyDefense, p.PhysicalDefensePercent},
		{fellowParamPhyAttackMin, p.PhysicalAttackPercent},
		{fellowParamPhyAttackMax, p.PhysicalAttackPercent},
	}
	for _, e := range percent {
		if e.value != 0 {
			writes = append(writes, paramkeeper.Write{Parameter: e.id, Channel: paramkeeper.PercentSum, Source: source, Value: float32(e.value)})
		}
	}
	return writes
}
