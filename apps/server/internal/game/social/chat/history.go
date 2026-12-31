/*
===========================================================================

history.go - bounded beta public chat and ordered session admission

One runtime owns the public transcript and its recipients. Admission replays
the last ten public messages before subscribing to live delivery under the
same lock, preventing a message from being missed or replayed twice. The
replay is one OpChatHistory frame, never live 0x3667 lines, so the client
can tell a transcript from speech. Each retained line keeps the server time
it was said, so a player who logs in later sees when it was really sent
(BUG-067). Private channels never enter this owner. History is ephemeral and
ends with the shard.

===========================================================================
*/
package chat

import (
	"encoding/binary"
	"opensro.online/server/internal/game/item/wire"
	"sync"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/social/chatfeed"
	"opensro.online/server/internal/game/social/chatlog"
	"opensro.online/server/internal/game/social/chatreport"
	"opensro.online/server/internal/transport"
)

const (
	publicHistoryLimit = 10
	// A separate frame preserves all ten player lines. Older browsers
	// skip unknown transcript versions instead of treating notices as speech.
	noticeHistoryVersion byte = 3
	noticeHistoryAge          = time.Hour
)

/*
================
publicLine

One retained public line: its 0x3667 payload and the server wall-clock
time it was published, in Unix milliseconds.
================
*/
type publicLine struct {
	payload  []byte
	sentAtMs int64
	// prelude is the line's item reference frames (itemlinks.go), sent
	// ahead of it live and ahead of the replayed history.
	prelude []wire.Frame
}

/*
================
publicMember
================
*/
type publicMember struct {
	character string
	division  string
	session   *transport.Session
}

/*
================
Runtime

This is the beta public-chat owner, not a store for whispers, guild or party
messages. Registration creates one instance for the lifetime of the hub.
================
*/
type Runtime struct {
	// SkillProgress quotes the bound speaker only on beta growth shards.
	SkillProgress func(string, *enterworld.Character) []string
	// RebuildPending only inspects the bound character. Viewing help must never unlock training.
	RebuildPending func(string, *enterworld.Character) bool
	// ConfirmRebuild handles private confirmation after a shard mastery refund.
	ConfirmRebuild func(string, *enterworld.Character) string
	// Fireworks starts a show where the speaker stands and returns the answer
	// (game/fireworks, SRO_FIREWORKS); nil leaves /fireworks ordinary chat.
	Fireworks     func(string, *enterworld.Character) string
	mu            sync.Mutex
	history       map[string][]publicLine
	announcements map[string][]publicLine
	members       map[uint64]publicMember
	// now stamps published lines; Register sets time.Now, tests may pin it.
	now func() time.Time

	// Unions answers union chat; set by wiring before the hub serves.
	Unions UnionView
	// Stalls answers stall chat; set by wiring before the hub serves.
	Stalls StallView
	// Camps answers training-camp chat (#5996); set by wiring before the hub serves.
	Camps CampView
	// ItemLinks is the port-only SRO_CHAT_ITEM_LINKS switch (itemlinks.go):
	// nil keeps the native lane. Set by wiring before the hub serves.
	ItemLinks *ItemLinks
	// Feed receives every published public line for the website
	// (chatfeed, port-only); nil keeps the transcript in-game only.
	Feed *chatfeed.Feed
	// ShadowMuted reports a staff shadow-muted line, by account or by word (shadowmute,
	// port-only, not native); nil mutes no one.
	ShadowMuted func(accountID, text string) bool
	// ModerationLog keeps every accepted line for the staff (chatlog,
	// port-only, not native), muted lines included and marked; nil
	// keeps no log.
	ModerationLog *chatlog.Log
	// Reports is the /report chat-abuse intake (chatreport, port-only,
	// not native, #2959); nil leaves "/report ..." as ordinary chat
	// text, the native posture for a command the original lacks.
	Reports *chatreport.Service
	// Contributor is the /contributor title switch (contributor,
	// port-only, not native, #3358): the answer line and true when the
	// line was the command; nil leaves "/contributor" ordinary text.
	Contributor func(accountID, message string) (answer string, handled bool)
	// CaravanCommand handles port-only AI caravan commands (!caravans,
	// !memory, !accept, !hire, !attack) when SRO_AI_CARAVANS is on.
	CaravanCommand func(divisionID, playerName string, playerJob uint8, message string) (answer string, handled bool)
	// PlusFailNotice commits the speaker's failed-reinforcement
	// announcement choice (the /plusfail command, plusfail.go,
	// port-only, not native, #3682): on asks for the announcements on,
	// and the result reports whether the choice was stored. Nil
	// leaves "/plusfail" ordinary text.
	PlusFailNotice func(character *enterworld.Character, on bool) bool
	// AdvertiseDuel sends a GM invitation to the speaker's division.
	AdvertiseDuel func(division string) bool
	JobWarCommand func(division, name string, id int64, operation string) string
	// HonorStanding reads the speaker's Activity Honor for the /honor
	// command (honor.go, port-only, not native, SRO_ACTIVITY_HONOR). Nil
	// leaves "/honor" ordinary text.
	HonorStanding func(character *enterworld.Character) HonorStanding
	// EventBotWhisper is the EventBot host's intake (social/eventbot,
	// port-only, not native, #3533): the host is asked about every
	// whisper and claims the ones addressed to it (handled), answering
	// with the bot's reply lines. Nil is never asked: a whisper to the
	// bot's name is the native cannot-find-target refusal.
	EventBotWhisper func(divisionID string, sender *enterworld.Character, target, text string) (replies []string, handled bool)
}

/*
================
AgentChatPayload

Builds a normal, local chat line for observers that know the agent's GID.
================
*/
func AgentChatPayload(gid uint32, text string) []byte {
	return EncodeChatBroadcastGid(ChatTypeAll, gid, ClampChatUnits(text, MaxChatNoticeUnits))
}

/*
================
WorldBound

The composition root calls this after exclusive character admission. Scene
reentry on the same session retains its client transcript and does not replay.
================
*/
func (rt *Runtime) WorldBound(session *transport.Session, division, character string) {
	if !ClosedBetaGlobalChat || session == nil || !session.WorldReady() || session.Evicted() {
		return
	}
	rt.mu.Lock()
	defer rt.mu.Unlock()
	if _, exists := rt.members[session.ID]; exists {
		return
	}
	if rows := rt.history[division]; len(rows) != 0 {
		for _, row := range rows {
			sendPrelude(session, row.prelude)
		}
		if err := session.Send(OpChatHistory, encodeChatHistory(chatHistoryVersion, rows)); err != nil {
			return
		}
	}
	if rows := rt.recentAnnouncements(division); len(rows) != 0 {
		if err := session.Send(OpChatHistory, encodeChatHistory(noticeHistoryVersion, rows)); err != nil {
			return
		}
	}
	rt.members[session.ID] = publicMember{division: division, character: character, session: session}
}

/*
================
sessionClosed
================
*/
func (rt *Runtime) sessionClosed(session *transport.Session, _ error) {
	rt.mu.Lock()
	delete(rt.members, session.ID)
	rt.mu.Unlock()
}

/*
================
publish

Only the server's named global broadcast is eligible. Send the authoritative
line to its author too: the native acknowledgement echoes the requested
channel and therefore cannot describe a beta remap from All to Global.
author is the sender's character name, threaded from the handler: the
payload carries only the display name, and the feed's identity must never
be decoded back out of it. text is the line as the feed stores it
(Outcome.PlainText: item-link markers replaced by labels).
================
*/
func (rt *Runtime) publish(division, author, text string, line publicLine) {
	rt.publishNamed(division, author, text, line, false)
}

/*
================
PublishGlobalItem

The item use response already echoes the line to the sender. Admit
everyone else under the same lock as ordinary public speech and replay.
================
*/
func (rt *Runtime) PublishGlobalItem(division, author, text string, payload []byte, prelude []wire.Frame) {
	rt.publishNamed(division, author, text, publicLine{payload: payload, prelude: prelude}, true)
}

/*
================
publishNamed
================
*/
func (rt *Runtime) publishNamed(division, author, text string, line publicLine, item bool) {
	payload := line.payload
	if len(payload) == 0 || payload[0] != ChatTypeGlobal {
		return
	}
	rt.mu.Lock()
	defer rt.mu.Unlock()
	rt.history[division] = rt.retain(rt.history[division], line)
	if _, name, _, ok := decodeNamedHead(payload); ok {
		kind := chatfeed.KindChat
		if item {
			kind = chatfeed.KindGlobal
		}
		rt.Feed.Record(division, kind, author, name, text)
	}
	if !item {
		author = ""
	}
	rt.fanOut(division, line, author)
}

/*
================
retain

Called under the admission lock. Never retain the caller's payload buffer.
================
*/
func (rt *Runtime) retain(rows []publicLine, line publicLine) []publicLine {
	if len(rows) == publicHistoryLimit {
		copy(rows, rows[1:])
		rows = rows[:publicHistoryLimit-1]
	}
	line.payload = append([]byte(nil), line.payload...)
	line.sentAtMs = rt.now().UnixMilli()
	return append(rows, line)
}

/*
================
recentAnnouncements

Only public announcements are eligible. Discard old operational messages,
even on a quiet shard where ten new announcements might take days.
================
*/
func (rt *Runtime) recentAnnouncements(division string) []publicLine {
	rows := rt.announcements[division]
	if len(rows) == 0 {
		return nil
	}
	cutoff := rt.now().Add(-noticeHistoryAge).UnixMilli()
	for len(rows) > 0 && rows[0].sentAtMs <= cutoff {
		rows = rows[1:]
	}
	return rows
}

/*
================
PublishAnnouncement

Only the authenticated operator and /NOTICE publishers call this. Never
infer public visibility from a channel number. Private replies, account
repairs and event countdowns also use channel 7.
================
*/
func (rt *Runtime) PublishAnnouncement(division string, payload []byte) {
	if len(payload) < 3 || payload[0] != chatTypeNotice {
		return
	}
	rt.mu.Lock()
	defer rt.mu.Unlock()
	if rt.announcements == nil {
		rt.announcements = make(map[string][]publicLine)
	}
	line := publicLine{payload: payload}
	rt.announcements[division] = rt.retain(rt.announcements[division], line)
	rt.fanOut(division, line, "")
}

/*
================
fanOut
================
*/
func (rt *Runtime) fanOut(division string, line publicLine, skip string) {
	for _, member := range rt.members {
		if skip != "" && member.character == skip {
			continue
		}
		if member.division == division && member.session.WorldReady() && !member.session.Evicted() {
			sendPrelude(member.session, line.prelude)
			_ = member.session.Send(OpChatBroadcast, line.payload)
		}
	}
}

/*
================
encodeChatHistory

The OpChatHistory payload (version 2): version, count, then for each
retained line its send time as u64 little-endian Unix milliseconds, its u16
payload length and the 0x3667 payload. The transcript holds at most ten
lines, each bounded by the chat text limit, so the frame stays small.
================
*/
func encodeChatHistory(version byte, rows []publicLine) []byte {
	out := []byte{version, byte(len(rows))}
	for _, row := range rows {
		out = binary.LittleEndian.AppendUint64(out, uint64(row.sentAtMs))
		out = append(out, byte(len(row.payload)), byte(len(row.payload)>>8))
		out = append(out, row.payload...)
	}
	return out
}
