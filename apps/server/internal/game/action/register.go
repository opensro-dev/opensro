/*
===========================================================================

register.go - session-bound gameplay transport registration and publication

All action lanes resolve the same authenticated character authority before
calling gameplay handlers and publish complete ordered response batches.

===========================================================================
*/
package action

import (
	"encoding/json"
	"fmt"
	"strings"
	"sync/atomic"
	"time"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/achievement"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/macro"
	"opensro.online/server/internal/game/restriction"
	"opensro.online/server/internal/game/social/guild"
	"opensro.online/server/internal/game/title"
	"opensro.online/server/internal/game/world/pharaohtemple"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/transport"
)

// requestOpHoldLabel names a slow request hold by its opcode, beside the
// gate's own "requestOp" row (#4587: sixteen requestOp holds up to 573 ms
// on the live shard carried no clue which request kept the gate).
const requestOpHoldLabel = "requestOp.0x%04X"

// Register wires this runtime's handlers onto the hub: 0x706D item
// operations, 0x72CD ground-item interact, 0x75BD selected-item use,
// 0x745A object select, and its 0x74B3 selected-target release.
// The runtime's deps MUST
// be the same instance enterworld.Register ran with - both lanes resolve
// characters through it, and separate instances would hold separate
// *Character pointers whose mutations diverge.
//
// The Runtime carries the division ground registry; hand its TickHook to
// the simulation Ticker for the TTL sweep and its GroundRefItemCodenames to
// Deps.ExtraRefItemCodenames. When the codename seam matters (bootstrap
// must name the division drops), build the Runtime and attach its seam to
// the shared deps pointer - and register the ONE
// runtime everything else (AttachGround, the tick hook) was built around;
// a second NewRuntime would fork the ground-item plane:
//
//	textdata, _ := enterworld.LoadTextdataCatalogs(textdataDir)
//	deps, _ := enterworld.NewDevDeps(enterworld.DevPaths{RosterPath: characterAuthorityCatalog}, textdata)
//	actions := action.NewRuntime(deps, deps.MonsterState)
//	deps.ExtraRefItemCodenames = actions.GroundRefItemCodenames
//	enterworld.Register(ts.Hub, deps)
//	actions.Register(ts.Hub)
/*
================
Register
================
*/
func (rt *Runtime) Register(hub *transport.Hub) {
	hub.Handle(opArenaDecision, rt.hubHandler(hub, rt.HandleArenaDecision))
	hub.Handle(OpCaravanHireRequest, rt.hubHandler(hub, rt.HandleCaravanHire))
	// 0x7FD2 attendance check-in (attendance.go; port-only, silent while off).
	hub.Handle(wire.OpAttendanceCheckIn, rt.hubHandler(hub, rt.HandleAttendanceCheckIn))
	// 0x7FDA Unique History (uniquehistory.go; port-only, silent while off).
	hub.Handle(wire.OpUniqueHistoryRequest, rt.hubHandler(hub, rt.HandleUniqueHistoryRequest))
	// 0x74DF Temple area Point window ask (temple_reputation.go; port-only, silent while off).
	hub.Handle(pharaohtemple.OpTempleReputationRequest, rt.hubHandler(hub, rt.HandleTempleReputationRequest))
	// 0x7FDB/0x7FDD title window ask and wear choice (titles.go;
	// later-native titles on port-carried frames, game/title).
	hub.Handle(title.OpTitleWindowRequest, rt.hubHandler(hub, rt.HandleTitleWindowRequest))
	hub.Handle(title.OpTitleChoose, rt.hubHandler(hub, rt.HandleTitleChoose))
	// 0x7FE0 Achievement page ask (achievement_window.go; later-native
	// achievements on a port-carried frame, game/achievement).
	hub.Handle(achievement.OpAchievementWindowRequest, rt.hubHandler(hub, rt.HandleAchievementWindowRequest))
	// 0x7FDC Dynamic Ranking (dynamicranking.go; port-only, silent while off).
	hub.Handle(wire.OpDynamicRankingRequest, rt.hubHandler(hub, rt.HandleDynamicRankingRequest))
	// 0x7FE1 ranked duel queue (pvpduel.go; port-only, silent while off).
	hub.Handle(wire.OpPvpDuelRequest, rt.hubHandler(hub, rt.HandlePvpDuelRequest))
	// 0x7FE2 an event call's join link (eventcall.go; port-only, silent while off).
	hub.Handle(wire.OpEventJoinRequest, rt.eventLinkHandler(hub))
	// 0x7554 SRO Macro settings (macro.go; port-only, silent while off).
	hub.Handle(macro.OpRequest, rt.hubHandler(hub, rt.HandleMacroRequest))
	rt.registerDeparture(hub)
	rt.registerMall(hub)
	rt.registerCrest(hub)
	rt.registerAmmoReload(hub)
	rt.registerMarket(hub)
	hub.Handle(0x7341, rt.hubHandler(hub, rt.HandleBerserk))
	hub.Handle(0x7495, rt.hubHandler(hub, rt.HandlePortal))
	hub.Handle(opFortressInteraction, rt.hubHandler(hub, rt.HandleFortressInteraction))
	hub.Handle(opFortressReturn, rt.hubHandler(hub, rt.HandleFortressReturn))
	hub.Handle(opNpcRepairRequest, rt.hubHandler(hub, rt.HandleNpcRepair))
	hub.Handle(opJobJoinRequest, rt.hubHandler(hub, rt.HandleJobJoin))
	hub.Handle(opJobWithdrawRequest, rt.hubHandler(hub, rt.HandleJobWithdraw))
	hub.Handle(opJobAliasRequest, rt.hubHandler(hub, rt.HandleJobAlias))
	hub.Handle(opPetNameRequest, rt.hubHandler(hub, rt.HandlePetName))
	hub.Handle(opJobRankRequest, rt.hubHandler(hub, rt.HandleJobRank))
	hub.Handle(opJobOutcomeRequest, rt.hubHandler(hub, rt.HandleJobOutcome))
	hub.Handle(opJobPrevInfoRequest, rt.hubHandler(hub, rt.HandleJobPrevInfo))
	hub.Handle(opGuildLevelUpRequest, rt.hubHandler(hub, rt.HandleGuildLevelUp))
	hub.Handle(opMercenaryAttribute, rt.hubHandler(hub, rt.HandleMercenaryAttribute))
	hub.Handle(opMercenaryDismiss, rt.hubHandler(hub, rt.HandleMercenaryDismiss))
	hub.Handle(opGuildMasterLeave, rt.hubHandler(hub, rt.HandleGuildMasterLeave))
	hub.Handle(opGuildCompensation, rt.hubHandler(hub, rt.HandleGuildCompensation))
	hub.Handle(opGuildCompensationPay, rt.hubHandler(hub, rt.HandleGuildCompensationClaim))
	hub.Handle(opGuildMasterRelease, rt.hubHandler(hub, rt.HandleGuildMasterRelease))
	hub.Handle(opGuildBallot, rt.hubHandler(hub, rt.HandleGuildBallot))
	hub.Handle(opGuildVoteJoin, rt.hubHandler(hub, rt.HandleGuildVoteParticipate))
	hub.Handle(opGuildStorageOpen, rt.hubHandler(hub, rt.HandleGuildStorageOpen))
	hub.Handle(opGuildStorageList, rt.hubHandler(hub, rt.HandleGuildStorageList))
	hub.Handle(opGuildStorageClose, rt.hubHandler(hub, rt.HandleGuildStorageClose))
	hub.Handle(0x72dd, rt.hubHandler(hub, rt.HandleReturnCancel))
	hub.Handle(wire.OpCountJobUse, rt.hubHandler(hub, rt.HandleCountJobUse))
	hub.Handle(wire.OpCosBehaviorRequest, rt.hubHandler(hub, rt.HandleCosBehavior))
	hub.Handle(0x77e7, rt.hubHandler(hub, rt.HandleRetailBuyback))
	hub.Handle(opShopBuyback, rt.hubHandler(hub, rt.HandleBuyback))
	hub.Handle(wire.OpItemMoveRequest, rt.dropRestrictedHandler(hub, rt.HandleItemMove))
	hub.Handle(wire.OpExchangeRequest, rt.restrictedHandler(hub, transport.CommandRestrictionTrade, rt.HandleExchangeRequest))
	hub.Handle(wire.OpExchangeConfirm, rt.hubHandler(hub, rt.HandleExchangeConfirm))
	hub.Handle(wire.OpExchangeApprove, rt.hubHandler(hub, rt.HandleExchangeApprove))
	hub.Handle(wire.OpExchangeCancel, rt.hubHandler(hub, rt.HandleExchangeCancel))
	hub.Handle(wire.OpStallCreate, rt.stallCreateHandler(hub))
	hub.Handle(wire.OpStallClose, rt.hubHandler(hub, rt.HandleStallClose))
	hub.Handle(wire.OpStallVisit, rt.restrictedHandler(hub, transport.CommandRestrictionTrade, rt.HandleStallVisit))
	hub.Handle(wire.OpStallLeave, rt.hubHandler(hub, rt.HandleStallLeave))
	hub.Handle(wire.OpStallBuy, rt.hubHandler(hub, rt.HandleStallBuy))
	hub.Handle(wire.OpStallEdit, rt.hubHandler(hub, rt.HandleStallEdit))
	hub.Handle(wire.OpStallNetworkSearch, rt.restrictedHandler(hub, transport.CommandRestrictionTrade, rt.HandleStallNetworkSearch))
	hub.Handle(wire.OpStallNetworkBuy, rt.hubHandler(hub, rt.HandleStallNetworkBuy))
	hub.Handle(wire.OpTargetInteract, rt.hubHandler(hub, rt.HandleTargetInteract))
	hub.Handle(wire.OpItemUseRequest, rt.hubHandler(hub, rt.HandleItemUse))
	// 0x7178 answers a Guild Recall Scroll's summon (guildrecall.go).
	hub.Handle(guild.OpGuildRecallAnswer, rt.hubHandler(hub, rt.HandleGuildRecallAnswer))
	hub.Handle(wire.OpCosCommandRequest, rt.cosCommandHubHandler(hub))
	hub.Handle(wire.OpCosRideRequest, rt.hubHandler(hub, rt.HandleCosRide))
	hub.Handle(opCosCancelRequest, rt.hubHandler(hub, rt.HandleCosCancel))
	hub.Handle(opCosTerminateRequest, rt.hubHandler(hub, rt.HandleCosTerminate))
	hub.Handle(opCosSellRequest, rt.hubHandler(hub, rt.HandleCosSell))
	hub.Handle(wire.OpLocalRebirthRequest, rt.hubHandlerPrepared(hub, rt.HandleLocalRebirth, rt.prepareLocalRebirth))
	hub.Handle(wire.OpVisualFlagsRequest, rt.hubHandler(hub, rt.HandleVisualFlags))
	// 0x745A object select/interact rides its own glue (select.go): its
	// refusals are silent - the B06D error channel below would be a wrong
	// conversation for a select.
	rt.registerObjectSelect(hub)
	// 0x7753 toggles Capture the Flag registration (flagwar.go).
	hub.Handle(wire.OpFlagWarRegisterRequest, rt.hubHandler(hub, rt.HandleFlagWarRegister))
	// 0x74D3 applies for or cancels a Battle Arena application
	// (battlearena.go; port-only, silent while SRO_BATTLE_ARENA is off).
	hub.Handle(wire.OpBattleArenaRequest, rt.hubHandler(hub, rt.HandleBattleArenaRequest))
	// 0x74B3 releases only the exact selection recorded by 0x745A and
	// answers retail's 0xB4B3 mode-1 close sweep.
	rt.registerTargetRelease(hub)
	// 0x7338 is the generic CIFNPCTalk action multiplexer. It must be
	// registered exactly once even when Gacha content is unavailable: talk,
	// shop and storage are independent actions on the same opcode.
	rt.registerNpcAction(hub)
	rt.registerStorage(hub)
	rt.registerNpcDialogResponse(hub)
	hub.Handle(wire.OpRebirthPointAppointRequest, rt.hubHandler(hub, rt.HandleRebirthPointAppointment))
	// 0x34C6 is the party leader's summon into an instanced world
	// (party_summon.go; the later client's staged request bytes).
	hub.Handle(opPartySummonRequest, rt.hubHandler(hub, rt.HandlePartySummon))
	// 0x751D/0x7519/0x751B/0x751C are the Forgotten World attendants'
	// instance exit and party recall (temple_attendant.go; behind
	// SRO_FORGOTTEN_WORLD_ENTRY, silent while off).
	hub.Handle(opTempleAttendantExit, rt.hubHandler(hub, rt.HandleTempleAttendantExit))
	hub.Handle(opTempleRecallRosterRequest, rt.hubHandler(hub, rt.HandleTempleRecallRoster))
	hub.Handle(opTempleRecallPickRequest, rt.hubHandler(hub, rt.HandleTempleRecallPick))
	hub.Handle(opTempleRecallAnswerRequest, rt.hubHandler(hub, rt.HandleTempleRecallAnswer))
	// Gacha's roll request shares this runtime's selected NPC, inventory
	// authority and per-division operation lock. Generic 0x7338 is registered
	// above by the NPC owner, never conditionally by this child feature.
	// Detached/unit runtimes may intentionally omit reference data. Production
	// composition calls ConfigureGacha and therefore admits both opcodes.
	if rt.GachaCatalog != nil {
		rt.registerGacha(hub)
	}
	if rt.Alchemy != nil {
		rt.registerAlchemy(hub)
		rt.registerAvatarBless(hub)
	}
}

// opFunc is one transport-free runtime operation.
/*
================
opFunc
================
*/
type opFunc func(divisionID string, character *enterworld.Character, payload []byte) OpResult

/*
================
hubHandler

Adapts a runtime operation onto the hub: resolve the bound character
(never trust client-supplied names on later frames), run the op, answer
the acting session, and fan the broadcast frames to source observers -
the origin excluded, it already holds its own burst.

A request that arrives while the session's scene is loading is never
executed: its world is being rebuilt, and an answer computed against it
would land in a world that never asked (a mall projection after the
bootstrap reset the mall: "Unexpected mall projection"). Every scene
reset (entry, relocation, recall, a return) begins loading, and only the
client's game-ready (0x3012) ends it server-side - but the client retires
its loading screen on its own send, so it can already hold a pending
answer when the request gets here. The refusal therefore still answers,
with the opcode's native failure frame (sceneLoadingRefusal), so that
pending retires the way any refused request retires it; a bootstrap
later rebuilds the state the refusal left alone. Opcodes with no failure
conversation hold no pending answer and stay silent.
================
*/
func (rt *Runtime) hubHandler(hub *transport.Hub, op opFunc) transport.HandlerFunc {
	return rt.hubHandlerPrepared(hub, op, nil)
}

/*
================
restrictedHandler

The command-restriction gate at the message door: while the session
carries the named restriction, the request dies here after the
restriction notice (restriction.Report), before any binding or scene
work, as the native check drops the request in the server's message
handling. The exchange request, the stall's creation and its visit,
and the Open Market's opening answer to the trade kind.
================
*/
func (rt *Runtime) restrictedHandler(hub *transport.Hub, kind uint8, op opFunc) transport.HandlerFunc {
	inner := rt.hubHandler(hub, op)
	return func(s *transport.Session, opcode uint16, payload []byte) {
		if restriction.Report(s, kind) {
			return
		}
		inner(s, opcode, payload)
	}
}

/*
================
stallCreateHandler

The stall create's two restriction dealings (#5746). The trade kind
gates it at the door, exactly as restrictedHandler gates the other
trade operations. The chat kind does not gate: a chat-restricted host
still opens the stall, but under the sanctioned title (the native
title replacement, handleStallCreate) - so the chat flag rides into
the operation instead of dropping the request. The chat read sends no
notice: Report's notice belongs to the gate conversation, and the
sanctioned host's answer is the stall itself.
================
*/
func (rt *Runtime) stallCreateHandler(hub *transport.Hub) transport.HandlerFunc {
	return func(s *transport.Session, opcode uint16, payload []byte) {
		if restriction.Report(s, transport.CommandRestrictionTrade) {
			return
		}
		_, chatSanctioned := s.CommandRestriction(transport.CommandRestrictionChat)
		op := func(division string, c *enterworld.Character, p []byte) OpResult {
			return rt.handleStallCreate(division, c, p, chatSanctioned)
		}
		rt.hubHandler(hub, op)(s, opcode, payload)
	}
}

/*
================
dropRestrictedHandler

The item move's restriction gate: only the ground drop arm answers
to the trade kind - the gold drop the same request carries stays
open (the native gold-drop routine never makes the restriction
check), as do the bag, storage and companion moves. The move kind is
the wire's own peek (wire.ItemMoveType); an unreadable request falls
through to the handler, which refuses it as it refuses every
malformed move.
================
*/
func (rt *Runtime) dropRestrictedHandler(hub *transport.Hub, op opFunc) transport.HandlerFunc {
	inner := rt.hubHandler(hub, op)
	return func(s *transport.Session, opcode uint16, payload []byte) {
		if moveType, ok := wire.ItemMoveType(payload); ok &&
			moveType == wire.MoveTypeGroundDrop &&
			restriction.Report(s, transport.CommandRestrictionTrade) {
			return
		}
		inner(s, opcode, payload)
	}
}

/*
================
opPrepareFunc

The detached half of an operation whose expensive preparation may run
before the publication gate: it returns the gated publish half, or
false when this request must run whole under the gate (its preparation
is entangled with state the gate serializes). Preparation holds no
uncommitted state: a publish must tolerate the world having moved
since it was prepared, refusing stale input rather than rolling back
over a concurrent mutation (rebirth's commit does exactly that).
================
*/
type opPrepareFunc func(divisionID string, character *enterworld.Character, payload []byte) (func() OpResult, bool)

/*
================
hubHandlerPrepared

hubHandler with a detached preparation in front of the gate. The
scene check runs on both sides of the preparation: a scene that
starts loading while a corpus is built refuses the publish and
discards it, which is safe because preparation committed nothing.
A slow preparation is reported under the requestOp.prepare label, so
a live read can prove the expensive half no longer holds the gate
(#2143); the gate itself keeps the requestOp label.
================
*/
func (rt *Runtime) hubHandlerPrepared(hub *transport.Hub, op opFunc, prepare opPrepareFunc) transport.HandlerFunc {
	return func(s *transport.Session, opcode uint16, payload []byte) {
		character, divisionID, bound := enterworld.SessionCharacter(rt.deps, s)
		if !bound {
			// This adapter also handles portals, pets and rebirth. Without
			// a bound actor it cannot fabricate an inventory B06D reply
			// for those unrelated conversations. Reject before dispatch.
			log.Debugf("action: 0x%04X from unbound session %d discarded", opcode, s.ID)
			return
		}

		var publish func() OpResult
		if prepare != nil {
			if _, live := s.SceneRevision(); live {
				started := time.Now()
				if fn, ok := prepare(divisionID, character, payload); ok && fn != nil {
					publish = fn
					if held := time.Since(started); rt.PublicationHold != nil && held >= simulation.SlowHookThreshold {
						rt.PublicationHold("requestOp.prepare", held)
					}
				}
			}
		}

		unlockPublication := rt.LockPublication(divisionID, "requestOp")
		defer unlockPublication()
		// Deferred after the unlock, so it runs first: the hold it times
		// ends before the gate is released.
		defer rt.reportRequestOpHold(opcode, payload, rt.Now())
		// Checked under the publication gate: a reset another handler pushes
		// (a recall, a relocation) holds the same gate, so a request that
		// waited on it sees that reset here instead of answering into it.
		if _, live := s.SceneRevision(); !live {
			// Info, not debug: a client that sends while loading is a bug to see.
			if refusal := sceneLoadingRefusal(opcode); len(refusal) > 0 {
				sendSessionAnswer(s, refusal)
			}
			log.Infof("action: 0x%04X from %s refused: the scene is loading", opcode, character.Name)
			return
		}
		var result OpResult
		if publish != nil {
			result = publish()
		} else {
			result = op(divisionID, character, payload)
		}
		if result.DiagnosticRefusal != "" {
			rt.countDiagnosticRefusal(result.DiagnosticRefusal)
			log.Debugf(
				"action: 0x%04X refused for %s: %s",
				opcode, character.Name, result.DiagnosticRefusal,
			)
		}
		sendFrames(s, result.Frames)

		BroadcastObservedFrames(hub, divisionID, s.ID, enterworld.ObjectIDForCharacter(character), result.Broadcast)
		for _, route := range result.Around {
			// No session is excepted: the actor watches its own recipients.
			BroadcastObservedFrames(hub, divisionID, 0, route.SourceGID, route.Frames)
		}
		for _, recipient := range result.Recipients {
			for _, peer := range hub.SessionsInDivision(divisionID) {
				c, d, ok := enterworld.SessionCharacter(rt.deps, peer)
				if ok && d == divisionID && c.ID == recipient.CharacterID && peer.WorldReady() {
					sendFrames(peer, recipient.Frames)
				}
			}
		}
	}
}

/*
================
reportRequestOpHold

Reports one request's publication hold under its opcode once it reaches
the slow threshold. The gate's own release still reports the hold as
"requestOp"; this row names which request it was. Opcodes are the
registered handlers' fixed set, so the report map stays bounded, and
the label is only formatted on the slow path.
================
*/
func (rt *Runtime) reportRequestOpHold(opcode uint16, payload []byte, locked time.Time) {
	held := rt.Now().Sub(locked)
	if rt.PublicationHold == nil || held < simulation.SlowHookThreshold {
		return
	}
	label := fmt.Sprintf(requestOpHoldLabel, opcode)
	rt.PublicationHold(label, held)
	if opcode == wire.OpTargetInteract {
		rt.PublicationHold(label+"."+targetHoldFamily(wire.ClassifyTargetActionLane(payload)), held)
	}
}

/*
================
targetHoldFamily

Break down the same hold by requested action, including refused requests.
Never put an id or payload byte in a metric key.
================
*/
func targetHoldFamily(lane wire.TargetActionLane) string {
	switch lane {
	case wire.TargetActionCancel:
		return "cancel"
	case wire.TargetActionBasicAttack:
		return "attack"
	case wire.TargetActionGroundItemPickup:
		return "pickup"
	case wire.TargetActionFollow:
		return "follow"
	case wire.TargetActionSkill:
		return "skill"
	case wire.TargetActionFortressStructure:
		return "structure"
	case wire.TargetActionCancelActiveEffect:
		return "cancelEffect"
	default:
		return "unknown"
	}
}

/*
================
countDiagnosticRefusal

Counts one DiagnosticRefusal reason for /transport/metrics (#4222). The
live server used to drop these: a refused pet order left no 0xB69E and
no log line, so the next report could not name its cause. Reasons must
stay fixed literals (no Sprintf or per-request interpolation): the map
never forgets a key, so a growing vocabulary would grow forever.
================
*/
func (rt *Runtime) countDiagnosticRefusal(reason string) {
	if reason == "" {
		return
	}
	entry, _ := rt.diagnosticRefusalTotals.LoadOrStore(reason, &atomic.Uint64{})
	entry.(*atomic.Uint64).Add(1)
}

/*
================
DiagnosticRefusalCounters

The metrics' diagnostic_refusals block: each DiagnosticRefusal reason
seen since start, counted once per refused request.
================
*/
func (rt *Runtime) DiagnosticRefusalCounters() map[string]uint64 {
	out := make(map[string]uint64)
	rt.diagnosticRefusalTotals.Range(func(key, value any) bool {
		out[key.(string)] = value.(*atomic.Uint64).Load()
		return true
	})
	return out
}

/*
================
sceneLoadingRefusal

The native failure answer for a request the loading gate refuses, or nil
when the opcode has none. The v1.150 client's 0xB06D handler retires its
item-move pending on any result frame before it parses one, and its
failure arm reads exactly [2, code]; its 0xB5BD handler likewise reads a
non-success result byte and one code byte and shows the notice - so the
generic invalid-request notice ends the client's wait the way every
other refused request does.
================
*/
func sceneLoadingRefusal(opcode uint16) []wire.Frame {
	switch opcode {
	case wire.OpItemMoveRequest:
		return failureResult(wire.ErrCodeInvalidRequest).Frames
	case wire.OpItemUseRequest:
		return itemUseFailure(wire.ErrCodeInvalidRequest).Frames
	case opNpcRepairRequest:
		// 0x746F waits on 0xB46F; its failure arm reads [2, notice] and
		// retires the repair pending (689420 parses either arm first).
		return repairRefusal(wire.ErrCodeInvalidRequest).Frames
	case 0x77e7:
		// A retail buyback waits on its own result lane (0xB7E7); answer
		// with the same [2, code] refusal the buyback itself raises.
		return []wire.Frame{{Opcode: 0xB7E7, Payload: []byte{2, wire.ErrCodeInvalidRequest}}}
	case opMallCatalog:
		// The browser's catalogue request waits on its projection lane
		// (extension opcode 15); an error projection retires the request
		// the way a failed native purchase retires its own pending lane.
		if payload, err := json.Marshal(mallProjection{Version: 1, Error: "mall is unavailable while entering"}); err == nil {
			return []wire.Frame{{Opcode: opMallCatalog, Payload: payload}}
		}
	case opMarket:
		// The market window waits on its own lane (extension opcode 20);
		// an unavailable answer retires its request (market.go).
		return marketRefusal("", marketRefusedUnavailable).Frames
	case opCrestRegister:
		// The crest upload waits on its own answer lane (extension
		// opcode 19); a refused answer retires its pending the way a
		// failed catalogue read retires its request (crestregister.go).
		if payload, err := json.Marshal(crestRegisterAnswer{Reason: crestRefusedGeneric}); err == nil {
			return []wire.Frame{{Opcode: opCrestRegister, Payload: payload}}
		}
	}
	return nil
}

/*
================
frameSourceGID

A ground-item despawn (0x36AB) must reach every session that published the
drop (including via the 0x3417 bootstrap before any movement tick), even if
that viewer has not published the picking character or grab pet.

A ride-state apply (0xB4B5 [1][rider u32][flag][mount u32]) goes to its
rider's observers, whoever's action caused it: the v1.150 client resolves
the rider with no null test (client 777FB2..777FC3) and faults on one it does not
hold (#1613: an attacker's observer got a killed rider's dismount).
================
*/
func frameSourceGID(defaultSourceGID uint32, f wire.Frame) uint32 {
	if rider, ok := wire.FrameRideRider(f.Opcode, f.Payload); ok {
		return rider
	}
	if f.ObserverGID != 0 {
		return f.ObserverGID
	}
	if f.Opcode == wire.OpObjectDespawn && len(f.Scope) == 1 && !f.Scope[0].Visible {
		gid := f.Scope[0].GID
		if gid > domain.GroundItemGIDBase && gid <= domain.GroundItemGIDLimit {
			return gid
		}
	}
	return defaultSourceGID
}

/*
================
BroadcastObservedFrames

Send consecutive frames for one audience together. The owner goes first:
a death batch can remove the companion from the observed set. Looking up
the owner afterwards would deliver that same death twice.
================
*/
func BroadcastObservedFrames(hub *transport.Hub, division string, exceptSession uint64, sourceGID uint32, frames []wire.Frame) {
	for start := 0; start < len(frames); {
		first := frames[start]
		source := frameSourceGID(sourceGID, first)
		end := start + 1
		for end < len(frames) && frames[end].ObserverOwner == first.ObserverOwner &&
			frames[end].ObserverGID == first.ObserverGID && frameSourceGID(sourceGID, frames[end]) == source {
			end++
		}
		batch := transportFrames(frames[start:end])
		if first.ObserverOwner != "" && source == first.ObserverGID {
			sendToObjectOwner(hub, division, exceptSession, first, batch)
		}
		hub.BroadcastObserved(division, exceptSession, source, batch)
		start = end
	}
}

/*
================
sendToObjectOwner

Use the character index for the owner outside the observer set. If the
session already holds this object the regular observer route owns delivery.
================
*/
func sendToObjectOwner(hub *transport.Hub, division string, exceptSession uint64, first wire.Frame, batch []transport.Frame) {
	for _, session := range hub.CharacterSessions(division, first.ObserverOwner) {
		revision, live := session.SceneRevision()
		// A session may have rebound after the character index was read.
		boundDivision, name, bound := session.CharacterBinding()
		if !live || session.ID == exceptSession || !bound || boundDivision != division || !strings.EqualFold(name, first.ObserverOwner) {
			continue
		}
		if err := session.SendUnobservedBatch(revision, first.ObserverGID, batch); err != nil {
			log.Debugf("action: send victim frames to session %d failed: %v", session.ID, err)
		}
	}
}

/*
================
MonsterCastFrames

Preserve the victim and its owner through the prepared monster cast.
The numeric ID alone cannot distinguish players from other objects.
================
*/
func MonsterCastFrames(in []simulation.Frame) []wire.Frame {
	out := make([]wire.Frame, len(in))
	for i, f := range in {
		out[i] = wire.Frame{ObserverGID: f.ObserverGID, ObserverOwner: f.ObserverOwner,
			Opcode: f.Opcode, Payload: f.Payload, Current: f.Current, OnceKey: f.OnceKey, Scope: f.Scope}
	}
	return out
}

/*
================
transportFrames

The game lane's frames as the transport queues them, scope changes included.
================
*/
func transportFrames(frames []wire.Frame) []transport.Frame {
	batch := make([]transport.Frame, len(frames))
	for i, f := range frames {
		batch[i] = transport.Frame{Opcode: f.Opcode, Payload: f.Payload, Current: f.Current, OnceKey: f.OnceKey, Scope: transport.ScopeChanges(f.Scope)}
	}
	return batch
}

// SendFrames publishes a complete action result, including scene replacement,
// as one transaction. Re-entry must share the initial admission's atomicity.
/*
================
SendFrames
================
*/
func SendFrames(s *transport.Session, frames []wire.Frame) {
	batch := transportFrames(frames)
	var err error
	if len(batch) > 0 && (batch[0].Opcode == enterworld.OpcodeResetClient || batch[0].Opcode == 0x366a) {
		err = s.SendSceneReset(batch)
	} else {
		err = s.SendBatch(batch)
	}
	if err != nil {
		log.Debugf("action: send batch to session %d failed: %v", s.ID, err)
	}
}

/*
================
sendFrames
================
*/
func sendFrames(s *transport.Session, frames []wire.Frame) { SendFrames(s, frames) }

/*
================
sendSessionAnswer

The acting session's own synchronous answer (a result, or the
refusal for a request the loading gate turned away), on the lane
that never waits behind the scene's bootstrap
(transport.SendSceneAnswerBatch).
================
*/
func sendSessionAnswer(s *transport.Session, frames []wire.Frame) {
	if err := s.SendSceneAnswerBatch(transportFrames(frames)); err != nil {
		log.Debugf("action: send answer to session %d failed: %v", s.ID, err)
	}
}
