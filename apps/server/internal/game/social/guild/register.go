/*
===========================================================================

register.go - register

===========================================================================
*/
package guild

import (
	"time"

	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/restriction"
	"opensro.online/server/internal/transport"
)

// Presence is the narrow live-session view the guild wire adapter consumes.
// The interface lives at the consumer boundary so community can implement it
// without reversing the package dependency.
type Presence interface {
	SessionByName(divisionID, name string) (*transport.Session, bool)
	OnlineByName(divisionID, name string) bool
}

// Register wires the guild lane onto the hub: eight REAL mutators -
// create 0x7663, notice edit 0x777A, kick 0x74B1, leave 0x756E, break
// 0x766E, name grant 0x72BC, position grant 0x765F and GP donate
// 0x740F - plus the v1.696 About edit (port-only 0x7FD8) and GP
// history read (0x7501) of #3917. 0x73AD (invite) registers on the InviteRuntime instead
// (invite.go - the consent handshake; wiring.go constructs and hooks
// it).
//
// Each opcode registers exactly once and none is registered by any
// other lane (hub registration is last-write-wins; survey: bootstrap
// 0x0006/0x3012/0x707B/0x7427, movement 0x7738/0x7017/0x324B/0x7025/
// 0x769E, action 0x706D/0x72CD/0x745A, progression 0x727A/0x7552/0x7165/
// 0x72CB, community 0x766F/0x7164/0x75DB/0x7261/0x73F2/0x70CC, match
// 0x76FF/0x73DC/0x7535/0x7588/0x755D/0x713E/0x770B/0x7701, party
// 0x70D5/0x751A/0x704F/0x7664/0x706E). Called from server.go with the SAME
// deps pointer every other lane retains, and the SAME presence facade
// the community lanes fan out through. Every refusal stays SILENT and
// logs its reason EXCEPT the evidenced result=2 arms (errors.go): the
// create name-length refusal answers 0xB663 {2, 0x18} and the notice
// empty-field refusals answer 0xB77A {2, 0x22}/{2, 0x23} to the actor
// only. Notice permission and no-membership replies are also carried by
// B77A; their typed policy lives in NoticeRefusalPayload. Every success send is presence-targeted (never a
// division broadcast). Sends run AFTER the store doors return - never
// inside the store lock.
// GuildManagers is the action owner's guild test surface: the selected
// NPC with service 0xF in range (action/npcguild.go) and whoever holds
// the guild's warehouse open. The warehouse's holder is live runtime
// state the store cannot see; the membership mutators refuse around
// him, so they ask here. Nil checks nothing.
type GuildManagers interface {
	GuildManagerInRange(divisionID string, actor *enterworld.Character, gid uint32) bool
	GuildStorageHolder(divisionID string, guildID int64) (string, bool)
}

/*
================
storageHolderName

Whoever holds the guild's warehouse, "" when nobody does (or when no
manager surface is wired).
================
*/
func storageHolderName(managers GuildManagers, divisionID string, guildID int64) string {
	if managers == nil || guildID == 0 {
		return ""
	}
	name, held := managers.GuildStorageHolder(divisionID, guildID)
	if !held {
		return ""
	}
	return name
}

/*
================
Register
================
*/
func Register(hub *transport.Hub, deps Dependencies, presence Presence, managers GuildManagers, unions *UnionRuntime) {
	// Every membership commit re-sends the changed nameplates to the
	// players already looking at them (peerface.go, #4413).
	faces := peerFaces{hub: hub, deps: deps, presence: presence, unions: unions}
	if unions != nil {
		unions.refreshGuildFaces = faces.refreshGuild
	}
	hub.Handle(OpGuildCreateRequest, func(s *transport.Session, opcode uint16, payload []byte) {
		actor, divisionID, bound := enterworld.SessionCharacter(deps, s)
		if !bound {
			log.Debugf("guild: 0x%04X (create) from unbound session %d discarded", opcode, s.ID)
			return
		}
		online := func(name string) bool {
			return presence != nil && presence.OnlineByName(divisionID, name)
		}
		// The guild-create input (CIFNPCTalk_ShowGuildCreateInput)
		// belongs to the guild manager's create row: the
		// selected manager in range, as every guild manager request, before
		// the create door commits anything.
		if request, err := DecodeCreateRequest(payload); err == nil && managers != nil &&
			!managers.GuildManagerInRange(divisionID, actor, request.SelectedTargetGid) {
			_ = s.Send(OpGuildCreateAck, EncodeGuildErrorResult(GuildErrManagerOutOfReach))
			log.Debugf("guild: 0x7663 (create) refused for %s: no guild manager %d in range", actor.Name, request.SelectedTargetGid)
			return
		}
		outcome := HandleCreate(deps, divisionID, actor, payload, online)
		if outcome.Refusal != "" {
			if outcome.ErrorPayload != nil {
				_ = s.Send(OpGuildCreateAck, outcome.ErrorPayload)
			}
			log.Debugf("guild: 0x7663 (create) refused for %s: %s", actor.Name, outcome.Refusal)
			return
		}
		_ = SendBaseline(s, outcome.GuildID, func() error { return s.Send(OpGuildCreateAck, outcome.AckPayload) })
		faces.refresh(divisionID, []string{actor.Name})
		log.Debugf("guild: %s created guild %d at manager %d", actor.Name, outcome.GuildID, outcome.SelectedTargetGid)
	})
	hub.Handle(OpGuildNoticeEditRequest, func(s *transport.Session, opcode uint16, payload []byte) {
		actor, divisionID, bound := enterworld.SessionCharacter(deps, s)
		if !bound {
			log.Debugf("guild: 0x%04X (notice-edit) from unbound session %d discarded", opcode, s.ID)
			return
		}
		// Native admission precedes decoding and all publication/mutation.
		if restriction.Report(s, transport.CommandRestrictionChat) {
			return
		}
		guildID := characterGuild(actor)
		outcome := HandleNoticeEdit(deps, divisionID, actor, payload)
		if outcome.Refusal != "" {
			if outcome.ErrorPayload != nil {
				_ = s.Send(OpGuildNoticeEditAck, outcome.ErrorPayload)
			}
			log.Debugf("guild: 0x777A (notice-edit) refused for %s: %s", actor.Name, outcome.Refusal)
			return
		}
		_ = s.Send(OpGuildNoticeEditAck, outcome.AckPayload)
		sendToOnlineMembers(presence, OpGuildUpdatePush, divisionID, guildID, outcome.MemberNames, outcome.PushPayload)
		log.Debugf("guild: %s edited the guild notice (%d member(s) named for the subOp-5 fan-out)", actor.Name, len(outcome.MemberNames))
	})
	hub.Handle(OpGuildIntroduceEditRequest, func(s *transport.Session, opcode uint16, payload []byte) {
		actor, divisionID, bound := enterworld.SessionCharacter(deps, s)
		if !bound {
			log.Debugf("guild: 0x%04X (introduce-edit) from unbound session %d discarded", opcode, s.ID)
			return
		}
		// The edit writes player text: the chat restriction gates it,
		// as it gates the notice edit.
		if restriction.Report(s, transport.CommandRestrictionChat) {
			return
		}
		guildID := characterGuild(actor)
		outcome := HandleIntroduceEdit(deps, divisionID, actor, payload)
		if outcome.Refusal != "" {
			if outcome.ErrorPayload != nil {
				_ = s.Send(OpGuildIntroduceEditAck, outcome.ErrorPayload)
			}
			log.Debugf("guild: 0x7FD8 (introduce-edit) refused for %s: %s", actor.Name, outcome.Refusal)
			return
		}
		_ = s.Send(OpGuildIntroduceEditAck, outcome.AckPayload)
		sendToOnlineMembers(presence, OpGuildIntroduceUpdate, divisionID, guildID, outcome.MemberNames, outcome.PushPayload)
		log.Debugf("guild: %s edited the guild introduce (%d member(s) named for the update fan-out)", actor.Name, len(outcome.MemberNames))
	})
	hub.Handle(OpGuildGpHistoryRequest, func(s *transport.Session, opcode uint16, payload []byte) {
		actor, divisionID, bound := enterworld.SessionCharacter(deps, s)
		if !bound {
			log.Debugf("guild: 0x%04X (gp-history) from unbound session %d discarded", opcode, s.ID)
			return
		}
		// The native read stands at the guild manager. The request
		// decodes once here - a body that does not decode names no
		// manager and is refused, never answered ungated - and a wired
		// manager gate then refuses a selected manager out of range,
		// before the store read runs. The harness wires no managers;
		// there the decode alone stands.
		request, err := DecodeGpHistoryRequest(payload)
		if err != nil {
			_ = s.Send(OpGuildGpHistoryAck, EncodeGuildErrorResult(GuildErrManagerOutOfReach))
			log.Debugf("guild: 0x7501 (gp-history) refused for %s: undecodable request body", actor.Name)
			return
		}
		if managers != nil && !managers.GuildManagerInRange(divisionID, actor, request.SelectedTargetGid) {
			_ = s.Send(OpGuildGpHistoryAck, EncodeGuildErrorResult(GuildErrManagerOutOfReach))
			log.Debugf("guild: 0x7501 (gp-history) refused for %s: no guild manager %d in range", actor.Name, request.SelectedTargetGid)
			return
		}
		outcome := HandleGpHistory(deps, divisionID, actor)
		if outcome.Refusal != "" {
			if outcome.ErrorPayload != nil {
				_ = s.Send(OpGuildGpHistoryAck, outcome.ErrorPayload)
			}
			log.Debugf("guild: 0x7501 (gp-history) refused for %s: %s", actor.Name, outcome.Refusal)
			return
		}
		_ = s.Send(OpGuildGpHistoryAck, outcome.AckPayload)
	})
	hub.Handle(OpGuildKickRequest, func(s *transport.Session, opcode uint16, payload []byte) {
		actor, divisionID, bound := enterworld.SessionCharacter(deps, s)
		if !bound {
			log.Debugf("guild: 0x%04X (kick) from unbound session %d discarded", opcode, s.ID)
			return
		}
		guildID := characterGuild(actor)
		outcome := HandleKick(deps, divisionID, actor, payload, storageHolderName(managers, divisionID, guildID), unions)
		if outcome.ErrorPayload != nil {
			_ = s.Send(OpGuildKickAck, outcome.ErrorPayload)
		}
		if outcome.Refusal != "" {
			log.Debugf("guild: 0x74B1 (kick) refused for %s: %s", actor.Name, outcome.Refusal)
			return
		}
		sendToOnlineMembers(presence, OpGuildUpdatePush, divisionID, guildID, outcome.MemberNames, outcome.PushPayload)
		retireOnline(presence, divisionID, guildID, []string{outcome.KickedName})
		faces.refresh(divisionID, []string{outcome.KickedName})
		unions.GuildMembersChanged(divisionID, guildID)
		log.Debugf("guild: %s kicked %s (subOp-3 fanned to the online members)", actor.Name, outcome.KickedName)
	})
	hub.Handle(OpGuildLeaveRequest, func(s *transport.Session, opcode uint16, payload []byte) {
		actor, divisionID, bound := enterworld.SessionCharacter(deps, s)
		if !bound {
			log.Debugf("guild: 0x%04X (leave) from unbound session %d discarded", opcode, s.ID)
			return
		}
		guildID := characterGuild(actor)
		outcome := HandleLeave(deps, divisionID, actor, payload, storageHolderName(managers, divisionID, guildID), unions)
		if outcome.Refusal != "" && outcome.AckPayload != nil {
			_ = s.Send(OpGuildLeaveAck, outcome.AckPayload)
		}
		if outcome.Refusal != "" {
			log.Debugf("guild: 0x756E (leave) refused for %s: %s", actor.Name, outcome.Refusal)
			return
		}
		_ = s.Send(OpGuildLeaveAck, outcome.AckPayload)
		sendToOnlineMembers(presence, OpGuildUpdatePush, divisionID, guildID, outcome.MemberNames, outcome.PushPayload)
		faces.refresh(divisionID, []string{actor.Name})
		RetireBaseline(s, guildID)
		unions.GuildMembersChanged(divisionID, guildID)
		log.Debugf("guild: %s left their guild (selectedTargetGid=%d decoded, not validated; subOp-3 kind-1 fanned to %d named member(s))", actor.Name, outcome.SelectedTargetGid, len(outcome.MemberNames))
	})
	hub.Handle(OpGuildBreakRequest, func(s *transport.Session, opcode uint16, payload []byte) {
		actor, divisionID, bound := enterworld.SessionCharacter(deps, s)
		if !bound {
			log.Debugf("guild: 0x%04X (break) from unbound session %d discarded", opcode, s.ID)
			return
		}
		guildID := characterGuild(actor)
		outcome := HandleBreak(deps, divisionID, actor, payload, storageHolderName(managers, divisionID, guildID), unions)
		if outcome.Refusal != "" && outcome.AckPayload != nil {
			_ = s.Send(OpGuildBreakAck, outcome.AckPayload)
		}
		if outcome.Refusal != "" {
			log.Debugf("guild: 0x766E (break) refused for %s: %s", actor.Name, outcome.Refusal)
			return
		}
		_ = s.Send(OpGuildBreakAck, outcome.AckPayload)
		sendToOnlineMembers(presence, OpGuildUpdatePush, divisionID, guildID, outcome.MemberNames, outcome.PushPayload)
		retireOnline(presence, divisionID, guildID, outcome.MemberNames)
		faces.refresh(divisionID, outcome.MemberNames)
		unions.GuildBroken(divisionID, guildID)
		log.Debugf("guild: %s dissolved their guild (selectedTargetGid=%d decoded, not validated; subOp-1 fanned to %d named member(s))", actor.Name, outcome.SelectedTargetGid, len(outcome.MemberNames))
	})
	hub.Handle(OpGuildNameGrantRequest, func(s *transport.Session, opcode uint16, payload []byte) {
		actor, divisionID, bound := enterworld.SessionCharacter(deps, s)
		if !bound {
			log.Debugf("guild: 0x%04X (name-grant) from unbound session %d discarded", opcode, s.ID)
			return
		}
		outcome := HandleNameGrant(deps, divisionID, actor, payload)
		if outcome.Refusal != "" {
			log.Debugf("guild: 0x72BC (name-grant) refused for %s: %s", actor.Name, outcome.Refusal)
			return
		}
		_ = s.Send(OpGuildNameGrantAck, outcome.AckPayload)
		reseedOnlineMembers(presence, divisionID, outcome)
		if outcome.TargetName != "" {
			faces.refresh(divisionID, []string{outcome.TargetName})
		}
		log.Debugf("guild: %s granted a title to %s (0xB2BC acked; 0x32C4 re-seeded %d named member(s))", actor.Name, outcome.TargetName, len(outcome.MemberNames))
	})
	hub.Handle(OpGuildPositionGrantRequest, func(s *transport.Session, opcode uint16, payload []byte) {
		actor, divisionID, bound := enterworld.SessionCharacter(deps, s)
		if !bound {
			log.Debugf("guild: 0x%04X (position-grant) from unbound session %d discarded", opcode, s.ID)
			return
		}
		guildID := characterGuild(actor)
		outcome := HandlePositionGrant(deps, divisionID, actor, payload, unions)
		if outcome.Refusal != "" {
			if outcome.ErrorPayload != nil {
				_ = s.Send(OpGuildPositionGrantAck, outcome.ErrorPayload)
			}
			log.Debugf("guild: 0x765F (position-grant) refused for %s: %s", actor.Name, outcome.Refusal)
			return
		}
		_ = s.Send(OpGuildPositionGrantAck, outcome.AckPayload)
		sendToOnlineMembers(presence, OpGuildUpdatePush, divisionID, guildID, outcome.MemberNames, outcome.PushPayload)
		faces.fortressRole(divisionID, guildID, outcome.TargetName, outcome.Role)
		log.Debugf("guild: %s granted a fortress position to %s (0xB65F acked; subOp-6 &0x40 fanned to %d named member(s))", actor.Name, outcome.TargetName, len(outcome.MemberNames))
	})
	hub.Handle(OpGuildPermissionRequest, func(s *transport.Session, opcode uint16, payload []byte) {
		actor, divisionID, bound := enterworld.SessionCharacter(deps, s)
		if !bound {
			log.Debugf("guild: 0x%04X (permission) from unbound session %d discarded", opcode, s.ID)
			return
		}
		guildID := characterGuild(actor)
		outcome := HandlePermissionUpdate(deps, divisionID, actor, payload, storageHolderName(managers, divisionID, guildID))
		if outcome.Refusal != "" {
			if outcome.ErrorPayload != nil {
				_ = s.Send(OpGuildPermissionResult, outcome.ErrorPayload)
			}
			log.Debugf("guild: 0x744E (permission) refused for %s: %s", actor.Name, outcome.Refusal)
			return
		}
		sendToOnlineMembers(presence, OpGuildUpdatePush, divisionID, guildID, outcome.MemberNames, outcome.PushPayload)
	})
	hub.Handle(OpGuildGpDonateRequest, func(s *transport.Session, opcode uint16, payload []byte) {
		actor, divisionID, bound := enterworld.SessionCharacter(deps, s)
		if !bound {
			log.Debugf("guild: 0x%04X (gp-donate) from unbound session %d discarded", opcode, s.ID)
			return
		}
		guildID := characterGuild(actor)
		outcome := HandleGpDonate(deps, divisionID, actor, payload)
		if outcome.Refusal != "" {
			if outcome.ErrorPayload != nil {
				_ = s.Send(OpGuildGpDonateAck, outcome.ErrorPayload)
			}
			log.Debugf("guild: 0x740F (gp-donate) refused for %s: %s", actor.Name, outcome.Refusal)
			return
		}
		_ = s.Send(OpGuildGpDonateAck, outcome.AckPayload)
		sendToOnlineMembers(presence, OpGuildUpdatePush, divisionID, guildID, outcome.MemberNames, outcome.GuildGpPushPayload)
		sendToOnlineMembers(presence, OpGuildUpdatePush, divisionID, guildID, outcome.MemberNames, outcome.DonorGpPushPayload)
		log.Debugf("guild: %s donated GP (0xB40F acked; subOp-5 &0x08 + subOp-6 &0x08 fanned to %d named member(s) including the donor)", actor.Name, len(outcome.MemberNames))
	})
}

/*
================
sendToOnlineMembers

Pushes one prebuilt payload of guildID, under opcode, to the live
session of every named member that holds guildID's block (baseline.go),
behind the same baseline guard, so a member who left between commit and
send is not told of a guild they no longer hold; offline names and
sessions without the block simply miss. The 0x3B29 guild deltas and the
port-only About update share this one fan-out rule.
================
*/
func sendToOnlineMembers(presence Presence, opcode uint16, divisionID string, guildID int64, names []string, payload []byte) {
	if presence == nil {
		return
	}
	for _, name := range names {
		if peer, online := presence.SessionByName(divisionID, name); online {
			SendDelta(peer, guildID, func() error { return peer.Send(opcode, payload) })
		}
	}
}

/*
================
retireOnline

The named members' sessions no longer hold guildID's block: their removal
or the guild's break has been queued to them.
================
*/
func retireOnline(presence Presence, divisionID string, guildID int64, names []string) {
	if presence == nil {
		return
	}
	for _, name := range names {
		if peer, online := presence.SessionByName(divisionID, name); online {
			RetireBaseline(peer, guildID)
		}
	}
}

/*
================
reseedOnlineMembers

Sends the grant outcome's full 0x32C4 guild block to each named online
member. The block's offline flags are read at encode time, once for all.
================
*/
func reseedOnlineMembers(presence Presence, divisionID string, outcome grantOutcome) {
	if presence == nil || !outcome.Reseed {
		return
	}
	online := func(name string) bool { return presence.OnlineByName(divisionID, name) }
	seed := EncodeGuildInfo32C4(outcome.Guild, outcome.Members, online, time.Now().UnixMilli())
	for _, name := range outcome.MemberNames {
		if peer, ok := presence.SessionByName(divisionID, name); ok {
			_ = SendBaseline(peer, outcome.Guild.ID, func() error { return peer.Send(OpGuildInfo, seed) })
		}
	}
}

/*
================
characterGuild

The guild a character stands in before a membership change (0 for none).
================
*/
func characterGuild(c *enterworld.Character) int64 {
	if c == nil || c.GuildID == nil {
		return 0
	}
	return *c.GuildID
}
