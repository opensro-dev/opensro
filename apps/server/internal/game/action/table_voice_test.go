package action

import "testing"

func TestTableVoiceIsolation(t *testing.T) {
	var v tableVoice
	diners := map[uint32]patron{9: {9, 109, 2}, 10: {10, 110, 3}}
	for i := uint32(1); i <= 8; i++ {
		diners[i] = patron{i, int64(100 + i), 21 + int(i)}
	}
	b := make([]byte, voiceSamples)
	for i := 0; i < 20; i++ {
		v.enqueue(diners[1], b, 500)
	}
	b[0] = 42
	got := v.flush("river", 550, diners)
	if len(got) != 7 {
		t.Fatalf("recipients: %d", len(got))
	}
	seen := map[int64]bool{}
	for _, msg := range got {
		id := msg.OnlyCharacterID
		if id < 102 || id > 108 || seen[id] || len(msg.Frames) != 4 || msg.Frames[0].Payload[5] != 0 {
			t.Fatal("wrong recipients, alias or unbounded burst", id)
		}
		seen[id] = true
	}
	v.enqueue(diners[9], b, 600)
	got = v.flush("river", 601, diners)
	if len(got) != 1 || got[0].OnlyCharacterID != 110 {
		t.Fatal("small table leak")
	}
	v.enqueue(diners[9], b, 700)
	delete(diners, 9)
	if len(v.flush("river", 710, diners)) > 0 {
		t.Fatal("speaker stood")
	}
	v.enqueue(diners[2], b, 800)
	diners[2] = patron{2, 102, 2}
	if len(v.flush("river", 820, diners)) > 0 {
		t.Fatal("changed tables")
	}
	v.enqueue(diners[3], b, 900)
	if len(v.flush("river", 1400, diners)) > 0 {
		t.Fatal("late speech")
	}
}
