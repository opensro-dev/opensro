/*
===========================================================================

address_refused_test.go - a login from a listed address is refused

Config.AddressRefused (the SRO_VPN_BLOCK lists, port-only, not native)
is asked with the login's client address. A listed address gets the
native title status 11 (UIO_MSG_ERROR_CONTENT_FAIL_INSUFFICIENT_IP)
before any credential is tested; an unlisted one, or an Agent without
the hook, logs in as before.

===========================================================================
*/

package agentserver

import (
	"net/http"
	"testing"
)

/*
================
addressLogin

One login of the fixture account through an Agent whose address hook
refuses the listed addresses; returns the answer and every address the
hook was asked.
================
*/
func addressLogin(t *testing.T, install bool, listed ...string) (map[string]any, []string) {
	t.Helper()
	var seen []string
	refused := map[string]bool{}
	for _, address := range listed {
		refused[address] = true
	}
	fixture := newAgentFixture(t, http.NotFoundHandler(), http.NotFoundHandler(), func(config *Config) {
		if install {
			config.AddressRefused = func(address string) bool {
				seen = append(seen, address)
				return refused[address]
			}
		}
	})
	publishFixtureLease(t, fixture, "alpha", "worker-a", 1, 0)
	// httptest.NewRequest's client is 192.0.2.1, a direct (non-edge) peer.
	response := performJSON(t, fixture.handler, http.MethodPost, "/title/login",
		`{"id":"tester","password":"123123","serverId":"alpha","divisionId":"alpha","channelId":"normal"}`, "")
	return decodeObject(t, response), seen
}

/*
================
TestLoginFromAListedAddressIsRefused
================
*/
func TestLoginFromAListedAddressIsRefused(t *testing.T) {
	body, seen := addressLogin(t, true, "192.0.2.1")
	if body["ok"] != false || body["code"] != "ADDRESS_REFUSED" ||
		body["nativeTitleStatus"] != float64(nativeTitleStatusAddressRefused) {
		t.Fatalf("login = %v, want the native address refusal", body)
	}
	if _, issued := body["sessionToken"]; issued {
		t.Fatal("a refused login was issued a session")
	}
	if len(seen) != 1 || seen[0] != "192.0.2.1" {
		t.Fatalf("hook asked %v, want the client address once", seen)
	}
}

/*
================
TestLoginFromAnUnlistedAddressProceeds
================
*/
func TestLoginFromAnUnlistedAddressProceeds(t *testing.T) {
	body, seen := addressLogin(t, true, "198.51.100.7")
	if body["ok"] != true {
		t.Fatalf("login = %v, want success", body)
	}
	if len(seen) != 1 {
		t.Fatalf("hook asked %v, want once", seen)
	}
}

/*
================
TestLoginWithoutTheHookProceeds

The native posture: no hook, no refusal.
================
*/
func TestLoginWithoutTheHookProceeds(t *testing.T) {
	if body, _ := addressLogin(t, false, "192.0.2.1"); body["ok"] != true {
		t.Fatalf("login = %v, want success", body)
	}
}
