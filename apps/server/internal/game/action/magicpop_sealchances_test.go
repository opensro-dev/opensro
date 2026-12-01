package action

import "testing"

/*
================
TestMagicPopSealChancesFromEnv

Unset pays the shipped tables; the owner's "star=50,moon=10,sun=5"
parses to per-10000 chances; anything malformed is an error, never a
silent fall back to the shipped chances.
================
*/
func TestMagicPopSealChancesFromEnv(t *testing.T) {
	t.Setenv(EnvMagicPopSealChances, "")
	if _, named, err := MagicPopSealChancesFromEnv(); named || err != nil {
		t.Fatalf("unset: named=%v err=%v, want unnamed without error", named, err)
	}
	t.Setenv(EnvMagicPopSealChances, "star=50,moon=10,sun=5")
	chances, named, err := MagicPopSealChancesFromEnv()
	if !named || err != nil {
		t.Fatalf("owner value: named=%v err=%v", named, err)
	}
	if want := [3]uint32{5000, 1000, 500}; chances != want {
		t.Fatalf("owner value chances %v, want %v", chances, want)
	}
	if !MagicPopSealChancesActive() {
		t.Fatal("owner value does not read active")
	}
	for _, bad := range []string{
		"star=50,moon=10",
		"star=101,moon=10,sun=5",
		"star=-1,moon=10,sun=5",
		"star=x,moon=10,sun=5",
		"star=50,star=60,moon=10,sun=5",
		"planet=50,moon=10,sun=5",
		"star50,moon=10,sun=5",
	} {
		t.Setenv(EnvMagicPopSealChances, bad)
		if _, _, err := MagicPopSealChancesFromEnv(); err == nil {
			t.Fatalf("%q parsed, want an error", bad)
		}
		if MagicPopSealChancesActive() {
			t.Fatalf("%q reads active", bad)
		}
	}
}
