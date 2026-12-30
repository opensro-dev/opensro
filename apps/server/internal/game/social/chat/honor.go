/*
===========================================================================

honor.go - the /honor balance line (port-only, not native)

Activity Honor (SRO_ACTIVITY_HONOR, game/honor): a player types /honor and
reads their permanent Honor Point balance, this week's score and how much
of today's limit is used, the only place the client shows them on demand
(the native client shows an honor balance only in the Academy window,
which reads the Academy's own points). Consumed by the chat handler like /plusfail (register.go)
and never published. With Activity Honor off nothing is wired and
"/honor" stays ordinary chat text.

===========================================================================
*/
package chat

import (
	"fmt"
	"strings"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

// honorCommand is the chat line the balance answers to.
const honorCommand = "/honor"

const (
	answerHonorBalance = "Activity Honor: %d (this week: %d)."
	answerHonorToday   = " Today: %s, resets in %d h %d min."
	answerHonorUsage   = "Usage: /honor"
)

const minutesPerHour = 60

// HonorStanding is what "/honor" answers from: the permanent currency, this
// week's score, and today's honor against its limit (0 without one) with
// the time until the next honor day. TodayKnown is false when today could
// not be read.
type HonorStanding struct {
	Permanent  int64
	Weekly     int64
	Today      int64
	DayLimit   int64
	ResetIn    time.Duration
	TodayKnown bool
}

/*
================
line

The answer to "/honor". It fits a status line (100 characters).
================
*/
func (h HonorStanding) line() string {
	line := fmt.Sprintf(answerHonorBalance, h.Permanent, h.Weekly)
	if !h.TodayKnown {
		return line
	}
	today := fmt.Sprint(h.Today)
	if h.DayLimit > 0 {
		today = fmt.Sprintf("%d of %d", h.Today, h.DayLimit)
	}
	minutes := int64((h.ResetIn + time.Minute - 1) / time.Minute)
	return line + fmt.Sprintf(answerHonorToday, today, minutes/minutesPerHour, minutes%minutesPerHour)
}

/*
================
HonorCommand

The chat intake: "/honor" (any case) from the speaker answers their
standing, read through standing. handled is
false for any other line, which stays ordinary chat; "/honor" with
words after it answers the usage line.
================
*/
func HonorCommand(character *enterworld.Character, message string, standing func(character *enterworld.Character) HonorStanding) (answer string, handled bool) {
	fields := strings.Fields(strings.ToLower(message))
	if len(fields) == 0 || fields[0] != honorCommand {
		return "", false
	}
	if len(fields) > 1 {
		return answerHonorUsage, true
	}
	return standing(character).line(), true
}

/*
================
HonorAnswer

The 0x3667 body that carries an answer: a status line in the speaker's
message log (wire.StatusNoticeChannel), never a chat line with a sender
a player could click and whisper.
================
*/
func HonorAnswer(answer string) []byte {
	return wire.StatusNotificationFrame(answer).Payload
}
