/*
===========================================================================

jobtransport_test.go - the faster job transports, on the shipped rows

===========================================================================
*/
package enterworld

import (
	"testing"

	"opensro.online/server/internal/testsupport/clientdata"
	"opensro.online/server/internal/testsupport/gamedatatest"
)

/*
================
TestJobTransportsMoveThirtyPercentFaster

Port-only, not native (#2474): applied, every job (trade) transport row
walks and runs 1.3 times its native characterdata speed, in the codename
map and the summonable list alike; including mall transports. Every other row is native.
Unapplied (the flag off) every row is native.
================
*/
func TestJobTransportsMoveThirtyPercentFaster(t *testing.T) {
	clientdata.RequireGameData(t)
	native := NewTextdataItems(gamedatatest.TextdataDir(t))
	native.once.Do(native.load)
	fast := NewTextdataItems(gamedatatest.TextdataDir(t))
	scaled, err := fast.ApplyTransportSpeed(TransportSpeed{Job: 1.3, Mall: 1.3})
	if err != nil {
		t.Fatal(err)
	}
	if scaled == 0 {
		t.Fatal("no job transport rows scaled")
	}
	for codename, ref := range fast.charactersByCodename {
		base := native.charactersByCodename[codename]
		wantWalk, wantRun := base.WalkSpeed, base.RunSpeed
		if testCargo(ref) {
			checkTransportCapacity(t, base, ref)
			wantWalk, wantRun = base.WalkSpeed*1.3, base.RunSpeed*1.3
		}
		if ref.WalkSpeed != wantWalk || ref.RunSpeed != wantRun {
			t.Fatalf("%s: %v/%v, want %v/%v", codename, ref.WalkSpeed, ref.RunSpeed, wantWalk, wantRun)
		}
	}
	if ref := fast.charactersByCodename["COS_T_DHORSE3"]; ref == nil || !testCargo(ref) ||
		ref.RunSpeed != native.charactersByCodename["COS_T_DHORSE3"].RunSpeed*1.3 {
		t.Fatal("the stable trade transport did not gain the job speed")
	}
	ox := fast.charactersByCodename["COS_T_COW1"]
	if ox == nil || ox.WalkSpeed != 26 || ox.RunSpeed != 39 {
		t.Fatalf("Fire ox %+v", ox)
	}
	for _, ref := range fast.SummonableCharacterRefs() {
		base := native.charactersByCodename[ref.Codename]
		if testCargo(&ref) && ref.RunSpeed != base.RunSpeed*1.3 {
			t.Fatalf("summonable %s kept its native speed", ref.Codename)
		}
	}
}

/*
================
checkTransportCapacity
================
*/
func checkTransportCapacity(t *testing.T, base, fast *CharacterRef) {
	t.Helper()
	for _, gold := range []int64{0, 100, 1000, 10000, 100000, 1000000} {
		before, after := NativeTransportBagCapacity(base, gold), NativeTransportBagCapacity(fast, gold)
		if before != after {
			t.Fatalf("%s gold basis %d: slots %d -> %d", base.Codename, gold, before, after)
		}
	}
}

/*
================
testCargo
================
*/
func testCargo(ref *CharacterRef) bool {
	return ref.TidWord&tidKindMask == tidKindCOS && ref.TidWord>>11 == transportBand
}

/*
================
TestTransportSpeedFromEnv
================
*/
func TestTransportSpeedFromEnv(t *testing.T) {
	for raw, want := range map[string]TransportSpeed{"off": {1, 1}, "": {1, 1}, "1": {1.3, 1.5}, "on": {1.3, 1.5}, "1.3": {1.3, 1.3}, "1.75": {1.75, 1.75}} {
		t.Setenv(EnvJobTransportSpeed, raw)
		t.Setenv(EnvMallTransportSpeed, raw)
		if got, err := TransportSpeedFromEnv(); err != nil || got != want {
			t.Errorf("%q: got %+v %v", raw, got, err)
		}
	}
	for _, raw := range []string{"NaN", "Inf", "0.1", "3.1", "oops"} {
		t.Setenv(EnvJobTransportSpeed, raw)
		if _, err := TransportSpeedFromEnv(); err == nil {
			t.Errorf("accepted %q", raw)
		}
	}
}
