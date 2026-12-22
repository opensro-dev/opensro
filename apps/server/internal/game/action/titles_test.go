/*
===========================================================================

titles_test.go - the title window's server half: grants, choices, snapshots

===========================================================================
*/
package action

import (
	"encoding/binary"
	"os"
	"path/filepath"
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/title"
)

// fixtureTitleRows are two generated-table rows the handler tests
// read titles through: id 1 in category 0, id 5 in category 2.
const fixtureTitleRows = "# opensro-titles-v1 fixture\n" +
	"1\tTITLE_NORMAL_GOLD_USE_01\t0\t<Big Spender> %s\n" +
	"5\tTITLE_UNIQUE_MOB_SNAKE_SLAYER\t2\t<Snake Slayer> %s\n"

/*
==================
initFixtureTitles

Point game/title's one load at the fixture rows.
==================
*/
func initFixtureTitles(t *testing.T) {
	t.Helper()
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "titles.txt"), []byte(fixtureTitleRows), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := title.InitTitles(dir); err != nil {
		t.Fatal(err)
	}
}

// titleChooseBody is one choose request for id (zero untitles).
func titleChooseBody(id uint32) []byte {
	body := make([]byte, 4)
	binary.LittleEndian.PutUint32(body, id)
	return body
}

/*
==================
decodePeerTitleFrame

The peer title frame's fields (game/title EncodePeerTitle).
==================
*/
func decodePeerTitleFrame(t *testing.T, payload []byte) (uint32, uint32, string) {
	t.Helper()
	if len(payload) < 10 {
		t.Fatalf("peer title frame %d bytes", len(payload))
	}
	n := int(binary.LittleEndian.Uint16(payload[8:10]))
	if 10+n != len(payload) {
		t.Fatalf("peer title frame %d bytes, format %d", len(payload), n)
	}
	gid := binary.LittleEndian.Uint32(payload[0:4])
	id := binary.LittleEndian.Uint32(payload[4:8])
	return gid, id, string(payload[10:])
}

/*
==================
TestTitleChooseWearsOwnedTitle

A grant makes the title choosable; the choice wears it and publishes
the peer title frame to the wearer and its watchers, and the untitle
publishes the empty title the same way.
==================
*/
func TestTitleChooseWearsOwnedTitle(t *testing.T) {
	initFixtureTitles(t)
	c := testCharacter()
	rt, _ := newTestRuntime(c, testItems())

	if !rt.GrantTitle(c, 5, 1_700_000_000_000) {
		t.Fatal("the grant refused a table title")
	}
	out := rt.HandleTitleChoose(testDivision, c, titleChooseBody(5))
	if out.DiagnosticRefusal != "" {
		t.Fatalf("choose refused: %q", out.DiagnosticRefusal)
	}
	if c.TitleID != 5 {
		t.Fatalf("worn title %d, want 5", c.TitleID)
	}
	if len(out.Frames) != 1 || len(out.Broadcast) != 1 {
		t.Fatalf("choose published %d self / %d broadcast frames", len(out.Frames), len(out.Broadcast))
	}
	for _, frame := range [][]byte{out.Frames[0].Payload, out.Broadcast[0].Payload} {
		gid, id, format := decodePeerTitleFrame(t, frame)
		if gid != enterworld.ObjectIDForCharacter(c) || id != 5 || format != "Snake Slayer %s" {
			t.Fatalf("published title gid %d id %d %q", gid, id, format)
		}
	}

	// Choosing what is already worn answers the wearer and changes nothing.
	out = rt.HandleTitleChoose(testDivision, c, titleChooseBody(5))
	if out.DiagnosticRefusal != "" || len(out.Broadcast) != 0 || c.TitleID != 5 {
		t.Fatalf("re-choose: refusal %q broadcast %d worn %d", out.DiagnosticRefusal, len(out.Broadcast), c.TitleID)
	}

	out = rt.HandleTitleChoose(testDivision, c, titleChooseBody(0))
	if out.DiagnosticRefusal != "" || c.TitleID != 0 || len(out.Broadcast) != 1 {
		t.Fatalf("untitle: refusal %q worn %d broadcast %d", out.DiagnosticRefusal, c.TitleID, len(out.Broadcast))
	}
	if _, id, format := decodePeerTitleFrame(t, out.Broadcast[0].Payload); id != 0 || format != "" {
		t.Fatalf("untitle published title %d %q", id, format)
	}
}

/*
==================
TestTitleChooseRefusesUnownedAndUnknown

The wearing rule: a known title the character does not own, an id
the table does not carry, and a malformed body are all refused and
wear nothing.
==================
*/
func TestTitleChooseRefusesUnownedAndUnknown(t *testing.T) {
	initFixtureTitles(t)
	c := testCharacter()
	rt, _ := newTestRuntime(c, testItems())

	for name, body := range map[string][]byte{
		"unowned":   titleChooseBody(5),
		"unknown":   titleChooseBody(999),
		"malformed": {1, 2, 3},
	} {
		out := rt.HandleTitleChoose(testDivision, c, body)
		if out.DiagnosticRefusal == "" || len(out.Frames) != 0 || len(out.Broadcast) != 0 {
			t.Fatalf("%s: out %+v", name, out)
		}
		if c.TitleID != 0 {
			t.Fatalf("%s wore title %d", name, c.TitleID)
		}
	}

	// A grant of an unknown id is no grant, and a second grant of an
	// owned title keeps the first grant's instant.
	if rt.GrantTitle(c, 999, 100) {
		t.Fatal("granted an unknown title")
	}
	if !rt.GrantTitle(c, 1, 100) || rt.GrantTitle(c, 1, 200) {
		t.Fatal("the double grant lied")
	}
	if c.OwnedTitles == nil || len(*c.OwnedTitles) != 1 || (*c.OwnedTitles)[0].GrantedAtMs != 100 {
		t.Fatalf("owned %+v", c.OwnedTitles)
	}
}

/*
==================
TestTitleWindowSnapshotListsOwnedInGrantOrder

The snapshot carries the worn id and the owned titles in grant
order, each resolved to its category, format and grant instant; a
character who owns nothing gets the empty window.
==================
*/
func TestTitleWindowSnapshotListsOwnedInGrantOrder(t *testing.T) {
	initFixtureTitles(t)
	c := testCharacter()
	rt, _ := newTestRuntime(c, testItems())

	out := rt.HandleTitleWindowRequest(testDivision, c, nil)
	if out.DiagnosticRefusal != "" || len(out.Frames) != 1 || out.Frames[0].Opcode != title.OpTitleWindowSnapshot {
		t.Fatalf("empty ask: %+v", out)
	}
	if got := decodeTitleSnapshot(t, out.Frames[0].Payload); got.worn != 0 || len(got.entries) != 0 {
		t.Fatalf("empty snapshot %+v", got)
	}

	rt.GrantTitle(c, 5, 111)
	rt.GrantTitle(c, 1, 222)
	rt.HandleTitleChoose(testDivision, c, titleChooseBody(1))
	out = rt.HandleTitleWindowRequest(testDivision, c, nil)
	got := decodeTitleSnapshot(t, out.Frames[0].Payload)
	if got.worn != 1 || len(got.entries) != 2 {
		t.Fatalf("snapshot %+v", got)
	}
	first, second := got.entries[0], got.entries[1]
	if first.id != 5 || first.category != 2 || first.grantedAtMs != 111 || first.format != "Snake Slayer %s" {
		t.Fatalf("first entry %+v", first)
	}
	if second.id != 1 || second.category != 0 || second.grantedAtMs != 222 || second.format != "Big Spender %s" {
		t.Fatalf("second entry %+v", second)
	}
}

// titleSnapshot is a decoded window snapshot for the assertions.
type titleSnapshot struct {
	worn    uint32
	entries []titleSnapshotEntry
}

// titleSnapshotEntry is one decoded owned row of a snapshot.
type titleSnapshotEntry struct {
	id          uint32
	category    uint8
	grantedAtMs int64
	format      string
}

/*
==================
decodeTitleSnapshot

Read a snapshot body back (game/title EncodeTitleWindowSnapshot):
strictly, so a trailing byte fails the test that sent it.
==================
*/
func decodeTitleSnapshot(t *testing.T, body []byte) titleSnapshot {
	t.Helper()
	if len(body) < 6 {
		t.Fatalf("snapshot %d bytes", len(body))
	}
	snap := titleSnapshot{worn: binary.LittleEndian.Uint32(body[0:4])}
	count := int(binary.LittleEndian.Uint16(body[4:6]))
	at := 6
	for i := 0; i < count; i++ {
		if at+15 > len(body) {
			t.Fatalf("entry %d truncated at %d of %d", i, at, len(body))
		}
		entry := titleSnapshotEntry{
			id:          binary.LittleEndian.Uint32(body[at : at+4]),
			category:    body[at+4],
			grantedAtMs: int64(binary.LittleEndian.Uint64(body[at+5 : at+13])),
		}
		n := int(binary.LittleEndian.Uint16(body[at+13 : at+15]))
		at += 15
		if at+n > len(body) {
			t.Fatalf("entry %d format truncated", i)
		}
		entry.format = string(body[at : at+n])
		at += n
		snap.entries = append(snap.entries, entry)
	}
	if at != len(body) {
		t.Fatalf("snapshot has %d trailing bytes", len(body)-at)
	}
	return snap
}

// --- A saved choice never grants continued ownership after leaving the podium. ---
func TestPodiumTitleChoiceAndExpiry(t *testing.T) {
	initFixtureTitles(t)
	c := testCharacter()
	rt, _ := newTestRuntime(c, testItems())
	a := title.Awards{}
	a.Add(c.ID, title.Gear, 1)
	a.Add(c.ID, title.Duel, 3)
	title.Publish(&title.Snapshot{Places: a})
	t.Cleanup(func() { title.Publish(nil) })
	earned := a[c.ID]
	if len(earned) != 2 || !title.Sync(&c.TitleState, earned, 1, true) || c.TitleID != earned[0] {
		t.Fatal("missing automatic first title")
	}
	if out := rt.HandleTitleChoose(testDivision, c, titleChooseBody(earned[1])); len(out.Broadcast) != 1 || c.TitleID != earned[1] {
		t.Fatal("choice not broadcast")
	}
	if out := rt.HandleTitleChoose(testDivision, c, titleChooseBody(0)); out.DiagnosticRefusal != "" || title.Sync(&c.TitleState, earned, 2, true) || c.TitleID != 0 {
		t.Fatal("explicit untitle lost")
	}
	title.Publish(nil)
	if out := rt.HandleTitleChoose(testDivision, c, titleChooseBody(earned[0])); out.DiagnosticRefusal == "" {
		t.Fatal("expired choice accepted")
	}
	if len(titleWindowSnapshot(c)) != 6 {
		t.Fatal("expired titles still offered")
	}
}
