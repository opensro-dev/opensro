/*
===========================================================================

refusal_test.go - a quest rule's answer is told from a failure of the server

===========================================================================
*/
package quest

import (
	"errors"
	"testing"
)

/*
================
TestByRuleTellsAnEarlyPressFromAFailure
================
*/
func TestByRuleTellsAnEarlyPressFromAFailure(t *testing.T) {
	for _, test := range []struct {
		name string
		err  error
		rule bool
	}{
		{"claim before the objective is met", refused("objective incomplete (%d/%d)", 0, 8), true},
		{"a refusal the NPC speaks", &dialogueRefusal{errors.New("bag full"), "SN_FULL"}, true},
		{"a store that could not write", errors.New("disk I/O error"), false},
	} {
		if got := byRule(test.err); got != test.rule {
			t.Errorf("%s: byRule = %v, want %v", test.name, got, test.rule)
		}
	}
}
