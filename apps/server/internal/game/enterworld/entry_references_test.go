/*
===========================================================================
entry_references_test.go - keep the entry cost proportional to its scene
===========================================================================
*/
package enterworld

import (
	"encoding/json"
	"os"
	"testing"
	"time"

	"opensro.online/server/internal/game/item/grounditem"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

const (
	benchmarkCacheRows = 512
	benchmarkBagRows   = 32
)

/*
================
TestSceneReferences
================
*/
func TestSceneReferences(t *testing.T) {
	deps, c := staticReferenceFixture()
	deps.BrowserReferences = &BrowserReferences{itemIDs: map[uint32]bool{107: true}}
	deps.SceneItemReferences = true
	deps.ExtraRefItemCodenames = func(string) []string { t.Fatal("scanned distant ground"); return nil }
	peer := townBenchCharacter("offline", 2)
	peer.MissionInventory = []InventoryRow{{Codename: "ITEM_CH_BLADE_01_A_DEF", RefObjID: 3633}}
	deps.Characters = StaticCharacterSource{DefaultDivisionID: {peer}}
	var entry LocalPlayerEntry
	visible := grounditem.Item{Gid: 22, Codename: "ITEM_CH_SPEAR_01_A_DEF", RefObjID: testItems()["ITEM_CH_SPEAR_01_A_DEF"].RefObjID}
	rows := entry.GroundRows([]grounditem.Item{visible, visible})
	if len(rows) != 2 || len(entry.groundCodenames) != 1 {
		t.Fatal("expected two drops sharing one reference")
	}
	got := sceneRefItemSnapshot(deps, DefaultDivisionID, c, entry.groundCodenames)
	if len(got) != 2 || got[0].RefObjID != 5049 || got[1].RefObjID != visible.RefObjID {
		t.Fatalf("unexpected entry references: %v", refItemIDs(got))
	}
	if rows := sceneRefItemSnapshot(deps, DefaultDivisionID, c, nil); len(rows) != 1 {
		t.Fatalf("stale ground names: %v", refItemIDs(rows))
	}
}

/*
================
TestReentryReferenceTimeIsNotEncodingTime
================
*/
func TestReentryReferenceTimeIsNotEncodingTime(t *testing.T) {
	deps, name, got := slowQuestNormalize(0)
	at := time.Unix(1_800_000_000, 0)
	deps.Now = func() time.Time { return at }
	deps.ExtraRefItemCodenames = func(string) []string { at = at.Add(150 * time.Millisecond); return nil }
	deps.EncodeEntryPayload = func(*BootstrapResult) ([]byte, error) { at = at.Add(3 * time.Millisecond); return []byte{1}, nil }
	if _, ok := deps.ReentryPackets(DefaultDivisionID, name); !ok {
		t.Fatal("re-entry refused")
	}
	if got["reentry.references"] != 150*time.Millisecond || got["reentry.encode"] != 3*time.Millisecond {
		t.Fatal(got)
	}
}

/*
================
TestPreparedReentryReportsReferenceCost
================
*/
func TestPreparedReentryReportsReferenceCost(t *testing.T) {
	deps, _, got := slowQuestNormalize(0)
	character := chinaSpearman()
	character.MissionInventory = []InventoryRow{}
	at := time.Unix(1_800_000_000, 0)
	deps.Now = func() time.Time { return at }
	deps.ExtraRefItemCodenames = func(string) []string { at = at.Add(150 * time.Millisecond); return nil }
	if _, ok := deps.PrepareReentry(DefaultDivisionID, character); !ok {
		t.Fatal("prepared re-entry refused")
	}
	if got["prepared-reentry.references"] != 150*time.Millisecond {
		t.Fatal(got)
	}
}

/*
================
BenchmarkReentrySavedBags

Compare the legacy complete seed and the scoped production path over
the same detached fixture. Optional input is a flat list of item types,
without player identities, item keys, slots or character boundaries.
================
*/
func BenchmarkReentrySavedBags(b *testing.B) {
	items := NewTextdataItems(gamedatatest.TextdataDir(b))
	refs := items.ItemCommandReferences()
	byID := make(map[uint32]ItemCommandReference, len(refs))
	for _, r := range refs {
		byID[r.RefObjID] = r
	}
	if len(refs) == 0 {
		b.Fatal("no item catalogue")
	}
	var ids []uint32
	if path := os.Getenv("SRO_BENCH_ITEM_IDS"); path != "" {
		data, err := os.ReadFile(path)
		if err != nil {
			b.Fatal(err)
		}
		if err = json.Unmarshal(data, &ids); err != nil {
			b.Fatal(err)
		}
	} else {
		for i := 0; i < benchmarkCacheRows*4; i++ {
			ids = append(ids, refs[i%len(refs)].RefObjID)
		}
	}
	if err := items.UseBoundedCache(benchmarkCacheRows); err != nil {
		b.Fatal(err)
	}
	defer items.Close()
	viewer := townBenchCharacter("viewer", 48)
	chars := []*Character{viewer}
	for i, id := range ids {
		if i%benchmarkBagRows == 0 {
			chars = append(chars, &Character{})
		}
		c := chars[len(chars)-1]
		ref := byID[id]
		c.MissionInventory = append(c.MissionInventory, InventoryRow{RefObjID: id, Codename: ref.Codename, TypeFlags: ref.TypeFlags})
	}
	deps := testDeps(chars...)
	deps.Items = items
	deps.BrowserReferences = &BrowserReferences{}
	setupReentryBenchCache(deps)
	for _, mode := range []string{"division", "scene"} {
		b.Run(mode, func(b *testing.B) {
			deps.SceneItemReferences = mode == "scene"
			b.ReportAllocs()
			for b.Loop() {
				packets, ok := deps.ReentryPackets(DefaultDivisionID, viewer.Name)
				if !ok {
					b.Fatal("re-entry refused")
				}
				b.ReportMetric(float64(len(packets[1].Payload)), "entry-bytes")
			}
		})
	}
}
