/*
===========================================================================

resurrection.go - resu: the proposal to a dead player and its answer

A resurrection cast revives nobody by itself. The reference server's
skill effect step looks at each target that is a dead
player (life 2) no higher than resu word 0, works out what a revival would
give, and queues a peer-response proposal:
0x3080 type 4, or type 8 with an rmut skill. The v1.150 wire is
0x3393 {u8 type, u32 casterGid}: type 4 opens confirm box kind 4 (client 7644E0
case 3), type 8 the REBIRTH_MUTATION message box (client 7644E0 case 7); both
answer 0x3393 {1, button} (CGInterface_OnMsgBoxResult case 1).

The native wait-response transaction applies a nonzero answer from a player
who is still dead: revive where the corpse lies (the town teleport's
in-place arm), add the EXP, add the HP and MP through
the reduced-recovery path, then start the rmut skill. A refusal, a
repeated answer and the 30 s timeout of the transaction do
nothing. The transaction manager keys proposals by the answering player,
so one already waiting drops the new one.

===========================================================================
*/

package action

import (
	"math"
	"strings"
	"sync"
	"sync/atomic"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/statuseffect"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/transport"
)

const (
	// opInvitationProposal is the shared 0x3393 prompt and answer.
	opInvitationProposal uint16 = 0x3393

	// resurrectionProposalType is the 0x3393 kind that opens box kind 4.
	resurrectionProposalType uint8 = 4
	// mutationProposalType is the 0x3393 kind for a resu row with an rmut
	// skill; the client asks UIIT_MSG_MSGBOX_ASK_REBIRTH_MUTATION.
	mutationProposalType uint8 = 8

	// resurrectionAnswerWindowMs is the transaction's 30 s timeout;
	// the native transaction manager expires a proposal after it, not at it.
	resurrectionAnswerWindowMs = 30 * 1000

	// revivalSkillReplacementRefusal is the cast error of a buff that a
	// stronger one in place holds off.
	revivalSkillReplacementRefusal uint16 = 0x300c
)

/*
==================
resurrectionOffer

What the proposal carries (trs_wait_response +0x2C..+0x40): the caster,
the EXP, HP and MP a revival adds, and the rmut skill it starts.
==================
*/
type resurrectionOffer struct {
	casterGID    uint32
	exp          int64
	hp, mp       int64
	rmut         uint32
	expiresMs    int64
	fortressRole uint8 // the answering player's, read before the character door (admitContext)
}

/*
================
resurrectionOffers

The table of unanswered proposals, keyed by the dead player.
================
*/
type resurrectionOffers struct {
	mu       sync.Mutex
	byTarget map[string]resurrectionOffer
}

/*
================
resurrectionKey
================
*/
func resurrectionKey(divisionID, name string) string {
	return divisionID + "\x00" + strings.ToLower(name)
}

/*
================
pending

Reports an offer still inside its answer window.
================
*/
func (o *resurrectionOffers) pending(divisionID, name string, nowMs int64) bool {
	o.mu.Lock()
	defer o.mu.Unlock()
	offer, ok := o.byTarget[resurrectionKey(divisionID, name)]
	return ok && nowMs <= offer.expiresMs
}

/*
================
put
================
*/
func (o *resurrectionOffers) put(divisionID, name string, offer resurrectionOffer) {
	o.mu.Lock()
	defer o.mu.Unlock()
	o.byTarget[resurrectionKey(divisionID, name)] = offer
}

/*
================
take

Consumes the offer; an expired one is consumed and reported absent.
================
*/
func (o *resurrectionOffers) take(divisionID, name string, nowMs int64) (resurrectionOffer, bool) {
	o.mu.Lock()
	defer o.mu.Unlock()
	key := resurrectionKey(divisionID, name)
	offer, ok := o.byTarget[key]
	delete(o.byTarget, key)
	return offer, ok && nowMs <= offer.expiresMs
}

/*
================
drop
================
*/
func (o *resurrectionOffers) drop(divisionID, name string) bool {
	o.mu.Lock()
	defer o.mu.Unlock()
	key := resurrectionKey(divisionID, name)
	_, ok := o.byTarget[key]
	delete(o.byTarget, key)
	return ok
}

/*
===============================================================================

PROPOSAL

===============================================================================
*/

/*
==================
proposeResurrection

The native skill effect arm for one recipient. The caller holds the division lock and
has already validated the target (0x3012 above word 0). Returns the prompt
for the recipient, or nothing when the player is not dead or already has a
proposal waiting.
==================
*/
func (rt *Runtime) proposeResurrection(division string, caster, recipient *enterworld.Character, skill enterworld.SkillRow, nowMs int64) []wire.Frame {
	if recipient == nil || enterworld.CharacterAlive(recipient) || recipient.DeletePending {
		return nil
	}
	if rt.resurrections.pending(division, recipient.Name, nowMs) ||
		rt.ProposalPending != nil && rt.ProposalPending(division, recipient.Name) {
		return nil
	}
	resu := skill.Abnormal
	if resurrectionLevelRefused(resu, recipient) {
		return nil
	}

	maxHP, maxMP, _, _ := rt.playerKeeperVitals(division, recipient)
	hp, mp := resurrectionVitals(skill.Heal, maxHP, maxMP)
	casterGID := enterworld.ObjectIDForCharacter(caster)
	rt.resurrections.put(division, recipient.Name, resurrectionOffer{
		casterGID: casterGID,
		exp:       resurrectionExp(recipient.LastExpLoss, resu.ResuExpPercent, recipient.PVPState() == 2),
		hp:        hp,
		mp:        mp,
		rmut:      resu.Rmut,
		expiresMs: nowMs + resurrectionAnswerWindowMs,
	})
	proposal := resurrectionProposalType
	if resu.Rmut != 0 {
		proposal = mutationProposalType
	}
	payload := wire.NewWriter(5).U8(proposal).U32(casterGID).Payload()
	return []wire.Frame{{Opcode: opInvitationProposal, Payload: payload}}
}

/*
==================
resurrectionLevelRefused

The native level cap of a resurrection rank (ResuMaxLevel): a target
above it is refused. The admission (skilltarget.go 0x3012), the area
candidates and the proposal all read it here.

Port-only, custom (#6114): a RuntimeOnly actor, such as a hired caravan
hunter, is exempt. It is built at the server's level cap
(wiring_caravanactors.go), above the best Chinese rank's 99, so the cap
made a dead hire unrevivable for every Chinese player. Players keep the
native cap.
==================
*/
func resurrectionLevelRefused(resu abnormal.SkillParams, target *enterworld.Character) bool {
	return aboveResurrectionCap(resu.ResuMaxLevel, target)
}

/*
==================
aboveResurrectionCap

Shared with area selection, which retains only the level limit.
==================
*/
func aboveResurrectionCap(capLevel uint32, target *enterworld.Character) bool {
	return capLevel != 0 && !target.RuntimeOnly && target.Level != nil && *target.Level > int64(capLevel)
}

/*
==================
resurrectionVitals

Natively, with a heal block, HP is word 0 plus word 1 percent of the
recipient's maximum and MP is word 2 plus word 3 percent. Each product is a
32-bit IMUL read unsigned, divided by -100 and truncated, then subtracted.
Without a heal block both are 0.
==================
*/
func resurrectionVitals(heal enterworld.SkillHeal, maxHP, maxMP int64) (hp, mp int64) {
	if !heal.Present {
		return 0, 0
	}
	share := func(percent uint32, maximum int64) int32 {
		product := percent * uint32(maximum)
		return int32(crtFtol(float64(product) / -100))
	}
	hp = int64(int32(heal.HP) - share(heal.HPPercent, maxHP))
	mp = int64(int32(heal.MP) - share(heal.MPPercent, maxMP))
	return hp, mp
}

/*
==================
resurrectionExp

Natively the recovered EXP is |char+0x1CE0| times word 1 percent,
held as a float and truncated. A murderer (PvP state, state+0xC, is 2)
gets half the percent.
==================
*/
func resurrectionExp(lastLoss int64, percent uint32, murderer bool) int64 {
	loss := int64(int32(lastLoss))
	if loss < 0 {
		loss = -loss
	}
	share := float32(float64(percent) / 100)
	if murderer {
		share = float32(float64(share) * 0.5)
	}
	exp := float32(float64(loss) * float64(share))
	return int64(math.Trunc(float64(exp)))
}

/*
===============================================================================

ANSWER

===============================================================================
*/

/*
==================
ResurrectionConsent

The resurrection lane on the shared 0x3393 answer (party.ConsentArm,
implemented structurally): the party router hands it the answer of any
player it holds a proposal for.
==================
*/
type ResurrectionConsent struct {
	rt *Runtime
}

/*
================
ResurrectionConsent

Returns the lane the composition root registers.
================
*/
func (rt *Runtime) ResurrectionConsent() *ResurrectionConsent {
	return &ResurrectionConsent{rt: rt}
}

/*
================
HasPendingInvite

Reports a proposal still inside its answer window.
================
*/
func (c *ResurrectionConsent) HasPendingInvite(divisionID, name string) bool {
	return c.rt.resurrections.pending(divisionID, name, c.rt.Now().UnixMilli())
}

/*
================
DropPendingInvite

Forgets the proposal for a character.
================
*/
func (c *ResurrectionConsent) DropPendingInvite(divisionID, name string) bool {
	return c.rt.resurrections.drop(divisionID, name)
}

/*
==================
ApplyConsent

Box kind 4 answers {1, button}; button 1 is yes. Any other answer consumes
the proposal and changes nothing, like the native transaction's zero
answer.
==================
*/
func (c *ResurrectionConsent) ApplyConsent(_ *transport.Session, divisionID string, actor *enterworld.Character, first, second uint8) {
	rt := c.rt
	if actor == nil {
		return
	}
	nowMs := rt.Now().UnixMilli()
	offer, ok := rt.resurrections.take(divisionID, actor.Name, nowMs)
	if !ok || first != 1 || second != 1 {
		return
	}
	actorFrames, peerFrames := rt.acceptResurrection(divisionID, actor.Name, offer, nowMs)
	if len(actorFrames) == 0 {
		return
	}
	if rt.PushCharacterFrames != nil {
		rt.PushCharacterFrames(divisionID, actor.Name, actorFrames)
	}
	if rt.PushDivisionPeerFrames != nil && len(peerFrames) > 0 {
		rt.PushDivisionPeerFrames(divisionID, actor.Name, peerFrames)
	}
}

/*
==================
ServerActorAcceptResurrection

Accepts any pending resurrection proposal for a dead RuntimeOnly actor,
reviving them in place and publishing the native revival frames to nearby
observers.
==================
*/
func (rt *Runtime) ServerActorAcceptResurrection(division, name string, nowMs int64) bool {
	c := rt.findCharacter(division, name)
	if c == nil || !c.RuntimeOnly {
		return false
	}
	offer, ok := rt.resurrections.take(division, c.Name, nowMs)
	if !ok {
		return false
	}
	actorFrames, peerFrames := rt.acceptResurrection(division, c.Name, offer, nowMs)
	if len(actorFrames) == 0 {
		return false
	}
	if rt.PushDivisionPeerFrames != nil && len(peerFrames) > 0 {
		rt.PushDivisionPeerFrames(division, c.Name, peerFrames)
	}
	return true
}

/*
==================
acceptResurrection

The native transaction for a yes. The player must still be dead; the revival itself is
reviveWhereDead, shared with the resurrection scroll.
==================
*/
func (rt *Runtime) acceptResurrection(division, name string, offer resurrectionOffer, nowMs int64) (actor, peers []wire.Frame) {
	unlock := rt.lockDivision(division)
	defer unlock()

	character := rt.findCharacter(division, name)
	if character == nil {
		return nil, nil
	}
	if offer.rmut != 0 {
		offer.fortressRole = rt.guildFortressRole(division, character)
	}
	var revived revivedWhereDead
	if !rt.deps.Update(character, "resurrection-accept", func() bool {
		if character.DeletePending || enterworld.CharacterAlive(character) {
			return false
		}
		revived = rt.reviveWhereDead(division, character, offer, nowMs)
		return true
	}) {
		return nil, nil
	}
	return rt.revivalFrames(division, character, revived, nowMs)
}

/*
==================
revivedWhereDead

What reviveWhereDead committed, for revivalFrames to publish.
==================
*/
type revivedWhereDead struct {
	at                                          simulation.Spawn
	vitals                                      []byte
	progression, recovery, effects, untouchable []wire.Frame
	refused                                     []wire.Frame // the rmut skill's refusal, the player's alone
}

/*
==================
reviveWhereDead

Revives a dead player where the corpse lies with 1 HP (the town teleport's in-place arm: every
revival also clears the recorded EXP loss), then adds the offer's EXP
(vfunc +0x170, a refund of the loss, outside the port's growth rates), HP
and MP (applySkillRecovery is ApplyReducedRecovery) and rmut skill. startRevivalSkill
starts it as an indirect cast. Callers hold the division lock, run
inside the character's Update and have checked the player is dead:
the transaction for a resurrection skill, the scroll's return condition for a resurrection scroll.
==================
*/
func (rt *Runtime) reviveWhereDead(division string, character *enterworld.Character, offer resurrectionOffer, nowMs int64) revivedWhereDead {
	var done revivedWhereDead
	var rmut enterworld.SkillRow
	hasRmut := false
	if skills := rt.deps.SkillData(); skills != nil && offer.rmut != 0 {
		rmut, hasRmut = skills.SkillByID(offer.rmut)
	}
	worldKey := simulation.WorldKey(division, character.Name)
	state := rt.Worlds.Update(worldKey,
		func() simulation.WorldState { return simulation.SeedWorldState(character) },
		func(world *simulation.WorldState) {
			world.MoveSegment = nil
			world.LifeRevision++
			world.Sitting = false
			world.PostureTransitionUntilMs = 0
		})
	writeBackWorld(character, state)
	rt.notePlacement(character, "revive-where-dead")
	character.World.MoveSegment = nil
	done.at = state.Spawn

	revived := int64(1)
	character.CurrentHP = &revived
	character.LastExpLoss = 0
	character.DeathKind = 0
	// Natively the transaction revives in place before applying the offered recovery.
	// Use the same protection owner as self-rebirth so expiry and replacement
	// cannot leave the player permanently protected or immediately vulnerable.
	done.untouchable = rt.grantReviveUntouchable(division, character, nowMs)
	done.vitals = enterworld.BuildVitalsRefreshPayload(character)

	if offer.exp > 0 && rt.RefundExperience != nil {
		done.progression, _ = rt.RefundExperience(character, offer.exp)
	}
	if offer.hp != 0 || offer.mp != 0 {
		frame, ok := rt.applySkillRecovery(division, character, offer.hp, offer.mp)
		if !ok {
			log.Warnf("action: revival of %s without its HP/MP: no combat stats", character.Name)
		} else if frame.Opcode != 0 {
			done.recovery = append(done.recovery, frame)
		}
	}
	if hasRmut {
		done.effects, done.refused = rt.startRevivalSkill(division, character, rmut, offer.fortressRole, nowMs)
	}
	return done
}

/*
================
startRevivalSkill

Starts a revival's rmut skill on the revived player as the reference server
does: an indirect cast, whose full check includes the replacement of the
buffs that outlived the death. Returns the installed effect's public frames,
or the refusal, which is the player's alone.
================
*/
func (rt *Runtime) startRevivalSkill(division string, character *enterworld.Character, skill enterworld.SkillRow, fortressRole uint8, nowMs int64) (public, refused []wire.Frame) {
	code := rt.contextSkillAdmission(division, character, skill, nowMs, nil, nil, admitExecution,
		admitContext{Indirect: true, FortressRole: fortressRole, RoleRead: true})
	if code == 0 && !rt.requestSelfEffectReplacement(division, character, skill) {
		code = revivalSkillReplacementRefusal
	}
	if code != 0 {
		return nil, offensiveRefusal(code).ActorPrivate
	}
	token := atomic.AddUint32(&rt.castTokenCounter, 1)
	public, ok := rt.commitCharacterEffect(division, character, skill, token, statuseffect.StateActive, false, EffectPresentation{Phase: 2}, nowMs)
	if !ok {
		log.Warnf("action: resurrection of %s could not install rmut skill %d", character.Name, skill.ID)
	}
	return public, nil
}

/*
==================
revivalFrames

After reviveWhereDead commits, still under the division lock: rebinds the
resident region, drops combat intent and builds the revived player's frames
and its observers'.
==================
*/
func (rt *Runtime) revivalFrames(division string, character *enterworld.Character, done revivedWhereDead, nowMs int64) (actor, peers []wire.Frame) {
	rt.bindResidentRegion(simulation.WorldKey(division, character.Name), nowMs)
	rt.ClearCombatIntent(division, character.Name)

	correction, vitals, life := rebirthFrames(enterworld.ObjectIDForCharacter(character), done.at, done.vitals)
	actor = append([]wire.Frame{correction, vitals, life}, done.untouchable...)
	actor = append(actor, done.progression...)
	actor = append(actor, done.recovery...)
	actor = append(actor, done.effects...)
	actor = append(actor, done.refused...)
	peers = append([]wire.Frame{correction, life}, done.untouchable...)
	peers = append(peers, done.effects...)
	return actor, peers
}
