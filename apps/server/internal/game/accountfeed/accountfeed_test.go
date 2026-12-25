/*
===========================================================================

accountfeed_test.go - what is asked, and what counts as an answer

===========================================================================
*/
package accountfeed

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

const (
	testSetting = "SRO_TEST_URL"
	testToken   = "test-token"
)

/*
================
TestPoll

A program that refuses, redirects or never stops talking gave no answer.
================
*/
func TestPoll(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Header.Get("Authorization") != "Bearer "+testToken:
			w.WriteHeader(http.StatusUnauthorized)
		case r.URL.Path == "/moved":
			http.Redirect(w, r, "/good", http.StatusFound)
		case r.URL.Path == "/endless":
			_, _ = w.Write(make([]byte, maxAnswerBytes+1))
		default:
			_, _ = w.Write([]byte("[]"))
		}
	}))
	t.Cleanup(server.Close)
	for _, row := range []struct {
		path, token string
		answers     bool
	}{{"/good", testToken, true}, {"/good", "other", false}, {"/moved", testToken, false}, {"/endless", testToken, false}} {
		feed, err := New(testSetting, server.URL+row.path, row.token)
		if err != nil {
			t.Fatal(err)
		}
		read := ""
		err = feed.Poll(context.Background(), func(answer []byte) error {
			read = string(answer)
			return nil
		})
		if (err == nil) != row.answers || (read == "[]") != row.answers {
			t.Fatalf("%s with %s: %v, read %d bytes", row.path, row.token, err, len(read))
		}
	}
}

/*
================
TestAddress
================
*/
func TestAddress(t *testing.T) {
	for _, address := range []string{"http://example.com/x", "https://user:pw@example.com", "ftp://localhost", "x"} {
		if _, err := New(testSetting, address, testToken); err == nil || !strings.Contains(err.Error(), testSetting) {
			t.Errorf("%s: %v", address, err)
		}
	}
	if _, err := New(testSetting, "http://127.0.0.1:1/x", "two words"); err == nil {
		t.Error("accepted a token with a space")
	}
}
