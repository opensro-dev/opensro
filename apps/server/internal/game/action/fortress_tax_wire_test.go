/*
===========================================================================

fortress_tax_wire_test.go - the tax ratio a client sees: a fortress-bound
merchant's select grant and the subtype 7 refresh after a rate change

The client prints SN_FORTRESS_SHOP_TAX from the word a bound merchant's
grant ends with, and redraws it when 0x3887 subtype 7 names that
fortress.

===========================================================================
*/
package action

import (
	"bytes"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/siege"
	"opensro.online/server/internal/game/world/fortress"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
TestFortressMerchantGrantEndsWithTaxRatio

An unbound merchant's grant keeps its 11 bytes. A merchant bound to a
fortress appends the signed ratio; a positive ratio reads 0 for the
holder guild, which it spares.
================
*/
func TestFortressMerchantGrantEndsWithTaxRatio(t *testing.T) {
	rt, c := merchantFixture(t)
	grant := func() []byte {
		t.Helper()
		out := rt.HandleObjectSelect(testDivision, c, wire.NewWriter(4).U32(17).Payload())
		if len(out.Frames) != 1 || out.Frames[0].Opcode != wire.OpObjectSelectResult {
			t.Fatalf("select answered %+v", out.Frames)
		}
		return out.Frames[0].Payload
	}
	if got := grant(); len(got) != 11 {
		t.Fatalf("an unbound merchant's grant grew: % x", got)
	}
	bindMerchantTax(t, rt, 100, 12, 0)
	if got := grant(); len(got) != 13 || !bytes.Equal(got[11:], []byte{12, 0}) {
		t.Fatalf("a taxed merchant's grant: % x", got)
	}
	bindMerchantTax(t, rt, 100, -5, 0)
	if got := grant(); len(got) != 13 || !bytes.Equal(got[11:], []byte{0xfb, 0xff}) {
		t.Fatalf("a negative ratio's grant: % x", got)
	}
	holder := int64(41)
	c.GuildID = &holder
	bindMerchantTax(t, rt, 100, 12, holder)
	if got := grant(); len(got) != 13 || !bytes.Equal(got[11:], []byte{0, 0}) {
		t.Fatalf("the holder's grant: % x", got)
	}
}

/*
================
TestFortressTaxRateChangeSendsSubtype7

A rate the holder's master sets reaches the whole division as 0x3887
[7][u32 fortress][u16 ratio]; a refused change sends nothing.
================
*/
func TestFortressTaxRateChangeSendsSubtype7(t *testing.T) {
	rt, c := merchantFixture(t)
	rt.Selected.Set(testDivision, c.Name, 17)
	rt.NpcRoster[0].Services = simulation.NpcServices(0).With(simulation.NpcServiceFortressManager)
	rt.Fortresses = fortress.New([]fortress.Catalog{{ID: 1}})
	guildID := int64(41)
	c.GuildID = &guildID
	rt.Fortresses.Occupy(testDivision, 1, guildID)
	rt.Fortresses.SetPeriod(testDivision, fortress.PeriodTax, true)
	rt.Guilds = fortressGuilds{guild: domain.GuildRecord{ID: guildID}, members: []domain.GuildMemberRecord{{CharID: c.ID, Grade: 0}}}
	rate := func(value uint16) []byte {
		return wire.NewWriter(11).U32(17).U8(siege.ActionTaxRate).U32(1).U16(value).Payload()
	}
	rt.drainMonsterLegRecipients()
	if out := rt.HandleFortressInteraction(testDivision, c, rate(65516)); out.Frames[0].Payload[1] != 1 {
		t.Fatalf("the master's rate was refused: %+v", out.Frames)
	}
	batches := rt.drainMonsterLegRecipients()
	want := []byte{siege.SubtypeTaxRate, 1, 0, 0, 0, 0xec, 0xff}
	if len(batches) != 1 || batches[0].DivisionID != testDivision || batches[0].SourceGID != 0 ||
		batches[0].OnlyCharacterID != 0 || len(batches[0].Frames) != 1 ||
		batches[0].Frames[0].Opcode != siege.OpFortressWarState || !bytes.Equal(batches[0].Frames[0].Payload, want) {
		t.Fatalf("the rate change sent %+v", batches)
	}
	if out := rt.HandleFortressInteraction(testDivision, c, rate(65516)); out.Frames[0].Payload[1] != 2 {
		t.Fatalf("an unchanged rate was admitted: %+v", out.Frames)
	}
	if batches := rt.drainMonsterLegRecipients(); len(batches) != 0 {
		t.Fatalf("a refused change sent %+v", batches)
	}
}
