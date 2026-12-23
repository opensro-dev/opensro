/*
===========================================================================

fortress_blessing.go - the fortress blessing at the manager (0x1C)

Later-native (v1.188, #4980), behind SRO_FORTRESS_BLESS. The refusals are
the later handler's, in its order: no such fortress (3), nobody holds it
0x2806, not the holder's guild or union 0x283D, no such blessing 0x2840,
another fortress's blessing (3), a blessing already running or a buff that
refuses it 0x300C, the blessing's own reuse 0x284A, gold short 0x280F,
points short 0x280E, a failed charge or cast 0x2841. A player without a
guild is told so (0x280B) at the guild check. The later server compares
two missing unions as equal and lets a stranger through there; the port
does not copy that.

The asker alone gets the buff. They pay the gold and their guild the
points. A buff that does not land gives both back, and the reuse time
starts only with one that does. The answer is {0x1C, 1}.

A manager sells only the blessings of the fortress they stand in. The
client names the fortress in the request, so the server compares it with
the asker's own world.

===========================================================================
*/
package action

import (
	"sync/atomic"

	log "github.com/sirupsen/logrus"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/statuseffect"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/siege"
	"opensro.online/server/internal/game/social/guild"
	"opensro.online/server/internal/game/world/fortress"
)

// Low bytes of the blessing's native refusals.
const (
	blessErrNotHeld     uint8 = 0x06 // 0x2806: nobody holds the fortress
	blessErrNoGuild     uint8 = 0x0b // 0x280B: the player has no guild
	blessErrPointsShort uint8 = 0x0e // 0x280E: the guild's points are short
	blessErrGoldShort   uint8 = 0x0f // 0x280F: the player's gold is short
	blessErrNotAlly     uint8 = 0x3d // 0x283D: neither holder nor union
	blessErrNoBlessing  uint8 = 0x40 // 0x2840: no such blessing
	blessErrFailed      uint8 = 0x41 // 0x2841: the charge or the cast failed
	blessErrReuse       uint8 = 0x4a // 0x284A: the blessing's reuse time runs
)

// blessErrStacking is the skill refusal the later handler sends in place of
// a fortress answer.
const blessErrStacking uint16 = 0x300c

/*
================
fortressBlessing

The caller holds the division lock, so no other door can move between the
checks, the charge and the buff.
================
*/
func (rt *Runtime) fortressBlessing(division string, c *enterworld.Character, request siege.Interaction) OpResult {
	refuse := func(code uint8) OpResult { return fortressRefusal(request.Action, code) }
	if !fortress.BlessingEnabled() || rt.Fortresses == nil {
		return refuse(fortressErrInvalid)
	}
	row, refusal := rt.admitBlessing(division, c, request)
	if refusal != 0 {
		return refuse(refusal)
	}
	skill, ok := rt.skillByCodename(row.Skill)
	if !ok {
		return refuse(blessErrNoBlessing)
	}
	now := rt.Now().UnixMilli()
	asker := rt.characterSnapshot(division, c)
	if rt.blessed(division, asker) {
		return offensiveRefusal(blessErrStacking)
	}
	if skillCoolingDown(asker, skill, now) {
		return refuse(blessErrReuse)
	}
	if !rt.requestSelfEffectReplacement(division, asker, skill) {
		return offensiveRefusal(blessErrStacking)
	}
	return rt.buyBlessing(division, c, row, skill, now)
}

/*
================
admitBlessing

The fortress, the asker's side and the row, in the later handler's order;
the refusal byte is 0 for an admitted request.
================
*/
func (rt *Runtime) admitBlessing(division string, c *enterworld.Character, request siege.Interaction) (fortress.Blessing, uint8) {
	record, ok := rt.fortressServiceRecord(division, c, 0)
	if !ok || record.ID != request.Fortress {
		return fortress.Blessing{}, fortressErrInvalid
	}
	if record.Holder() == 0 {
		return fortress.Blessing{}, blessErrNotHeld
	}
	if c.GuildID == nil || *c.GuildID == 0 {
		return fortress.Blessing{}, blessErrNoGuild
	}
	if !rt.fortressDefender(division, record, *c.GuildID) {
		return fortress.Blessing{}, blessErrNotAlly
	}
	row, ok := fortress.BlessingByID(request.Reference)
	if !ok {
		return fortress.Blessing{}, blessErrNoBlessing
	}
	if row.Fortress != request.Fortress {
		return fortress.Blessing{}, fortressErrInvalid
	}
	return row, 0
}

/*
================
blessed

Whether any fortress's blessing already runs on the player.
================
*/
func (rt *Runtime) blessed(division string, c *enterworld.Character) bool {
	for _, effect := range rt.effects.Snapshot(division, c.Name) {
		skill, ok := rt.deps.SkillData().SkillByID(effect.SkillID)
		if ok && fortress.IsBlessingSkill(skill.Codename) {
			return true
		}
	}
	return false
}

/*
================
buyBlessing

Charge, buff, then the receipts. The spend joins the guild's GP history as
Misc.: the later client's category list has no blessing row (inferred).
================
*/
func (rt *Runtime) buyBlessing(division string, c *enterworld.Character, row fortress.Blessing, skill enterworld.SkillRow, now int64) OpResult {
	store, ok := rt.guildStore().(domain.FortressPaymentStore)
	if !ok {
		return fortressRefusal(siege.ActionBlessing, blessErrFailed)
	}
	price := domain.FortressPrice{Gold: row.Gold, GuildPoints: row.GuildPoints}
	paid, outcome := store.PayFortressService(division, c.ID, domain.FortressServiceBlessing, price)
	if outcome != domain.FortressPaid {
		return fortressRefusal(siege.ActionBlessing, blessingPaymentRefusal(outcome))
	}
	effect, applied := rt.applyBlessing(division, c, skill, now)
	if !applied {
		if !store.RefundFortressService(division, c.ID, domain.FortressServiceBlessing, price) {
			log.Errorf("fortress blessing: refund of %d gold and %d guild points to character %d failed", price.Gold, price.GuildPoints, c.ID)
		}
		return fortressRefusal(siege.ActionBlessing, blessErrFailed)
	}
	rt.guildStore().RecordGuildGPSpend(division, paid.Guild.ID, domain.GuildGPHistoryEntry{
		CharacterID: c.ID, Name: c.Name, Amount: price.GuildPoints, Category: domain.GuildGPHistoryEtc, AtMs: now})
	points := wire.Frame{Opcode: guild.OpGuildUpdatePush, Payload: guild.EncodeGuildGp3B29(paid.Guild.GP)}
	rt.pushGuildMembers(division, paid.Guild.ID, paid.Members, c.ID, []wire.Frame{points})
	answer := wire.Frame{Opcode: opFortressInteractionResult, Payload: []byte{siege.ActionBlessing, 1}}
	return prependOpResult(OpResult{Frames: []wire.Frame{goldFrame(rt.characterSnapshot(division, c)), points, answer}}, effect)
}

/*
================
blessingPaymentRefusal
================
*/
func blessingPaymentRefusal(outcome domain.FortressPayment) uint8 {
	switch outcome {
	case domain.FortressGoldShort:
		return blessErrGoldShort
	case domain.FortressPointsShort:
		return blessErrPointsShort
	}
	return blessErrFailed
}

/*
================
applyBlessing

Installs the buff on the asker as an item's skill is installed
(skillitemuse.go) and starts its reuse time.
================
*/
func (rt *Runtime) applyBlessing(division string, c *enterworld.Character, skill enterworld.SkillRow, now int64) (OpResult, bool) {
	token := atomic.AddUint32(&rt.castTokenCounter, 1)
	if token == 0 {
		token = atomic.AddUint32(&rt.castTokenCounter, 1)
	}
	var result OpResult
	applied := rt.deps.Update(c, "fortress-blessing-buff", func() bool {
		frames, ok := rt.commitCharacterEffect(division, c, skill, token, statuseffect.StateActive, false, EffectPresentation{Phase: 2}, now)
		if !ok {
			return false
		}
		rt.registerPlayerSkillCooldown(division, c, skill, now)
		result.Broadcast = frames
		// The new derived stats and the vitals are the player's own.
		result.Frames = append(append([]wire.Frame{}, frames...), rt.gaugeDropFrames(division, c, true, true, true)...)
		return true
	})
	return result, applied
}
