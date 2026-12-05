package enterworld

import (
	"encoding/json"
	"testing"
)

// goldenArticleMask is the golden payload's mask kept to the guide's
// 21 article bits.
const goldenArticleMask = 0x67788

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
// 0x1122334455667788, of which the character keeps the guide's 21
// article bits (0x67788); the resolver reads it back, the persist hook
// runs once, and the event-popup plane (the mission's EventGuide mask)
// stays untouched.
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

	mask, err := HandleBubbleGuideAck(deps, character, []byte{0x88, 0x77, 0x66, 0x55, 0x44, 0x33, 0x22, 0x11})
	if err != nil {
		t.Fatalf("golden payload refused: %v", err)
	}
	if mask != goldenArticleMask {
		t.Fatalf("mask = 0x%016X, want 0x%X", mask, goldenArticleMask)
	}
	if got := character.BubbleGuideStateMask; got != goldenArticleMask {
		t.Fatalf("bubble mask = 0x%016X, want 0x%X", got, goldenArticleMask)
	}
	if got := ResolveBubbleGuideStateMask(character); got != goldenArticleMask {
		t.Errorf("ResolveBubbleGuideStateMask = 0x%016X, want 0x%X", got, goldenArticleMask)
	}
	if character.Mission != nil {
		t.Error("bubble ack wrote the mission record; the planes must stay separate")
	}
	if got := ResolveEventGuideStateMask(character); got != 0 {
		t.Errorf("bubble ack changed the event-guide mask to 0x%08X", got)
	}
	if persisted != 1 {
		t.Errorf("persist hook ran %d times, want 1", persisted)
	}

	// A second ack overwrites (the 0x707B posture: last write wins,
	// no OR-merge with the previous mask).
	if _, err := HandleBubbleGuideAck(deps, character, []byte{0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00}); err != nil {
		t.Fatalf("second ack refused: %v", err)
	}
	if got := ResolveBubbleGuideStateMask(character); got != 1 {
		t.Errorf("mask after second ack = 0x%016X, want 0x1", got)
	}
	if persisted != 2 {
		t.Errorf("persist hook ran %d times after second ack, want 2", persisted)
	}
}

// TestBubbleGuideAckPreservesMissionExtras pins plane separation: an
// existing mission record (the event-popup mask) is not touched by the
// bubble write.
func TestBubbleGuideAckPreservesMissionExtras(t *testing.T) {
	character := bubbleGuideTestCharacter()
	popupMask := int64(7)
	character.Mission = &MissionRuntime{
		EventGuideStateMask:          &popupMask,
		EventGuideStateMaskUpdatedAt: "2026-06-30T10:19:26.389Z",
	}
	before := character.Mission

	if _, err := HandleBubbleGuideAck(&Deps{}, character, []byte{0xFF, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00}); err != nil {
		t.Fatalf("ack refused: %v", err)
	}
	if character.Mission != before || *before.EventGuideStateMask != 7 || before.EventGuideStateMaskUpdatedAt != "2026-06-30T10:19:26.389Z" {
		t.Error("bubble ack changed the mission record")
	}
	if got := character.BubbleGuideStateMask; got != 0xFF {
		t.Errorf("new bubble mask = 0x%X, want 0xFF", got)
	}
	if got := ResolveEventGuideStateMask(character); got != 7 {
		t.Errorf("event-guide mask = 0x%X, want 0x7 (bubble write must not touch it)", got)
	}
}

// TestBubbleGuideAckKeepsArticleBits pins the article mask: bits at or
// above the guide's 21 articles are dropped, so the stored value stays
// exact through the bootstrap's JSON number.
func TestBubbleGuideAckKeepsArticleBits(t *testing.T) {
	character := bubbleGuideTestCharacter()
	mask, err := HandleBubbleGuideAck(&Deps{}, character, []byte{0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF})
	if err != nil {
		t.Fatalf("ack refused: %v", err)
	}
	if mask != 0x1FFFFF || character.BubbleGuideStateMask != 0x1FFFFF {
		t.Fatalf("all-ones ack kept 0x%X (stored 0x%X), want 0x1FFFFF", mask, character.BubbleGuideStateMask)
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

		if _, err := HandleBubbleGuideAck(deps, character, payload); err == nil {
			t.Fatalf("payload of %d bytes must refuse", len(payload))
		}
		if character.BubbleGuideStateMask != 0 {
			t.Errorf("payload of %d bytes changed the bubble record", len(payload))
		}
		if persisted != 0 {
			t.Errorf("payload of %d bytes persisted", len(payload))
		}
	}

	if _, err := HandleBubbleGuideAck(&Deps{}, nil, []byte{1, 0, 0, 0, 0, 0, 0, 0}); err == nil {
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
	if _, err := HandleBubbleGuideAck(deps, character, []byte{0x05, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00}); err != nil {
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
