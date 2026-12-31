/*
===========================================================================
cap110_tablets_test.go - the degree-10 tablets against the original's list.
===========================================================================
*/
package loot

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// isroDropsSource is the committed drop selection of the original backup that
// enables the tablets.
const isroDropsSource = "../../../../../../scripts/data/loot/isro-drops-source.json"

// steadyTablet is the one enabled degree-10 tablet left out: like its degree-9
// twin, the stone it makes has no assimilation values to draw.
const steadyTablet = "ITEM_ETC_ARCHEMY_MAGICTABLET_SOLID_10"

/*
================
isroDegree10Tablets

The original's enabled degree-10 tablets and their weights.
================
*/
func isroDegree10Tablets(t *testing.T) map[string]uint32 {
	t.Helper()
	data, err := os.ReadFile(filepath.FromSlash(isroDropsSource))
	if err != nil {
		t.Fatal(err)
	}
	var source struct {
		Assignments []struct {
			Service, Class int
			Codename       string
			Weight         uint32
		}
	}
	if err := json.Unmarshal(data, &source); err != nil {
		t.Fatal(err)
	}
	want := map[string]uint32{}
	for _, row := range source.Assignments {
		if row.Service == 1 && row.Class == degree10TabletGroup+1 && strings.Contains(row.Codename, "TABLET_") && row.Codename != steadyTablet {
			want[row.Codename] = row.Weight
		}
	}
	return want
}

/*
================
TestDegree10TabletsAreTheOriginalsList
================
*/
func TestDegree10TabletsAreTheOriginalsList(t *testing.T) {
	joined, err := joinDegree10Tablets(nativeConsumables)
	if err != nil {
		t.Fatal(err)
	}
	bucket := joined.families[tabletFamily].buckets[equipmentKey{0, degree10TabletGroup, false}]
	want := isroDegree10Tablets(t)
	if len(want) == 0 || len(bucket.refs) != len(want) {
		t.Fatalf("%d tablets joined, the original enables %d", len(bucket.refs), len(want))
	}
	var before uint32
	for i, ref := range bucket.refs {
		if weight := bucket.weights[i] - before; want[ref.Codename] != weight {
			t.Errorf("%s weighs %d, want %d", ref.Codename, weight, want[ref.Codename])
		}
		before = bucket.weights[i]
	}
	if nativeConsumables.families[tabletFamily].buckets[equipmentKey{0, degree10TabletGroup, false}] != nil {
		t.Error("the native catalogue was changed")
	}
	if _, err := joinDegree10Tablets(joined); err == nil {
		t.Error("a second join was admitted")
	}
}

/*
================
TestDegree10TabletsDropFromLevel90

Level 89 rolls the degree-9 class as before; levels 90 and up roll degree 10,
level 101's empty degree-11 class stepping down to it.
================
*/
func TestDegree10TabletsDropFromLevel90(t *testing.T) {
	joined, err := joinDegree10Tablets(nativeConsumables)
	if err != nil {
		t.Fatal(err)
	}
	first := func() (uint32, error) { return 0, nil }
	for level, suffix := range map[uint8]string{89: degree9TabletSuffix, 90: degree10TabletSuffix, 100: degree10TabletSuffix, 101: degree10TabletSuffix} {
		item, ok := joined.selectConsumable(tabletFamily, level, 0, first)
		if !ok || !strings.HasSuffix(item.Codename, suffix) {
			t.Errorf("level %d dropped %q, want a tablet ending %s", level, item.Codename, suffix)
		}
	}
}
