package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// --- Invalid replies must not turn into a new list of award recipients. ---
func TestPodiumFeedContract(t *testing.T) {
	for _, tc := range []struct {
		body string
		ok   bool
	}{
		{"[]", true}, {`["A","B","C"]`, true}, {"null", false}, {`["A","B","C","D"]`, false},
		{"[] junk", false}, {"[]" + strings.Repeat(" ", feedLimit), false},
	} {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte(tc.body)) }))
		_, err := readBugPodium(t.Context(), server.URL)
		server.Close()
		if (err == nil) != tc.ok {
			t.Fatalf("feed accepted=%v expected=%v", err == nil, tc.ok)
		}
	}
}
