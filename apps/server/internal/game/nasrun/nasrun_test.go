/*
===========================================================================

nasrun_test.go - the Spirit is classified by TID3, the avatars by TID4,
and a balloon by its kind and codename (#5621)

===========================================================================
*/
package nasrun

import (
	"os"
	"testing"

	"opensro.online/server/internal/game/item/wire"
)

/*
================
TestSocketClassifiesAvatarsAndTheSpirit
================
*/
func TestSocketClassifiesAvatarsAndTheSpirit(t *testing.T) {
	cases := []struct {
		name     string
		flags    uint16
		codename string
		socket   int
		ok       bool
	}{
		{"hat", wire.PackTypeFlags(3, 1, 13, 1), "", 1, true},
		{"dress", wire.PackTypeFlags(3, 1, 13, 2), "", 2, true},
		{"attachment", wire.PackTypeFlags(3, 1, 13, 3), "", 3, true},
		{"flag", wire.PackTypeFlags(3, 1, 13, 4), "", 4, true},
		// The Spirit's TID4 is 1, the hat's: TID3 decides.
		{"spirit", wire.PackTypeFlags(3, 1, 14, 1), "", SpiritSocket, true},
		{"avatar with no socket", wire.PackTypeFlags(3, 1, 13, 0), "", 0, false},
		{"armor", wire.PackTypeFlags(3, 1, 1, 1), "", 0, false},
		{"potion", wire.PackTypeFlags(3, 3, 1, 1), "", 0, false},
		{"balloon", wire.PackTypeFlags(3, 3, 13, 1), "ITEM_MALL_BALLOON_A_EDENP_DMG_UP", BalloonSocket, true},
		// The speed potion shares the balloons' whole type word, TID4
		// included (#5621): only the codename tells them apart.
		{"speed potion", wire.PackTypeFlags(3, 3, 13, 1), "ITEM_ETC_SPEED_UP_BASIC", 0, false},
	}
	for _, c := range cases {
		socket, ok := Socket(c.flags, c.codename)
		if socket != c.socket || ok != c.ok {
			t.Errorf("%s: Socket(%#x) = %d, %v; want %d, %v", c.name, c.flags, socket, ok, c.socket, c.ok)
		}
	}
}

/*
================
TestEnabledIsOffUnlessNamed
================
*/
func TestEnabledIsOffUnlessNamed(t *testing.T) {
	for value, want := range map[string]bool{"": false, "off": false, "0": false, "maybe": false, "1": true, " ON ": true, "true": true} {
		if Enabled(value) != want {
			t.Errorf("Enabled(%q) = %v", value, !want)
		}
	}
}

/*
================
TestUniqueDropsEnabledRequiresBothSwitches

The same predicate wires Runtime.NasrunUniqueRewards, the honor goods
and the mall restriction. An unset or unknown value in either switch
stays off.
================
*/
func TestUniqueDropsEnabledRequiresBothSwitches(t *testing.T) {
	values := []struct {
		value string
		on    bool
	}{
		{"", false}, {"off", false}, {"0", false}, {"unknown", false},
		{"on", true}, {"1", true}, {" TRUE ", true},
	}
	for _, system := range values {
		for _, uniqueDrops := range values {
			t.Setenv(Env, system.value)
			t.Setenv(UniqueDropsEnv, uniqueDrops.value)
			want := system.on && uniqueDrops.on
			if got := UniqueDropsEnabled(os.Getenv); got != want {
				t.Fatalf("system=%q uniqueDrops=%q: enabled=%v, want %v", system.value, uniqueDrops.value, got, want)
			}
		}
	}
}
