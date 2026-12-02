/*
===========================================================================

honor_test.go - the /honor balance line

"/honor" in any case answers the speaker's permanent balance and weekly
score; extra words answer the usage; any other line is not the command.

===========================================================================
*/
package chat_test

import (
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
		if !handled || answer != "Honor Points: 1500 (this week: 300)." {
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
TestHonorLinesArePrivateWhispers

The honor lines (the /honor answer, the award and purchase lines) are a
named whisper from "Honor": the chat log of the one player they are
sent to, never the shard notice channel and its banner.
================
*/
func TestHonorLinesArePrivateWhispers(t *testing.T) {
	frame := wire.PrivateLineFrame("Honor", "Honor Points: 1500 (this week: 300).")
	chatType, sender, text, ok := chat.DecodeChatBroadcastNamed(frame.Payload)
	if frame.Opcode != chat.OpChatBroadcast || !ok || chatType != chat.ChatTypeWhisper || sender != "Honor" || text != "Honor Points: 1500 (this week: 300)." {
		t.Fatalf("private line = %d %q %q ok=%v (opcode %#x)", chatType, sender, text, ok, frame.Opcode)
	}
}
