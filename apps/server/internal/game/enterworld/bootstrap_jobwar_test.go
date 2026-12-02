/*
===========================================================================

bootstrap_jobwar_test.go - the Job War guide switch at world entry

The port-only SRO_JOB_WAR switch reaches the client as jobWarGuide in each
of the bootstrap's three wire views; off, the key is absent (native).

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
TestBootstrapPublishesJobWarGuide
================
*/
func TestBootstrapPublishesJobWarGuide(t *testing.T) {
	for _, on := range []bool{false, true} {
		r := &BootstrapResult{NativeResult: nativeResultSuccess, JobWarGuide: on}
		views := map[string]any{"full": r, "blob": r.blobView(), "reference": r.referenceBlobView()}
		for name, view := range views {
			raw, err := json.Marshal(view)
			if err != nil {
				t.Fatalf("%s view (on=%v): %v", name, on, err)
			}
			got := strings.Contains(string(raw), `"jobWarGuide":true`)
			if got != on || (!on && strings.Contains(string(raw), "jobWarGuide")) {
				t.Fatalf("%s view (on=%v) published jobWarGuide=%v: %s", name, on, got, raw)
			}
		}
	}
}
