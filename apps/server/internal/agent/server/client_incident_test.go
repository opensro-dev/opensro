/*
===========================================================================

client_incident_test.go - /client/incident through the Agent's real handler

===========================================================================
*/
package agentserver

import (
	"net/http"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"opensro.online/server/internal/platform/history"

	log "github.com/sirupsen/logrus"
	logtest "github.com/sirupsen/logrus/hooks/test"
)

/*
================
incidentSession

Logs in through the real handler and returns the session bearer token.
================
*/
func incidentSession(t *testing.T, configure ...func(*Config)) (agentFixture, string) {
	t.Helper()
	worker := http.NotFoundHandler()
	fixture := newAgentFixture(t, worker, worker, configure...)
	publishFixtureLease(t, fixture, "alpha", "worker-alpha", 1, 0)
	login := performJSON(t, fixture.handler, http.MethodPost, "/title/login",
		`{"id":"tester","password":"123123","serverId":"alpha"}`, "")
	token, _ := decodeObject(t, login)["sessionToken"].(string)
	if token == "" {
		t.Fatalf("login = %s", login.Body.String())
	}
	return fixture, token
}

/*
================
TestClientIncidentIsLoggedWithTheFailingFrame
================
*/
func TestClientIncidentIsLoggedWithTheFailingFrame(t *testing.T) {
	fixture, token := incidentSession(t)
	hook := logtest.NewGlobal()
	defer hook.Reset()

	body := `{"kind":"packet","message":"Packet application failed: Error: Invalid movement speed channels",` +
		`"opcode":14191,"payload":"2a000000000000000000","payloadSize":12,"phase":"world",` +
		`"character":"asd3","region":23960,"build":"abc123"}`
	response := performJSON(t, fixture.handler, http.MethodPost, clientIncidentPath, body, token)
	if response.Code != http.StatusOK {
		t.Fatalf("incident = %d %s", response.Code, response.Body.String())
	}
	entry := hook.LastEntry()
	if entry == nil || entry.Level != log.WarnLevel || entry.Message != "agent: client incident" {
		t.Fatalf("no incident log line: %+v", entry)
	}
	want := map[string]any{
		"account": "tester", "shard": "alpha", "kind": "packet", "opcode": "0x376F", "payload": "2a000000000000000000",
		"payloadSize": 12, "character": "asd3", "region": 23960, "phase": "world", "build": "abc123",
	}
	for key, value := range want {
		if entry.Data[key] != value {
			t.Errorf("%s = %v, want %v", key, entry.Data[key], value)
		}
	}
}

/*
================
TestClientIncidentCarriesItsFrameJournal

A fatal report brings the frames before the failure (B1, "Unmatched COS
transfer result", had no other evidence): the log line a reader scans and
the history event both carry them, payloads never.
================
*/
func TestClientIncidentCarriesItsFrameJournal(t *testing.T) {
	fixture, token := incidentSession(t)
	hook := logtest.NewGlobal()
	defer hook.Reset()

	body := `{"kind":"packet","message":"Packet application failed: Error: Unmatched COS transfer result",` +
		`"opcode":45165,"payload":"011a270040020013","payloadSize":8,"phase":"world",` +
		`"journal":[-57567,0,7,3130971,-2048,2,0,12,-1520,1,28781,7,-1448,0,45165,8,0,0,45165,8]}`
	response := performJSON(t, fixture.handler, http.MethodPost, clientIncidentPath, body, token)
	if response.Code != http.StatusOK {
		t.Fatalf("incident = %d %s", response.Code, response.Body.String())
	}
	entry := hook.LastEntry()
	want := "-57567:i:0007:3130971 -2048:g:0000:12 -1520:o:706D:7 -1448:i:B06D:8 0:i:B06D:8"
	if entry == nil || entry.Data["journal"] != want {
		t.Fatalf("journal = %v, want %q", entry, want)
	}
}

/*
================
TestClientIncidentKeepsItsReportWhenTheJournalIsMalformed

A journal is whole rows of a time at or before the failure, a known
direction, an opcode and a size. A bad one is dropped and named; the
incident it came with is still recorded (#788: a strict check on a new
client field must not discard the evidence it exists to collect).
================
*/
func TestClientIncidentKeepsItsReportWhenTheJournalIsMalformed(t *testing.T) {
	for journal, reason := range map[string]string{
		`[-1,0,1]`:          "partial row",
		`[5,0,1,1]`:         "row 0: age 5",
		`[-1,3,1,1]`:        "row 0: direction 3",
		`[-1,0,65536,1]`:    "row 0: opcode 65536",
		`[-1.5,0,1,1]`:      "row 0: age -1.5",
		`[-600001,0,1,1]`:   "row 0: age -600001",
		`[-1,0,7,16777217]`: "row 0: size 1.6777217e+07",
	} {
		fixture, token := incidentSession(t)
		hook := logtest.NewGlobal()
		body := `{"kind":"packet","message":"x","journal":` + journal + `}`
		if code := performJSON(t, fixture.handler, http.MethodPost, clientIncidentPath, body, token).Code; code != http.StatusOK {
			t.Errorf("%s = %d, want the incident kept", journal, code)
		}
		entry := hook.LastEntry()
		if entry == nil || entry.Message != "agent: client incident" || entry.Data["journalInvalid"] != reason || entry.Data["journal"] != nil {
			t.Errorf("%s: logged %+v, want journalInvalid %q and no journal", journal, entry, reason)
		}
		hook.Reset()
	}
}

/*
================
TestClientIncidentRefusalIsLoggedWithItsReason

A refused report is evidence lost: the Agent names why instead of
dropping it silently.
================
*/
func TestClientIncidentRefusalIsLoggedWithItsReason(t *testing.T) {
	fixture, token := incidentSession(t)
	hook := logtest.NewGlobal()
	defer hook.Reset()
	for body, reason := range map[string]string{
		`{"kind":"other","message":"x"}`:            "unknown kind or bad message",
		`{"kind":"packet","message":"x","extra":1}`: "malformed body: ",
	} {
		if code := performJSON(t, fixture.handler, http.MethodPost, clientIncidentPath, body, token).Code; code != http.StatusBadRequest {
			t.Fatalf("%s = %d", body, code)
		}
		entry := hook.LastEntry()
		got, _ := entry.Data["reason"].(string)
		if entry == nil || entry.Message != "agent: client incident refused" || !strings.HasPrefix(got, reason) {
			t.Errorf("%s: logged %+v, want reason %q", body, entry, reason)
		}
	}
}

/*
================
TestClientIncidentRefusesForgedAndMalformedReports
================
*/
func TestClientIncidentRefusesForgedAndMalformedReports(t *testing.T) {
	fixture, token := incidentSession(t)
	hook := logtest.NewGlobal()
	defer hook.Reset()

	// No session at all is a pre-login report (refusal_log_test.go); a
	// session that does not verify is still refused.
	valid := `{"kind":"packet","message":"x"}`
	if code := performJSON(t, fixture.handler, http.MethodPost, clientIncidentPath, valid, "forged").Code; code != http.StatusUnauthorized {
		t.Fatalf("forged session = %d", code)
	}
	for _, body := range []string{
		`{"kind":"other","message":"x"}`,
		`{"kind":"packet","message":""}`,
		`{"kind":"packet","message":"x","opcode":70000}`,
		`{"kind":"packet","message":"x","payload":"zz"}`,
		`{"kind":"packet","message":"x","character":"a\nb"}`,
		`{"kind":"packet","message":"x","extra":1}`,
	} {
		if code := performJSON(t, fixture.handler, http.MethodPost, clientIncidentPath, body, token).Code; code != http.StatusBadRequest {
			t.Errorf("%s = %d", body, code)
		}
	}
	for _, entry := range hook.AllEntries() {
		if entry.Message == "agent: client incident" {
			t.Fatalf("a refused report was logged: %+v", entry.Data)
		}
	}
}

/*
================
TestClientIncidentIsPacedPerAccount
================
*/
func TestClientIncidentIsPacedPerAccount(t *testing.T) {
	fixture, token := incidentSession(t)
	body := `{"kind":"packet","message":"x"}`
	limited := false
	for range loginAttemptBurst + 1 {
		if performJSON(t, fixture.handler, http.MethodPost, clientIncidentPath, body, token).Code == http.StatusTooManyRequests {
			limited = true
		}
	}
	if !limited {
		t.Fatal("a burst past the bound was never paced")
	}
}

/*
================
revocableAccounts

The test accounts with one account that can be deleted after login.
================
*/
type revocableAccounts struct {
	AccountAuthority
	revoked string
}

/*
================
revocableAccounts.PasswordHash
================
*/
func (accounts *revocableAccounts) PasswordHash(accountID string) ([]byte, bool) {
	if accountID == accounts.revoked {
		return nil, false
	}
	return accounts.AccountAuthority.PasswordHash(accountID)
}

/*
================
TestClientIncidentRefusesADeletedAccountsSession

A token stays correctly signed after its account is deleted; the report is
refused and nothing is logged for it.
================
*/
func TestClientIncidentRefusesADeletedAccountsSession(t *testing.T) {
	accounts := &revocableAccounts{}
	fixture, token := incidentSession(t, func(config *Config) {
		accounts.AccountAuthority = config.Accounts
		config.Accounts = accounts
	})
	hook := logtest.NewGlobal()
	defer hook.Reset()
	accounts.revoked = "tester"
	body := `{"kind":"packet","message":"x"}`
	if code := performJSON(t, fixture.handler, http.MethodPost, clientIncidentPath, body, token).Code; code != http.StatusUnauthorized {
		t.Fatalf("deleted account = %d", code)
	}
	for _, entry := range hook.AllEntries() {
		if entry.Message == "agent: client incident" {
			t.Fatalf("a deleted account's report was logged: %+v", entry.Data)
		}
	}
}

/*
================
TestClientDegradedReportIsKeptLoggedAndGrouped

A non-fatal "degraded" report (the client skipped a cosmetic step) is kept,
logged as "agent: client degraded" with its site code (never the account),
and recorded in the degraded category the console groups by code. It must
name its site; a fatal kind cannot claim the category.
================
*/
func TestClientDegradedReportIsKeptLoggedAndGrouped(t *testing.T) {
	journal, err := history.Open(filepath.Join(t.TempDir(), "history.sqlite"), "agent", "", "test")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = journal.Close() })
	fixture, token := incidentSession(t, func(config *Config) { config.History = journal })
	hook := logtest.NewGlobal()
	defer hook.Reset()

	body := `{"kind":"degraded","category":"degraded","code":"item-use-visual-unknown-ref",` +
		`"message":"Missing external item reference 3787","opcode":13385,"payload":"cb860100cb0e0000","payloadSize":8}`
	if code := performJSON(t, fixture.handler, http.MethodPost, clientIncidentPath, body, token).Code; code != http.StatusOK {
		t.Fatalf("degraded report = %d", code)
	}
	entry := hook.LastEntry()
	if entry == nil || entry.Message != "agent: client degraded" || entry.Data["code"] != "item-use-visual-unknown-ref" {
		t.Fatalf("logged %+v", entry)
	}
	if _, named := entry.Data["account"]; named {
		t.Fatalf("degraded line names the account: %+v", entry.Data)
	}
	data, err := journal.Query(history.Filter{})
	if err != nil {
		t.Fatal(err)
	}
	groups := data["degraded"].([]map[string]any)
	if len(groups) != 1 || groups[0]["code"] != "item-use-visual-unknown-ref" || groups[0]["count"] != int64(1) {
		t.Fatalf("degraded groups = %+v", groups)
	}
	example := groups[0]["example"].(map[string]any)
	if example["opcode"] != "0x3449" || example["payload"] != "cb860100cb0e0000" {
		t.Fatalf("example = %+v", example)
	}
	for body, reason := range map[string]string{
		`{"kind":"degraded","message":"x"}`:                                "degraded report without a code",
		`{"kind":"packet","category":"degraded","message":"x","code":"y"}`: "degraded category on a fatal report",
	} {
		if code := performJSON(t, fixture.handler, http.MethodPost, clientIncidentPath, body, token).Code; code != http.StatusBadRequest {
			t.Errorf("%s = %d", body, code)
		}
		if got, _ := hook.LastEntry().Data["reason"].(string); got != reason {
			t.Errorf("%s refused for %q, want %q", body, got, reason)
		}
	}
}

/*
================
TestClientDegradedReportsNeverStarveAFatalOne

Degraded reports draw on their own allowance: once they use it up, the
account's session-ending failure is still accepted.
================
*/
func TestClientDegradedReportsNeverStarveAFatalOne(t *testing.T) {
	fixture, token := incidentSession(t)
	limited := false
	for i := 0; i < 40 && !limited; i++ {
		body := `{"kind":"degraded","code":"site-` + strconv.Itoa(i) + `","message":"x"}`
		limited = performJSON(t, fixture.handler, http.MethodPost, clientIncidentPath, body, token).Code == http.StatusTooManyRequests
	}
	if !limited {
		t.Fatal("degraded reports were never paced")
	}
	fatal := `{"kind":"packet","message":"Packet application failed: Error: x"}`
	if code := performJSON(t, fixture.handler, http.MethodPost, clientIncidentPath, fatal, token).Code; code != http.StatusOK {
		t.Fatalf("a fatal report after the degraded allowance ran out = %d, want accepted", code)
	}
}

/*
================
TestClientIncidentCarriesItsTransportJoinFields

An entry rejection names its transport session, why the transport
ended and how long the tab was hidden (#2558): the log line is what
joins the incident to the transport's own session lines, which name
the same session and its account.
================
*/
func TestClientIncidentCarriesItsTransportJoinFields(t *testing.T) {
	fixture, token := incidentSession(t)
	hook := logtest.NewGlobal()
	defer hook.Reset()

	body := `{"kind":"runtime","code":"world_entry_rejected",` +
		`"message":"Entry rejected (S2) at dock/entering: Server ended transport session: idle timeout (3)",` +
		`"phase":"character-select","character":"asd3",` +
		`"transportSession":"123456789","closeReason":"server_bye_3","tabHiddenMs":61000}`
	response := performJSON(t, fixture.handler, http.MethodPost, clientIncidentPath, body, token)
	if response.Code != http.StatusOK {
		t.Fatalf("incident = %d %s", response.Code, response.Body.String())
	}
	entry := hook.LastEntry()
	if entry == nil || entry.Message != "agent: client incident" {
		t.Fatalf("no incident log line: %+v", entry)
	}
	want := map[string]any{
		"transportSession": "123456789", "closeReason": "server_bye_3", "tabHiddenMs": int64(61000),
	}
	for key, value := range want {
		if entry.Data[key] != value {
			t.Errorf("%s = %v, want %v", key, entry.Data[key], value)
		}
	}
}

/*
================
TestClientIncidentDropsMalformedJoinFields

The join fields are evidence seasoning, never the report itself: a
value the line cannot carry faithfully is dropped and the incident
is still recorded (the journal rule, #788).
================
*/
func TestClientIncidentDropsMalformedJoinFields(t *testing.T) {
	fixture, token := incidentSession(t)
	hook := logtest.NewGlobal()
	defer hook.Reset()

	body := `{"kind":"runtime","code":"world_entry_rejected","message":"x",` +
		`"transportSession":"not-a-session","closeReason":"bad!reason","tabHiddenMs":-5}`
	if code := performJSON(t, fixture.handler, http.MethodPost, clientIncidentPath, body, token).Code; code != http.StatusOK {
		t.Fatalf("incident with malformed join fields = %d, want kept", code)
	}
	entry := hook.LastEntry()
	if entry == nil || entry.Message != "agent: client incident" {
		t.Fatalf("no incident log line: %+v", entry)
	}
	for _, key := range []string{"transportSession", "closeReason", "tabHiddenMs"} {
		if _, present := entry.Data[key]; present {
			t.Errorf("%s = %v, want dropped", key, entry.Data[key])
		}
	}
}

/*
================
TestClientIncidentDropsProvenForeignReports

A proven-foreign uncaught error (an extension's code, filed under
foreign_uncaught_error by clients before they stopped sending it) is
accepted and dropped: never logged, never recorded. It spends none of
the account's incident pacing either, so a real failure right behind
it still lands.
================
*/
func TestClientIncidentDropsProvenForeignReports(t *testing.T) {
	journal, err := history.Open(filepath.Join(t.TempDir(), "history.sqlite"), "agent", "", "test")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = journal.Close() })
	fixture, token := incidentSession(t, func(config *Config) { config.History = journal })
	hook := logtest.NewGlobal()
	defer hook.Reset()

	foreign := `{"kind":"runtime","code":"foreign_uncaught_error",` +
		`"message":"RangeError: Maximum call stack size exceeded","stack":"    at <extension> x64",` +
		`"phase":"world","character":"asd3","build":"entry-test"}`
	for i := 0; i < 3; i++ {
		response := performJSON(t, fixture.handler, http.MethodPost, clientIncidentPath, foreign, token)
		if response.Code != http.StatusOK {
			t.Fatalf("foreign report = %d %s", response.Code, response.Body.String())
		}
		if _, named := decodeObject(t, response)["id"]; named {
			t.Fatalf("foreign report was recorded: %s", response.Body.String())
		}
	}
	for _, entry := range hook.AllEntries() {
		if entry.Message == "agent: client incident" {
			t.Fatalf("a foreign report was logged: %+v", entry.Data)
		}
	}
	data, err := journal.Query(history.Filter{Kind: "client_incident"})
	if err != nil {
		t.Fatal(err)
	}
	if rows, _ := data["events"].([]history.EventRow); len(rows) != 0 {
		t.Fatalf("foreign reports recorded: %+v", rows)
	}
	body := `{"kind":"packet","message":"Packet application failed: Error: x","phase":"world"}`
	if code := performJSON(t, fixture.handler, http.MethodPost, clientIncidentPath, body, token).Code; code != http.StatusOK {
		t.Fatalf("real report after foreign ones = %d", code)
	}
}
