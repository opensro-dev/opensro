/*
===========================================================================

operations_membership.go - operations membership

===========================================================================
*/
package guild

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
)

// KickOutcome is one handled 0x74B1 request. Kick refusals stay silent
// except the two the reference server words on this lane: the running
// vote's and the warehouse holder's, both answered on the 0xB4B1 result
// (errors.go). PushPayload is the 0x3B29
// subOp-3 frame for every ONLINE member named in MemberNames - the
// PRE-REMOVAL member list, so the kicked player and the acting kicker
// are both included (the client branches its me-vs-not-me handling by
// looking the frame's jid up in its own member map, so ONE frame serves
// everyone). An offline kicked member gets no frame: their next login
// self-heals - the cleared FK means no 0x32C4 seed.
type KickOutcome struct {
	// ErrorPayload is 0xB4B1 [2][code] for the one refusal the client
	// names: a voter or candidate of the running vote (0x39).
	ErrorPayload []byte
	PushPayload  []byte
	MemberNames  []string
	KickedName   string
	Refusal      string
}

/*
================
refusedKick
================
*/
func refusedKick(reason string) KickOutcome {
	return KickOutcome{Refusal: reason}
}

/*
================
actorMemberRow

The actor's own member row in their guild, read outside the store
doors. The warehouse-holder refusals are worded before a door commits
anything (the holder is live runtime state, never a stored row), and
only for an actor the door itself would admit: everyone else keeps the
door's own answer, unchanged.
================
*/
func actorMemberRow(deps Dependencies, divisionID string, actor *enterworld.Character) (enterworld.GuildMemberRecord, bool) {
	store := deps.GuildAuthority()
	if store == nil || actor == nil {
		return enterworld.GuildMemberRecord{}, false
	}
	_, members, found := store.Guild(divisionID, characterGuild(actor))
	if !found {
		return enterworld.GuildMemberRecord{}, false
	}
	for _, row := range members {
		if row.CharID == actor.ID {
			return row, true
		}
	}
	return enterworld.GuildMemberRecord{}, false
}

// HandleKick applies one decoded 0x74B1 request through the ATOMIC
// RemoveGuildMember door (member row + FK clear, one commit). The
// permission check is mask-only (PermMaskKick, the same DECISION as the
// notice edit). The target resolves by EXACT name match among the
// guild's members (DECISION: no EqualFold fallback - the client's own
// me-check is exact wide-string equality and retail compares exact);
// kicking yourself or the grade-0 leader refuses. The pushed jid is the
// kicked member's STORED JID from their member record. A target who
// HOLDS the guild warehouse (storageHolder, "" when nobody does) cannot
// be expelled: the reference server tests the holder before the vote,
// self and master arms, and answers 0x48 on this lane. While the
// guild fights a running fortress war no member can be expelled at
// all (0x73, #5330). Both refusals are worded only for an actor the
// door would admit - the holder and the war are runtime state the
// door cannot see, and everyone else keeps the door's own answer.
/*
================
HandleKick
================
*/
func HandleKick(deps Dependencies, divisionID string, actor *enterworld.Character, payload []byte, storageHolder string, wars WarStatus) KickOutcome {
	if actor == nil {
		return refusedKick("characterNotFound")
	}
	actor = characterSnapshot(deps, divisionID, actor)
	if actor == nil {
		return refusedKick("characterNotFound")
	}
	if actor.DeletePending {
		return refusedKick("deletePending")
	}
	if deps.GuildAuthority() == nil {
		return refusedKick("no guild store wired")
	}
	request, err := DecodeKickRequest(payload)
	if err != nil {
		return refusedKick(err.Error())
	}
	if row, ok := actorMemberRow(deps, divisionID, actor); ok && row.PermMask&PermMaskKick != 0 {
		if storageHolder != "" && storageHolder == request.MemberName {
			return KickOutcome{ErrorPayload: EncodeGuildErrorResult(GuildErrStorageHeld), Refusal: "member holds the guild storage"}
		}
		if wars != nil && wars.GuildInWar(divisionID, characterGuild(actor)) {
			return KickOutcome{ErrorPayload: EncodeGuildErrorResult(GuildErrFortressKickWar), Refusal: "guild fights a fortress war"}
		}
	}
	removal, refusal := deps.GuildAuthority().KickGuildMember(
		divisionID,
		actor.ID,
		request.MemberName,
		PermMaskKick,
	)
	if refusal.Refused() {
		switch refusal {
		case enterworld.GuildRefusalPermissionDenied:
			return refusedKick("permMask lacks the kick bit")
		case enterworld.GuildRefusalTargetNotFound:
			return refusedKick("no member named " + request.MemberName)
		case enterworld.GuildRefusalSelfTarget:
			return refusedKick("cannot kick yourself")
		case enterworld.GuildRefusalTargetLeader:
			return refusedKick("cannot kick the leader")
		case enterworld.GuildRefusalVoteInProgress:
			return KickOutcome{ErrorPayload: EncodeGuildErrorResult(GuildErrVoteNoExpel), Refusal: guildRefusalReason(refusal)}
		default:
			return refusedKick(guildRefusalReason(refusal))
		}
	}

	names := make([]string, 0, len(removal.MembersBefore))
	for _, member := range removal.MembersBefore {
		names = append(names, member.Name)
	}
	return KickOutcome{
		PushPayload: EncodeMemberKick3B29(removal.RemovedMember.JID),
		MemberNames: names,
		KickedName:  removal.RemovedMember.Name,
	}
}

// LeaveOutcome is one handled 0x756E request. AckPayload is the 0xB56E
// {u8 1} success answer for the LEAVING ACTOR ONLY; PushPayload is the
// 0x3B29 subOp-3 kind-1 frame for every ONLINE member named in
// MemberNames - the PRE-REMOVAL member list, so the leaver is included
// (their client's jid==me arm performs the full guild reset; the ack
// alone does not wipe the guild block). Refusals stay silent except the
// three the reference server words on this lane: the fortress war's
// 0x72, the running vote's 0x38 and the warehouse holder's 0x48. The
// leader-refuse 0x36 and no-guild 0x1E codes have no pinned leave
// trigger pair, so they stay silent.
type LeaveOutcome struct {
	AckPayload        []byte
	PushPayload       []byte
	MemberNames       []string
	SelectedTargetGid uint32
	Refusal           string
}

/*
================
refusedLeave
================
*/
func refusedLeave(reason string) LeaveOutcome {
	return LeaveOutcome{Refusal: reason}
}

// HandleLeave applies one decoded 0x756E request through the ATOMIC
// RemoveGuildMember door (member row + FK clear, one commit - the kick
// door, self-targeted). The leaver is ALWAYS the requesting session's
// bound character: the body's u32 is decoded and logged, never used
// for identity (the create npcGid posture; the classic server parses
// and discards its leave body the same way). A grade-0 LEADER cannot
// leave - refused SILENTLY: the classic 0x4c36 refuse code is only
// PROBABLE for Legend - dissolve is the break 0x766E job (HandleBreak,
// the DissolveGuild door + subOp-1 fan-out), never this handler's. A
// leaver who HOLDS the guild warehouse (storageHolder, "" when nobody
// does) cannot leave either: the reference server tests the holder
// before the vote arm and answers 0x48 on this lane.
/*
================
HandleLeave
================
*/
func HandleLeave(deps Dependencies, divisionID string, actor *enterworld.Character, payload []byte, storageHolder string, wars WarStatus) LeaveOutcome {
	if actor == nil {
		return refusedLeave("characterNotFound")
	}
	actor = characterSnapshot(deps, divisionID, actor)
	if actor == nil {
		return refusedLeave("characterNotFound")
	}
	if actor.DeletePending {
		return refusedLeave("deletePending")
	}
	if deps.GuildAuthority() == nil {
		return refusedLeave("no guild store wired")
	}
	request, err := DecodeLeaveRequest(payload)
	if err != nil {
		return refusedLeave(err.Error())
	}
	// The reference server's leave handler tests the war first, ahead
	// of the holder and vote arms: while a siege war runs, a member of
	// a guild still in it cannot walk out (the kick lane's same lock,
	// answered with the band's shared word 0x72).
	if wars != nil && wars.GuildInWar(divisionID, characterGuild(actor)) {
		return LeaveOutcome{AckPayload: EncodeGuildErrorResult(GuildErrFortressLeaveWar), Refusal: "guild fights a fortress war"}
	}
	if storageHolder != "" && storageHolder == actor.Name {
		return LeaveOutcome{AckPayload: EncodeGuildErrorResult(GuildErrStorageHeld), Refusal: "member holds the guild storage"}
	}
	removal, refusal := deps.GuildAuthority().LeaveGuild(divisionID, actor.ID)
	if refusal == enterworld.GuildRefusalVoteInProgress {
		return LeaveOutcome{AckPayload: EncodeGuildErrorResult(GuildErrVoteNoLeave), Refusal: guildRefusalReason(refusal)}
	}
	if refusal.Refused() {
		return refusedLeave(guildRefusalReason(refusal))
	}

	names := make([]string, 0, len(removal.MembersBefore))
	for _, member := range removal.MembersBefore {
		names = append(names, member.Name)
	}
	return LeaveOutcome{
		AckPayload:        EncodeLeaveAckB56E(),
		PushPayload:       EncodeMemberLeave3B29(removal.RemovedMember.JID),
		MemberNames:       names,
		SelectedTargetGid: request.SelectedTargetGid,
	}
}

// BreakOutcome is one handled 0x766E request. AckPayload is the 0xB66E
// {u8 1} success answer for the DISSOLVING LEADER ONLY; PushPayload is
// the 0x3B29 subOp-1 dissolve announce for every ONLINE member named in
// MemberNames - the PRE-DISSOLVE member list, so the leader is included
// (the client's break arm reads the announced guild name from its OWN
// local state and drops the whole guild block - one payload-less frame
// serves everyone). Refusals stay silent except the two the reference
// server words on this lane: a running guild war's 0x46 and the
// warehouse holder's 0x48, both in the AckPayload slot.
type BreakOutcome struct {
	AckPayload        []byte
	PushPayload       []byte
	MemberNames       []string
	SelectedTargetGid uint32
	Refusal           string
}

/*
================
refusedBreak
================
*/
func refusedBreak(reason string) BreakOutcome {
	return BreakOutcome{Refusal: reason}
}

/*
================
fortressBreakRefusal

The disband's fortress lock, worded for the leader alone: the door
refuses a non-leader silently before any of this could be heard, so
the fortress arms test the leader's row first and everyone else keeps
the door's answer. In the war (a request or a fortress owned) refuses
before holding (owner or temporary holder), the reference server's
order (#5330).
================
*/
func fortressBreakRefusal(deps Dependencies, divisionID string, actor *enterworld.Character, wars WarStatus) (BreakOutcome, bool) {
	if wars == nil {
		return BreakOutcome{}, false
	}
	row, ok := actorMemberRow(deps, divisionID, actor)
	if !ok || row.Grade != LeaderGrade {
		return BreakOutcome{}, false
	}
	guildID := characterGuild(actor)
	if wars.GuildInFortressWar(divisionID, guildID) {
		return BreakOutcome{Refusal: "guild in a fortress war", AckPayload: EncodeGuildErrorResult(GuildErrFortressDisbandWar)}, true
	}
	if wars.GuildHoldsFortress(divisionID, guildID) {
		return BreakOutcome{Refusal: "guild holds a fortress", AckPayload: EncodeGuildErrorResult(GuildErrFortressDisbandHolder)}, true
	}
	return BreakOutcome{}, false
}

// HandleBreak applies one decoded 0x766E request through the ATOMIC
// DissolveGuild door (guild row + whole member set + every member's
// GuildID FK, one commit). The dissolver is ALWAYS the requesting
// session's bound character; the body's u32 is decoded and logged,
// never used for identity (the leave/create posture -
// NetClient_SendSelectedTarget766E writes the same +0x620
// selected-target slot). ONLY the grade-0
// LEADER may dissolve: leave's handler refuses leaders pointing here
// (register.go HandleLeave), and the client opens the break confirm
// (msgbox kind 0x13, CIFNpcTalk_ExecuteMenuAction case 0x14) from
// leadership arms only - a non-leader break is refused silently. While
// any member HOLDS the guild warehouse (storageHolder) the guild
// cannot be dissolved: the leader hears 0x48. The door tests the
// leader, the war (0x46) and then the holder, the v1.188 disband job's
// order, so a guild both at war and held hears the war text (#4710).
// A guild tied to a fortress cannot be dissolved at any time (#5330):
// the leader of a guild in the war (a request or a fortress owned)
// hears 0x74, then the leader of a guild merely holding one (owner or
// temporary holder) hears 0x70 - the reference server's order, tested
// before the door so its guild-war and holder arms keep their order
// for every other guild.
/*
================
HandleBreak
================
*/
func HandleBreak(deps Dependencies, divisionID string, actor *enterworld.Character, payload []byte, storageHolder string, wars WarStatus) BreakOutcome {
	if actor == nil {
		return refusedBreak("characterNotFound")
	}
	actor = characterSnapshot(deps, divisionID, actor)
	if actor == nil {
		return refusedBreak("characterNotFound")
	}
	if actor.DeletePending {
		return refusedBreak("deletePending")
	}
	if deps.GuildAuthority() == nil {
		return refusedBreak("no guild store wired")
	}
	request, err := DecodeBreakRequest(payload)
	if err != nil {
		return refusedBreak(err.Error())
	}
	if outcome, refused := fortressBreakRefusal(deps, divisionID, actor, wars); refused {
		return outcome
	}
	dissolved, refusal := deps.GuildAuthority().DissolveGuildAs(divisionID, actor.ID, storageHolder != "")
	if refusal == domain.GuildRefusalWarActive {
		return BreakOutcome{Refusal: "guild war active", AckPayload: []byte{2, 0x46}}
	}
	if refusal == domain.GuildRefusalStorageHeld {
		return BreakOutcome{AckPayload: EncodeGuildErrorResult(GuildErrStorageHeld), Refusal: "member holds the guild storage"}
	}
	if refusal.Refused() {
		if refusal == enterworld.GuildRefusalLeaderRequired {
			return refusedBreak("non-leader cannot dissolve the guild")
		}
		return refusedBreak(guildRefusalReason(refusal))
	}

	names := make([]string, 0, len(dissolved.Members))
	for _, member := range dissolved.Members {
		names = append(names, member.Name)
	}
	return BreakOutcome{
		AckPayload:        EncodeBreakAckB66E(),
		PushPayload:       EncodeGuildBreak3B29(),
		MemberNames:       names,
		SelectedTargetGid: request.SelectedTargetGid,
	}
}
