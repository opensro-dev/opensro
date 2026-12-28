/*
===========================================================================

e2e_letter_order_test.go - the client's mailbox is the stored one, row for row

A read or a delete names a letter by its place, so a recipient whose list
differs from the stored one deletes the wrong letter. These tests rebuild the
recipient's list from the frames a client reads (mailboxView) and compare it
with the store: with several senders at once, with a letter stored during the
loading screen, and with one stored while a resumed session is seeded again.

===========================================================================
*/
package community_test

import (
	"encoding/binary"
	"math"
	"path/filepath"
	"reflect"
	"sync/atomic"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/social/community"
	"opensro.online/server/internal/testsupport/entryauth"
	"opensro.online/server/internal/transport"
)

const (
	letterOrderOther = "e2eLetterCam"
	// The longest a stored letter waits to be overtaken. Only faulty code
	// ends the wait early, so a slow machine cannot fail a correct one.
	letterOvertakeWait    = 250 * time.Millisecond
	letterOrderGuildLevel = 4 // the least that may write to any name
	letterRowTailSize     = 9 // u32 model, u32 time, u8 read flag
)

/*
================
hookedLetterStore

The authority's letter door with a stop between storing a letter and
answering its sender's lane.
================
*/
type hookedLetterStore struct {
	domain.LetterStore
	stored func()
}

func (door hookedLetterStore) DeliverLetter(divisionID string, senderID, receiverID int64, maxCount int, letter domain.LetterRecord) domain.LetterDelivery {
	delivery := door.LetterStore.DeliverLetter(divisionID, senderID, receiverID, maxCount, letter)
	if door.stored != nil {
		door.stored()
	}
	return delivery
}

/*
================
mailboxView

The recipient's list as a client keeps it: a 0xB3CD replaces it, a 0x3F9A
letter event joins its end. Rows are named by their sender.
================
*/
type mailboxView struct{ senders []string }

func (view *mailboxView) receive(t *testing.T, f transport.Frame) {
	t.Helper()
	reader := wire.NewReader(f.Payload)
	switch f.Opcode {
	case community.OpLetterListAnswer:
		_, _ = reader.U8()
		count, _ := reader.U8()
		view.senders = nil
		for range count {
			name, _ := reader.Str()
			view.senders = append(view.senders, name)
			_, _ = reader.Bytes(letterRowTailSize)
		}
	case community.OpFriendLetterEventPush:
		if kind, _ := reader.U8(); kind != community.CommunityEventLetterReceived {
			return
		}
		name, _ := reader.Str()
		view.senders = append(view.senders, name)
	}
}

// drain reads every frame queued before a ping's answer into the view.
func (view *mailboxView) drain(t *testing.T, c *websocket.Conn) {
	t.Helper()
	const token = 0x5e77e4
	ping := binary.LittleEndian.AppendUint64(nil, token)
	sendFrame(t, c, transport.OpPing, ping)
	for {
		_, data, err := c.ReadMessage()
		if err != nil {
			t.Fatalf("draining the recipient: %v", err)
		}
		f, err := transport.DecodeFrame(data)
		if err != nil {
			t.Fatalf("draining the recipient: %v", err)
		}
		if f.Opcode == transport.OpPong && string(f.Payload) == string(ping) {
			return
		}
		view.receive(t, f)
	}
}

func assertMailboxView(t *testing.T, server e2eServer, view mailboxView, count int) {
	t.Helper()
	var stored []string
	for _, letter := range server.authority.Letters().Mailbox(e2eDivision, letterE2ECharID(t, server.authority, letterE2EReceiver)) {
		stored = append(stored, letter.Sender)
	}
	if len(stored) != count || !reflect.DeepEqual(view.senders, stored) {
		t.Fatalf("the client lists %v, the store holds %v (want %d letters)", view.senders, stored, count)
	}
}

func letterOrderSeeds(names ...string) []*enterworld.Character {
	seeds := make([]*enterworld.Character, 0, len(names))
	for _, name := range names {
		seeds = append(seeds, &enterworld.Character{
			Name:          name,
			ModelCodename: "CHAR_CH_MAN_ADVENTURER",
			RaceIndex:     e2eInt64(enterworld.RaceChina),
			Gender:        e2eInt64(enterworld.GenderMale),
		})
	}
	return seeds
}

// requestEntry sends the 0x0006 entry and reads nothing back.
func requestEntry(t *testing.T, c *websocket.Conn, name string) {
	t.Helper()
	sendFrame(t, c, transport.OpEnterWorld, transport.EncodeEnterWorld(entryauth.NewAuthenticatedEntryFixture(t, e2eDivision, name)))
}

func sendLetter(t *testing.T, c *websocket.Conn) {
	t.Helper()
	sendFrame(t, c, community.OpLetterSendRequest, letterSendRequest(letterE2EReceiver, letterE2EBody))
	expectFrame(t, c, community.OpLetterSendAckAnswer, "send ack")
}

// letterKind is one way to write to the recipient: its request and its answer.
type letterKind struct {
	name            string
	request, answer uint16
	payload         []byte
}

// foundLetterGuild gives the character a guild that may send group letters.
func foundLetterGuild(t *testing.T, server e2eServer, name string) {
	t.Helper()
	id := letterE2ECharID(t, server.authority, name)
	var master *enterworld.Character
	server.authority.ReadCharacters(e2eDivision, func(characters []*enterworld.Character) {
		for _, c := range characters {
			if c.ID == id {
				master = c
			}
		}
	})
	_, err := server.authority.Guilds().CreateGuild(e2eDivision,
		domain.GuildRecord{Name: name, Level: letterOrderGuildLevel},
		domain.GuildMemberRecord{CharID: id, JID: uint32(id), Name: name, PermMask: math.MaxUint32}, master)
	if err != nil {
		t.Fatalf("founding %s's guild: %v", name, err)
	}
}

func TestLettersArriveInTheOrderTheyAreStored(t *testing.T) {
	single := letterKind{
		"single", community.OpLetterSendRequest, community.OpLetterSendAckAnswer,
		letterSendRequest(letterE2EReceiver, letterE2EBody),
	}
	group := letterKind{
		"group", community.OpGroupLetterSendRequest, community.OpGroupLetterSendAnswer,
		groupLetterRequest(community.GroupLetterKindUnion, letterE2EBody, letterE2EReceiver),
	}
	for _, pair := range [][2]letterKind{{single, single}, {group, single}, {single, group}} {
		t.Run(pair[0].name+" then "+pair[1].name, func(t *testing.T) { checkLetterOrder(t, pair[0], pair[1]) })
	}
}

// checkLetterOrder stores Ash's letter, then lets Cam's whole send run before
// Ash's push, if the lane allows it.
func checkLetterOrder(t *testing.T, first, second letterKind) {
	t.Helper()
	var letters atomic.Int32
	stored, overtaken := make(chan struct{}), make(chan struct{})
	server := startHookedLetterServer(t, filepath.Join(t.TempDir(), "authority"),
		letterOrderSeeds(letterE2ESender, letterOrderOther, letterE2EReceiver),
		letterServerHooks{stored: func() {
			if letters.Add(1) > 1 {
				return
			}
			close(stored)
			select {
			case <-overtaken:
			case <-time.After(letterOvertakeWait):
			}
		}})
	foundLetterGuild(t, server, letterE2ESender)
	foundLetterGuild(t, server, letterOrderOther)
	ash, cam, bee := dialWS(t, server.srv), dialWS(t, server.srv), dialWS(t, server.srv)
	helloWS(t, ash)
	letterEnterWorld(t, ash, letterE2ESender)
	helloWS(t, cam)
	letterEnterWorld(t, cam, letterOrderOther)
	helloWS(t, bee)
	letterEnterWorld(t, bee, letterE2EReceiver)

	sendFrame(t, ash, first.request, first.payload)
	<-stored
	sendFrame(t, cam, second.request, second.payload)
	expectFrame(t, cam, second.answer, "the second send's answer")
	gameReadyBarrier(t, cam, "the second letter's push")
	close(overtaken)
	expectFrame(t, ash, first.answer, "the first send's answer")
	gameReadyBarrier(t, ash, "the first letter's push")

	view := mailboxView{}
	view.drain(t, bee)
	assertMailboxView(t, server, view, 2)
}

func TestALetterStoredDuringTheLoadingScreenIsListed(t *testing.T) {
	server := startLetterServer(t, filepath.Join(t.TempDir(), "authority"),
		letterOrderSeeds(letterE2ESender, letterOrderOther, letterE2EReceiver))
	ash, cam, bee := dialWS(t, server.srv), dialWS(t, server.srv), dialWS(t, server.srv)
	helloWS(t, ash)
	letterEnterWorld(t, ash, letterE2ESender)
	helloWS(t, cam)
	letterEnterWorld(t, cam, letterOrderOther)

	helloWS(t, bee)
	requestEntry(t, bee, letterE2EReceiver)
	view := mailboxView{}
	view.drain(t, bee)
	sendLetter(t, ash)
	sendFrame(t, bee, enterworld.OpcodeGameReady, nil)
	view.drain(t, bee)
	sendLetter(t, cam)
	view.drain(t, bee)
	assertMailboxView(t, server, view, 2)
}

func TestALetterStoredWhileAResumedSessionIsSeededIsListedOnce(t *testing.T) {
	var resuming atomic.Bool
	building, stored := make(chan struct{}), make(chan struct{})
	server := startHookedLetterServer(t, filepath.Join(t.TempDir(), "authority"),
		letterOrderSeeds(letterE2ESender, letterE2EReceiver),
		letterServerHooks{entryList: func() {
			if resuming.Load() {
				close(building)
				<-stored
			}
		}})
	ash, bee := dialWS(t, server.srv), dialWS(t, server.srv)
	helloWS(t, ash)
	letterEnterWorld(t, ash, letterE2ESender)
	helloWS(t, bee)
	letterEnterWorld(t, bee, letterE2EReceiver)

	resuming.Store(true)
	requestEntry(t, bee, letterE2EReceiver)
	<-building
	sendLetter(t, ash)
	// The ping is answered behind the push: it is parked at the recipient.
	gameReadyBarrier(t, ash, "the letter's push")
	close(stored)

	view := mailboxView{}
	view.drain(t, bee)
	assertMailboxView(t, server, view, 1)
}
