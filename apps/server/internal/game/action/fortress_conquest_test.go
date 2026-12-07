/*
===========================================================================

fortress_conquest_test.go - the war-end conquest notice and its holder

At every war end with a holder the reference server sends 0x3887
subtype 8 to everyone, a defended fortress included, naming the holder
with its guild and union crests as the list row does (#5332).

===========================================================================
*/

package action

import (
	"bytes"
	"encoding/binary"
	"testing"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/siege"
	"opensro.online/server/internal/game/social/union"
	"opensro.online/server/internal/game/world/fortress"
	"opensro.online/server/internal/game/world/instance"
)

const (
	conquestTestGuildCrest = uint32(5)  // the holder's guild crest revision
	conquestTestAllyGuild  = int64(991) // a second guild founding the holder's union
	conquestTestUnionCrest = uint32(3)  // the union's crest revision
)

/*
================
conquestTestRow

The subtype-8 bytes the client reads for one fortress and holder.
================
*/
func conquestTestRow(fortressID uint32, name string, guild int64, alliance int64) []byte {
	u32 := func(out []byte, v uint32) []byte { return binary.LittleEndian.AppendUint32(out, v) }
	want := u32([]byte{siege.SubtypeConquest}, fortressID)
	want = binary.LittleEndian.AppendUint16(want, uint16(len(name)))
	want = append(want, name...)
	want = u32(want, uint32(guild))
	want = u32(want, conquestTestGuildCrest)
	want = u32(want, uint32(alliance))
	return u32(want, conquestTestUnionCrest)
}

/*
================
TestDefendedWarEndAnnouncesTheHolderWithItsCrests

The owner keeps its fortress through the war: the war end still sends
subtype 8 naming it, with its guild crest revision, its union and the
union's crest revision.
================
*/
func TestDefendedWarEndAnnouncesTheHolderWithItsCrests(t *testing.T) {
	d, guildID := staffResetFixture(t)
	rt := d.rt
	var name string
	if _, refusal := rt.Guilds.UpdateGuildAs(testDivision, d.character.ID, "conquest-test", domain.GuildAuthorization{},
		func(g domain.GuildRecord, m []domain.GuildMemberRecord) (domain.GuildRecord, []domain.GuildMemberRecord, bool) {
			g.CrestParam, name = conquestTestGuildCrest, g.Name
			return g, m, true
		}); refusal.Refused() {
		t.Fatal(refusal)
	}
	rt.Unions = union.New()
	alliance, err := rt.Unions.Join(testDivision, guildID, conquestTestAllyGuild)
	if err != nil {
		t.Fatal(err)
	}
	if _, refusal, err := rt.Unions.SetCrest(testDivision, guildID, 0, conquestTestUnionCrest); err != nil || refusal != union.CrestRefusalNone {
		t.Fatalf("union crest: %v %v", refusal, err)
	}
	if owner, _ := rt.Fortresses.Get(testDivision, fortressTaxTestID); owner.GuildID != guildID {
		t.Fatalf("the fixture fortress is owned by %d, want %d", owner.GuildID, guildID)
	}
	now := rt.Now().UnixMilli()
	rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, true)

	out := rt.settleFortressWar(testDivision, instance.Definition{}, fortressTaxTestID, now)

	want := conquestTestRow(fortressTaxTestID, name, guildID, alliance.AllianceID)
	if len(out) != 1 || len(out[0].Frames) != 1 || out[0].Frames[0].Opcode != opFortressWarState {
		t.Fatalf("defended war end sent %+v, want one conquest frame", out)
	}
	if got := out[0].Frames[0].Payload; !bytes.Equal(got, want) {
		t.Fatalf("conquest\n got %x\nwant %x", got, want)
	}
}
