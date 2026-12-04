/*
===========================================================================

siege_home_radius_test.go - the fortress spawns' home radius on shipped data

===========================================================================
*/
package monster

import (
	"strings"
	"testing"

	"opensro.online/server/internal/testsupport/clientdata"
	"opensro.online/server/internal/testsupport/gamedatatest"
	"opensro.online/server/internal/testsupport/tier"
)

/*
================
TestShippedSiegeSummonsCarryTheirHomeRadius

Characterdata column 110 (Except_1) on the shipped guards and tablet
monsters, and the home radius each binds: every defense guard (the _01
rows, TID4 4) names 8 but holds the fortress tower's 5, every patrol
guard (_02) roams 500 and every tablet monster (MOB_FW_HANGA) 1000.
================
*/
func TestShippedSiegeSummonsCarryTheirHomeRadius(t *testing.T) {
	tier.Long(t, "every shipped guard and tablet monster carries its home radius")
	clientdata.RequireNativeGameData(t)
	refs := LoadMonsterRefs(gamedatatest.TextdataDir(t))
	type kind struct {
		except1 uint32
		home    float64
		rows    int
	}
	kinds := map[string]*kind{"_01_": {except1: 8, home: 5}, "_02_": {except1: 500, home: 500}, "HANGA": {except1: 1000, home: 1000}}
	for _, ref := range refs {
		if !strings.HasPrefix(ref.Codename, "COS_GUARD_") && !strings.HasPrefix(ref.Codename, "MOB_FW_HANGA") {
			continue
		}
		for marker, want := range kinds {
			if !strings.Contains(ref.Codename, marker) {
				continue
			}
			want.rows++
			if home := SiegeHomeRadius(ref, TacticsControls{}, false); ref.HomeRadius != want.except1 || home != want.home {
				t.Errorf("%s: Except_1 %d binds %v, want %d binding %v", ref.Codename, ref.HomeRadius, home, want.except1, want.home)
			}
		}
	}
	for marker, want := range kinds {
		if want.rows == 0 {
			t.Errorf("no shipped %s siege summon rows", marker)
		}
	}
}
