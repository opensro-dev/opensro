package enterworld

import (
	"encoding/json"
	"testing"
	"time"
)

// bubbleGuideTestCharacter is a record with the bubble plane untouched:
// no mask persisted yet, and no mission record either (the two guide
// planes must stay independent).
func bubbleGuideTestCharacter() *Character {
	return &Character{
		ID:            3,
		Name:          "asd2",
		ModelCodename: "CHAR_CH_MAN_ADVENTURER",
	}
}

// TestBubbleGuideAckGolden pins the 0x7FDE lane (#5735 slice 2): the
// golden payload 88 77 66 55 44 33 22 11 is the u64le mask
// 0x1122334455667788; the mission record takes the mask + a fresh
// timestamp, the resolver reads the new mask back, the persist hook
// runs once, and the event-popup plane (the mission's EventGuide
// mask) stays untouched.
func TestBubbleGuideAckGolden(t *testing.T) {
	character := bubbleGuideTestCharacter()
	persisted := 0
	deps := &Deps{MutateCharacter: func(c *Character, label string, fn func()) {
		if c != character {
			t.Error("commit door got a different character record")
		}
		if label != "bubbleguide-mask" {
			t.Errorf("commit label = %q, want bubbleguide-mask", label)
		}
		fn()
		persisted++
	}}

	mask, err := HandleBubbleGuideAck(deps, character, []byte{0x88, 0x77, 0x66, 0x55, 0x44, 0x33, 0x22, 0x11}, eventGuideTestClock)
	if err != nil {
		t.Fatalf("golden payload refused: %v", err)
	}
	if mask != 0x1122334455667788 {
		t.Fatalf("mask = 0x%016X, want 0x1122334455667788", mask)
	}
	if character.Mission == nil || character.Mission.BubbleGuideStateMask == nil {
		t.Fatal("bubble mask not written")
	}
	if got := *character.Mission.BubbleGuideStateMask; got != 0x1122334455667788 {
		t.Fatalf("bubble mask = 0x%016X, want 0x1122334455667788", got)
	}
	if got, want := character.Mission.BubbleGuideStateMaskUpdatedAt, "2026-07-26T04:05:06.789Z"; got != want {
		t.Errorf("updatedAt = %q, want %q", got, want)
	}
	if got := ResolveBubbleGuideStateMask(character); got != 0x1122334455667788 {
		t.Errorf("ResolveBubbleGuideStateMask = 0x%016X, want 0x1122334455667788", got)
	}
	if character.Mission.EventGuideStateMask != nil {
		t.Error("bubble ack wrote the event-guide mask; the planes must stay separate")
	}
	if got := ResolveEventGuideStateMask(character); got != 0 {
		t.Errorf("bubble ack changed the event-guide mask to 0x%08X", got)
	}
	if persisted != 1 {
		t.Errorf("persist hook ran %d times, want 1", persisted)
	}

	// A second ack overwrites (the 0x707B posture: last write wins,
	// no OR-merge with the previous mask).
	if _, err := HandleBubbleGuideAck(deps, character, []byte{0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00}, eventGuideTestClock.Add(time.Second)); err != nil {
		t.Fatalf("second ack refused: %v", err)
	}
	if got := ResolveBubbleGuideStateMask(character); got != 1 {
		t.Errorf("mask after second ack = 0x%016X, want 0x1", got)
	}
	if persisted != 2 {
		t.Errorf("persist hook ran %d times after second ack, want 2", persisted)
	}
}

// TestBubbleGuideAckPreservesMissionExtras pins the {...mission}
// spread: an existing mission record's event-popup mask rides
// through the bubble write untouched.
func TestBubbleGuideAckPreservesMissionExtras(t *testing.T) {
	character := bubbleGuideTestCharacter()
	popupMask := int64(7)
	character.Mission = &MissionRuntime{
		EventGuideStateMask:          &popupMask,
		EventGuideStateMaskUpdatedAt: "2026-06-30T10:19:26.389Z",
	}
	before := character.Mission

	if _, err := HandleBubbleGuideAck(&Deps{}, character, []byte{0xFF, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00}, eventGuideTestClock); err != nil {
		t.Fatalf("ack refused: %v", err)
	}
	// Copy-then-swap: the OLD record object is untouched (snapshot
	// aliases keep their view), the new one carries the bubble mask.
	if before.BubbleGuideStateMask != nil || *before.EventGuideStateMask != 7 || before.EventGuideStateMaskUpdatedAt != "2026-06-30T10:19:26.389Z" {
		t.Error("old mission record mutated in place; want copy-then-swap")
	}
	if got := *character.Mission.BubbleGuideStateMask; got != 0xFF {
		t.Errorf("new bubble mask = 0x%X, want 0xFF", got)
	}
	if got := ResolveEventGuideStateMask(character); got != 7 {
		t.Errorf("event-guide mask = 0x%X, want 0x7 (bubble write must not touch it)", got)
	}
}

// TestBubbleGuideAckMalformed pins the refusal arm: anything that is
// not exactly 8 bytes refuses without touching state or persisting;
// a nil character refuses too.
func TestBubbleGuideAckMalformed(t *testing.T) {
	for _, payload := range [][]byte{nil, {}, {0x78}, {0x78, 0x56, 0x34, 0x12}, {0x78, 0x56, 0x34, 0x12, 0x00, 0x00, 0x00}, make([]byte, 7), make([]byte, 9), make([]byte, 16)} {
		character := bubbleGuideTestCharacter()
		persisted := 0
		deps := &Deps{MutateCharacter: func(_ *Character, _ string, fn func()) { fn(); persisted++ }}

		if _, err := HandleBubbleGuideAck(deps, character, payload, eventGuideTestClock); err == nil {
			t.Fatalf("payload of %d bytes must refuse", len(payload))
		}
		if character.Mission != nil {
			t.Errorf("payload of %d bytes changed the bubble record", len(payload))
		}
		if persisted != 0 {
			t.Errorf("payload of %d bytes persisted", len(payload))
		}
	}

	if _, err := HandleBubbleGuideAck(&Deps{}, nil, []byte{1, 0, 0, 0, 0, 0, 0, 0}, eventGuideTestClock); err == nil {
		t.Fatal("nil character must refuse")
	}
}

// TestBubbleGuideMaskSurvivesBootstrap pins the emission half: first
// entry sends mask 0, an ack persists, and the NEXT entry's bootstrap
// carries the mask under bubbleGuideStateMask — on the result and in
// the bootstrap JSON.
func TestBubbleGuideMaskSurvivesBootstrap(t *testing.T) {
	character := chinaSpearman()
	deps := testDeps(character)
	first := Build(deps, BootstrapRequest{CharacterName: character.Name})
	if first.BubbleGuideStateMask != 0 {
		t.Fatalf("first entry sent bubble mask 0x%016X, want 0", first.BubbleGuideStateMask)
	}
	if _, err := HandleBubbleGuideAck(deps, character, []byte{0x05, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00}, eventGuideTestClock); err != nil {
		t.Fatal(err)
	}
	next := Build(deps, BootstrapRequest{CharacterName: character.Name})
	if next.BubbleGuideStateMask != 0x05 {
		t.Fatalf("repeat entry sent bubble mask 0x%016X, want 0x5", next.BubbleGuideStateMask)
	}
	encoded, err := json.Marshal(next)
	if err != nil {
		t.Fatal(err)
	}
	var wire struct {
		BubbleGuideStateMask uint64 `json:"bubbleGuideStateMask"`
	}
	if err := json.Unmarshal(encoded, &wire); err != nil {
		t.Fatal(err)
	}
	if wire.BubbleGuideStateMask != 0x05 {
		t.Fatalf("bootstrap JSON bubbleGuideStateMask = 0x%016X, want 0x5", wire.BubbleGuideStateMask)
	}
}
