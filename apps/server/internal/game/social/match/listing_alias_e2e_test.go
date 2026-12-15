/*
===========================================================================

listing_alias_e2e_test.go - a suited master lists under its job alias

The reference server names a partyless registrant's listing by its
nickname (CPartyMatch_SubmitShardJob 5BF2A0 appends the GetNickName
read, 4DDC50), the same name its party roster carries while suited. The
listing keeps the character name as its key for joins and counts.

===========================================================================
*/
package match_test

import (
	"path/filepath"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/social/match"
)

const (
	// A trader suit's family word, as the enterworld party tests dress one.
	listingTraderSuitFlags = 0x3ac | 1<<11
	listingTraderAlias     = "e2eMerchant"
	// Traders list only for the trade purpose (partyPurposeAllowed).
	listingTradePurpose = 2
)

/*
================
TestSuitedMasterListsUnderItsJobAlias

Mira lists in a trader suit. Kate's page and Mira's own page both show
the alias, never the character name.
================
*/
func TestSuitedMasterListsUnderItsJobAlias(t *testing.T) {
	mira := &enterworld.Character{Name: e2eMiraName, ModelCodename: "CHAR_CH_MAN_ADVENTURER", RaceIndex: e2eInt64(enterworld.RaceChina), Gender: e2eInt64(enterworld.GenderMale), Level: e2eInt64(60)}
	mira.Job.Alias = listingTraderAlias
	mira.MissionInventory = append(mira.MissionInventory, enterworld.InventoryRow{Slot: enterworld.JobSuitSlot, TypeFlags: listingTraderSuitFlags})
	kate := &enterworld.Character{Name: e2eKateName, ModelCodename: "CHAR_CH_MAN_ADVENTURER", RaceIndex: e2eInt64(enterworld.RaceChina), Gender: e2eInt64(enterworld.GenderMale), Level: e2eInt64(25)}
	server := startJoinServer(t, filepath.Join(t.TempDir(), "authority"), []*enterworld.Character{mira, kate})
	miraWS := dialWS(t, server.srv)
	helloWS(t, miraWS)
	enterWorld(t, miraWS, e2eMiraName)
	kateWS := dialWS(t, server.srv)
	helloWS(t, kateWS)
	enterWorld(t, kateWS, e2eKateName)

	sendFrame(t, miraWS, match.OpPartyRegisterRequest, partyRequest(0, 777, 5, listingTradePurpose, 1, 80, "trade run"))
	expectExactFrame(t, miraWS, match.OpPartyRegisterAck,
		concat([]byte{1}, u32le(1), u32le(777), []byte{5, listingTradePurpose, 1, 80}, wideStr("trade run")),
		"suited register ack")
	// The expected row carries the alias as its only name, so the bytes
	// pin what the wire shows whichever field the encoder reads.
	listed := match.PartyEntry{
		EntryID: 1, PartyNumber: 777, MasterName: listingTraderAlias,
		RaceByte:    uint8(enterworld.NativeCountryByte9C(mira)),
		MemberCount: 1, TypeBits: 5, Purpose: listingTradePurpose, MinLevel: 1, MaxLevel: 80, Title: "trade run",
	}
	page := match.EncodePartyListingB588(1, 1, []match.PartyEntry{listed})
	sendFrame(t, kateWS, match.OpPartyPageRequest, []byte{1})
	expectExactFrame(t, kateWS, match.OpPartyListingPage, page, "another player's page")
	sendFrame(t, miraWS, match.OpPartyPageRequest, []byte{1})
	expectExactFrame(t, miraWS, match.OpPartyListingPage, page, "the master's own page")
}
