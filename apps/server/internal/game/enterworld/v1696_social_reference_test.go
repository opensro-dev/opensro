/*
===========================================================================

v1696_social_reference_test.go - the v1696Social presence field

===========================================================================
*/
package enterworld

import (
	"net/http/httptest"
	"strings"
	"testing"
)

/*
================
TestV1696SocialPublishedOnlyWhenOn

Port-only, not native (SRO_V1696_SOCIAL): the field rides the
references only while the switch is on; off leaves the bytes native.
================
*/
func TestV1696SocialPublishedOnlyWhenOn(t *testing.T) {
	for _, on := range []bool{false, true} {
		refs, err := NewBrowserReferences(BrowserReferenceSources{Skills: oneSkillCatalogue{}, V1696Social: on})
		if err != nil {
			t.Fatal(err)
		}
		recorder := httptest.NewRecorder()
		refs.ServeHTTP(recorder, httptest.NewRequest("GET", refs.Path, nil))
		body := recorder.Body.String()
		if strings.Contains(body, `"v1696Social":true`) != on || (!on && strings.Contains(body, "v1696Social")) {
			t.Fatalf("switch %v: v1696Social presence wrong (status %d)", on, recorder.Code)
		}
	}
}
