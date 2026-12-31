/*
===========================================================================

fireworks_wire_test.go - the /fireworks line is consumed and private

===========================================================================
*/
package chat_test

import (
	"path/filepath"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/social/chat"
)

/*
================
TestChatFireworksIsConsumed

Both All types reach the shows with the bound speaker; the answer is
private, an empty one leaves only the receipt, and no one else sees the
line.
================
*/
func TestChatFireworksIsConsumed(t *testing.T) {
	const division = "global-official"
	server := startChatServer(t, filepath.Join(t.TempDir(), "authority"), division)
	answers := make(chan string, 2)
	answers <- "Look up!"
	answers <- ""
	server.chat.Fireworks = func(shard string, c *enterworld.Character) string {
		if shard != division || c == nil || c.Name != e2eChatNameA {
			return "wrong speaker"
		}
		return <-answers
	}
	a := dialWS(t, server.srv)
	helloWS(t, a)
	enterChatWorld(t, a, division, e2eChatNameA)
	b := dialWS(t, server.srv)
	helloWS(t, b)
	enterChatWorld(t, b, division, e2eChatNameB)
	sendFrame(t, a, chat.OpChatRequest, chatRequestFrame(chat.ChatTypeAll, "", " /Fireworks "))
	expectExact(t, a, chat.OpChatAck, []byte{1, 1, 255}, "receipt")
	expectExact(t, a, chat.OpChatBroadcast, chat.HonorAnswer("Look up!"), "private answer")
	sendFrame(t, a, chat.OpChatRequest, chatRequestFrame(chat.ChatTypeGM, "", "/fireworks"))
	expectExact(t, a, chat.OpChatAck, []byte{1, chat.ChatTypeGM, 255}, "GM line receipt")
	gameReadyBarrier(t, a, "an empty answer says nothing")
	gameReadyBarrier(t, b, "other players see no line")
}
