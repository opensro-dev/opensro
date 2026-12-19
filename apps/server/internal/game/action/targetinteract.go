/*
===========================================================================

targetinteract.go - the 0x72CD target-interact dispatcher

One request opcode multiplexes pickups, basic attacks, skill commands,
buff cancellation and structure actions; this file classifies each and
hands it to the lane that owns it.

===========================================================================
*/

package action

import (
	"strings"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/simulation"
)

// flagActionBusyActionError is the busy refusal's error, v1.188's 0x4004
// as the mounted refusal sends it (mountedCommandError): v1.150 reads
// its low byte under notice category 0x19, which shows no text. The
// count is zero: the take's start emptied the command queue.
const flagActionBusyActionError = mountedCommandError

/*
==================
HandleTargetInteract

HandleTargetInteract is the single semantic owner of the multiplexed native
0x72CD opcode. Classification happens before strict decoding so one command
family can never fall through into another family's response conversation.
==================
*/
func (rt *Runtime) HandleTargetInteract(
	divisionID string,
	character *enterworld.Character,
	payload []byte,
) OpResult {
	unlock := rt.lockDivision(divisionID)
	defer unlock()
	// A Battle Arena fighter busy with a flag take or placement
	// (battleArenaFlagBusy): the reference server's busy dispatcher
	// answers every action command, a cancel included, with result 3
	// and error 0x4004 before it reads the command.
	if rt.battleArenaFlagBusy(divisionID, character) {
		notice := wire.NoticeActionState(0, flagActionBusyActionError)
		return OpResult{Frames: []wire.Frame{{Opcode: wire.OpActionState, Payload: notice.Encode()}}}
	}
	if queued, accepted := rt.queueObjectAction(divisionID, character, payload); accepted {
		// A skill command the queue answered (queued or refused) was
		// handled all the same: it gives up a pending suit change.
		if wire.ClassifyTargetActionLane(payload) == wire.TargetActionSkill {
			rt.cancelJobDress(divisionID, character)
		}
		return queued
	}
	previous := rt.captureActionSession(divisionID, character)
	lane := wire.ClassifyTargetActionLane(payload)
	result := rt.handleTargetInteractLocked(divisionID, character, payload, rt.Now().UnixMilli(), rt.handlerDoors(), true)
	switch lane {
	case wire.TargetActionBasicAttack, wire.TargetActionFollow, wire.TargetActionSkill:
		result = rt.publishActionSession(divisionID, character, result, previous)
	}
	if lane == wire.TargetActionSkill {
		// The native skill command clears a pending suit change once the
		// command has been handled, refused or not.
		rt.cancelJobDress(divisionID, character)
	}
	return result
}

/*
================
handleTargetInteractLocked

Keep admission, continuation replacement and the private action-state reply
inside the same division transaction.

nowMs is the command's world instant. A press from the network takes the
wall clock; a press the action queue replays at the close of the previous
action takes that tick's time. The reference server times a command from
the tick count it starts on (#4739). Starting the replayed press on the
wall clock instead put its start some milliseconds past the tick, so its
start + casting + duration close always fell just after a tick and every
queued skill lasted one tick more (plus any tick lag, rounded up).

networkPress separates the two callers: only a press the client just sent
may be answered with the invalid-target error when its named target is
already dead (#5687). The queue's replay is a continuation, and the
reference server answers nothing for it (#5679).
================
*/
func (rt *Runtime) handleTargetInteractLocked(divisionID string, character *enterworld.Character, payload []byte, nowMs int64, doors characterDoors, networkPress bool) OpResult {
	switch wire.ClassifyTargetActionLane(payload) {
	case wire.TargetActionFollow:
		request, err := wire.DecodeFollowTarget(payload)
		if err != nil {
			return OpResult{DiagnosticRefusal: "follow-malformed"}
		}
		return rt.beginFollow(divisionID, character, request, nowMs)

	case wire.TargetActionBasicAttack:
		// Client 692CB0 emits family 1 for an attack; family 3 belongs to Trace.
		// A malformed attack must not answer or release the pickup latch.
		engage, err := wire.DecodeBasicAttackEngage(payload)
		if err != nil {
			return OpResult{DiagnosticRefusal: "basic-attack-malformed"}
		}

		snapshot := rt.characterSnapshotCast(divisionID, character)
		if snapshot == nil || snapshot.DeletePending || snapshot.NativeTeleportMode == 1 {
			return OpResult{DiagnosticRefusal: "character-unavailable"}
		}
		if mountedOnCOS(snapshot) {
			return mountedCommandRefusal()
		}
		if stand, seated := rt.standForSeatedCommand(divisionID, character, nowMs); seated {
			return stand
		}

		return rt.beginBasicAttack(divisionID, character, engage, nowMs, doors)

	case wire.TargetActionSkill:
		// Client 6FCD50 flags 00/01 and 878100 flag 02 share this
		// discriminator. Malformed 0x04-family bytes remain skill-owned and
		// fail closed without emitting pickup frames.
		cast, err := wire.DecodeSkillAction(payload)
		if err != nil {
			return OpResult{}
		}

		snapshot := rt.characterSnapshotCast(divisionID, character)
		if snapshot == nil || snapshot.DeletePending || snapshot.NativeTeleportMode == 1 {
			return OpResult{}
		}
		if mountedOnCOS(snapshot) {
			return mountedCommandRefusal()
		}
		if stand, seated := rt.standForSeatedCommand(divisionID, character, nowMs); seated {
			return stand
		}

		// Natively a masked player (msch 1) has only its basic attack; every
		// skill command, instant ones included (the dispatch runs state 0 too),
		// answers 0x3030 once the skill itself resolves (0x3003).
		if snapshot.TransformMode == 1 {
			if source := rt.deps.SkillData(); source != nil {
				if _, ok := source.SkillByID(cast.ActionId); !ok {
					return offensiveRefusal(0x3003)
				}
			}
			return offensiveRefusal(0x3030)
		}

		// The native dispatch serves non-attack activity skills before touching the
		// command queue. Instant imbues preserve the current attack/approach.
		if source := rt.deps.SkillData(); source != nil {
			if skill, ok := source.SkillByID(cast.ActionId); ok && instantActivitySkill(skill) {
				return rt.acceptInstantSelfEffect(divisionID, character, snapshot, cast, skill)
			}
		}

		// The native command step admits
		// a skill command with mask 0x37 (cooldown, replacement, equipment,
		// resources, ammunition) before it touches the queue, busy or not: a
		// refused press answers its error and the running attack, its swing and
		// its continuation stay untouched. Auto-attack is always mid-swing, so
		// skipping this while an action is open dropped the attack whenever a
		// cooling-down skill was pressed.
		if source := rt.deps.SkillData(); source != nil {
			if skill, ok := source.SkillByID(cast.ActionId); ok &&
				!isPinnedBaseAttack(snapshot, skill.Codename) {
				if code := rt.skillAdmission(
					divisionID,
					snapshot,
					skill,
					nowMs,
					nil,
					nil,
					admitCommand,
				); code != 0 {
					return offensiveRefusal(code)
				}
			}
		}

		return rt.dispatchRetainingAttack(divisionID, character, snapshot, cast, nowMs, doors, networkPress)

	case wire.TargetActionFortressStructure:
		// 692CB0's CICATStruct [02][01][01][gid] form is retail-valid,
		// but this gateway does not yet own spawned siege-structure HP/action
		// state. Keep it isolated and silent rather than aliasing bare cancel
		// or pickup. Decode here so the exact wire remains exercised.
		if _, err := wire.DecodeFortressStructureInteract(payload); err != nil {
			return OpResult{}
		}

		return OpResult{}

	case wire.TargetActionCancelActiveEffect:
		// CIFMagicStateBoard and CIFDelayInfo both enter this generic effect
		// session. The native cancel passes reference+4 (skill ID), not reference+8
		// (group), to the active-buff lookup's active-command+8 comparison. The optional token
		// narrows that exact skill match; zero is a token wildcard only.
		request, err := wire.DecodeCancelActiveEffectRequest(payload)
		if err != nil || character == nil {
			return OpResult{}
		}

		snapshot := rt.characterSnapshot(divisionID, character)
		if snapshot == nil || snapshot.DeletePending {
			return OpResult{}
		}

		skills := rt.deps.SkillData()
		if skills != nil {
			if row, known := skills.SkillByID(request.EffectID); known {
				rt.effects.RequestVoluntaryStop(
					divisionID, snapshot.Name, row.ID, request.InstanceToken,
				)
			}
		}

		// This command completes independently of the retained combat queue.
		// The native action response reports that queue's actual count; effect teardown later emits
		// B6A0. Zero here would make an unrelated buff cancel hide auto-attack.
		state := wire.ReleaseActionState()
		state.State = rt.actionQueueCount(divisionID, snapshot.Name)
		return OpResult{
			Frames: []wire.Frame{
				{
					Opcode:  wire.OpActionState,
					Payload: state.Encode(),
				},
			},
		}

	case wire.TargetActionCancel, wire.TargetActionGroundItemPickup:
		// Continue below in the pickup/approach owner.
	default:
		// Unknown 0x72CD bytes have no conversation owner. Emitting B2CD/B06D
		// here would falsely mutate the pickup lifecycle.
		return OpResult{}
	}

	request, err := wire.DecodeTargetInteract(payload)
	if err != nil {
		return pickupRefusal(wire.ErrCodeInvalidRequest)
	}

	if character == nil {
		return pickupRefusal(wire.ErrCodeInvalidRequest)
	}

	snapshot := rt.characterSnapshot(divisionID, character)
	if snapshot == nil || snapshot.DeletePending || snapshot.NativeTeleportMode == 1 {
		return pickupRefusal(wire.ErrCodeInvalidRequest)
	}

	pendingKey := grounditem.PendingKey(divisionID, character.Name)

	if request.Cancel {
		rt.Pending.Clear(pendingKey)
		return rt.cancelObjectAction(divisionID, character, snapshot)
	}

	groundItem, ok := rt.characterGround(divisionID, snapshot, request.Gid)
	if !ok {
		// Already picked / despawned: native "Cannot find target" (01:03).
		rt.Pending.Clear(pendingKey)
		return pickupRefusal(wire.ErrCodeTargetGone)
	}

	if groundItem.OwnerJID != 0 &&
		groundItem.OwnerJID != enterworld.ObjectIDForCharacter(snapshot) &&
		!rt.ownedDropShared(divisionID, snapshot.Name, groundItem) {
		rt.Pending.Clear(pendingKey)
		// The native pickup owner gate (0x1812): the drop is another's for now.
		return pickupRefusal(wire.ErrCodeLockedByOther)
	}

	// Port-only (forge.go, issue #1980): a bound forged drop is its
	// forger's for good, not just for the reservation window.
	if groundItem.ForgeBound && !strings.EqualFold(groundItem.DroppedBy, snapshot.Name) {
		rt.Pending.Clear(pendingKey)
		return pickupRefusal(wire.ErrCodeLockedByOther)
	}

	now := rt.Now()
	worldKey := simulation.WorldKey(divisionID, character.Name)

	if pending, armed := rt.Pending.Peek(pendingKey); armed && pending.ItemGid == request.Gid {
		matured, remaining := rt.Pending.TakeMatured(pendingKey, request.Gid, now)
		if !matured {
			// A duplicate interact while the server-owned travel is in flight is
			// silent. The simulation tick, not another client request, owns maturity.
			return OpResult{
				Pending: &PendingPickup{
					ItemGid: request.Gid,
					Eta:     remaining,
				},
			}
		}
	}

	// A matured timer is not proof of arrival. Re-read the authoritative live
	// position before every execute attempt so clipping, restarts, or any future
	// movement correction cannot grant remote loot.
	live := rt.liveSpawn(worldKey, snapshot, now.UnixMilli())
	from := grounditem.Point{
		RegionID: live.RegionID,
		X:        float32(live.X),
		Z:        float32(live.Z),
	}

	if !grounditem.SameWorld(from, groundItem.Position) {
		rt.Pending.Clear(pendingKey)
		// Another plane: the presser's world holds no such object, the
		// same answer the native pickup check seeds (3) before its lookup resolves nothing.
		return pickupRefusal(wire.ErrCodeTargetGone)
	}

	// A valid pickup replaces pursuit. Its own approach is now the sole
	// movement owner; the next action tick must not steer back to a player.
	stopped := rt.stopFollowMovement(divisionID, character, snapshot)
	rt.ClearCombatIntent(divisionID, character.Name)
	// Pickup already owns its arm/release replies. Transfer publication as
	// well as pursuit so combat retirement cannot release an active pickup.
	rt.actionSessions.Delete(worldKey)

	worldSnapshot := rt.Worlds.Snapshot(worldKey, func() simulation.WorldState {
		return simulation.SeedWorldState(snapshot)
	})
	approach := grounditem.PlanApproach(from, groundItem.Position, worldSnapshot.MovementMode)
	if !approach.InRange {
		return prependOpResult(stopped, rt.armApproach(divisionID, worldKey, pendingKey, character, groundItem, approach, now, rt.handlerDoors()))
	}

	// In range: a stale pending for another gid is superseded.
	rt.Pending.Clear(pendingKey)

	return prependOpResult(stopped, rt.grantPickup(divisionID, worldKey, character, snapshot, groundItem, rt.handlerDoors()))
}

// skillRoute names the owner a pressed skill goes to, in dispatch order.
type skillRoute uint8

const (
	skillRouteOffensive skillRoute = iota
	skillRouteDuplicate
	skillRouteCapture
	skillRoutePosition
	skillRouteMirage
	skillRouteDiscordWave
	skillRouteTaunt
	skillRouteSupport
	skillRouteTimedTarget
	skillRouteTimedSelf
	skillRoutePartyBuff
	skillRouteWall
	skillRouteStatusCast
	skillRouteAreaBurst
	skillRouteTrap
)

/*
================
routeSkillCommand

The owner of a skill row's press, the first that claims its shape; an
unclaimed row is an offensive skill.
================
*/
func routeSkillCommand(skill enterworld.SkillRow) skillRoute {
	switch {
	case skill.Duplicate.Pinned:
		return skillRouteDuplicate
	case skill.MonsterCapture.Pinned:
		return skillRouteCapture
	case skill.PositionEffect.Pinned:
		return skillRoutePosition
	// Discord Wave: a friendly-targeted hostility cut (discordwave.go).
	case skill.Threat.Decrease && !skill.TargetRequired:
		return skillRouteMirage
	case skill.Threat.Decrease:
		return skillRouteDiscordWave
	case skill.Threat.Only && !skill.TargetRequired:
		return skillRouteTaunt
	// Untargeted party-area heals, heals over time and resurrections: their
	// action vector is the native party selection.
	case skill.Recovery.PartyResurrectPinned || skill.Recovery.PartyHealPinned || skill.Recovery.LowestHealPinned ||
		skill.Recovery.HealOverTimePinned:
		return skillRouteSupport
	case skill.Recovery.SelfFlatPinned ||
		(skill.Heal.Present || skill.Abnormal.AdmitDeadParty) && skill.TargetRequired ||
		skill.Abnormal.CurePresent():
		return skillRouteSupport
	case skill.TimedEffect.Pinned && skill.TimedEffect.Targeted:
		return skillRouteTimedTarget
	case skill.TimedEffect.Pinned || skill.Concealment.Pinned:
		return skillRouteTimedSelf
	case skill.Aura.Present && (skill.BuffModifiers.Present() || skill.Aura.Eshp):
		return skillRoutePartyBuff
	case skill.Wall.Pinned:
		return skillRouteWall
	case skill.StatusCast && !skill.TargetRequired:
		return skillRouteStatusCast
	case skill.AreaBurst && !skill.TargetRequired:
		return skillRouteAreaBurst
	case skill.CombatTrap.Pinned || skill.TrapField.Pinned:
		return skillRouteTrap
	}
	return skillRouteOffensive
}

/*
================
SkillPressHandled

Whether pressing the skill reaches an owner that runs it, checked in the
press's own order: the instant activity skills (imbues, instant self
effects) the press runs before routing, a claimed shape, or an offensive
skill resolveOffensiveSkill admits by shape. The website's catalogue reads
it; a press can still be refused for the moment (target, weapon, posture).
================
*/
func SkillPressHandled(source enterworld.SkillDataSource, skill enterworld.SkillRow) bool {
	if instantActivitySkill(skill) && !skill.ChainSub {
		return true
	}
	if routeSkillCommand(skill) != skillRouteOffensive {
		return true
	}
	_, immediate := enterworld.OffensiveSequence(source, skill.ID)
	return offensiveShapeAdmitted(skill, immediate)
}

/*
================
offensiveShapeAdmitted

resolveOffensiveSkill's shape gate: an immediate sequence (immediate:
OffensiveSequence admitted the row), a periodic attack or a taunt, of a
skill with a group.
================
*/
func offensiveShapeAdmitted(skill enterworld.SkillRow, immediate bool) bool {
	return skill.Group != 0 && (immediate || skill.TimedEffect.Periodic.Pinned || skill.Threat.Only)
}

/*
================
dispatchSkillCommand

The admitted skill command's owner. Each owner may still refuse (busy
caster, posture, target): dispatchRetainingAttack restores the replaced
attack when it does.
================
*/
func (rt *Runtime) dispatchSkillCommand(divisionID string, character, snapshot *enterworld.Character, cast wire.SkillAction, now int64, doors characterDoors, networkPress bool) OpResult {
	source := rt.deps.SkillData()
	if source == nil {
		return rt.acceptSkillCast(divisionID, character, snapshot, cast, now)
	}
	skill, ok := source.SkillByID(cast.ActionId)
	if !ok || isPinnedBaseAttack(snapshot, skill.Codename) {
		return rt.acceptSkillCast(divisionID, character, snapshot, cast, now)
	}
	switch routeSkillCommand(skill) {
	case skillRouteDuplicate:
		return rt.acceptDuplicate(divisionID, character, snapshot, cast, skill, now)
	case skillRouteCapture:
		return rt.acceptMonsterCapture(divisionID, character, snapshot, cast, skill, now)
	case skillRoutePosition:
		return rt.acceptPositionSkill(divisionID, character, snapshot, cast, skill, now)
	case skillRouteMirage:
		result, _ := rt.acceptMirage(divisionID, character, snapshot, cast, skill, now, nil, doors)
		return result
	case skillRouteDiscordWave:
		return rt.acceptDiscordWave(divisionID, character, snapshot, cast, skill, now)
	case skillRouteTaunt:
		return rt.acceptUntargetedTaunt(tauntCast{division: divisionID, character: character, snapshot: snapshot, skill: skill, now: now, doors: doors}, cast)
	case skillRouteSupport:
		return rt.acceptSupportSkill(divisionID, character, snapshot, cast, skill, now)
	case skillRouteTimedTarget:
		return rt.acceptTimedTargetEffect(divisionID, character, snapshot, cast, skill, now)
	case skillRouteTimedSelf:
		result, _ := rt.acceptTimedSelfEffect(divisionID, character, snapshot, cast, skill, now, nil, doors)
		return result
	case skillRoutePartyBuff:
		return rt.acceptPartyBuff(divisionID, character, snapshot, cast, skill, now)
	case skillRouteWall:
		return rt.acceptWall(divisionID, character, snapshot, cast, skill, now)
	case skillRouteStatusCast:
		result, _ := rt.acceptUntargetedStatusCast(divisionID, character, snapshot, cast, skill, now, nil, doors)
		return result
	case skillRouteAreaBurst:
		return rt.acceptAreaBurst(divisionID, character, snapshot, cast, skill, now)
	case skillRouteTrap:
		result, _ := rt.acceptCombatTrap(divisionID, character, snapshot, cast, skill, now, nil, doors)
		return result
	}
	return rt.beginOffensiveSkill(divisionID, character, snapshot, cast, now, doors, networkPress)
}

/*
================
dispatchRetainingAttack

The native command step never lets a refused command touch the queue: the attack it would
have replaced keeps swinging, its continuation keeps its place. Owners here
refuse after the intent is cleared (an open action, a seated or masked
caster, a vanished target), so a refused or empty answer that installed no
command of its own puts the running attack and its queued continuation back.
Only movement and an accepted command end auto-attack.
================
*/
func (rt *Runtime) dispatchRetainingAttack(divisionID string, character, snapshot *enterworld.Character, cast wire.SkillAction, nowMs int64, doors characterDoors, networkPress bool) OpResult {
	key := simulation.WorldKey(divisionID, snapshot.Name)
	prior, attacking := rt.combatIntentFor(divisionID, snapshot.Name)
	session, published := rt.actionSessions.Load(key)
	rt.ClearCombatIntent(divisionID, snapshot.Name)
	result := rt.dispatchSkillCommand(divisionID, character, snapshot, cast, nowMs, doors, networkPress)
	if rt.ComboResume && attacking {
		rt.rememberBasic(divisionID, snapshot.Name, prior.basicTarget())
	}
	if !attacking || !commandRefused(result) {
		return result
	}
	if _, replaced := rt.combatIntentFor(divisionID, snapshot.Name); replaced {
		return result
	}
	rt.setCombatIntent(prior)
	if published {
		rt.actionSessions.Store(key, session)
	}
	return result
}

/*
================
commandRefused

A refusal installs nothing: a diagnostic, a lone skill error (B245 [2, code])
or no answer at all. Anything published to others or a pending pickup is an
accepted command.
================
*/
func commandRefused(result OpResult) bool {
	if result.DiagnosticRefusal != "" {
		return true
	}
	if len(result.Broadcast) != 0 || len(result.Recipients) != 0 || len(result.Around) != 0 || result.Pending != nil {
		return false
	}
	for _, frame := range result.Frames {
		if frame.Opcode != wire.OpSkillCastResult || len(frame.Payload) == 0 || frame.Payload[0] != 2 {
			return false
		}
	}
	return true
}
