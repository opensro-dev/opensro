/*
===========================================================================

storecall_test.go - the store page's questions: whose account, one at a time

===========================================================================
*/
package action

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"opensro.online/server/internal/game/item/wire"
)

const storeCallAccount = "account-1"

/*
================
fakeStore

Notes each question with its account; an answer waits for release.
================
*/
type fakeStore struct {
	asked   chan string
	release chan error
}

/*
================
fakeStore.Call
================
*/
func (f *fakeStore) Call(_ context.Context, account string, question json.RawMessage) (json.RawMessage, error) {
	f.asked <- account + " " + string(question)
	return json.RawMessage(`{"any":"thing"}`), <-f.release
}

/*
================
TestStoreCall
================
*/
func TestStoreCall(t *testing.T) {
	rt, c, _, _ := mallFixture()
	c.AccountID = storeCallAccount
	pushed := make(chan string, 1)
	rt.PushCharacterFrames = func(_, name string, frames []wire.Frame) { pushed <- name + " " + string(frames[0].Payload) }
	answerTo := func(payload string) string {
		result := rt.HandleStoreCall(testDivision, c, []byte(payload))
		if len(result.Frames) != 1 || result.Frames[0].Opcode != opStoreCall {
			return ""
		}
		return string(result.Frames[0].Payload)
	}
	if got := answerTo(`{"id":3,"body":{}}`); got != `{"version":1,"id":3,"error":"unavailable"}` {
		t.Fatalf("with no program: %s", got)
	}
	program := &fakeStore{asked: make(chan string, 1), release: make(chan error)}
	rt.StoreCaller = program
	long := `{"id":1,"body":"` + strings.Repeat("x", maxStoreCallBytes) + `"}`
	for _, payload := range []string{``, `{}`, `{"id":1}`, `{"id":1,"body":{},"account":"victim"}`, `{"id":-1,"body":{}}`, long} {
		if result := rt.HandleStoreCall(testDivision, c, []byte(payload)); len(result.Frames) != 1 || result.Frames[0].Opcode == opStoreCall {
			t.Errorf("%.40q was taken", payload)
		}
	}
	for _, step := range []struct {
		answer string
		err    error
	}{
		{`{"version":1,"id":7,"body":{"any":"thing"}}`, nil},
		{`{"version":1,"id":7,"error":"unavailable"}`, errors.New("down")},
	} {
		if result := rt.HandleStoreCall(testDivision, c, []byte(`{"id":7,"body":{"op":"x"}}`)); len(result.Frames) != 0 {
			t.Fatalf("answered before its question: %+v", result)
		}
		if asked := <-program.asked; asked != storeCallAccount+` {"op":"x"}` {
			t.Errorf("asked %q", asked)
		}
		if got := answerTo(`{"id":8,"body":{}}`); got != `{"version":1,"id":8,"error":"busy"}` {
			t.Errorf("a second question beside the first: %s", got)
		}
		program.release <- step.err
		if answer := <-pushed; answer != c.Name+" "+step.answer {
			t.Errorf("answer %s", answer)
		}
		waitStoreFree(t, rt)
	}
}

/*
================
waitStoreFree

The answer is pushed just before the account's place is given back.
================
*/
func waitStoreFree(t *testing.T, rt *Runtime) {
	t.Helper()
	for held := true; held || rt.storeCallCount.Load() != 0; {
		if t.Context().Err() != nil {
			t.Fatal("the place was never given back")
		}
		_, held = rt.storeCalls.Load(storeCallAccount)
	}
}
