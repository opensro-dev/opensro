/*
===========================================================================

hidden_name_test.go - the hidden stand-in can never be a real name

HiddenName replaces a hidden character's name in every public answer, and
readers (the community site, the bot) tell a hidden player apart by it. A
real character who could take the same name would pass for an anonymous
one, so the stand-in must fail the game's own character-name check.

===========================================================================
*/
package publicstats

import (
	"testing"

	"opensro.online/server/internal/data/store"
)

/*
================
TestHiddenNameIsNoCharacterName
================
*/
func TestHiddenNameIsNoCharacterName(t *testing.T) {
	if store.CharacterNameShapeValid(HiddenName) {
		t.Fatalf("HiddenName %q is a valid character name: a real character could pass for a hidden one", HiddenName)
	}
	// The plain word is a legal name, which is why the stand-in is not it.
	if !store.CharacterNameShapeValid("hidden") {
		t.Fatalf("the name check refuses %q: this test no longer proves the parentheses matter", "hidden")
	}
}
