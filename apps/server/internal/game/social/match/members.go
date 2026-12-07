/*
===========================================================================

members.go - the party match listing's member card

Port-only, not native (SRO_V1696_SOCIAL). The v1.696 client asks for a
listing's members when a party match row is right-clicked
(CIFPartyMatchSlot sends 0x706F {u32 listing}) and draws the reply
0xB06F in its member card (CNIFPartyToolTip, party_tooltip_ptinfo): one
row per member with race, level and both masteries. The v1.150 client
has neither. The port keeps v1.696's layout on its own numbers, 0x7FD7 /
0x3FD7: v1.696's 0x706F sits in the v1.150 item plane, and the Magic
POP precedent gives a new action a free port-only opcode. Off, the
request is not registered and gets the answer any unknown request gets.

===========================================================================
*/
package match

import (
	log "github.com/sirupsen/logrus"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/transport"
)

const (
	// OpPartyMembersRequest {u32 listing}: v1.696 0x706F's body.
	OpPartyMembersRequest uint16 = 0x7FD7
	// OpPartyMembersReply: v1.696 0xB06F's body (client handler 0xcbce60):
	// u8 1, u8 count, count masked member records; or u8 2, u16 error.
	OpPartyMembersReply uint16 = 0x3FD7

	partyMembersListed  uint8 = 1
	partyMembersRefused uint8 = 2
	// partyMembersErrGone answers a listing that is no longer on the
	// board. The port's client closes the card on any refusal, so the
	// code only names the case (v1.696's own code table is unread).
	partyMembersErrGone uint16 = 2
	// maxPartyMembers bounds the count byte at the party roster's cap
	// (the card has eight rows, keys 175..73).
	maxPartyMembers = 8
)

/*
================
DecodePartyMembersRequest
================
*/
func DecodePartyMembersRequest(payload []byte) (uint32, error) {
	reader := wire.NewReader(payload)
	listing, err := reader.U32()
	if err != nil {
		return 0, err
	}
	if err := reader.Done(); err != nil {
		return 0, err
	}
	return listing, nil
}

/*
================
EncodePartyMembersReply

rows are member records as the party lane encodes them; more than the
roster's cap are cut.
================
*/
func EncodePartyMembersReply(rows [][]byte) []byte {
	if len(rows) > maxPartyMembers {
		rows = rows[:maxPartyMembers]
	}
	size := 2
	for _, row := range rows {
		size += len(row)
	}
	writer := wire.NewWriter(size).U8(partyMembersListed).U8(uint8(len(rows)))
	for _, row := range rows {
		writer.Bytes(row)
	}
	return writer.Payload()
}

/*
================
handlePartyMembers

Answers 0x7FD7 with the listing party's member records, or the refusal
when the listing is gone or the party seam is unwired. A malformed body
is dropped, as the other legs drop theirs.
================
*/
func (r *Runtime) handlePartyMembers(s *transport.Session, opcode uint16, payload []byte) {
	character, divisionID, ok := r.sessionIdentity(s, opcode)
	if !ok {
		return
	}
	listing, err := DecodePartyMembersRequest(payload)
	if err != nil {
		log.Debugf("match: 0x%04X malformed from %s: %v", opcode, character.Name, err)
		return
	}
	entry, found := r.board.PartyEntryByID(divisionID, listing)
	if !found || r.PartyMembersFor == nil {
		_ = s.Send(OpPartyMembersReply, wire.NewWriter(3).U8(partyMembersRefused).U16(partyMembersErrGone).Payload())
		return
	}
	_ = s.Send(OpPartyMembersReply, EncodePartyMembersReply(r.PartyMembersFor(divisionID, entry.MasterName)))
}
