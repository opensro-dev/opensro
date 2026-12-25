/*
===========================================================================

storecall_test.go - what the shard's program is asked, and what is refused

===========================================================================
*/
package storecall

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const (
	testToken   = "a-token"
	testAccount = "account-1"
)

/*
================
TestCallNamesTheAccount

The account and the token come from here; the question and the answer pass
unread.
================
*/
func TestCallNamesTheAccount(t *testing.T) {
	var asked, token string
	program := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		asked, token = r.Method+" "+r.URL.Path+" "+string(body), r.Header.Get("Authorization")
		_, _ = w.Write([]byte(`{"any":[1,"thing"]}`))
	}))
	defer program.Close()
	client, err := New(program.URL+"/store", testToken)
	if err != nil {
		t.Fatal(err)
	}
	answer, err := client.Call(context.Background(), testAccount, json.RawMessage(`{"account_id":"another","x":1}`))
	if err != nil || string(answer) != `{"any":[1,"thing"]}` {
		t.Fatalf("%s %v", answer, err)
	}
	if want := `POST /store {"account_id":"account-1","request":{"account_id":"another","x":1}}`; asked != want {
		t.Fatalf("asked %s", asked)
	}
	if token != "Bearer "+testToken {
		t.Fatalf("token %q", token)
	}
}

/*
================
TestCallRefusesAnythingButOneAnswer
================
*/
func TestCallRefusesAnythingButOneAnswer(t *testing.T) {
	for name, reply := range map[string]http.HandlerFunc{
		"an error":   func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusBadGateway) },
		"a redirect": func(w http.ResponseWriter, r *http.Request) { http.Redirect(w, r, "/elsewhere", http.StatusFound) },
		"a web page": func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("<html>")) },
		"too much": func(w http.ResponseWriter, _ *http.Request) {
			_, _ = w.Write([]byte(`"` + strings.Repeat("x", maxAnswerBytes) + `"`))
		},
	} {
		program := httptest.NewServer(reply)
		client, err := New(program.URL, testToken)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := client.Call(context.Background(), testAccount, json.RawMessage(`{}`)); !errors.Is(err, ErrUnavailable) {
			t.Errorf("%s: %v", name, err)
		}
		program.Close()
	}
}

/*
================
TestAddresses
================
*/
func TestAddresses(t *testing.T) {
	for address, ok := range map[string]bool{
		"https://pay.example/store": true, "http://127.0.0.1:9000/store": true, "http://localhost:9000/store": true,
		"http://pay.example/store": false, "https://user:secret@pay.example": false, "https://pay.example/?a=1": false, "/store": false,
	} {
		if _, err := New(address, testToken); (err == nil) != ok {
			t.Errorf("%s: %v", address, err)
		}
	}
	for page, ok := range map[string]bool{
		"": true, "/store/": true, "https://pay.example/store/": true, "http://127.0.0.1:9000/": true,
		"//pay.example/store/": false, "http://pay.example/": false, "javascript:alert(1)": false,
	} {
		t.Setenv(EnvPage, page)
		if got, err := PageFromEnv(); (err == nil) != ok || ok && got != page {
			t.Errorf("page %q: %q %v", page, got, err)
		}
	}
}

/*
================
TestFromEnv
================
*/
func TestFromEnv(t *testing.T) {
	t.Setenv(EnvURL, "")
	t.Setenv(EnvTokenFile, "")
	if client, err := FromEnv(); client != nil || err != nil {
		t.Fatalf("off: %v %v", client, err)
	}
	t.Setenv(EnvURL, "https://pay.example/store")
	if _, err := FromEnv(); err == nil {
		t.Fatal("no token file was accepted")
	}
	path := filepath.Join(t.TempDir(), "token")
	if err := os.WriteFile(path, []byte(testToken+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv(EnvTokenFile, path)
	if client, err := FromEnv(); err != nil || client.token != testToken {
		t.Fatalf("%+v %v", client, err)
	}
}
