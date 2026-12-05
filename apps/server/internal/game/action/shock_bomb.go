/*
===========================================================================

shock_bomb.go - the fortress war's shock bomb

The shock bomb (ITEM_FORT_SHOCK_BOMB, TID 3/3/6/2) is thrown at an enemy
during a fortress war. The v1.150 client appends the selected target's
object ID (u32) to the use. The v1.188 server's expendable use sends
TID3 6 TID4 2 to its shock bomb handler, which judges, in order:

  - no fortress war running: 0x18E2
  - the target object not found: 3
  - the target a flag (1/2/4/2), a siege structure (1/2/5) or an NPC
    (1/2/2): 0x18ED
  - no line of sight from the user to the target: 0x18ED
  - the user mounted on a COS: 0x183E
  - the target on the user's side: 0x18EC. A player in the user's guild,
    or in the user's union; a COS whose owner is; a siege object
    (1/2/4: a guard or tablet monster) whose owner guild is the user's
    or in the user's union
  - the user outside a fortress world: 0x18E1

It then begins the item's skill (SKILL_FORT_SHOCK_BOMB: a stun and a
knockback around the target) on the target. A cast that does not begin
leaves the use's default answer, 0x183E, and spends nothing; a begun one
answers success and spends the bomb. Range is the skill's: the cast
walks the user into reach like any targeted skill. Like every item with a
COOLTIME, the bomb is first refused 0x185B while its group's reuse delay
runs (siege_manual.go).

INFERENCE: the port's object lookup finds no NPC and no dead target; both
answer "not found" (3) here. The reference server finds them and refuses
an NPC 0x18ED and a dead target through the cast (0x183E).

===========================================================================
*/
package action

import (
	"encoding/binary"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// shockBombTailBytes is the target object ID the client appends.
	shockBombTailBytes = 4

	// Low bytes of the bomb's refusals (0x18xx); the war and fortress
	// world refusals are the repair kit's (fortress_repair.go).
	shockBombTargetNotFound uint8 = 3    // 3
	shockBombFriendlyTarget uint8 = 0xec // 0x18EC
	shockBombInvalidTarget  uint8 = 0xed // 0x18ED

	// siegeObjectTID3 and siegeFlagTID4 are the siege objects' TypeID3
	// (guards, flags, tablet monsters) and the flags' TypeID4.
	siegeObjectTID3 = 4
	siegeFlagTID4   = 2
)

// shockBombTypeIDs is the bomb's item type (the server's TID3 6 TID4 2 case).
var shockBombTypeIDs = [4]int64{3, 3, 6, 2}

/*
================
shockBombUse

What the item-use door admits: the request's target.
================
*/
type shockBombUse struct {
	target uint32
	nowMs  int64
}

/*
================
admitShockBombUse

The door only reads the request: the judgement reads the fortress
authority, the unions and other characters, which must not nest inside
the door.
================
*/
func admitShockBombUse(tail []byte, nowMs int64) *shockBombUse {
	if len(tail) != shockBombTailBytes {
		return nil
	}
	return &shockBombUse{target: binary.LittleEndian.Uint32(tail), nowMs: nowMs}
}

/*
================
finishShockBombUse

Judge the bomb in the native order, begin its skill, then spend it.
A refusal spends nothing.
================
*/
func (rt *Runtime) finishShockBombUse(division string, c *enterworld.Character, request wire.ItemUseRequest, ref *enterworld.ItemRef, use *shockBombUse, result *OpResult) {
	if group, _, has := nativeItemCooltime(ref); has && itemCooldownUntil(c, ref, group) > use.nowMs {
		*result = itemUseFailure(wire.ErrCodeItemReuseDelay)
		return
	}
	snapshot := rt.characterSnapshotCast(division, c)
	if snapshot == nil || snapshot.DeletePending {
		*result = itemUseFailure(wire.ErrCodeInvalidRequest)
		return
	}
	if code := rt.judgeShockBomb(division, snapshot, use); code != 0 {
		*result = itemUseFailure(code)
		return
	}
	cast, begun := rt.beginShockBombCast(division, c, snapshot, ref, use)
	if !begun {
		*result = itemUseFailure(errCodeItemCannotBeUsed)
		return
	}
	if !rt.spendQueuedItemUse(c, request, ref, "item-use-shock-bomb", use.nowMs, result) {
		log.Warnf("action: shock bomb for %q in %s began its cast but its item row is gone; left unspent", c.Name, division)
		*result = itemUseFailure(wire.ErrCodeInvalidRequest)
		result.DiagnosticRefusal = "item-use: shock bomb cast but its row vanished before it could be spent"
		return
	}
	*result = prependOpResult(*result, cast)
	rt.publishItemUseVisual(c, ref, 0, result)
}

/*
================
judgeShockBomb

The shock bomb handler's checks, in order, before the cast.
================
*/
func (rt *Runtime) judgeShockBomb(division string, c *enterworld.Character, use *shockBombUse) uint8 {
	if rt.Fortresses == nil || !rt.Fortresses.WarActive(division) {
		return repairOutsideWar
	}
	target, ok := rt.resolveCombatTarget(division, c, use.target, use.nowMs)
	if !ok {
		return shockBombTargetNotFound
	}
	if target.monster != nil && shockBombRefusesKind(target.monster.Ref.Structure, target.monster.Ref.TidWord, target.monster.Ref.TypeID4) {
		return shockBombInvalidTarget
	}
	from, nav := rt.liveNav(simulation.WorldKey(division, c.Name), c, use.nowMs)
	if rt.LineOfSight != nil && !rt.LineOfSight(from, nav, target.at) {
		return shockBombInvalidTarget
	}
	if mountedOnCOS(c) {
		return errCodeItemCannotBeUsed
	}
	if rt.shockBombFriendly(division, c, target) {
		return shockBombFriendlyTarget
	}
	definition, ok := instance.Lookup(instance.ID(domain.CharacterWorldInstance(c)).Definition())
	if !ok || !definition.Siege() {
		return repairOutsideFortress
	}
	return 0
}

/*
================
shockBombRefusesKind

A siege structure (1/2/5) or a flag (1/2/4/2) is never a bomb target.
The type word packs TypeID3 in bits 7-10 (monster.tidWordFromColumns).
================
*/
func shockBombRefusesKind(structure bool, tidWord uint16, tid4 uint8) bool {
	return structure || (tidWord>>7)&0xf == siegeObjectTID3 && tid4 == siegeFlagTID4
}

/*
================
shockBombFriendly

The handler's side test: a player, or a COS through its owner, in the
user's guild or union; a siege object whose owner guild is the user's or
in its union. Any other monster has no owner guild and is fair game. A
user without a guild has no side.
================
*/
func (rt *Runtime) shockBombFriendly(division string, c *enterworld.Character, target combatTarget) bool {
	var guild int64
	if c.GuildID != nil {
		guild = *c.GuildID
	}
	if guild == 0 {
		return false
	}
	var other int64
	switch {
	case target.monster != nil:
		// Only a siege object carries an owner guild (a tablet's monster,
		// siege_tablet.go): the native type test and owner read in one.
		other = int64(target.monster.SiegeGuildID)
	case target.snapshot != nil && target.snapshot.GuildID != nil:
		other = *target.snapshot.GuildID
	}
	if other == 0 {
		return false
	}
	return other == guild || rt.Unions != nil && rt.Unions.Allied(division, guild, other)
}

/*
================
beginShockBombCast

The reference server's skill begin with the item's skill on the target:
the targeted skill command's owner, on an intent marked as the item's
(beginOffensiveIntent), after the command's own admission (cooldown,
equipment, resources). It begun when it answered more than a refusal
(it released at once) or its intent still walks into reach.
================
*/
func (rt *Runtime) beginShockBombCast(division string, c, snapshot *enterworld.Character, ref *enterworld.ItemRef, use *shockBombUse) (OpResult, bool) {
	skill, ok := rt.skillByCodename(ref.AssociatedSkillCodename)
	if !ok {
		return OpResult{}, false
	}
	if rt.skillAdmission(division, snapshot, skill, use.nowMs, nil, nil, admitCommand) != 0 {
		return OpResult{}, false
	}
	cast := wire.SkillAction{ActionId: skill.ID, HasTarget: true, TargetGid: use.target}
	out := rt.beginOffensiveIntent(division, c, snapshot, cast, rt.Now().UnixMilli(), rt.handlerDoors(), true, false)
	if out.DiagnosticRefusal != "" {
		return OpResult{}, false
	}
	return out, !commandRefused(out) || rt.itemSkillCast(division, snapshot.Name, skill.ID)
}
