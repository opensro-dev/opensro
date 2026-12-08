package agentserver

import (
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	agentapi "opensro.online/server/internal/agent/api"
	"opensro.online/server/internal/releaseprotocol"
)

func TestBrowserCharacterRequiresMatchingCookieAndSuccessfulAdmission(t *testing.T) {
	accepted := true
	worker := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !accepted {
			writeJSON(w, http.StatusForbidden, map[string]any{"ok": false})
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"ok": true, "token": "one-use-ticket"})
	})
	f := newAgentFixture(t, worker, worker)
	publishFixtureLease(t, f, "alpha", "worker-alpha", 1, 0)
	login := performJSON(t, f.handler, http.MethodPost, "/title/login", `{"id":"tester","password":"123123","serverId":"alpha"}`, "")
	cookie := login.Result().Cookies()[0]
	*f.now = f.now.Add(time.Hour)
	publishFixtureLease(t, f, "alpha", "worker-alpha", 2, 0)
	var hint *http.Cookie
	for _, row := range []struct{ cookie, accepted, remember bool }{{false, true, false}, {true, false, false}, {true, true, true}} {
		accepted = row.accepted
		r := httptest.NewRequest(http.MethodPost, "/auth/enterworld-token", strings.NewReader(`{"characterName":"Test2","divisionId":"alpha"}`))
		declareBrowser(r)
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Authorization", "Bearer "+cookie.Value)
		if row.cookie {
			r.AddCookie(cookie)
		}
		w := httptest.NewRecorder()
		f.handler.ServeHTTP(w, r)
		cookies := w.Result().Cookies()
		if !row.remember {
			if len(cookies) != 0 {
				t.Fatal("unauthenticated or rejected selection remembered")
			}
			continue
		}
		if len(cookies) != 1 {
			t.Fatalf("missing selection cookie, status %d", w.Code)
		}
		hint = cookies[0]
		if hint.Name != cookie.Name+"Character" || !hint.HttpOnly || !hint.Secure || hint.SameSite != http.SameSiteStrictMode || hint.MaxAge != 11*3600 {
			t.Fatal("selection must retain secure attributes and original expiry")
		}
	}
	r := httptest.NewRequest(http.MethodPost, "/title/session", strings.NewReader(`{}`))
	declareBrowser(r)
	r.Header.Set("Content-Type", "application/json")
	r.AddCookie(cookie)
	r.AddCookie(hint)
	w := httptest.NewRecorder()
	f.handler.ServeHTTP(w, r)
	var restored struct {
		ResumeCharacter  string `json:"resumeCharacter"`
		NativeServerName string `json:"nativeServerName"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &restored); err != nil || restored.ResumeCharacter != "Test2" || restored.NativeServerName != "Alpha" {
		t.Fatal("character hint not restored")
	}
	decoded, err := base64.RawURLEncoding.DecodeString(hint.Value)
	if err != nil || string(decoded) != "Test2" {
		t.Fatal("hint encoding changed")
	}
}

func TestBrowserSessionRefreshExpiryAndLogout(t *testing.T) {
	f := newAgentFixture(t, http.NotFoundHandler(), http.NotFoundHandler())
	publishFixtureLease(t, f, "alpha", "worker-alpha", 1, 0)
	login := performJSON(t, f.handler, http.MethodPost, "/title/login", `{"id":"tester","password":"123123","serverId":"alpha"}`, "")
	cookies := login.Result().Cookies()
	if len(cookies) != 2 || cookies[1].MaxAge != -1 {
		t.Fatalf("missing cookie: status %d", login.Code)
	}
	cookie := cookies[0]
	if !cookie.HttpOnly || !cookie.Secure || cookie.SameSite != http.SameSiteStrictMode || cookie.Path != "/" || cookie.Domain != "" || cookie.MaxAge != 43200 || cookie.Name != browserSessionCookie {
		t.Fatal("unsafe session cookie attributes")
	}
	call := func(path string, c *http.Cookie, origin string, contentType string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(http.MethodPost, path, strings.NewReader(`{}`))
		declareBrowser(r)
		r.Header.Set("Content-Type", contentType)
		r.Header.Set("Origin", origin)
		if c != nil {
			r.AddCookie(c)
		}
		w := httptest.NewRecorder()
		f.handler.ServeHTTP(w, r)
		return w
	}
	restored := call("/title/session", cookie, "", "application/json")
	var body map[string]any
	if err := json.Unmarshal(restored.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if restored.Code != 200 || body["ok"] != true || body["divisionId"] != "alpha" || body["sessionToken"] != cookie.Value || restored.Header().Get("Cache-Control") != "no-store" {
		t.Fatal("restoration did not preserve authenticated route")
	}
	if len(restored.Result().Cookies()) != 0 {
		t.Fatal("reload must not extend expiry")
	}
	// No cookie is a visitor with nothing to restore: 200, ok false, and
	// no session in the answer.
	anonymous := call("/title/session", nil, "", "application/json")
	var anonymousBody map[string]any
	if err := json.Unmarshal(anonymous.Body.Bytes(), &anonymousBody); err != nil {
		t.Fatal(err)
	}
	if anonymous.Code != 200 || anonymousBody["ok"] != false || anonymousBody["sessionToken"] != nil {
		t.Fatalf("anonymous restore = %d %v, want 200 ok false", anonymous.Code, anonymousBody)
	}
	forged := *cookie
	forged.Value += "x"
	if call("/title/session", &forged, "", "application/json").Code != 401 {
		t.Fatal("forged cookie accepted")
	}
	if call("/title/session", cookie, "https://attacker.invalid", "application/json").Code != 403 {
		t.Fatal("foreign origin accepted")
	}
	if call("/title/logout", cookie, "", "text/plain").Code != 415 {
		t.Fatal("simple CSRF accepted")
	}
	dock := call("/title/character-select", cookie, "", "application/json")
	dockCookies := dock.Result().Cookies()
	if dock.Code != 200 || len(dockCookies) != 1 || dockCookies[0].Name != cookie.Name+"Character" || dockCookies[0].MaxAge != -1 {
		t.Fatal("restart must clear only the remembered character")
	}
	if call("/title/session", cookie, "", "application/json").Code != 200 {
		t.Fatal("restart invalidated account authentication")
	}
	logout := call("/title/logout", cookie, "", "application/json")
	cleared := logout.Result().Cookies()
	if logout.Code != 200 || len(cleared) != 2 || cleared[0].MaxAge != -1 || cleared[0].Value != "" || cleared[1].MaxAge != -1 {
		t.Fatal("logout did not clear cookie")
	}
	*f.now = f.now.Add(12*time.Hour + time.Second)
	if call("/title/session", cookie, "", "application/json").Code != 401 {
		t.Fatal("expired cookie accepted")
	}
}

func TestBrowserCookieSecureExceptExplicitLocalHTTP(t *testing.T) {
	for _, row := range []struct {
		url, forwarded, name string
		secure               bool
	}{
		{"http://127.0.0.1:8787/title/login", "", loopbackSessionCookie, false},
		{"http://localhost:8787/title/login", "", loopbackSessionCookie, false},
		{"http://[::1]:8787/title/login", "", loopbackSessionCookie, false},
		{"http://game.example/title/login", "", browserSessionCookie, true},
		{"https://127.0.0.1/title/login", "", browserSessionCookie, true},
		{"http://127.0.0.1/title/login", "https", browserSessionCookie, true},
	} {
		r := httptest.NewRequest("POST", row.url, nil)
		r.Header.Set("X-Forwarded-Proto", row.forwarded)
		name, secure := browserCookieName(r)
		if name != row.name || secure != row.secure {
			t.Fatalf("cookie policy for %s", row.url)
		}
	}
}

func TestBrowserSessionCredentialsRequireExactAllowedOrigin(t *testing.T) {
	server := &Server{allowedOrigins: map[string]bool{"https://game.example": true}}
	handler := server.cors(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusOK) }))
	for _, origin := range []string{"https://game.example", "https://game.example.attacker.invalid", "null"} {
		r := httptest.NewRequest(http.MethodOptions, "/title/session", nil)
		r.Header.Set("Origin", origin)
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, r)
		if origin == "https://game.example" {
			if w.Code != 204 || w.Header().Get("Access-Control-Allow-Origin") != origin || w.Header().Get("Access-Control-Allow-Credentials") != "true" {
				t.Fatal("missing exact credentialed CORS")
			}
		} else if w.Code != 403 || w.Header().Get("Access-Control-Allow-Credentials") != "" {
			t.Fatal("foreign credentialed CORS accepted")
		}
	}
}

/*
================
TestOutdatedTabLeavingStillForgetsTheBrowser

ops #329: a tab from an older release presses Restart (or Logout); the
Agent refuses it with 426 and the tab reloads. The remembered character
must already be gone, or that reload re-enters the world instead of
showing the roster. A text/plain post is still refused without touching
any cookie.
================
*/
func TestOutdatedTabLeavingStillForgetsTheBrowser(t *testing.T) {
	f := newAgentFixture(t, http.NotFoundHandler(), http.NotFoundHandler())
	publishFixtureLease(t, f, "alpha", "worker-alpha", 1, 0)
	login := performJSON(t, f.handler, http.MethodPost, "/title/login", `{"id":"tester","password":"123123","serverId":"alpha"}`, "")
	cookie := login.Result().Cookies()[0]
	outdated := func(path, contentType string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(http.MethodPost, path, strings.NewReader(`{}`))
		r.Header.Set(releaseprotocol.Header, strconv.Itoa(releaseprotocol.Oldest-1))
		r.Header.Set("Content-Type", contentType)
		r.AddCookie(cookie)
		w := httptest.NewRecorder()
		f.handler.ServeHTTP(w, r)
		return w
	}
	if forged := outdated("/title/character-select", "text/plain"); forged.Code != http.StatusUpgradeRequired || len(forged.Result().Cookies()) != 0 {
		t.Fatalf("simple post: status %d, %d cookies; want 426 and none", forged.Code, len(forged.Result().Cookies()))
	}
	dock := outdated("/title/character-select", "application/json")
	dockCookies := dock.Result().Cookies()
	if dock.Code != http.StatusUpgradeRequired || len(dockCookies) != 1 || dockCookies[0].Name != cookie.Name+"Character" || dockCookies[0].MaxAge != -1 {
		t.Fatalf("restart: status %d, cookies %v; want 426 clearing only the character", dock.Code, dockCookies)
	}
	logout := outdated("/title/logout", "application/json")
	cleared := logout.Result().Cookies()
	if logout.Code != http.StatusUpgradeRequired || len(cleared) != 2 || cleared[0].Value != "" || cleared[0].MaxAge != -1 || cleared[1].MaxAge != -1 {
		t.Fatalf("logout: status %d, cookies %v; want 426 clearing both", logout.Code, cleared)
	}
	r := httptest.NewRequest(http.MethodPost, "/title/session", strings.NewReader(`{}`))
	declareBrowser(r)
	r.Header.Set("Content-Type", "application/json")
	r.AddCookie(cookie)
	w := httptest.NewRecorder()
	f.handler.ServeHTTP(w, r)
	if w.Code != http.StatusUnauthorized {
		t.Fatalf("session after a refused logout answered %d; want 401 (revoked)", w.Code)
	}
}

/*
================
TestRefusedOriginNamesItselfAndTheSetting

A refused browser origin is told which origin was refused and which
setting admits it: a bench bundle on a port the local runner had not
admitted used to fail at world entry with nothing naming the cause.
================
*/
func TestRefusedOriginNamesItselfAndTheSetting(t *testing.T) {
	server := &Server{allowedOrigins: map[string]bool{"http://127.0.0.1:5174": true}}
	handler := server.cors(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusOK) }))
	r := httptest.NewRequest(http.MethodPost, "/title/login", nil)
	r.Header.Set("Origin", "http://127.0.0.1:4182")
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, r)
	body := w.Body.String()
	if w.Code != http.StatusForbidden || !strings.Contains(body, "http://127.0.0.1:4182") || !strings.Contains(body, agentapi.EnvAllowedOrigins) {
		t.Fatalf("refusal %d %q names neither the origin nor the setting", w.Code, body)
	}
}
