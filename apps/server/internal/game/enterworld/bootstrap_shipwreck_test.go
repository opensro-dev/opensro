/*
===========================================================================

bootstrap_shipwreck_test.go - the Shipwreck-from-90 rule at world entry

The port-only SRO_SHIPWRECK_FROM_90 rule reaches the client as
shipwreckFrom90 in each of the bootstrap's three wire views; off, the
key is absent (native).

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
TestBootstrapPublishesShipwreckFrom90
================
*/
func TestBootstrapPublishesShipwreckFrom90(t *testing.T) {
	for _, on := range []bool{false, true} {
		r := &BootstrapResult{NativeResult: nativeResultSuccess, ShipwreckFrom90: on}
		views := map[string]any{"full": r, "blob": r.blobView(), "reference": r.referenceBlobView()}
		for name, view := range views {
			raw, err := json.Marshal(view)
			if err != nil {
				t.Fatalf("%s view (on=%v): %v", name, on, err)
			}
			got := strings.Contains(string(raw), `"shipwreckFrom90":true`)
			if got != on || (!on && strings.Contains(string(raw), "shipwreckFrom90")) {
				t.Fatalf("%s view (on=%v) published shipwreckFrom90=%v: %s", name, on, got, raw)
			}
		}
	}
}
