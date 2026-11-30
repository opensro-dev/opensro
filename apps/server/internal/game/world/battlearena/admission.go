/*
===========================================================================

admission.go - who may apply to the Battle Arena, and the answer codes

Port-only, not native. The reference server checks an application in
this order: an application already held (2),
the level (5), a closed window (4), a party mode without a party (0xB),
a guild mode without a guild (0xC), the entry conditions (9, the same
admission the flag war's entry runs), the job suit (0xD: the job arena
needs a suit, every other mode needs none), then a guild body naming no
entrant (1). The answers ride S->C 0x34D2 as {0xFF, code}; an accepted
application or cancel is {0xFF, 0, mode, action} (client 89C940 case
0: action 2 reads "registration has been canceled", any other
"registration has been completed").

The reference server checks only the mode's window; the rule is the
shard manager's, checked when the application is forwarded to it, so
every refusal above comes first. The shard manager answers 1 for a rule
byte past Flag, then 4 while the rule's match define is not running
(the define's start sets the rule's flag and its end clears it; a
window's rule mask names the rule defines covering it, so a rule the
open window does not offer is one whose define is not running, and
Occupy's never runs). Its sizes come after.

The party and guild sizes are the shard manager's, checked when the
reference server forwards the application to it: a party mode needs a
party of at least five members, else 0x0E; a guild mode needs at least
ten entrant ids (fewer than 40 bytes left after the guild id), else
0x0F, and the shard manager reads sixteen at most. Neither server
checks the party leader or the guild master: any member registers the
whole party, and the reference server forwards the client's entrant
list unchanged. The VSRO client prints nothing for 0x0E or 0x0F (its
client handler 89C940 has no case for them).

===========================================================================
*/
package battlearena

// The answer codes (S->C 0x34D2 {0xFF, code}).
const (
	AnswerAccepted          uint8 = 0x00
	RefuseNotRegistered     uint8 = 0x01
	RefuseAlreadyRegistered uint8 = 0x02
	// RefuseUnknownUser is the client's UIIT_MGS_ARENA_UNKNOWN_USER: a
	// cancel the shard manager finds no application for.
	RefuseUnknownUser uint8 = 0x03
	RefuseClosed      uint8 = 0x04
	RefuseLevel       uint8 = 0x05
	RefuseEntrance    uint8 = 0x09
	// RefuseGameCancelled is the client's UIIT_MSG_FLAGWAR_GAME_CANCEL
	// (client 89C940 case 6): an application the close fields into no
	// match.
	RefuseGameCancelled uint8 = 0x06
	// RefuseNoMatchWorld is the shard manager's answer to every unit of
	// a match whose arena world layer it could not create. The VSRO
	// client's arena handler has no case for it (client 89C940 falls
	// to its default) and prints nothing.
	RefuseNoMatchWorld uint8 = 0x07
	// RefuseEntranceFailed is the client's UIIT_MGS_ARENA_ENTRANCE_FAIL
	// (client 89C940 case 8): a fielded fighter whose move into the
	// match's layer was refused.
	RefuseEntranceFailed uint8 = 0x08
	RefuseNoParty        uint8 = 0x0B
	RefuseNoGuild        uint8 = 0x0C
	RefuseJobSuit        uint8 = 0x0D
	// The shard manager's size refusals (see the file header).
	RefusePartyTooSmall uint8 = 0x0E
	RefuseGuildTooFew   uint8 = 0x0F
)

// The application's action byte (C->S 0x74D3).
const (
	ActionApply  = 1
	ActionCancel = 2
)

// The limits: the reference server's level gate (level 20) and the
// shard manager's party and guild counts (a party of at least five, at
// least ten guild entrant ids, of which it reads sixteen).
const (
	MinLevel         = 20
	MinPartyMembers  = 5
	MinGuildEntrants = 10
	MaxGuildEntrants = 16
)

/*
================
Applicant

What the admission reads of one application, gathered by the caller
from the character record, its party and its guild.
================
*/
type Applicant struct {
	Registered    bool
	Level         int
	CanEnter      bool
	JobSuit       bool
	InParty       bool
	PartySize     int
	InGuild       bool
	Entrants      int
	EntrantsValid bool
}

/*
================
Admit

The answer to an application for mode and rule while window is the
open one (ok false: none is open), in the reference servers' order (see
the file header). AnswerAccepted admits it.
================
*/
func Admit(mode, rule int, window Slot, ok bool, a Applicant) uint8 {
	switch {
	case a.Registered:
		return RefuseAlreadyRegistered
	case a.Level < MinLevel:
		return RefuseLevel
	case !ok || window.Mode != mode:
		return RefuseClosed
	case mode == ModeParty && !a.InParty:
		return RefuseNoParty
	case mode == ModeGuild && !a.InGuild:
		return RefuseNoGuild
	}
	if code := EntryRefusal(mode, a.CanEnter, a.JobSuit); code != AnswerAccepted {
		return code
	}
	if mode == ModeGuild && (a.Entrants == 0 || !a.EntrantsValid) {
		return RefuseNotRegistered
	}
	// The shard manager's checks, after everything the reference server
	// itself refuses.
	switch {
	case rule < RuleOccupy || rule > RuleFlag:
		return RefuseNotRegistered
	case window.RuleMask&RuleMask(rule) == 0:
		return RefuseClosed
	}
	switch mode {
	case ModeParty:
		if a.PartySize < MinPartyMembers {
			return RefusePartyTooSmall
		}
	case ModeGuild:
		if a.Entrants < MinGuildEntrants {
			return RefuseGuildTooFew
		}
	}
	return AnswerAccepted
}

/*
================
EntryRefusal

The entry conditions alone: the check the reference server runs both
at an application and again when the shard manager asks about every
applicant at the close, before it fields anyone. A character who cannot
enter (dead, mounted, keeping a stall, in a free battle, outside the
open world) answers 9; the wrong suit for the mode answers 0xD (only
the job arena takes a job suit, every other arena refuses one).
================
*/
func EntryRefusal(mode int, canEnter, jobSuit bool) uint8 {
	switch {
	case !canEnter:
		return RefuseEntrance
	case jobSuit != (mode == ModeJob):
		return RefuseJobSuit
	}
	return AnswerAccepted
}

/*
================
RuleMask

The window mask bit that offers a rule; zero for a rule no window
offers (Occupy, or a byte out of range).
================
*/
func RuleMask(rule int) uint16 {
	switch rule {
	case RuleScore:
		return MaskScore
	case RuleFlag:
		return MaskFlag
	}
	return 0
}
