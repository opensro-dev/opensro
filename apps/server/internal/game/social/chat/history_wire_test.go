/*
===========================================================================

history_wire_test.go - public history bounds and ordered live delivery

Real transport admission must replay only the last ten public messages, in
one OpChatHistory frame rather than as live lines, each line carrying the
server time it was said (BUG-067: a late joiner must not see its own login
time on older lines).
Whispers never enter the transcript, and repeated game-ready cannot replay it.

===========================================================================
*/
package chat_test

import (
	"encoding/binary"
	"fmt"
	"path/filepath"
	"testing"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/social/chat"
)

/*
================
TestPublicHistoryAdmissionAndLiveDelivery
================
*/
func TestPublicHistoryAdmissionAndLiveDelivery(t *testing.T) {
	const division = "global-official"
	server := startChatServer(t, filepath.Join(t.TempDir(), "authority"), division)
	// Line i is said at base + i seconds; the clock is read once per publish.
	base := time.UnixMilli(1_790_000_000_000)
	said := 0
	server.chat.SetClock(func() time.Time {
		at := base.Add(time.Duration(said) * time.Second)
		said++
		return at
	})
	a := dialWS(t, server.srv)
	helloWS(t, a)
	enterChatWorld(t, a, division, e2eChatNameA)
	for i := 0; i < 12; i++ {
		message := fmt.Sprintf("public %d", i)
		sendFrame(t, a, chat.OpChatRequest, chatRequestFrame(chat.ChatTypeAll, "", message))
		expectExact(t, a, chat.OpChatBroadcast, namedBroadcast(chat.ChatTypeGlobal, e2eChatNameA, message), "own global line")
		expectExact(t, a, chat.OpChatAck, []byte{1, 1, 255}, "keyed receipt")
	}
	sendFrame(t, a, chat.OpChatRequest, chatRequestFrame(chat.ChatTypeWhisper, e2eChatNameA, "private"))
	expectExact(t, a, chat.OpChatAck, []byte{1, 2, 255}, "private receipt")
	b := dialWS(t, server.srv)
	helloWS(t, b)
	enterChatWorld(t, b, division, e2eChatNameB)
	history := []byte{2, 10}
	for i := 2; i < 12; i++ {
		line := namedBroadcast(chat.ChatTypeGlobal, e2eChatNameA, fmt.Sprintf("public %d", i))
		history = binary.LittleEndian.AppendUint64(history, uint64(base.Add(time.Duration(i)*time.Second).UnixMilli()))
		history = append(history, byte(len(line)), byte(len(line)>>8))
		history = append(history, line...)
	}
	expectExact(t, b, chat.OpChatHistory, history, "ordered history in one frame")
	gameReadyBarrier(t, b, "bounded public-only replay")
	sendFrame(t, b, enterworld.OpcodeGameReady, nil)
	gameReadyBarrier(t, b, "no second replay")
	sendFrame(t, a, chat.OpChatRequest, chatRequestFrame(chat.ChatTypeAll, "", "live"))
	expectExact(t, a, chat.OpChatBroadcast, namedBroadcast(chat.ChatTypeGlobal, e2eChatNameA, "live"), "live own line")
	expectExact(t, a, chat.OpChatAck, []byte{1, 1, 255}, "live receipt")
	expectExact(t, b, chat.OpChatBroadcast, namedBroadcast(chat.ChatTypeGlobal, e2eChatNameA, "live"), "live after replay")
	gameReadyBarrier(t, b, "no duplicate live delivery")
}

/*
================
TestGlobalItemBetweenOrdinaryLinesSurvivesRelogin
================
*/
func TestGlobalItemBetweenOrdinaryLinesSurvivesRelogin(t *testing.T) {
	const division = "global-official"
	server := startChatServer(t, filepath.Join(t.TempDir(), "authority"), division)
	const at = 1790000000000
	server.chat.SetClock(func() time.Time { return time.UnixMilli(at) })
	a := dialWS(t, server.srv)
	helloWS(t, a)
	enterChatWorld(t, a, division, e2eChatNameA)
	ordinary := func(text string) []byte {
		line := namedBroadcast(chat.ChatTypeGlobal, e2eChatNameA, text)
		sendFrame(t, a, chat.OpChatRequest, chatRequestFrame(chat.ChatTypeGM, "", text))
		expectExact(t, a, chat.OpChatBroadcast, line, "public line")
		expectExact(t, a, chat.OpChatAck, []byte{1, 3, 255}, "receipt")
		return line
	}
	first := ordinary("Question")
	reply := namedBroadcast(chat.ChatTypeGlobal, "Alias", "Reply")
	server.chat.PublishGlobalItem(division, e2eChatNameB, "Reply", reply, nil)
	expectExact(t, a, chat.OpChatBroadcast, reply, "live reply")
	last := ordinary("Thanks")
	b := dialWS(t, server.srv)
	helloWS(t, b)
	enterChatWorld(t, b, division, e2eChatNameB)
	history := []byte{2, 3}
	for _, line := range [][]byte{first, reply, last} {
		history = binary.LittleEndian.AppendUint64(history, at)
		history = binary.LittleEndian.AppendUint16(history, uint16(len(line)))
		history = append(history, line...)
	}
	expectExact(t, b, chat.OpChatHistory, history, "both sides in order under display names")
	server.chat.PublishGlobalItem(division, e2eChatNameB, "Reply", reply, nil)
	expectExact(t, a, chat.OpChatBroadcast, reply, "live item once")
	gameReadyBarrier(t, b, "item response is the only sender echo")
	gameReadyBarrier(t, a, "no duplicate")
}

/*
================
TestPublicNoticesReplayOnceWithoutLiveBanners
================
*/
func TestPublicNoticesReplayOnceWithoutLiveBanners(t *testing.T) {
	const division = "global-official"
	server := startChatServer(t, filepath.Join(t.TempDir(), "authority"), division)
	at := time.UnixMilli(1_790_000_000_000)
	server.chat.SetClock(func() time.Time { return at })
	server.chat.PublishAnnouncement(division, chat.EncodeChatNotice("expired"))
	at = at.Add(time.Hour)
	server.chat.PublishAnnouncement("other", chat.EncodeChatNotice("another shard"))
	a := dialWS(t, server.srv)
	helloWS(t, a)
	enterChatWorld(t, a, division, e2eChatNameA)
	gameReadyBarrier(t, a, "no expired or cross-shard announcements")
	history := []byte{3, 10}
	for i := 0; i < 12; i++ {
		line := chat.EncodeChatNotice(fmt.Sprintf("notice %d", i))
		server.chat.PublishAnnouncement(division, line)
		expectExact(t, a, chat.OpChatBroadcast, line, "one live notice")
		if i < 2 {
			continue
		}
		history = binary.LittleEndian.AppendUint64(history, uint64(at.UnixMilli()))
		history = binary.LittleEndian.AppendUint16(history, uint16(len(line)))
		history = append(history, line...)
		line[0] = 0
	}
	b := dialWS(t, server.srv)
	helloWS(t, b)
	enterChatWorld(t, b, division, e2eChatNameB)
	expectExact(t, b, chat.OpChatHistory, history, "time-stamped public notices, unchanged and bounded")
	sendFrame(t, b, enterworld.OpcodeGameReady, nil)
	gameReadyBarrier(t, b, "no repeated announcements")
}
