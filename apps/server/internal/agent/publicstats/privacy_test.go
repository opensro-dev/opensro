/*
===========================================================================

privacy_test.go - the privacy write's guards and its immediate effect

===========================================================================
*/
package publicstats

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"
)

// testWriteToken is long enough for MinWriteTokenBytes.
const testWriteToken = "0123456789abcdef0123456789abcdef"

/*
================
privacyService

The fixture with a token and an owner-checked setter over its characters.
================
*/
func privacyService(f *fixture, token string) *Service {
	f.chars[0].AccountID = "alpha"
	f.chars[1].AccountID = "beta"
	s := f.service()
	s.src.WriteToken = token
	s.src.SetHidden = func(account, name string, hidden bool) error {
		for _, c := range f.chars {
			if strings.EqualFold(c.Name, name) && c.AccountID == account {
				c.PublicHidden = hidden
				return nil
			}
		}
		return ErrNotOwned
	}
	s.src.SetGearHidden = func(account, name string, hidden bool) error {
		for _, c := range f.chars {
			if strings.EqualFold(c.Name, name) && c.AccountID == account {
				c.PublicGearHidden = hidden
				return nil
			}
		}
		return ErrNotOwned
	}
	s.src.SetBreakNotice = func(account, name string, on bool) error {
		for _, c := range f.chars {
			if strings.EqualFold(c.Name, name) && c.AccountID == account {
				c.BreakNotice = on
				return nil
			}
		}
		return ErrNotOwned
	}
	s.src.SetPlusFailNotice = func(account, name string, on bool) error {
		for _, c := range f.chars {
			if strings.EqualFold(c.Name, name) && c.AccountID == account {
				c.PlusFailOptOut = !on
				return nil
			}
		}
		return ErrNotOwned
	}
	return s
}

/*
================
put
================
*/
func put(s *Service, path, token, body string) int {
	rec := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodPut, path, strings.NewReader(body))
	if token != "" {
		request.Header.Set("Authorization", "Bearer "+token)
	}
	s.Handler().ServeHTTP(rec, request)
	return rec.Code
}

/*
================
TestPrivacyWriteHidesAtOnce

A cached profile disappears on the next read after the write, not after the
cache period, and comes back when the player shows it again.
================
*/
func TestPrivacyWriteHidesAtOnce(t *testing.T) {
	f := newFixture()
	s := privacyService(f, testWriteToken)
	if code := get(t, s, "/public/v1/characters/Kekw", nil); code != http.StatusOK {
		t.Fatalf("profile before hiding = %d", code)
	}
	if code := put(s, "/v1/accounts/alpha/characters/kekw/hidden", testWriteToken, `{"hidden":true}`); code != http.StatusNoContent {
		t.Fatalf("hide = %d", code)
	}
	if code := get(t, s, "/public/v1/characters/Kekw", nil); code != http.StatusNotFound {
		t.Fatalf("profile after hiding = %d, want 404 at once", code)
	}
	if code := put(s, "/v1/accounts/alpha/characters/Kekw/hidden", testWriteToken, `{"hidden":false}`); code != http.StatusNoContent {
		t.Fatalf("show = %d", code)
	}
	if code := get(t, s, "/public/v1/characters/Kekw", nil); code != http.StatusOK {
		t.Fatalf("profile after showing = %d", code)
	}
}

/*
================
TestPrivacyWriteGuards

Token, body and ownership are each refused; another account's character
answers the same 404 as an unknown name and stays visible.
================
*/
func TestPrivacyWriteGuards(t *testing.T) {
	f := newFixture()
	s := privacyService(f, testWriteToken)
	cases := []struct {
		name, path, token, body string
		want                    int
	}{
		{"no token", "/v1/accounts/alpha/characters/Kekw/hidden", "", `{"hidden":true}`, http.StatusUnauthorized},
		{"wrong token", "/v1/accounts/alpha/characters/Kekw/hidden", strings.Repeat("x", 32), `{"hidden":true}`, http.StatusUnauthorized},
		{"missing field", "/v1/accounts/alpha/characters/Kekw/hidden", testWriteToken, `{}`, http.StatusBadRequest},
		{"unknown field", "/v1/accounts/alpha/characters/Kekw/hidden", testWriteToken, `{"hidden":true,"x":1}`, http.StatusBadRequest},
		{"other account", "/v1/accounts/beta/characters/Kekw/hidden", testWriteToken, `{"hidden":true}`, http.StatusNotFound},
		{"unknown name", "/v1/accounts/alpha/characters/Nobody/hidden", testWriteToken, `{"hidden":true}`, http.StatusNotFound},
	}
	for _, c := range cases {
		if code := put(s, c.path, c.token, c.body); code != c.want {
			t.Errorf("%s = %d, want %d", c.name, code, c.want)
		}
	}
	if f.chars[0].PublicHidden {
		t.Fatal("a refused write changed the character")
	}
}

/*
================
TestPrivacyWriteNeedsAToken

Without a configured token (or with a short one) the route does not exist.
================
*/
func TestPrivacyWriteNeedsAToken(t *testing.T) {
	for _, token := range []string{"", "short"} {
		f := newFixture()
		s := privacyService(f, token)
		if code := put(s, "/v1/accounts/alpha/characters/Kekw/hidden", token, `{"hidden":true}`); code != http.StatusNotFound {
			t.Errorf("token %q: write = %d, want 404 (not served)", token, code)
		}
	}
}

/*
================
authorizedGet
================
*/
func authorizedGet(s *Service, path, token string) (int, []byte) {
	rec := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodGet, path, nil)
	if token != "" {
		request.Header.Set("Authorization", "Bearer "+token)
	}
	s.Handler().ServeHTTP(rec, request)
	return rec.Code, rec.Body.Bytes()
}

/*
================
TestOwnCharactersNameTheOnesBeingDeleted

A character waiting for its deletion holds a slot, so its own account sees
it with the instant the wait ends, apart from the live ones. No other
account and no public read does. A reservation time that cannot be read
leaves the instant out.
================
*/
func TestOwnCharactersNameTheOnesBeingDeleted(t *testing.T) {
	f := newFixture()
	s := privacyService(f, testWriteToken)
	s.src.DeletionWindow = func() time.Duration { return 24 * time.Hour }
	kekw, lune, shy := f.chars[0], f.chars[1], f.chars[2]
	lune.AccountID, shy.AccountID = kekw.AccountID, kekw.AccountID
	lune.DeletePending, lune.DeleteReservedAt = true, "2026-12-29T17:37:17+01:00"
	shy.DeletePending, shy.DeleteReservedAt = true, "soon"
	read := func(account string) (out OwnCharactersResponse) {
		t.Helper()
		_, body := authorizedGet(s, "/v1/accounts/"+account+"/characters", testWriteToken)
		if err := json.Unmarshal(body, &out); err != nil {
			t.Fatal(err)
		}
		return out
	}
	own := read(kekw.AccountID)
	if len(own.Characters) != 1 || own.Characters[0].Name != kekw.Name {
		t.Fatalf("live characters %+v, want Kekw alone", own.Characters)
	}
	want := []DeletingCharacter{
		{Name: "Lune", Level: 40, Race: "european", RemovedAt: "2026-12-30T16:37:17Z"},
		{Name: "Shy", Level: 60, Race: "chinese"},
	}
	if !slices.Equal(own.Deleting, want) {
		t.Fatalf("deleting %+v, want %+v", own.Deleting, want)
	}
	if other := read("beta"); len(other.Deleting) != 0 {
		t.Fatalf("another account sees %+v", other.Deleting)
	}
	if code := get(t, s, "/public/v1/characters/Lune", nil); code != http.StatusNotFound {
		t.Fatalf("public profile of a character being deleted = %d, want 404", code)
	}
}

/*
================
TestOwnCharactersListTheAccountWithItsFlags

The account's own characters, hidden ones included with their flag, and
nobody else's; a privacy write shows in the next list at once; the token
guards it and no token leaves it unserved.
================
*/
func TestOwnCharactersListTheAccountWithItsFlags(t *testing.T) {
	f := newFixture()
	f.chars[2].AccountID = "alpha"
	s := privacyService(f, testWriteToken)
	list := func(account string) OwnCharactersResponse {
		t.Helper()
		code, body := authorizedGet(s, "/v1/accounts/"+account+"/characters", testWriteToken)
		if code != http.StatusOK {
			t.Fatalf("list %s answered %d", account, code)
		}
		var out OwnCharactersResponse
		if err := json.Unmarshal(body, &out); err != nil {
			t.Fatal(err)
		}
		return out
	}
	alpha := list("alpha")
	if len(alpha.Characters) != 2 || alpha.Characters[0].Name != "Kekw" || alpha.Characters[0].Hidden ||
		alpha.Characters[1].Name != "Shy" || !alpha.Characters[1].Hidden || alpha.Characters[0].Race != "chinese" {
		t.Fatalf("alpha lists %+v, want Kekw shown and Shy hidden", alpha.Characters)
	}
	if beta := list("beta"); len(beta.Characters) != 1 || beta.Characters[0].Name != "Lune" {
		t.Fatalf("beta lists %+v", beta.Characters)
	}
	if nobody := list("nobody"); nobody.Characters == nil || len(nobody.Characters) != 0 {
		t.Fatalf("an unknown account lists %+v, want an empty array", nobody.Characters)
	}
	if code := put(s, "/v1/accounts/alpha/characters/Kekw/hidden", testWriteToken, `{"hidden":true}`); code != http.StatusNoContent {
		t.Fatalf("hide = %d", code)
	}
	if after := list("alpha"); !after.Characters[0].Hidden {
		t.Fatalf("the list did not show the write at once: %+v", after.Characters)
	}
	if code, _ := authorizedGet(s, "/v1/accounts/alpha/characters", strings.Repeat("x", 32)); code != http.StatusUnauthorized {
		t.Fatalf("wrong token = %d, want 401", code)
	}
	unserved := privacyService(newFixture(), "")
	if code, _ := authorizedGet(unserved, "/v1/accounts/alpha/characters", ""); code != http.StatusNotFound {
		t.Fatalf("no token configured = %d, want 404", code)
	}
}

/*
================
TestGearPrivacyHidesTheRollsAtOnce

"Hide my gear" keeps the profile and its items (the 3D view draws them)
but drops each item's rolls, blue stats and durability on the next read;
the owner's list shows the choice; another account cannot set it.
================
*/
func TestGearPrivacyHidesTheRollsAtOnce(t *testing.T) {
	f := newFixture()
	s := privacyService(f, testWriteToken)
	var before Profile
	get(t, s, "/public/v1/characters/Kekw", &before)
	if before.GearHidden || before.Look.Worn[0].Variance == "" || len(before.Look.Worn[0].MagicOptions) == 0 {
		t.Fatalf("profile before hiding gear %+v", before)
	}
	if code := put(s, "/v1/accounts/beta/characters/kekw/gear-hidden", testWriteToken, `{"hidden":true}`); code != http.StatusNotFound {
		t.Fatalf("another account's write = %d, want 404", code)
	}
	if code := put(s, "/v1/accounts/alpha/characters/kekw/gear-hidden", testWriteToken, `{"hidden":true}`); code != http.StatusNoContent {
		t.Fatalf("hide gear = %d", code)
	}
	var after Profile
	if code := get(t, s, "/public/v1/characters/Kekw", &after); code != http.StatusOK {
		t.Fatalf("profile after hiding gear = %d, want it still shown", code)
	}
	w := after.Look.Worn[0]
	if !after.GearHidden || w.RefItemID != 3801 || w.Plus != 7 || w.Variance != "" || w.Durability != nil || w.MagicOptions != nil {
		t.Fatalf("profile after hiding gear %+v", after)
	}
	rec := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodGet, "/v1/accounts/alpha/characters", nil)
	request.Header.Set("Authorization", "Bearer "+testWriteToken)
	s.Handler().ServeHTTP(rec, request)
	var own OwnCharactersResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &own); err != nil || len(own.Characters) != 1 || !own.Characters[0].GearHidden {
		t.Fatalf("own characters %s %v", rec.Body.String(), err)
	}
	if code := put(s, "/v1/accounts/alpha/characters/Kekw/gear-hidden", "", `{"hidden":false}`); code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated write = %d", code)
	}
}

/*
================
TestBreakNoticeOptInWritesAtOnce

#1738's opt-in is off until the account page turns it on: the write is
owner-checked like the privacy flags, the owner's list shows the choice
at once, and a malformed body is refused.
================
*/
func TestBreakNoticeOptInWritesAtOnce(t *testing.T) {
	f := newFixture()
	s := privacyService(f, testWriteToken)
	if code := put(s, "/v1/accounts/beta/characters/kekw/break-notice", testWriteToken, `{"on":true}`); code != http.StatusNotFound {
		t.Fatalf("another account's write = %d, want 404", code)
	}
	if code := put(s, "/v1/accounts/alpha/characters/kekw/break-notice", testWriteToken, `{"onn":true}`); code != http.StatusBadRequest {
		t.Fatalf("malformed body = %d, want 400", code)
	}
	if code := put(s, "/v1/accounts/alpha/characters/kekw/break-notice", testWriteToken, `{"on":true}`); code != http.StatusNoContent {
		t.Fatalf("opt in = %d", code)
	}
	rec := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodGet, "/v1/accounts/alpha/characters", nil)
	request.Header.Set("Authorization", "Bearer "+testWriteToken)
	s.Handler().ServeHTTP(rec, request)
	var own OwnCharactersResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &own); err != nil || len(own.Characters) != 1 ||
		own.Characters[0].BreakNotice == nil || !*own.Characters[0].BreakNotice {
		t.Fatalf("own characters %s %v", rec.Body.String(), err)
	}
	if code := put(s, "/v1/accounts/alpha/characters/Kekw/break-notice", "", `{"on":false}`); code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated write = %d", code)
	}
}

/*
================
TestPlusFailNoticeOptOutWritesAtOnce

#3682's announcement choice is on until the account page turns it off:
the write carries "on" in its positive sense while the stored field
is the opt-out, and the owner's list shows the choice at once. The
route answers exactly like the break notice's: 404 across accounts,
400 on a malformed body, 401 without the token.
================
*/
func TestPlusFailNoticeOptOutWritesAtOnce(t *testing.T) {
	f := newFixture()
	s := privacyService(f, testWriteToken)
	if code := put(s, "/v1/accounts/beta/characters/kekw/plus-fail-notice", testWriteToken, `{"on":false}`); code != http.StatusNotFound {
		t.Fatalf("another account's write = %d, want 404", code)
	}
	if code := put(s, "/v1/accounts/alpha/characters/kekw/plus-fail-notice", testWriteToken, `{"onn":false}`); code != http.StatusBadRequest {
		t.Fatalf("malformed body = %d, want 400", code)
	}
	ownCharacters := func() OwnCharactersResponse {
		rec := httptest.NewRecorder()
		request := httptest.NewRequest(http.MethodGet, "/v1/accounts/alpha/characters", nil)
		request.Header.Set("Authorization", "Bearer "+testWriteToken)
		s.Handler().ServeHTTP(rec, request)
		var own OwnCharactersResponse
		if err := json.Unmarshal(rec.Body.Bytes(), &own); err != nil || len(own.Characters) != 1 {
			t.Fatalf("own characters %s %v", rec.Body.String(), err)
		}
		return own
	}
	if own := ownCharacters(); own.Characters[0].PlusFailNotice == nil || !*own.Characters[0].PlusFailNotice {
		t.Fatalf("own characters %+v, want the announcements on by default", own.Characters)
	}
	if code := put(s, "/v1/accounts/alpha/characters/kekw/plus-fail-notice", testWriteToken, `{"on":false}`); code != http.StatusNoContent {
		t.Fatalf("opt out = %d", code)
	}
	if !f.chars[0].PlusFailOptOut {
		t.Fatal("the write left the stored opt-out off")
	}
	if own := ownCharacters(); own.Characters[0].PlusFailNotice == nil || *own.Characters[0].PlusFailNotice {
		t.Fatalf("own characters %+v, want the announcements off at once", own.Characters)
	}
	if code := put(s, "/v1/accounts/alpha/characters/kekw/plus-fail-notice", testWriteToken, `{"on":true}`); code != http.StatusNoContent {
		t.Fatalf("opt back in = %d", code)
	}
	if f.chars[0].PlusFailOptOut {
		t.Fatal("the write left the stored opt-out on")
	}
	if code := put(s, "/v1/accounts/alpha/characters/Kekw/plus-fail-notice", "", `{"on":false}`); code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated write = %d", code)
	}
}

/*
================
TestNoticeSwitchesFollowTheirShardFlags

#4305: a notice setter wiring leaves nil while its shard flag is off
(public_api.go reads action.AnnouncementsFromEnv), and the service
answers for that exactly: the write route is not registered (404)
and the character row sends no field, so the account page hides the
switch. Each notice follows its own flag, independently.
================
*/
func TestNoticeSwitchesFollowTheirShardFlags(t *testing.T) {
	ownRow := func(s *Service) map[string]any {
		rec := httptest.NewRecorder()
		request := httptest.NewRequest(http.MethodGet, "/v1/accounts/alpha/characters", nil)
		request.Header.Set("Authorization", "Bearer "+testWriteToken)
		s.Handler().ServeHTTP(rec, request)
		var own struct {
			Characters []map[string]any `json:"characters"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &own); err != nil || len(own.Characters) != 1 {
			t.Fatalf("own characters %s %v", rec.Body.String(), err)
		}
		return own.Characters[0]
	}
	for _, tc := range []struct {
		name       string
		breakOn    bool
		plusFailOn bool
	}{
		{"both flags off", false, false},
		{"break on, plus fail off", true, false},
		{"break off, plus fail on", false, true},
	} {
		f := newFixture()
		s := privacyService(f, testWriteToken)
		if !tc.breakOn {
			s.src.SetBreakNotice = nil
		}
		if !tc.plusFailOn {
			s.src.SetPlusFailNotice = nil
		}
		row := ownRow(s)
		if _, sent := row["breakNotice"]; sent != tc.breakOn {
			t.Fatalf("%s: the row sent breakNotice = %v, want sent = %v (%v)", tc.name, sent, tc.breakOn, row)
		}
		if _, sent := row["plusFailNotice"]; sent != tc.plusFailOn {
			t.Fatalf("%s: the row sent plusFailNotice = %v, want sent = %v (%v)", tc.name, sent, tc.plusFailOn, row)
		}
		breakCode := put(s, "/v1/accounts/alpha/characters/kekw/break-notice", testWriteToken, `{"on":true}`)
		if tc.breakOn && breakCode != http.StatusNoContent {
			t.Fatalf("%s: break-notice write = %d, want 204", tc.name, breakCode)
		}
		if !tc.breakOn && breakCode != http.StatusNotFound {
			t.Fatalf("%s: break-notice write = %d, want 404 (unregistered)", tc.name, breakCode)
		}
		plusFailCode := put(s, "/v1/accounts/alpha/characters/kekw/plus-fail-notice", testWriteToken, `{"on":true}`)
		if tc.plusFailOn && plusFailCode != http.StatusNoContent {
			t.Fatalf("%s: plus-fail-notice write = %d, want 204", tc.name, plusFailCode)
		}
		if !tc.plusFailOn && plusFailCode != http.StatusNotFound {
			t.Fatalf("%s: plus-fail-notice write = %d, want 404 (unregistered)", tc.name, plusFailCode)
		}
	}
}

/*
================
titleGroup

A fake of the game's Contributor title for the route tests: one member's
accounts and the one that holds the title. An account outside the group
is no contributor, and a take the save refuses leaves the holder where it
was.
================
*/
type titleGroup struct {
	accounts []string
	holder   string
	failSave bool
}

/*
================
has

Whether account belongs to the group.
================
*/
func (g *titleGroup) has(account string) bool {
	for _, id := range g.accounts {
		if id == account {
			return true
		}
	}
	return false
}

/*
================
title

The read the game's registry answers (TitleOf): ok is false for an account
outside the group.
================
*/
func (g *titleGroup) title(account string) (bool, bool, bool) {
	if !g.has(account) {
		return false, false, false
	}
	return g.holder == account, false, true
}

/*
================
take

The write the game's registry answers (TakeTitle): an account outside the
group is ErrNotOwned; a save that is refused returns its own error.
================
*/
func (g *titleGroup) take(account string) error {
	if !g.has(account) {
		return ErrNotOwned
	}
	if g.failSave {
		return errors.New("save refused")
	}
	g.holder = account
	return nil
}

/*
================
readTitle

One authenticated read of an account's Contributor title: the status and,
when it is 200, the decoded answer.
================
*/
func readTitle(t *testing.T, s *Service, account, token string) (int, ContributorTitleResponse) {
	t.Helper()
	code, body := authorizedGet(s, "/v1/accounts/"+account+"/contributor-title", token)
	var out ContributorTitleResponse
	if code == http.StatusOK {
		if err := json.Unmarshal(body, &out); err != nil {
			t.Fatal(err)
		}
	}
	return code, out
}

/*
================
TestContributorTitleNeedsTheTokenAndNamesNoOtherAccount

The Contributor title sits behind the privacy token. A read says only
whether this account carries the title, and its answer holds no other
account's id; the write moves the title onto the signed-in account (204)
and the next read shows it. An account that is no contributor answers 404,
a refused save is 503 and keeps the holder, and with no setter the routes
are not served at all.
================
*/
func TestContributorTitleNeedsTheTokenAndNamesNoOtherAccount(t *testing.T) {
	group := &titleGroup{accounts: []string{"alpha", "beta"}, holder: "alpha"}
	s := privacyService(newFixture(), testWriteToken)
	s.src.ContributorTitleOf = group.title
	s.src.TakeContributorTitle = group.take
	const path = "/v1/accounts/beta/contributor-title"
	if code, _ := authorizedGet(s, path, ""); code != http.StatusUnauthorized {
		t.Fatalf("read without a token = %d, want 401", code)
	}
	if code := put(s, path, "", ""); code != http.StatusUnauthorized {
		t.Fatalf("take without a token = %d, want 401", code)
	}
	code, body := authorizedGet(s, path, testWriteToken)
	if code != http.StatusOK || strings.Contains(string(body), "alpha") {
		t.Fatalf("beta's read = %d %s, want 200 naming no other account", code, body)
	}
	if code, out := readTitle(t, s, "beta", testWriteToken); code != http.StatusOK || out.Carries || out.Hidden {
		t.Fatalf("beta's read = %d %+v, want a contributor without the title", code, out)
	}
	if code, _ := readTitle(t, s, "gamma", testWriteToken); code != http.StatusNotFound {
		t.Fatalf("read by a non-contributor = %d, want 404", code)
	}
	if code := put(s, "/v1/accounts/gamma/contributor-title", testWriteToken, ""); code != http.StatusNotFound || group.holder != "alpha" {
		t.Fatalf("take by a non-contributor = %d (holder %q), want 404 and no move", code, group.holder)
	}
	group.failSave = true
	if code := put(s, path, testWriteToken, ""); code != http.StatusServiceUnavailable || group.holder != "alpha" {
		t.Fatalf("refused save = %d (holder %q), want 503 and no move", code, group.holder)
	}
	group.failSave = false
	if code := put(s, path, testWriteToken, ""); code != http.StatusNoContent {
		t.Fatalf("take = %d, want 204", code)
	}
	if code, out := readTitle(t, s, "beta", testWriteToken); code != http.StatusOK || !out.Carries {
		t.Fatalf("read after the take = %d %+v", code, out)
	}
	unserved := privacyService(newFixture(), testWriteToken)
	if code, _ := authorizedGet(unserved, path, testWriteToken); code != http.StatusNotFound {
		t.Fatalf("read with no setter = %d, want 404 (not served)", code)
	}
	if code := put(unserved, path, testWriteToken, ""); code != http.StatusNotFound {
		t.Fatalf("take with no setter = %d, want 404 (not served)", code)
	}
}
