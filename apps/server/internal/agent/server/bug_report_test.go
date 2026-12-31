/*
===========================================================================

bug_report_test.go - /title/bug-report through the Agent's real handler

===========================================================================
*/
package agentserver

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/textproto"
	agentapi "opensro.online/server/internal/agent/api"
	"opensro.online/server/internal/security/auth"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"opensro.online/server/internal/agent/bugreport"
)

var testClip = append([]byte{0, 0, 0, 0x18, 'f', 't', 'y', 'p', 'i', 's', 'o', 'm'}, make([]byte, 256)...)

/*
================
discordRecorder

A stand-in Discord webhook that keeps every payload_json it receives.
================
*/
type discordRecorder struct {
	mu       sync.Mutex
	payloads []string
}

/*
================
discordRecorder.ServeHTTP
================
*/
func (recorder *discordRecorder) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if err := r.ParseMultipartForm(1 << 20); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	recorder.mu.Lock()
	recorder.payloads = append(recorder.payloads, r.FormValue("payload_json"))
	recorder.mu.Unlock()
	_, _ = io.WriteString(w, `{"id":"42"}`)
}

/*
================
newBugReportFixture
================
*/
func newBugReportFixture(t *testing.T, enabled bool, workers ...http.Handler) (agentFixture, *discordRecorder) {
	t.Helper()
	recorder := &discordRecorder{}
	discord := httptest.NewServer(recorder)
	t.Cleanup(discord.Close)
	worker := http.NotFoundHandler()
	if len(workers) > 0 {
		worker = workers[0]
	}
	fixture := newAgentFixture(t, worker, worker, func(config *Config) {
		if !enabled {
			return
		}
		service, err := bugreport.New(bugreport.Config{
			WebhookURL:    discord.URL + "/api/webhooks/1/token",
			ReplayDefault: false,
			MaxBytes:      1 << 20,
		}, discord.Client(), config.Now)
		if err != nil {
			t.Fatal(err)
		}
		config.BugReports = service
	})
	publishFixtureLease(t, fixture, "alpha", "worker-alpha", 1, 0)
	return fixture, recorder
}

/*
================
loginCookie
================
*/
func loginCookie(t *testing.T, fixture agentFixture) *http.Cookie {
	t.Helper()
	login := performJSON(t, fixture.handler, http.MethodPost, "/title/login", `{"id":"tester","password":"123123","serverId":"alpha"}`, "")
	cookies := login.Result().Cookies()
	if login.Code != http.StatusOK || len(cookies) == 0 {
		t.Fatalf("login failed: %d %s", login.Code, login.Body.String())
	}
	return cookies[0]
}

/*
================
loginSession

One login's cookie and the session token it minted - the same value in
the browser's jar and in the client session owner's hands.
================
*/
func loginSession(t *testing.T, fixture agentFixture) (*http.Cookie, string) {
	t.Helper()
	login := performJSON(t, fixture.handler, http.MethodPost, "/title/login", `{"id":"tester","password":"123123","serverId":"alpha"}`, "")
	cookies := login.Result().Cookies()
	var body struct {
		SessionToken string `json:"sessionToken"`
	}
	if login.Code != http.StatusOK || len(cookies) == 0 || json.Unmarshal(login.Body.Bytes(), &body) != nil || body.SessionToken == "" {
		t.Fatalf("login failed: %d %s", login.Code, login.Body.String())
	}
	return cookies[0], body.SessionToken
}

/*
================
postBugReport
================
*/
func postBugReport(t *testing.T, fixture agentFixture, cookie *http.Cookie, description string) *httptest.ResponseRecorder {
	return postBugReportAuth(t, fixture, cookie, "", description)
}

/*
================
postBugReportAuth

One report with whichever credentials the caller holds - the cookie,
the session token the in-game client presents, both, or neither.
================
*/
func postBugReportAuth(t *testing.T, fixture agentFixture, cookie *http.Cookie, token, description string, proof ...string) *httptest.ResponseRecorder {
	t.Helper()
	var cookies []*http.Cookie
	if cookie != nil {
		cookies = append(cookies, cookie)
	}
	return postBugReportCookies(t, fixture, cookies, token, description, proof...)
}

/*
================
postBugReportCookies

postBugReportAuth with a whole cookie jar.
================
*/
func postBugReportCookies(t *testing.T, fixture agentFixture, cookies []*http.Cookie, token, description string, proof ...string) *httptest.ResponseRecorder {
	t.Helper()
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	if err := writer.WriteField("description", description); err != nil {
		t.Fatal(err)
	}
	if err := writer.WriteField("meta", `{"context":[{"name":"Build","value":"test"}]}`); err != nil {
		t.Fatal(err)
	}
	header := textproto.MIMEHeader{}
	header.Set("Content-Disposition", `form-data; name="clip"; filename="replay.mp4"`)
	header.Set("Content-Type", "video/mp4")
	part, err := writer.CreatePart(header)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := part.Write(testClip); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	request := httptest.NewRequest(http.MethodPost, "/title/bug-report", &body)
	declareBrowser(request)
	request.Header.Set("Content-Type", writer.FormDataContentType())
	for _, cookie := range cookies {
		request.AddCookie(cookie)
	}
	if len(proof) > 0 {
		request.Header.Set(reportProofHeader, proof[0])
	}
	if token != "" {
		request.Header.Set("Authorization", "Bearer "+token)
	}
	response := httptest.NewRecorder()
	fixture.handler.ServeHTTP(response, request)
	return response
}

/*
================
getBugReportSettings
================
*/
func getBugReportSettings(t *testing.T, fixture agentFixture) bugreport.Settings {
	t.Helper()
	request := httptest.NewRequest(http.MethodGet, "/title/bug-report", nil)
	declareBrowser(request)
	response := httptest.NewRecorder()
	fixture.handler.ServeHTTP(response, request)
	var body struct {
		OK         bool               `json:"ok"`
		BugReports bugreport.Settings `json:"bugReports"`
	}
	if response.Code != http.StatusOK || json.Unmarshal(response.Body.Bytes(), &body) != nil || !body.OK {
		t.Fatalf("settings: %d %s", response.Code, response.Body.String())
	}
	if strings.Contains(response.Body.String(), "webhooks") {
		t.Fatal("settings leak the webhook")
	}
	return body.BugReports
}

/*
================
TestBugReportsDisabledWithoutService
================
*/
func TestBugReportsDisabledWithoutService(t *testing.T) {
	fixture, _ := newBugReportFixture(t, false)
	if settings := getBugReportSettings(t, fixture); settings.Enabled || settings.MaxDiagnosticsBytes != 0 ||
		len(settings.Destinations) != 0 {
		t.Fatal("bug reports enabled without a webhook")
	}
	response := postBugReport(t, fixture, loginCookie(t, fixture), "The bridge eats my character")
	if response.Code != http.StatusNotFound || !strings.Contains(response.Body.String(), "BUG_REPORTS_DISABLED") {
		t.Fatalf("got %d %s", response.Code, response.Body.String())
	}
}

/*
================
TestBugReportDeliversWithSessionIdentity
================
*/
func TestBugReportDeliversWithSessionIdentity(t *testing.T) {
	fixture, recorder := newBugReportFixture(t, true)
	settings := getBugReportSettings(t, fixture)
	if !settings.Enabled || settings.ReplayDefault || settings.MaxBytes != 1<<20 || settings.ReplaySeconds != bugreport.ReplaySeconds ||
		settings.MaxDiagnosticsBytes != 1<<20 || !reflect.DeepEqual(settings.Destinations, []string{bugreport.DestinationDiscord}) {
		t.Fatalf("settings %+v", settings)
	}

	if response := postBugReport(t, fixture, nil, "The bridge eats my character"); response.Code != http.StatusUnauthorized {
		t.Fatalf("anonymous report: %d", response.Code)
	}

	cookie := loginCookie(t, fixture)
	response := postBugReport(t, fixture, cookie, "The bridge eats my character")
	if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), `"id":"42"`) {
		t.Fatalf("report: %d %s", response.Code, response.Body.String())
	}
	if len(recorder.payloads) != 1 {
		t.Fatalf("want one Discord message, got %d", len(recorder.payloads))
	}
	for _, want := range []string{`"name":"Server","value":"Alpha"`, `"allowed_mentions":{"parse":[]}`} {
		if !strings.Contains(recorder.payloads[0], want) {
			t.Fatalf("payload lacks %s: %s", want, recorder.payloads[0])
		}
	}
	// The channel is public: the login name never reaches it.
	if strings.Contains(recorder.payloads[0], "tester") {
		t.Fatalf("the public post names the account: %s", recorder.payloads[0])
	}

	again := postBugReport(t, fixture, cookie, "The bridge eats my character again")
	if again.Code != http.StatusTooManyRequests || again.Header().Get("Retry-After") != "60" {
		t.Fatalf("second report within a minute: %d %q", again.Code, again.Header().Get("Retry-After"))
	}

	invalid := postBugReport(t, fixture, cookie, "short")
	if invalid.Code != http.StatusTooManyRequests {
		t.Fatalf("pacing must be checked before the body: %d", invalid.Code)
	}
}

/*
================
TestBugReportAdmitsTheSessionTokenWithoutTheCookie

#4109: the report lane read only the login cookie, a copy of the
session set once and never renewed, so a signed-in player whose cookie
was gone (expired alongside the session, or cleared by another tab) was
told to log in. The in-game client files with the session token it
holds: admitted on the token alone, its cookie copy re-issued at the
token's own expiry, and a presented token that is not live refused
even beside a live cookie.
================
*/
func TestBugReportAdmitsTheSessionTokenWithoutTheCookie(t *testing.T) {
	fixture, recorder := newBugReportFixture(t, true)
	cookie, token := loginSession(t, fixture)

	response := postBugReportAuth(t, fixture, nil, token, "The bridge eats my character")
	if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), `"id":"42"`) {
		t.Fatalf("token-only report: %d %s", response.Code, response.Body.String())
	}
	if len(recorder.payloads) != 1 {
		t.Fatalf("want one Discord message, got %d", len(recorder.payloads))
	}
	var reissued *http.Cookie
	for _, candidate := range response.Result().Cookies() {
		if candidate.Name == browserSessionCookie {
			reissued = candidate
		}
	}
	if reissued == nil || reissued.Value != token || reissued.MaxAge <= 0 || reissued.MaxAge > 43200 {
		t.Fatalf("cookie copy not re-issued at the token's expiry: %v", reissued)
	}

	// A presented session that is not live governs: no trade for the cookie.
	if refused := postBugReportAuth(t, fixture, cookie, token+"x", "Forged session"); refused.Code != http.StatusUnauthorized {
		t.Fatalf("forged token beside a live cookie: %d", refused.Code)
	}
	if refused := postBugReportAuth(t, fixture, nil, token+"x", "Forged session"); refused.Code != http.StatusUnauthorized {
		t.Fatalf("forged token: %d", refused.Code)
	}
	if len(recorder.payloads) != 1 {
		t.Fatalf("a refused report was delivered: %d payloads", len(recorder.payloads))
	}

	// The token's report counts against the account's pacing like the cookie's.
	again := postBugReportAuth(t, fixture, nil, token, "The bridge eats my character again")
	if again.Code != http.StatusTooManyRequests {
		t.Fatalf("second report within a minute: %d", again.Code)
	}
}

/*
================
TestReportNamesOnlyTheFilingTabsCharacter

Three characters played in three tabs share one character cookie, so a report
from the first named the last to enter. Only the GameWorld's answer for the
filing connection names one: a missing or refused proof, a world that cannot
answer and a report on the login cookie alone all go through without a name.
================
*/
func TestReportNamesOnlyTheFilingTabsCharacter(t *testing.T) {
	const played, lastEntered = "Cleric", "Wizard"
	worker := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var value agentapi.ReportProof
		if r.URL.Path != agentapi.ReportProofPath || json.NewDecoder(r.Body).Decode(&value) != nil ||
			value.Account != "tester" || value.Shard != "alpha" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		switch value.Proof {
		case "live":
			_ = json.NewEncoder(w).Encode(played)
		case "down":
			w.WriteHeader(http.StatusServiceUnavailable)
		default:
			w.WriteHeader(http.StatusUnauthorized)
		}
	})
	for _, tc := range []struct {
		name, proof string
		cookieOnly  bool
		named       bool
	}{
		{name: "accepted", proof: "live", named: true},
		{name: "refused", proof: "detached"},
		{name: "world unavailable", proof: "down"},
		{name: "missing"},
		{name: "cookie only", cookieOnly: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			fixture, recorder := newBugReportFixture(t, true, worker)
			cookie, token := loginSession(t, fixture)
			hint := &http.Cookie{Name: cookie.Name + "Character", Value: base64.RawURLEncoding.EncodeToString([]byte(lastEntered))}
			cookies := []*http.Cookie{hint}
			if tc.cookieOnly {
				cookies, token = append(cookies, cookie), ""
			}
			res := postBugReportCookies(t, fixture, cookies, token, "The bridge eats my character", tc.proof)
			if res.Code != http.StatusOK || len(recorder.payloads) != 1 {
				t.Fatalf("report: %d %s", res.Code, res.Body.String())
			}
			post := recorder.payloads[0]
			if strings.Contains(post, lastEntered) || strings.Contains(post, played) != tc.named {
				t.Errorf("want %s named %t and never %s: %s", played, tc.named, lastEntered, post)
			}
		})
	}
}

func TestReportAfterLoginExpiryRequiresBoundWorldAndDoesNotRenewLogin(t *testing.T) {
	var digest string
	worker := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var value agentapi.ReportProof
		if r.URL.Path != agentapi.ReportProofPath || json.NewDecoder(r.Body).Decode(&value) != nil || value.Account != "tester" || value.Shard != "alpha" || value.Digest != digest || value.Proof != "live" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		_ = json.NewEncoder(w).Encode("Cleric")
	})
	fixture, recorder := newBugReportFixture(t, true, worker)
	cookie, token := loginSession(t, fixture)
	sum := sha256.Sum256([]byte(token))
	digest = hex.EncodeToString(sum[:])
	*fixture.now = fixture.now.Add(auth.AgentSessionLifetime + time.Minute)
	for _, proof := range []string{"", "detached"} {
		res := postBugReportAuth(t, fixture, cookie, token, "Test expiry", proof)
		if res.Code != http.StatusUnauthorized {
			t.Fatalf("expired alone: %d", res.Code)
		}
	}
	if res := postBugReportAuth(t, fixture, cookie, token+"x", "forged", "live"); res.Code != http.StatusUnauthorized {
		t.Fatal("forged token accepted")
	}
	res := postBugReportAuth(t, fixture, nil, token, "Test expiry", "live")
	if res.Code != http.StatusOK || len(res.Result().Cookies()) != 0 || len(recorder.payloads) != 1 {
		t.Fatalf("bound report: %d %s", res.Code, res.Body.String())
	}
	if postBugReportAuth(t, fixture, cookie, token, "Retry without proof").Code != http.StatusUnauthorized {
		t.Fatal("report renewed login")
	}
}
