/*
===========================================================================

operations_gphistory.go - the GP usage history read (v1.696, #3917)

The later client's GP history window asks the guild manager it stands
at for the guild's recorded spends (#5484 keeps them). The reference
server's handler, read this pass: it takes the selected NPC's gid,
refuses anyone whose target offers no guild-history function or who
holds no guild, and answers 0xB501 with one success byte, the entry
count, and per spend the time, the spender's name, the points and the
category byte - the layout EncodeGpHistoryAck composes. The port
gates the NPC through the same manager-in-range door every guild
manager request uses (register.go).

===========================================================================
*/
package guild

import (
	"opensro.online/server/internal/game/enterworld"
)

// GpHistoryRefusal preserves the decision independently of wording.
type GpHistoryRefusal uint8

const (
	GpHistoryAccepted GpHistoryRefusal = iota
	GpHistoryActorUnavailable
	GpHistoryStoreUnavailable
	GpHistoryNotMember
)

// GpHistoryOutcome is one history read: the answer frame for the
// asking member, or the refusal to log (its frame, when it carries
// one, already rode the ack in register.go).
type GpHistoryOutcome struct {
	AckPayload   []byte
	ErrorPayload []byte
	Reason       GpHistoryRefusal
	Refusal      string
}

func refusedGpHistory(kind GpHistoryRefusal, detail string) GpHistoryOutcome {
	outcome := GpHistoryOutcome{Reason: kind, Refusal: detail}
	if kind == GpHistoryNotMember {
		outcome.ErrorPayload = EncodeGuildErrorResult(GuildErrNotMember)
	}
	return outcome
}

/*
================
HandleGpHistory

The recorded spends of the actor's own guild, newest first, exactly
as the store read returns them (domain.GuildGPHistoryEntry). A member
of no guild is refused with the guild family's not-member code, as
the reference server refuses a guildless ask.
================
*/
func HandleGpHistory(deps Dependencies, divisionID string, actor *enterworld.Character) GpHistoryOutcome {
	if actor == nil {
		return refusedGpHistory(GpHistoryActorUnavailable, "characterNotFound")
	}
	actor = characterSnapshot(deps, divisionID, actor)
	if actor == nil {
		return refusedGpHistory(GpHistoryActorUnavailable, "characterNotFound")
	}
	if actor.DeletePending {
		return refusedGpHistory(GpHistoryActorUnavailable, "deletePending")
	}
	if deps.GuildAuthority() == nil {
		return refusedGpHistory(GpHistoryStoreUnavailable, "no guild store wired")
	}
	guildID, ok := deps.GuildAuthority().GuildOfCharacter(divisionID, actor.ID)
	if !ok {
		return refusedGpHistory(GpHistoryNotMember, "actor holds no guild")
	}
	entries := deps.GuildAuthority().GuildGPHistory(divisionID, guildID)
	return GpHistoryOutcome{AckPayload: EncodeGpHistoryAck(entries)}
}
