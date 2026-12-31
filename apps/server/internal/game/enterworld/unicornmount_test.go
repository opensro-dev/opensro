/*
===========================================================================

unicornmount_test.go - the Rudolph-like Unicorn summon, on the shipped rows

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
TestUnicornTakesTheRudolphColumns

Port-only, tuning: unapplied (the flag off) the shipped Unicorn summon is
the native single, unsellable, untradable row; applied, its trade, sale,
storage, drop and stack columns equal the Rudolph's, and no other column
or row changes.
================
*/
func TestUnicornTakesTheRudolphColumns(t *testing.T) {
	clientdata.RequireGameData(t)
	native := NewTextdataItems(gamedatatest.TextdataDir(t))
	native.once.Do(native.load)
	nativeUnicorn := native.byCodename[unicornSummonCodename]
	rudolph := native.byCodename[rudolphSummonCodename]
	if nativeUnicorn == nil || rudolph == nil {
		t.Fatal("the shipped tree lacks the Unicorn or the Rudolph summon")
	}
	if nativeUnicorn.NativeFields.Get("maxStack") != 1 || nativeUnicorn.NativeFields.Get("canSell") != 0 ||
		nativeUnicorn.NativeFields.Get("canTrade") != 0 || nativeUnicorn.CanDrop {
		t.Fatalf("native Unicorn row changed: %v", nativeUnicorn.NativeFields)
	}

	applied := NewTextdataItems(gamedatatest.TextdataDir(t))
	changed, err := applied.ApplyUnicornLikeRudolph()
	if err != nil || !changed {
		t.Fatalf("apply: changed %v, err %v", changed, err)
	}
	unicorn := applied.byCodename[unicornSummonCodename]
	for _, field := range unicornCopiedFields {
		if got, want := unicorn.NativeFields.Get(field), rudolph.NativeFields.Get(field); got != want {
			t.Fatalf("%s: %v, want the Rudolph's %v", field, got, want)
		}
	}
	if unicorn.CanDrop != rudolph.CanDrop || unicorn.CanDropOnDeath != rudolph.CanDropOnDeath {
		t.Fatal("the Unicorn's drop permissions differ from the Rudolph's")
	}
	if unicorn.NativeFields.Get("maxStack") <= 1 || unicorn.NativeFields.Get("canSell") == 0 {
		t.Fatalf("the Rudolph's columns no longer stack or sell: %v", unicorn.NativeFields)
	}
	if unicorn.RefObjID != nativeUnicorn.RefObjID || unicorn.AssociatedCharacterCodename != nativeUnicorn.AssociatedCharacterCodename {
		t.Fatal("the Unicorn summon's identity or mount changed")
	}
	if got := applied.byCodename[rudolphSummonCodename].NativeFields; len(got) != len(rudolph.NativeFields) {
		t.Fatal("the Rudolph row changed")
	}
}

/*
================
TestUnicornLikeRudolphFromEnv
================
*/
func TestUnicornLikeRudolphFromEnv(t *testing.T) {
	for env, want := range map[string]bool{"": false, "off": false, "on": true, "1": true, "TRUE": true, "yes": false} {
		t.Setenv(EnvUnicornLikeRudolph, env)
		if got := UnicornLikeRudolphFromEnv(); got != want {
			t.Fatalf("%q: %v, want %v", env, got, want)
		}
	}
}
