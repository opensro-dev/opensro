/*
===========================================================================

operations_grant.go - the guild name and fortress position grants

The master's two grant requests: a member title (0x72BC) and a fortress
position (0x765F), each persisted through UpdateGuildAs and answered to
the granter. The position grant follows the reference server's refusal
order and answers each refusal as a guild error notice.

===========================================================================
*/

package guild

import (
	"fmt"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
)

const (
	// GuildNameGrantMinLevel is the guild level the client's name-grant
	// arm requires.
	GuildNameGrantMinLevel uint8 = 4

	// GrantNameMaxBytes shares the guild-name input family's byte cap.
	GrantNameMaxBytes = GuildNameMaxBytes

	FortressRoleNone      uint8 = 0
	FortressRoleCommander       = domain.GuildFortressRoleCommander
	FortressRoleDeputy    uint8 = 0x02
	FortressRoleEngineer  uint8 = 0x04
	FortressRoleGuard     uint8 = 0x08
	FortressRoleElite     uint8 = 0x10
	FortressRoleMercenary uint8 = 0x20

	// The per-role count limits of the reference server's grant: deputy 4,
	// the 0x20 engineer 10, every other grantable role 1. The v1.150 grant
	// window draws the same 4/1/1/1/10 beside each title.
	fortressDeputyLimit    = 4
	fortressMercenaryLimit = 10
	fortressSingleLimit    = 1
)

/*
================
grantOutcome

One handled grant request (0x72BC / 0x765F share the
shape). AckPayload is the second-host answer for the GRANTING ACTOR
ONLY (0xB2BC / 0xB65F). The other ONLINE members named in MemberNames
(the member list EXCLUDING the actor, whose answer is the ack) get
PushPayload, a 0x3B29 subOp-6 delta, or - when Reseed is set - the
full 0x32C4 guild block of Guild and Members. ErrorPayload is the
position grant's worded refusal (0xB65F result 2, codes 0x58-0x5D, as
the reference server answers); the name grant's refusals stay silent.
Role is the position granted to TargetName, which the players around
that member hear as 0x37D4 (peerface.go).
================
*/
type grantOutcome struct {
	AckPayload   []byte
	ErrorPayload []byte
	PushPayload  []byte
	Reseed       bool
	Guild        enterworld.GuildRecord
	Members      []enterworld.GuildMemberRecord
	MemberNames  []string
	TargetName   string
	Role         uint8
	Refusal      string
}

/*
================
refusedGrant
================
*/
func refusedGrant(reason string) grantOutcome {
	return grantOutcome{Refusal: reason}
}

/*
================
fortressRoleLimit

How many members may hold role at once (the reference server's grant).
================
*/
func fortressRoleLimit(role uint8) int {
	switch role {
	case FortressRoleDeputy:
		return fortressDeputyLimit
	case FortressRoleMercenary:
		return fortressMercenaryLimit
	default:
		return fortressSingleLimit
	}
}

/*
================
positionGrantRefusal

The reference server's position-grant checks after the master test, the
war lock and the target resolve, in its order: for a removal (role 0) the commander and
an empty target, for a grant an occupied target, the commander role, a
fortress-only role (4, 8, 0x10) without a fortress held, and the role's
count limit. Returns the refusal code, 0 to grant. target is the
resolved member; the master always counts as the commander.
================
*/
func positionGrantRefusal(members []enterworld.GuildMemberRecord, target enterworld.GuildMemberRecord, position uint8, holdsFortress bool) byte {
	current := target.FortressRole
	if target.Grade == LeaderGrade {
		current = FortressRoleCommander
	}
	if position == FortressRoleNone {
		if current == FortressRoleCommander {
			return GuildErrPositionCommander
		}
		if current == FortressRoleNone {
			return GuildErrPositionNotHeld
		}
		return 0
	}
	if current != FortressRoleNone {
		return GuildErrPositionOccupied
	}
	if position == FortressRoleCommander {
		return GuildErrPositionCommander
	}
	if position != FortressRoleDeputy && position != FortressRoleMercenary && !holdsFortress {
		return GuildErrPositionNoFortress
	}
	held := 0
	for _, member := range members {
		if member.FortressRole == position {
			held++
		}
	}
	if held >= fortressRoleLimit(position) {
		return GuildErrPositionFull
	}
	return 0
}

/*
================
HandleNameGrant

Applies one decoded 0x72BC request through
UpdateGuildAs (single-plane member-row update - no FK moves, the
notice-edit atomic unit): persist the granted title on the target's
GrantName field, answer 0xB2BC to the actor, and re-seed the other
online members with the full 0x32C4 guild block.

The v1.150 member delta has no grant-name arm: CIFGuildMember_
OnMemberUpdated reads mask 0x20 as an ASCII string into the
member NAME (+0x04), and 0x40 is the fortress role. Sending the title
there renamed the grantee in every roster ("why is my name Bubu?") and
broke their own [Guild * title] board, which finds the member by name.
0x32C4 carries each member's grant name (+0x40) and the client already
takes it mid-session (a guild join re-seeds the joiner). Characters in
view keep the title their spawn row carried (ICUser +0x78C is written
only by the 0x30D7 parse) until they next come into view, as native.

Port-only, not native: v1.188 hands the grant to the shard manager
(the v1.188 nickname-update handler) and its push to the other
members was not found; the earlier port sent subOp-6 &0x20, which v1.150
applies to the member name. Whatever native sent, the v1.150 delta cannot
carry a title, so this re-seed is a deliberate deviation that fixes it. Beyond the shared leader gate the
guild must be level GuildNameGrantMinLevel+ (the pinned client arm),
and the title must be non-empty and within GrantNameMaxBytes (the
documented DECISION cap - the native charset walk 0x4D is a
client-local frontier, not mirrored).
================
*/
func HandleNameGrant(deps Dependencies, divisionID string, actor *enterworld.Character, payload []byte) grantOutcome {
	request, err := DecodeNameGrantRequest(payload)
	if err != nil {
		return refusedGrant(err.Error())
	}
	actor = characterSnapshot(deps, divisionID, actor)
	if actor == nil {
		return refusedGrant("characterNotFound")
	}
	if deps.GuildAuthority() == nil {
		return refusedGrant("no guild store wired")
	}
	if request.GrantName == "" {
		return refusedGrant("empty grant name")
	}
	if len(request.GrantName) > GrantNameMaxBytes {
		return refusedGrant(fmt.Sprintf("grant name %d bytes exceeds the %d cap", len(request.GrantName), GrantNameMaxBytes))
	}

	var target enterworld.GuildMemberRecord
	commandRefusal := ""
	snapshot, refusal := deps.GuildAuthority().UpdateGuildAs(
		divisionID,
		actor.ID,
		"guild-name-grant",
		enterworld.GuildAuthorization{LeaderOnly: true},
		func(
			guild enterworld.GuildRecord,
			members []enterworld.GuildMemberRecord,
		) (enterworld.GuildRecord, []enterworld.GuildMemberRecord, bool) {
			if guild.Level < GuildNameGrantMinLevel {
				commandRefusal = fmt.Sprintf(
					"guild level %d below the name-grant gate %d",
					guild.Level,
					GuildNameGrantMinLevel,
				)
				return guild, members, false
			}
			var found bool
			target, found = memberByJID(members, request.TargetJID)
			if !found {
				commandRefusal = fmt.Sprintf("no member with jid %d", request.TargetJID)
				return guild, members, false
			}
			for i := range members {
				if members[i].CharID == target.CharID {
					members[i].GrantName = request.GrantName
				}
			}
			return guild, members, true
		},
	)
	if refusal.Refused() {
		if commandRefusal != "" {
			return refusedGrant(commandRefusal)
		}
		if refusal == enterworld.GuildRefusalLeaderRequired {
			return refusedGrant("non-leader cannot grant")
		}
		return refusedGrant(guildRefusalReason(refusal))
	}
	return grantOutcome{
		AckPayload:  EncodeNameGrantAckB2BC(target.JID, request.GrantName),
		Reseed:      true,
		Guild:       snapshot.Guild,
		Members:     snapshot.Members,
		MemberNames: memberNamesExcept(snapshot.Members, actor.ID),
		TargetName:  target.Name,
	}
}

/*
================
ValidFortressRole

Reports whether role is one of the closed native
fortress-title values. A switch keeps this policy immutable.
================
*/
func ValidFortressRole(role uint8) bool {
	switch role {
	case FortressRoleNone,
		FortressRoleCommander,
		FortressRoleDeputy,
		FortressRoleEngineer,
		FortressRoleGuard,
		FortressRoleElite,
		FortressRoleMercenary:
		return true
	default:
		return false
	}
}

/*
================
HandlePositionGrant

Applies one decoded 0x765F request through UpdateGuildAs: persist the
fortress-role byte on the target's FortressRole field, answer 0xB65F to
the actor, fan the subOp-6 &0x40 delta to the other online members.
The leader gate rides UpdateGuildAs; the role byte must sit in
ValidFortressRole (a malformed byte stays silent). Every other refusal
is positionGrantRefusal's, answered as 0xB65F result 2. wars (nil = no
fortress war) is read before the guild store is locked, as the kick
does: the war lock and the fortress-held test.
================
*/
func HandlePositionGrant(deps Dependencies, divisionID string, actor *enterworld.Character, payload []byte, wars WarStatus) grantOutcome {
	request, err := DecodePositionGrantRequest(payload)
	if err != nil {
		return refusedGrant(err.Error())
	}
	if !ValidFortressRole(request.Position) {
		return refusedGrant(fmt.Sprintf("fortress role %#x outside the pinned domain (0/1/2/4/8/0x10/0x20)", request.Position))
	}
	actor = characterSnapshot(deps, divisionID, actor)
	if actor == nil {
		return refusedGrant("characterNotFound")
	}
	if deps.GuildAuthority() == nil {
		return refusedGrant("no guild store wired")
	}
	warLocked, holdsFortress := false, false
	if wars != nil {
		warLocked = wars.GuildHoldsOrRequestsInWar(divisionID, characterGuild(actor))
		holdsFortress = wars.GuildHoldsFortress(divisionID, characterGuild(actor))
	}

	var target enterworld.GuildMemberRecord
	commandRefusal := ""
	var code byte
	snapshot, refusal := deps.GuildAuthority().UpdateGuildAs(
		divisionID,
		actor.ID,
		"guild-position-grant",
		enterworld.GuildAuthorization{LeaderOnly: true},
		func(
			guild enterworld.GuildRecord,
			members []enterworld.GuildMemberRecord,
		) (enterworld.GuildRecord, []enterworld.GuildMemberRecord, bool) {
			// The war lock comes before the target resolve natively.
			if warLocked {
				code = GuildErrPositionWar
				return guild, members, false
			}
			var found bool
			target, found = memberByJID(members, request.TargetJID)
			if !found {
				commandRefusal = fmt.Sprintf("no member with jid %d", request.TargetJID)
				return guild, members, false
			}
			code = positionGrantRefusal(members, target, request.Position, holdsFortress)
			if code != 0 {
				return guild, members, false
			}
			for i := range members {
				if members[i].CharID == target.CharID {
					members[i].FortressRole = request.Position
				}
			}
			return guild, members, true
		},
	)
	if refusal.Refused() {
		if code != 0 {
			return grantOutcome{
				ErrorPayload: EncodeGuildErrorResult(code),
				Refusal:      fmt.Sprintf("position grant refused with %#x", code),
			}
		}
		if commandRefusal != "" {
			return refusedGrant(commandRefusal)
		}
		if refusal == enterworld.GuildRefusalLeaderRequired {
			return refusedGrant("non-leader cannot grant")
		}
		return refusedGrant(guildRefusalReason(refusal))
	}
	return grantOutcome{
		AckPayload:  EncodePositionGrantAckB65F(target.JID, request.Position),
		PushPayload: EncodeMemberFortressRole3B29(target.JID, request.Position),
		MemberNames: memberNamesExcept(snapshot.Members, actor.ID),
		TargetName:  target.Name,
		Role:        request.Position,
	}
}

/*
================
memberByCharID

Resolves one member row by store character id.
================
*/
func memberByCharID(members []enterworld.GuildMemberRecord, charID int64) (enterworld.GuildMemberRecord, bool) {
	for _, member := range members {
		if member.CharID == charID {
			return member, true
		}
	}
	return enterworld.GuildMemberRecord{}, false
}

/*
================
memberByJID

Resolves one member row by wire member jid (the id the
grant composers carry and the grant acks echo).
================
*/
func memberByJID(members []enterworld.GuildMemberRecord, jid uint32) (enterworld.GuildMemberRecord, bool) {
	for _, member := range members {
		if member.JID == jid {
			return member, true
		}
	}
	return enterworld.GuildMemberRecord{}, false
}

/*
================
memberNamesExcept

Collects the member names for a fan-out that skips
one character (the grant fan-outs exclude the acting granter - the
wire.go encoder comments carry the decision).
================
*/
func memberNamesExcept(members []enterworld.GuildMemberRecord, exceptCharID int64) []string {
	names := make([]string, 0, len(members))
	for _, member := range members {
		if member.CharID == exceptCharID {
			continue
		}
		names = append(names, member.Name)
	}
	return names
}
