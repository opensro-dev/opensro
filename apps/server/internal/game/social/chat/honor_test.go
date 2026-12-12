/*
===========================================================================

honor_test.go - the /honor balance line

"/honor" in any case answers the speaker's permanent balance and weekly
score; extra words answer the usage; any other line is not the command.

===========================================================================
*/
package chat_test

import (
	"bytes"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/social/chat"
)

/*
================
TestHonorCommandAnswersTheBalance
================
*/
func TestHonorCommandAnswersTheBalance(t *testing.T) {
	character := &enterworld.Character{ID: 7, Name: "Hero"}
	asked := 0
	balance := func(c *enterworld.Character) (int64, int64) {
		asked++
		if c.ID != 7 {
			t.Fatalf("balance asked for %d", c.ID)
		}
		return 1500, 300
	}
	for _, line := range []string{"/honor", "/HONOR", "  /Honor  "} {
		answer, handled := chat.HonorCommand(character, line, balance)
		if !handled || answer != "Activity Honor: 1500 (this week: 300)." {
			t.Fatalf("%q answered %q (handled %v)", line, answer, handled)
		}
	}
	if answer, handled := chat.HonorCommand(character, "/honor please", balance); !handled || answer != "Usage: /honor" {
		t.Fatalf("extra words answered %q (handled %v)", answer, handled)
	}
	for _, line := range []string{"honor", "/honors", "hello /honor", ""} {
		if _, handled := chat.HonorCommand(character, line, balance); handled {
			t.Fatalf("%q was taken as the command", line)
		}
	}
	if asked != 3 {
		t.Fatalf("balance read %d times, want 3", asked)
	}
}

/*
================
TestHonorAnswerIsAStatusLine

The /honor answer rides the status channel, as the award and purchase
lines do: the message log of the one player it is sent to, never a
named chat line from "Honor" that a player could click and whisper
(owner, 2026-12-11), and never the shard notice banner.
================
*/
func TestHonorAnswerIsAStatusLine(t *testing.T) {
	const answer = "Activity Honor: 1500 (this week: 300)."
	body := chat.HonorAnswer(answer)
	if _, _, _, named := chat.DecodeChatBroadcastNamed(body); named {
		t.Fatalf("the answer decodes as a named chat line: % x", body)
	}
	if !bytes.Equal(body, wire.StatusNotificationFrame(answer).Payload) || body[0] != wire.StatusNoticeChannel {
		t.Fatalf("answer body % x, want the status line", body)
	}
}
