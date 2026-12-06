/*
===========================================================================

game_data_bundle_test.go - the authority's game-data bundle record

The bind three ways: a world with no record adopts the loaded bundle,
a world recorded under other data refuses it with both bundles named,
and a matching world keeps its record (refreshing only the root hint).
The record persists across a close and reopen, as the world outlives
any one boot.

===========================================================================
*/
package store

import (
	"strings"
	"testing"

	"opensro.online/server/internal/domain"
)

// The identities the bind moves between: the retail bundle the tests
// open with, and a variant bundle over the same dataVersion whose
// imports and digest say other data.
var (
	testBundleLoaded = domain.GameDataBundleIdentity{
		DataVersion:   "1.150-retail",
		ContentDigest: "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
	}
	testBundleOther = domain.GameDataBundleIdentity{
		DataVersion:   "1.150-retail",
		Imports:       []string{"variant-fortresses"},
		ContentDigest: "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
	}
)

/*
================
TestGameDataBundleAdoptsFirstBundleAndPersists

A fresh authority has no record; the first bind writes the loaded
bundle and its root, and the record is still there after a reopen.
================
*/
func TestGameDataBundleAdoptsFirstBundleAndPersists(t *testing.T) {
	dir := t.TempDir()
	clock := newTestClock()
	s := openTest(t, dir, clock)
	if _, present, err := s.GameDataBundle(); err != nil || present {
		t.Fatalf("fresh authority records a bundle: present=%v err=%v", present, err)
	}
	record, _, err := s.BindGameDataBundle(testBundleLoaded, "/data/retail", false)
	if err != nil {
		t.Fatalf("first bind: %v", err)
	}
	if record.DataVersion != testBundleLoaded.DataVersion || record.BundleRoot != "/data/retail" {
		t.Fatalf("record = %+v", record)
	}
	s.Close()

	reopened := openTest(t, dir, clock)
	stored, present, err := reopened.GameDataBundle()
	if err != nil || !present {
		t.Fatalf("reopened authority lost the record: present=%v err=%v", present, err)
	}
	if !stored.Identity().SameData(testBundleLoaded) || stored.BundleRoot != "/data/retail" {
		t.Fatalf("stored record = %+v", stored)
	}
}

/*
================
TestGameDataBundleRefusesOtherData

A world written with one bundle refuses a boot that loaded another:
the error names the recorded bundle and the loaded one, and the
record stands untouched afterwards.
================
*/
func TestGameDataBundleRefusesOtherData(t *testing.T) {
	s := openTest(t, t.TempDir(), newTestClock())
	if _, _, err := s.BindGameDataBundle(testBundleOther, "/data/variant", false); err != nil {
		t.Fatalf("first bind: %v", err)
	}
	_, _, err := s.BindGameDataBundle(testBundleLoaded, "/data/retail", false)
	if err == nil {
		t.Fatal("binding other data over a recorded world was accepted")
	}
	for _, named := range []string{"variant-fortresses", testBundleOther.ContentDigest[:19], testBundleLoaded.ContentDigest[:19]} {
		if !strings.Contains(err.Error(), named) {
			t.Fatalf("refusal %q does not name %q", err, named)
		}
	}
	stored, present, err := s.GameDataBundle()
	if err != nil || !present || !stored.Identity().SameData(testBundleOther) {
		t.Fatalf("record moved after a refused bind: %+v present=%v err=%v", stored, present, err)
	}
}

/*
================
TestGameDataBundleSameDataRefreshesRootOnly

The same data loaded from a moved tree binds without a refusal and
updates the record's root hint; the identity itself does not move.
Import order does not take part in the comparison.
================
*/
func TestGameDataBundleSameDataRefreshesRootOnly(t *testing.T) {
	s := openTest(t, t.TempDir(), newTestClock())
	loaded := domain.GameDataBundleIdentity{
		DataVersion:   "1.150-retail",
		Imports:       []string{"alpha", "beta"},
		ContentDigest: testBundleOther.ContentDigest,
	}
	if _, _, err := s.BindGameDataBundle(loaded, "/data/before", false); err != nil {
		t.Fatalf("first bind: %v", err)
	}
	moved := loaded
	moved.Imports = []string{"beta", "alpha"}
	record, _, err := s.BindGameDataBundle(moved, "/data/after", false)
	if err != nil {
		t.Fatalf("same-data bind: %v", err)
	}
	if record.BundleRoot != "/data/after" || !record.Identity().SameData(loaded) {
		t.Fatalf("record = %+v", record)
	}
}

/*
================
TestGameDataBundlePinnedReleaseAdoptsItsData

#5939: a release pins the exact data manifest it ships, so its boot
replaces a record written with other data and hands back the replaced
record for the log. The same other data, unpinned, still refuses.
================
*/
func TestGameDataBundlePinnedReleaseAdoptsItsData(t *testing.T) {
	s := openTest(t, t.TempDir(), newTestClock())
	if _, _, err := s.BindGameDataBundle(testBundleOther, "/data/variant", false); err != nil {
		t.Fatalf("first bind: %v", err)
	}
	if _, _, err := s.BindGameDataBundle(testBundleLoaded, "/data/retail", false); err == nil {
		t.Fatal("unpinned other data was adopted")
	}
	record, replaced, err := s.BindGameDataBundle(testBundleLoaded, "/data/retail", true)
	if err != nil {
		t.Fatalf("the pinned release refused its own data: %v", err)
	}
	if replaced == nil || !replaced.Identity().SameData(testBundleOther) {
		t.Fatalf("replaced = %+v, want the old record", replaced)
	}
	stored, present, err := s.GameDataBundle()
	if err != nil || !present || !stored.Identity().SameData(testBundleLoaded) || record.BundleRoot != "/data/retail" {
		t.Fatalf("record after adoption = %+v present=%v err=%v", stored, present, err)
	}
	if _, again, err := s.BindGameDataBundle(testBundleLoaded, "/data/retail", true); err != nil || again != nil {
		t.Fatalf("a second boot with the same data replaced %+v (err %v)", again, err)
	}
}
