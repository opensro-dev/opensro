/*
===========================================================================

bootstrap_shipwreck_test.go - optional shard rules at world entry

The Shipwreck and party travel switches are independent. Each enabled
rule reaches all three bootstrap views. Disabled keys stay absent.

===========================================================================
*/

package enterworld

import (
	"encoding/json"
	"strings"
	"testing"
)

/*
================
TestBootstrapPublishesIndependentTravelRules
================
*/
func TestBootstrapPublishesIndependentTravelRules(t *testing.T) {
	for _, on := range []bool{false, true} {
		r := &BootstrapResult{NativeResult: nativeResultSuccess, ShipwreckFrom90: on, ReverseReturnParty: !on}
		checkOptionalRule(t, r, "shipwreckFrom90", on)
		checkOptionalRule(t, r, "reverseReturnParty", !on)
	}
}

/*
================
checkOptionalRule

Only enabled rules may appear, in all three world-entry shapes.
================
*/
func checkOptionalRule(t *testing.T, r *BootstrapResult, key string, on bool) {
	t.Helper()
	views := map[string]any{"full": r, "blob": r.blobView(), "reference": r.referenceBlobView()}
	for name, view := range views {
		raw, err := json.Marshal(view)
		if err != nil {
			t.Fatalf("%s view (on=%v): %v", name, on, err)
		}
		got := strings.Contains(string(raw), `"`+key+`":true`)
		if got != on || (!on && strings.Contains(string(raw), key)) {
			t.Fatalf("%s view (on=%v) published %s=%v: %s", name, on, key, got, raw)
		}
	}
}
