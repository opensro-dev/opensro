package action

import (
	"testing"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
TestHandleUniqueHistoryRequest

Off (nil sink) is silent. On, the sink's frames go out; a nil return
from the sink is a silent refusal; a nil character is ignored.
================
*/
func TestHandleUniqueHistoryRequest(t *testing.T) {
	rt := &Runtime{}
	if got := rt.HandleUniqueHistoryRequest("", &enterworld.Character{ID: 1}, nil); len(got.Frames) != 0 || got.DiagnosticRefusal != "" {
		t.Fatalf("flag off answered %+v", got)
	}

	var sawDiv string
	var sawID int64
	rt.UniqueHistoryRequest = func(division string, c *enterworld.Character) []wire.Frame {
		sawDiv, sawID = division, c.ID
		return []wire.Frame{{Opcode: wire.OpUniqueHistorySnapshot, Payload: []byte{1, 2, 3}}}
	}
	got := rt.HandleUniqueHistoryRequest("div", &enterworld.Character{ID: 7}, nil)
	if sawDiv != "div" || sawID != 7 {
		t.Fatalf("sink saw div=%q id=%d", sawDiv, sawID)
	}
	if len(got.Frames) != 1 || got.Frames[0].Opcode != wire.OpUniqueHistorySnapshot {
		t.Fatalf("success frames %+v", got.Frames)
	}

	rt.UniqueHistoryRequest = func(string, *enterworld.Character) []wire.Frame { return nil }
	if got := rt.HandleUniqueHistoryRequest("", &enterworld.Character{ID: 1}, nil); len(got.Frames) != 0 || got.DiagnosticRefusal == "" {
		t.Fatalf("refused sink %+v", got)
	}
	if got := rt.HandleUniqueHistoryRequest("", nil, nil); len(got.Frames) != 0 {
		t.Fatalf("nil character answered %+v", got)
	}
}
