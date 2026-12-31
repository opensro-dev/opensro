/*
===========================================================================

rebuild_wire_test.go - refunded training confirmation stays private

===========================================================================
*/
package chat_test

import (
	"path/filepath"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/social/chat"
)

/*
================
TestChatRebuildConfirmationIsPrivate
================
*/
func TestChatRebuildConfirmationIsPrivate(t *testing.T) {
	const division = "global-official"
	const answer = "Ready to rebuild."
	server := startChatServer(t, filepath.Join(t.TempDir(), "authority"), division)
	server.chat.RebuildPending = func(shard string, c *enterworld.Character) bool {
		return shard == division && c != nil && c.Name == e2eChatNameA
	}
	server.chat.ConfirmRebuild = func(shard string, c *enterworld.Character) string {
		if shard != division || c == nil || c.Name != e2eChatNameA {
			return "Wrong owner"
		}
		return answer
	}
	a := dialWS(t, server.srv)
	helloWS(t, a)
	enterChatWorld(t, a, division, e2eChatNameA)
	b := dialWS(t, server.srv)
	helloWS(t, b)
	enterChatWorld(t, b, division, e2eChatNameB)
	sendFrame(t, a, chat.OpChatRequest, chatRequestFrame(chat.ChatTypeAll, "", "/rebuild"))
	expectExact(t, a, chat.OpChatAck, []byte{1, 1, 255}, "help receipt")
	expectExact(t, a, chat.OpChatBroadcast, wire.GuideNotificationFrame(wire.RebuildPrompt).Payload, "private help")
	sendFrame(t, a, chat.OpChatRequest, chatRequestFrame(chat.ChatTypeAll, "", "/rebuild confirm"))
	expectExact(t, a, chat.OpChatAck, []byte{1, 1, 255}, "rebuild receipt")
	expectExact(t, a, chat.OpChatBroadcast, chat.HonorAnswer(answer), "private confirmation")
	gameReadyBarrier(t, b, "other players see no confirmation")
	sendFrame(t, b, chat.OpChatRequest, chatRequestFrame(chat.ChatTypeAll, "", "/rebuild"))
	expectExact(t, b, chat.OpChatAck, []byte{1, 1, 255}, "no reset receipt")
	expectExact(t, b, chat.OpChatBroadcast, chat.HonorAnswer(wire.NoPendingRebuild), "no false prompt")
}

/*
================
TestChatSkillProgressIsPrivate
================
*/
func TestChatSkillProgressIsPrivate(t *testing.T) {
	const division = "global-official"
	const answer = "SP available: 75"
	server := startChatServer(t, filepath.Join(t.TempDir(), "authority"), division)
	server.chat.SkillProgress = func(shard string, c *enterworld.Character) []string {
		if shard != division || c == nil || c.Name != e2eChatNameA {
			return nil
		}
		return []string{answer, "Rate"}
	}
	a := dialWS(t, server.srv)
	helloWS(t, a)
	enterChatWorld(t, a, division, e2eChatNameA)
	b := dialWS(t, server.srv)
	helloWS(t, b)
	enterChatWorld(t, b, division, e2eChatNameB)
	sendFrame(t, a, chat.OpChatRequest, chatRequestFrame(chat.ChatTypeAll, "", " /SP "))
	expectExact(t, a, chat.OpChatAck, []byte{1, 1, 255}, "SP receipt")
	expectExact(t, a, chat.OpChatBroadcast, chat.HonorAnswer(answer), "private balance")
	expectExact(t, a, chat.OpChatBroadcast, chat.HonorAnswer("Rate"), "private rate")
	gameReadyBarrier(t, b, "other players see no balance")
}

/*
================
TestChatRebuildConfirmationFromGMLine

A GM's All line is chat type 3: /rebuild confirm still unlocks privately.
================
*/
func TestChatRebuildConfirmationFromGMLine(t *testing.T) {
	const division = "global-official"
	const answer = "Ready to rebuild."
	server := startChatServer(t, filepath.Join(t.TempDir(), "authority"), division)
	server.chat.RebuildPending = func(string, *enterworld.Character) bool { return true }
	server.chat.ConfirmRebuild = func(string, *enterworld.Character) string { return answer }
	a := dialWS(t, server.srv)
	helloWS(t, a)
	enterChatWorld(t, a, division, e2eChatNameA)
	sendFrame(t, a, chat.OpChatRequest, chatRequestFrame(chat.ChatTypeGM, "", "/rebuild confirm"))
	expectExact(t, a, chat.OpChatAck, []byte{1, chat.ChatTypeGM, 255}, "GM rebuild receipt")
	expectExact(t, a, chat.OpChatBroadcast, chat.HonorAnswer(answer), "GM private confirmation")
}
