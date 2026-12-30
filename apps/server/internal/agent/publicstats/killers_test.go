/*
===========================================================================

killers_test.go - the unique board copies the killers it names, no more

===========================================================================
*/
package publicstats

import (
	"net/http/httptest"
	"testing"

	"opensro.online/server/internal/domain"
)

/*
================
TestUniqueAnswersReadOnlyTheirKillers

The board and the kill list say the same with the narrow source as with
the whole roster, and never ask for the roster when they have it.
================
*/
func TestUniqueAnswersReadOnlyTheirKillers(t *testing.T) {
	for _, path := range []string{"/public/v1/uniques", "/public/v1/uniques/kills", "/public/v1/uniques/kills?limit=1"} {
		whole := newFixture().service()
		f := newFixture()
		narrow := f.service()
		asked := map[int64]bool{}
		narrow.src.Characters = func() []*domain.Character {
			t.Error(path, "copied the whole roster")
			return f.chars
		}
		narrow.src.CharactersByID = func(ids []int64) []*domain.Character {
			var out []*domain.Character
			for _, id := range ids {
				asked[id] = true
				for _, c := range f.chars {
					if c.ID == id {
						out = append(out, c)
					}
				}
			}
			return out
		}
		want, got := httptest.NewRecorder(), httptest.NewRecorder()
		whole.Handler().ServeHTTP(want, httptest.NewRequest("GET", path, nil))
		narrow.Handler().ServeHTTP(got, httptest.NewRequest("GET", path, nil))
		if want.Code != 200 || got.Body.String() != want.Body.String() {
			t.Fatal(path, got.Body.String(), "want", want.Body.String())
		}
		if len(asked) == 0 || asked[2] {
			t.Fatal(path, "asked for", asked)
		}
	}
}
