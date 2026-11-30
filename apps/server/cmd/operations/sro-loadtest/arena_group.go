/*
===========================================================================

arena_group.go - the arena bots' parties and guilds

The Party and Guild modes need a unit before the application: a party
of at least five, a guild with at least ten entrants. A bot whose spec
leads a group forms it at the manager, where the scenario's bots
gather: it invites every member it sees, the way a player does from the
target window, and only it applies (the application carries the unit).
Every arena bot accepts a party or guild prompt it is sent.

An invite is answered only by the member's consent, which a person in
a browser gives seconds later; an invite sent before the party has
formed is lost. So the leader invites one member at a time, waits for
that member's join to come back, and invites again one who has not
joined, before it applies with a whole unit.

	party   0x70D5 {u32 target gid, u8 options} forms it with the first
	        member, with experience sharing on: only such a party holds
	        five and more (one without it holds four), 0x751A {u32
	        target gid} invites each further one
	guild   0x7663 {u32 npc gid, u16-len name} creates it at a guild
	        manager the leader has selected and stands by (the server
	        refuses it anywhere else, as the native create row belongs
	        to that manager's talk), so the leader walks there first and
	        back to the arena manager after; refused when the leader
	        already has one, which a scratch world keeps between runs.
	        0x73AD {u32 target gid} invites a member
	consent the prompt 0x3393 {u8 type, u32 inviter, ...} (2 a party,
	        3 a party join, 5 a guild) is answered {1, 1}

===========================================================================
*/
package main

import (
	"context"
	"fmt"
	"time"

	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/social/party"
	"opensro.online/server/internal/game/world/styria"
)

// The group's opcodes and prompt types.
const (
	opPartyInvite      uint16 = 0x70D5
	opPartyJoinInvite  uint16 = 0x751A
	opGuildCreate      uint16 = 0x7663
	opGuildInvite      uint16 = 0x73AD
	opInvitationPrompt uint16 = 0x3393
	opPartyInfo        uint16 = 0x35D6
	opPartyUpdate      uint16 = 0x3E58
	opGuildUpdate      uint16 = 0x3B29

	// The arena manager stands in Alexandria; so does this guild
	// manager (the south area's, a guild-service NPC).
	guildManagerCodename = "NPC_SD_M_AREA_GUILD"

	promptParty     = 2
	promptPartyJoin = 3
	promptGuild     = 5

	// A member in: the party's info carrying its roster (the party
	// formed with its first member), a party update of type join, a
	// guild update of subOp join.
	partyInfoRoster = 2
	partyUpdateJoin = 2
	guildUpdateJoin = 2
)

// The form-up's pacing: how long a leader waits for its members to come
// into sight, and the pause after each invite for its consent.
const (
	groupSightTimeout = 90 * time.Second
	groupConsentPause = 2 * time.Second
	groupJoinTimeout  = 15 * time.Second
	// A person in a browser may still be loading the town when the
	// first invites go out: two minutes of tries before giving up.
	groupInviteTries = 8
)

/*
================
arenaGroupSpec

A group the bot leads: "party" or "guild", the guild's name, and the
members by character name.
================
*/
type arenaGroupSpec struct {
	Kind    string   `json:"kind"`
	Name    string   `json:"name,omitempty"`
	Members []string `json:"members"`
}

/*
================
arenaBot.answerPrompt

Accepts a party or guild prompt; other prompts (an exchange) are left.
================
*/
func (b *arenaBot) answerPrompt(payload []byte) {
	if len(payload) == 0 {
		return
	}
	switch payload[0] {
	case promptParty, promptPartyJoin, promptGuild:
		b.note("accepted a group prompt (type %d)", payload[0])
		_ = b.send(opInvitationPrompt, []byte{1, 1})
	}
}

/*
================
arenaBot.formGroup

The leader's form-up: waits for each member to come into sight, then
invites them one by one.
================
*/
func (b *arenaBot) formGroup(ctx context.Context) error {
	group := b.spec.Lead
	if group.Kind == "guild" {
		if err := b.createGuild(ctx, group.Name); err != nil {
			return err
		}
	}
	gids, err := b.waitForMembers(ctx, group.Members)
	if err != nil {
		return err
	}
	for index, gid := range gids {
		opcode, payload := opGuildInvite, wire.NewWriter(4).U32(gid).Payload()
		if group.Kind == "party" {
			opcode = opPartyJoinInvite
			if index == 0 {
				opcode, payload = opPartyInvite, wire.NewWriter(5).U32(gid).U8(party.PartyOptionExpShare).Payload()
			}
		}
		if err := b.inviteUntilJoined(ctx, opcode, payload); err != nil {
			return fmt.Errorf("%s never joined the %s: %w", group.Members[index], group.Kind, err)
		}
	}
	b.note("%d members joined the %s", len(gids), group.Kind)
	return nil
}

/*
================
arenaBot.createGuild

Creates the guild at the guild manager: the bot goes there, selects
it, sends the create naming it, and returns to the arena manager where
its members gather.
================
*/
func (b *arenaBot) createGuild(ctx context.Context, name string) error {
	if err := b.goToOfficer(ctx, guildManagerCodename); err != nil {
		return err
	}
	officer := b.world.nearest(b.selfPos(), func(o *botObject) bool { return o.Codename == guildManagerCodename })
	if officer == nil {
		return fmt.Errorf("no %s in sight after arriving", guildManagerCodename)
	}
	if _, err := b.selectObject(ctx, officer.Gid); err != nil {
		return fmt.Errorf("select %s: %w", guildManagerCodename, err)
	}
	text := []byte(name)
	payload := wire.NewWriter(6 + len(text)).U32(officer.Gid).U16(uint16(len(text))).Bytes(text).Payload()
	if err := b.send(opGuildCreate, payload); err != nil {
		return err
	}
	if err := pause(ctx, b.consentPause()); err != nil {
		return err
	}
	return b.goToOfficer(ctx, styria.ManagerCodename)
}

/*
================
arenaBot.inviteUntilJoined

Sends one invite and waits for a member's join; sends it again when
none came back, up to groupInviteTries.
================
*/
func (b *arenaBot) inviteUntilJoined(ctx context.Context, opcode uint16, payload []byte) error {
	for try := 0; try < groupInviteTries; try++ {
		mark := b.joinCount()
		if err := b.send(opcode, payload); err != nil {
			return err
		}
		joined, err := b.waitJoin(ctx, mark)
		if err != nil || joined {
			return err
		}
		b.note("invite 0x%04X try %d: no join came back", opcode, try+1)
	}
	return fmt.Errorf("no join after %d invites", groupInviteTries)
}

/*
================
arenaBot.noteJoin

A member came into the bot's party or guild (applyFrame).
================
*/
func (b *arenaBot) noteJoin() {
	b.mu.Lock()
	b.joins++
	b.mu.Unlock()
	b.signal()
}

/*
================
arenaBot.joinCount
================
*/
func (b *arenaBot) joinCount() int {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.joins
}

/*
================
arenaBot.waitJoin

Whether a join came after mark, within the join wait.
================
*/
func (b *arenaBot) waitJoin(ctx context.Context, mark int) (bool, error) {
	timer := time.NewTimer(b.joinWait())
	defer timer.Stop()
	for b.joinCount() == mark {
		select {
		case <-ctx.Done():
			return false, ctx.Err()
		case <-timer.C:
			return false, nil
		case <-b.changed:
		}
	}
	return true, nil
}

/*
================
arenaBot.joinWait

How long the leader waits for an invited member's join; tests shorten
it (consentWait).
================
*/
func (b *arenaBot) joinWait() time.Duration {
	if b.consentWait > 0 {
		return b.consentWait
	}
	return groupJoinTimeout
}

/*
================
arenaBot.consentPause

The pause after the guild's creation; tests shorten it (consentWait).
================
*/
func (b *arenaBot) consentPause() time.Duration {
	if b.consentWait > 0 {
		return b.consentWait
	}
	return groupConsentPause
}

/*
================
arenaBot.waitForMembers

Every member's gid once all are in sight.
================
*/
func (b *arenaBot) waitForMembers(ctx context.Context, members []string) ([]uint32, error) {
	deadline := time.Now().Add(groupSightTimeout)
	for {
		gids, missing := make([]uint32, 0, len(members)), ""
		for _, name := range members {
			gid := b.world.gidByName(name)
			if gid == 0 {
				missing = name
				break
			}
			gids = append(gids, gid)
		}
		if missing == "" {
			return gids, nil
		}
		if time.Now().After(deadline) {
			return nil, fmt.Errorf("member %s never came into sight", missing)
		}
		if err := pause(ctx, time.Second); err != nil {
			return nil, err
		}
	}
}

/*
================
pause
================
*/
func pause(ctx context.Context, d time.Duration) error {
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return nil
	}
}
