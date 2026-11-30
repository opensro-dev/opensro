/*
===========================================================================

arena_group_test.go - the arena bots' party and guild form-up

===========================================================================
*/
package main

import (
	"context"
	"testing"
	"time"

	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/social/party"
	"opensro.online/server/internal/game/world/styria"
	"opensro.online/server/internal/transport"
)

/*
================
groupBot

A bot that records what it sends, with these players in sight.
================
*/
func groupBot(spec arenaBotSpec, players map[string]uint32) (*arenaBot, *[]transport.Frame) {
	world := newBotWorld()
	for name, gid := range players {
		world.objects[gid] = &botObject{Gid: gid, Kind: refKindPlayer, Name: name}
	}
	var sent []transport.Frame
	b := &arenaBot{spec: spec, world: world, consentWait: time.Millisecond, changed: make(chan struct{}, 1)}
	b.sendFrame = func(frame transport.Frame) error {
		sent = append(sent, frame)
		return nil
	}
	return b, &sent
}

/*
================
joiningMembers

Answers the bot's invites the way the server does once a member
consents: the party forms (0x35D6 with its roster), a further member
joins it (0x3E58 type 2), a guild member joins (0x3B29 subOp 2). An
invite to a member in late is left unanswered, the way an invite sent
before the party has formed is lost.
================
*/
func joiningMembers(b *arenaBot, sent *[]transport.Frame, late map[uint32]int) {
	b.sendFrame = func(frame transport.Frame) error {
		*sent = append(*sent, frame)
		if len(frame.Payload) < 4 {
			return nil
		}
		gid := uint32(frame.Payload[0]) | uint32(frame.Payload[1])<<8 | uint32(frame.Payload[2])<<16 | uint32(frame.Payload[3])<<24
		if late[gid] > 0 {
			late[gid]--
			return nil
		}
		switch frame.Opcode {
		case opPartyInvite:
			b.applyFrame(transport.Frame{Opcode: opPartyInfo, Payload: []byte{partyInfoRoster, 2}})
		case opPartyJoinInvite:
			b.applyFrame(transport.Frame{Opcode: opPartyUpdate, Payload: []byte{partyUpdateJoin}})
		case opGuildInvite:
			b.applyFrame(transport.Frame{Opcode: opGuildUpdate, Payload: []byte{guildUpdateJoin}})
		}
		return nil
	}
}

/*
================
atGuildManager

Puts the bot beside a guild manager and the arena manager, and answers
its select of the guild manager the way the server does. Call it after
joiningMembers, whose answers it keeps.
================
*/
const guildManagerGid, arenaManagerGid = 701, 702

func atGuildManager(t *testing.T, b *arenaBot, sent *[]transport.Frame) {
	t.Helper()
	b.selects = map[uint32][]byte{}
	here := botPos{Region: 23687, X: 1240, Y: 245, Z: 505}
	b.world.setSelf(9, &here)
	b.world.addRefs([]refRow{
		{RefObjID: 91010, Codename: guildManagerCodename, Kind: refKindNpc},
		{RefObjID: 91011, Codename: styria.ManagerCodename, Kind: refKindNpc},
	})
	for _, row := range [][]byte{spawnRow(91010, guildManagerGid, here, false), spawnRow(91011, arenaManagerGid, here, false)} {
		if err := b.world.applySpawn(row, true); err != nil {
			t.Fatal(err)
		}
	}
	members := b.sendFrame
	b.sendFrame = func(frame transport.Frame) error {
		if frame.Opcode != wire.OpObjectSelectRequest {
			return members(frame)
		}
		*sent = append(*sent, frame)
		b.mu.Lock()
		b.selects[guildManagerGid] = []byte{1}
		b.mu.Unlock()
		b.signal()
		return nil
	}
}

/*
================
TestArenaBotInvitesAgainAMemberWhoDidNotJoin

An invite whose member never joins (sent before the party had formed,
so the server dropped it) is sent again, until the member is in: the
unit must be whole before the leader applies.
================
*/
func TestArenaBotInvitesAgainAMemberWhoDidNotJoin(t *testing.T) {
	players := map[string]uint32{"Arena02": 102, "Arena03": 103, "Arena04": 104}
	for _, kind := range []string{"party", "guild"} {
		b, sent := groupBot(arenaBotSpec{Lead: &arenaGroupSpec{Kind: kind, Name: "Blue", Members: []string{"Arena02", "Arena03", "Arena04"}}}, players)
		joiningMembers(b, sent, map[uint32]int{103: 1})
		if kind == "guild" {
			atGuildManager(t, b, sent)
		}
		if err := b.formGroup(context.Background()); err != nil {
			t.Fatalf("%s: %v", kind, err)
		}
		invites := map[uint32]int{}
		for _, frame := range *sent {
			if frame.Opcode != opGuildCreate && frame.Opcode != wire.OpObjectSelectRequest && len(frame.Payload) >= 4 {
				invites[uint32(frame.Payload[0])|uint32(frame.Payload[1])<<8|uint32(frame.Payload[2])<<16|uint32(frame.Payload[3])<<24]++
			}
		}
		if invites[102] != 1 || invites[103] != 2 || invites[104] != 1 {
			t.Fatalf("%s: invites per member %v, want 102:1 103:2 104:1", kind, invites)
		}
	}
}

/*
================
TestArenaBotGivesUpOnAMemberWhoNeverJoins

A member who never joins fails the form-up after the last try, rather
than applying with a unit too small (refused 0x0E).
================
*/
func TestArenaBotGivesUpOnAMemberWhoNeverJoins(t *testing.T) {
	players := map[string]uint32{"Arena02": 102, "Arena03": 103}
	b, sent := groupBot(arenaBotSpec{Lead: &arenaGroupSpec{Kind: "party", Members: []string{"Arena02", "Arena03"}}}, players)
	joiningMembers(b, sent, map[uint32]int{103: groupInviteTries})
	if err := b.formGroup(context.Background()); err == nil {
		t.Fatal("the form-up succeeded without Arena03")
	}
}

/*
================
TestArenaBotAcceptsOnlyGroupPrompts

A party, party-join or guild prompt is accepted {1, 1}; an exchange
prompt is left to nobody.
================
*/
func TestArenaBotAcceptsOnlyGroupPrompts(t *testing.T) {
	for _, tc := range []struct {
		prompt byte
		answer bool
	}{{promptParty, true}, {promptPartyJoin, true}, {promptGuild, true}, {1, false}} {
		b, sent := groupBot(arenaBotSpec{}, nil)
		b.answerPrompt([]byte{tc.prompt, 1, 0, 0, 0, 0})
		if got := len(*sent) == 1 && (*sent)[0].Opcode == opInvitationPrompt && string((*sent)[0].Payload) == "\x01\x01"; got != tc.answer {
			t.Fatalf("prompt %d: sent %v, want an accept %v", tc.prompt, *sent, tc.answer)
		}
	}
}

/*
================
TestArenaBotFormsThePartyThenInvites

The first member forms the party (0x70D5) with experience sharing on,
since only such a party holds the Party mode's five and more (one
without it holds four); each further one is invited into it (0x751A);
a guild is created first.
================
*/
func TestArenaBotFormsThePartyThenInvites(t *testing.T) {
	players := map[string]uint32{"Arena02": 102, "Arena03": 103}
	b, sent := groupBot(arenaBotSpec{Lead: &arenaGroupSpec{Kind: "party", Members: []string{"Arena02", "Arena03"}}}, players)
	joiningMembers(b, sent, nil)
	if err := b.formGroup(context.Background()); err != nil {
		t.Fatal(err)
	}
	want := []transport.Frame{
		{Opcode: opPartyInvite, Payload: wire.NewWriter(5).U32(102).U8(party.PartyOptionExpShare).Payload()},
		{Opcode: opPartyJoinInvite, Payload: wire.NewWriter(4).U32(103).Payload()},
	}
	if len(*sent) != len(want) {
		t.Fatalf("sent %v, want %v", *sent, want)
	}
	for index := range want {
		if (*sent)[index].Opcode != want[index].Opcode || string((*sent)[index].Payload) != string(want[index].Payload) {
			t.Fatalf("frame %d = %v, want %v", index, (*sent)[index], want[index])
		}
	}

}

/*
================
TestArenaBotCreatesTheGuildAtTheGuildManager

The server creates a guild only at a selected guild manager in range,
so the leader selects one and names it in the create; an npc gid of 0
is refused and leaves every invite unanswered.
================
*/
func TestArenaBotCreatesTheGuildAtTheGuildManager(t *testing.T) {
	b, sent := groupBot(arenaBotSpec{Lead: &arenaGroupSpec{Kind: "guild", Name: "Blue", Members: []string{"Arena02"}}},
		map[string]uint32{"Arena02": 102})
	joiningMembers(b, sent, nil)
	atGuildManager(t, b, sent)
	if err := b.formGroup(context.Background()); err != nil {
		t.Fatal(err)
	}
	want := []transport.Frame{
		{Opcode: wire.OpObjectSelectRequest, Payload: encodeObjectSelect(guildManagerGid)},
		{Opcode: opGuildCreate, Payload: wire.NewWriter(10).U32(guildManagerGid).U16(4).Bytes([]byte("Blue")).Payload()},
		{Opcode: opGuildInvite, Payload: wire.NewWriter(4).U32(102).Payload()},
	}
	if len(*sent) != len(want) {
		t.Fatalf("guild form-up sent %v, want %v", *sent, want)
	}
	for index := range want {
		if (*sent)[index].Opcode != want[index].Opcode || string((*sent)[index].Payload) != string(want[index].Payload) {
			t.Fatalf("frame %d = %v, want %v", index, (*sent)[index], want[index])
		}
	}
}
