/*
===========================================================================

view_buff_test.go - an event's buff in the state sync, and its notices

A kind's buff rides the sync only while its instance runs, bounded as
the client reads it; a kind without one sends no field (an older client
reads the same body). A kind that does not own its lifecycle lines keeps
the engine's.

===========================================================================
*/
package servermission

import (
	"encoding/json"
	"strings"
	"testing"
)

/*
================
TestBuffViewOfBounds

A buff with an empty or oversized key or icon is dropped whole; the
title and text are cut on a rune boundary; a negative level or instant
reads zero.
================
*/
func TestBuffViewOfBounds(t *testing.T) {
	ok := EventBuff{Key: "k", Icon: "v1696/icon/etc/x.ddj", Title: "T", Text: "x", Level: 3, UntilMs: 9}
	if got := buffViewOf(&ok); got == nil || *got != (BuffView{Key: "k", Icon: ok.Icon, Title: "T", Text: "x", Level: 3, UntilMs: 9}) {
		t.Fatalf("buff = %+v", got)
	}
	for _, bad := range []EventBuff{
		{Icon: "a.ddj"}, {Key: "k"}, {Key: strings.Repeat("k", viewBuffKeyBytesMax+1), Icon: "a.ddj"},
		{Key: "k", Icon: strings.Repeat("a", viewBuffIconBytesMax+1)},
	} {
		if got := buffViewOf(&bad); got != nil {
			t.Fatalf("%+v sent as %+v", bad, got)
		}
	}
	if buffViewOf(nil) != nil {
		t.Fatal("no buff sent one")
	}
	long := EventBuff{Key: "k", Icon: "a.ddj", Title: strings.Repeat("é", viewNameBytesMax), Text: strings.Repeat("é", viewBuffTextBytesMax),
		Level: -1, UntilMs: -1}
	got := buffViewOf(&long)
	if len(got.Title) > viewNameBytesMax || len(got.Text) > viewBuffTextBytesMax || !strings.HasPrefix(long.Title, got.Title) ||
		got.Level != 0 || got.UntilMs != 0 {
		t.Fatalf("long buff = %+v", got)
	}
}

/*
================
TestEventWithoutBuffSendsNoField

A running event whose kind shows no buff (test-timer) sends no "buff"
key, so the sync is the bytes an older client already reads.
================
*/
func TestEventWithoutBuffSendsNoField(t *testing.T) {
	handlers := TestKinds()
	state := json.RawMessage(`{"endsAtMs": 5000}`)
	view := EventView{}
	if progress := handlers.Events["test-timer"].(EventDisplayer).Display(EventDef{}, state); progress.Buff != nil {
		t.Fatalf("test-timer shows a buff: %+v", progress.Buff)
	}
	body, err := json.Marshal(view)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(body), `"buff"`) {
		t.Fatalf("an event without a buff sent %s", body)
	}
	if ownsLifecycleNotices(handlers.Events["test-timer"]) {
		t.Fatal("a kind without the hook lost the engine's lifecycle lines")
	}
}
