/*
===========================================================================

operations_introduce.go - the About Guild edit (v1.696, #3917)

The later client's guild window carries an About page: one short text
the guild shows in the fortress tooltip on the world map. The held
reference server predates the feature (no introduce handler exists in
it), so the rule is the later client's own, read this pass: the editor
caps the text at 120 characters (its counter formats (current/120))
and the edit rides the port-only pair in wire.go. Who may edit takes
the guild-text permission bit, the same 0x10 the reference server
asks for the notice edit - DECISION: the later client's permission
table extends that mask family and no separate About bit is traced.

An empty text is accepted and clears the About (DECISION: a guild
must be able to retire its fortress text; the notice's non-empty rule
belongs to the notice's own compose window, not this one).

===========================================================================
*/
package guild

import (
	"fmt"
	"unicode/utf8"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/social/textguard"
)

// IntroduceRefusal preserves the decision independently of wording.
type IntroduceRefusal uint8

const (
	IntroduceAccepted IntroduceRefusal = iota
	IntroduceActorUnavailable
	IntroduceStoreUnavailable
	IntroduceMalformed
	IntroduceTextRejected
	IntroduceTooLong
	IntroducePermissionDenied
	IntroduceNotMember
	IntroduceAuthorityRejected
)

// IntroduceEditOutcome is the notice outcome's shape for this edit:
// the ack for the editor, the update frame for every online member,
// and the member names to fan it out to.
type IntroduceEditOutcome struct {
	AckPayload   []byte
	ErrorPayload []byte
	PushPayload  []byte
	MemberNames  []string
	Reason       IntroduceRefusal
	Refusal      string
}

// IntroduceRefusalPayload is the one refusal writer: permission and
// membership carry the guild family's evidenced codes (errors.go);
// the length refusal carries none, as the notice's client-limit
// refusals carry none.
func IntroduceRefusalPayload(reason IntroduceRefusal) []byte {
	switch reason {
	case IntroducePermissionDenied:
		return EncodeGuildErrorResult(GuildErrPermissionDenied)
	case IntroduceNotMember:
		return EncodeGuildErrorResult(GuildErrNotMember)
	default:
		return nil
	}
}

func refusedIntroduceEdit(kind IntroduceRefusal, detail string) IntroduceEditOutcome {
	return IntroduceEditOutcome{Reason: kind, Refusal: detail, ErrorPayload: IntroduceRefusalPayload(kind)}
}

/*
================
introduceChars

The About length in characters, as the later client's editor counts
them. Guild wire text is UTF-8 (readSizedString admits nothing else),
so the count is the rune count.
================
*/
func introduceChars(text string) int {
	return utf8.RuneCountInString(text)
}

/*
================
HandleIntroduceEdit

One About edit: the same door discipline as the notice edit
(operations_notice.go) - snapshot the actor, decode, screen the text,
then let the authority's permission check and the write commit inside
one transaction, so membership cannot race either.
================
*/
func HandleIntroduceEdit(deps Dependencies, divisionID string, actor *enterworld.Character, payload []byte) IntroduceEditOutcome {
	if actor == nil {
		return refusedIntroduceEdit(IntroduceActorUnavailable, "characterNotFound")
	}
	actor = characterSnapshot(deps, divisionID, actor)
	if actor == nil {
		return refusedIntroduceEdit(IntroduceActorUnavailable, "characterNotFound")
	}
	if actor.DeletePending {
		return refusedIntroduceEdit(IntroduceActorUnavailable, "deletePending")
	}
	if deps.GuildAuthority() == nil {
		return refusedIntroduceEdit(IntroduceStoreUnavailable, "no guild store wired")
	}
	request, err := DecodeIntroduceEditRequest(payload)
	if err != nil {
		return refusedIntroduceEdit(IntroduceMalformed, err.Error())
	}
	if textguard.Rejected([]byte(request.Text)) {
		return refusedIntroduceEdit(IntroduceTextRejected, "introduce text rejected")
	}

	var rejected IntroduceEditOutcome
	snapshot, refusal := deps.GuildAuthority().UpdateGuildAs(
		divisionID, actor.ID, "guild-introduce-edit",
		enterworld.GuildAuthorization{RequiredPermission: PermMaskNoticeEdit},
		func(record enterworld.GuildRecord, members []enterworld.GuildMemberRecord) (enterworld.GuildRecord, []enterworld.GuildMemberRecord, bool) {
			// Authorization precedes validation, as the notice edit
			// keeps it: both decisions sit inside this transaction.
			if chars := introduceChars(request.Text); chars > domain.GuildIntroduceMaxChars {
				rejected = refusedIntroduceEdit(IntroduceTooLong,
					fmt.Sprintf("introduce %d chars exceeds the client edit cap %d", chars, domain.GuildIntroduceMaxChars))
				return record, members, false
			}
			record.Introduce = request.Text
			return record, members, true
		},
	)
	if refusal.Refused() {
		switch refusal {
		case enterworld.GuildRefusalPermissionDenied:
			return refusedIntroduceEdit(IntroducePermissionDenied, "permMask lacks the guild-text edit bit")
		case enterworld.GuildRefusalNotMember:
			return refusedIntroduceEdit(IntroduceNotMember, guildRefusalReason(refusal))
		case enterworld.GuildRefusalUpdateRejected:
			if rejected.Reason != IntroduceAccepted {
				return rejected
			}
		}
		return refusedIntroduceEdit(IntroduceAuthorityRejected, guildRefusalReason(refusal))
	}
	names := make([]string, 0, len(snapshot.Members))
	for _, member := range snapshot.Members {
		names = append(names, member.Name)
	}
	return IntroduceEditOutcome{
		AckPayload: EncodeIntroduceEditAck(), PushPayload: EncodeIntroduceUpdate(request.Text),
		MemberNames: names,
	}
}
