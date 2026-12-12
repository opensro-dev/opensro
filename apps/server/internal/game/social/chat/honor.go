/*
===========================================================================

honor.go - the /honor balance line (port-only, not native)

Activity Honor (SRO_ACTIVITY_HONOR, game/honor): a player types /honor and
reads their permanent Honor Point balance and this week's score, the
only place the client shows them on demand (the native client shows an
honor balance only in the Academy window, which reads the Academy's
own points). Consumed by the chat handler like /plusfail (register.go)
and never published. With Activity Honor off nothing is wired and
"/honor" stays ordinary chat text.

===========================================================================
*/
package chat

import (
	"fmt"
	"strings"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

// honorCommand is the chat line the balance answers to.
const honorCommand = "/honor"

const (
	answerHonorBalance = "Activity Honor: %d (this week: %d)."
	answerHonorUsage   = "Usage: /honor"
)

/*
================
HonorCommand

The chat intake: "/honor" (any case) from the speaker answers their
permanent balance and weekly score, read through balance. handled is
false for any other line, which stays ordinary chat; "/honor" with
words after it answers the usage line.
================
*/
func HonorCommand(character *enterworld.Character, message string, balance func(character *enterworld.Character) (permanent, weekly int64)) (answer string, handled bool) {
	fields := strings.Fields(strings.ToLower(message))
	if len(fields) == 0 || fields[0] != honorCommand {
		return "", false
	}
	if len(fields) > 1 {
		return answerHonorUsage, true
	}
	permanent, weekly := balance(character)
	return fmt.Sprintf(answerHonorBalance, permanent, weekly), true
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
