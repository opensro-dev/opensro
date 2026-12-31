package wire

import (
	"bytes"
	"encoding/binary"
	"strings"
	"testing"
)

func TestNotificationFrameNativeTextOnly(t *testing.T) {
	f := NotificationFrame("A\U0001f600")
	if f.Opcode != 0x3667 || !bytes.Equal(f.Payload, []byte{7, 3, 0, 65, 0, 0x3d, 0xd8, 0, 0xde}) {
		t.Fatalf("notification wire opcode=%04x payload=%x", f.Opcode, f.Payload)
	}
}

func TestDropPlusNotificationFrameUsesItsOwnChannel(t *testing.T) {
	// No player and no item: the text, then nameLen 0 and bodyLen 0.
	f := DropPlusNotificationFrame("A", NoticeLink{})
	want := []byte{DropPlusNoticeChannel, 1, 0, 65, 0, 0, 0, 0, 0}
	if f.Opcode != 0x3667 || !bytes.Equal(f.Payload, want) {
		t.Fatalf("drop/plus notification wire opcode=%04x payload=% X, want % X", f.Opcode, f.Payload, want)
	}
}

// TestDropPlusNotificationFrameLinksThePlayerAndItem pins the vector the
// client decodes: "A" naming Looter and three of an ETC potion, refObjID
// 0x01020304, in its inventory body ([u32 refObjID][u16 quantity]).
func TestDropPlusNotificationFrameLinksThePlayerAndItem(t *testing.T) {
	potion := ItemBody{RefObjID: 0x01020304, TypeFlags: PackTypeFlags(3, 3, 1, 1), Quantity: 3}
	f := DropPlusNotificationFrame("A", NoticeLink{Player: "Looter", Body: potion.Encode()})
	want := []byte{
		DropPlusNoticeChannel, 1, 0, 65, 0,
		6, 0, 'L', 'o', 'o', 't', 'e', 'r',
		6, 0, 0x04, 0x03, 0x02, 0x01, 3, 0,
	}
	if f.Opcode != 0x3667 || !bytes.Equal(f.Payload, want) {
		t.Fatalf("linked notice payload % X, want % X", f.Payload, want)
	}
}

func TestJobKillNotificationFrameUsesItsOwnChannel(t *testing.T) {
	f := JobKillNotificationFrame("A")
	if f.Opcode != 0x3667 || !bytes.Equal(f.Payload, []byte{JobKillNoticeChannel, 1, 0, 65, 0}) {
		t.Fatalf("job-kill notification wire opcode=%04x payload=%x", f.Opcode, f.Payload)
	}
}

func TestBreakNotificationFrameUsesItsOwnChannel(t *testing.T) {
	// An empty link keeps the plain layout byte for byte.
	f := BreakNotificationFrame("A", nil)
	if f.Opcode != 0x3667 || !bytes.Equal(f.Payload, []byte{BreakNoticeChannel, 1, 0, 65, 0}) {
		t.Fatalf("break notification wire opcode=%04x payload=%x", f.Opcode, f.Payload)
	}
}

// TestBreakNotificationFrameLinksOnlyTheItem pins the #3260 fail
// notice's vector: the text, then an empty name (this channel never
// names a player to link) and the item's body.
func TestBreakNotificationFrameLinksOnlyTheItem(t *testing.T) {
	potion := ItemBody{RefObjID: 0x01020304, TypeFlags: PackTypeFlags(3, 3, 1, 1), Quantity: 3}
	f := BreakNotificationFrame("A", potion.Encode())
	want := []byte{
		BreakNoticeChannel, 1, 0, 65, 0,
		0, 0,
		6, 0, 0x04, 0x03, 0x02, 0x01, 3, 0,
	}
	if f.Opcode != 0x3667 || !bytes.Equal(f.Payload, want) {
		t.Fatalf("linked break payload % X, want % X", f.Payload, want)
	}
}

func TestGuideNotificationFrameUsesItsOwnChannel(t *testing.T) {
	f := GuideNotificationFrame("A")
	if f.Opcode != 0x3667 || !bytes.Equal(f.Payload, []byte{GuideNoticeChannel, 1, 0, 65, 0}) {
		t.Fatalf("guide notification wire opcode=%04x payload=%x", f.Opcode, f.Payload)
	}
}

/*
================
TestGuideHintFitsWireBudget

A long guide never panics or leaves a partial surrogate pair.
================
*/
func TestGuideHintFitsWireBudget(t *testing.T) {
	for _, prefix := range []string{strings.Repeat("x", noticeTextUnits-1), strings.Repeat("x", noticeTextUnits-2) + "\U0001f600"} {
		want := notificationFrameOn(GuideNoticeChannel, prefix)
		got := GuideNotificationFrame(prefix + "\U0001f600more")
		if !bytes.Equal(got.Payload, want.Payload) {
			t.Fatal("guide lost a character or split a surrogate")
		}
	}
}

func TestMissionNotificationFrameUsesItsOwnChannel(t *testing.T) {
	f := MissionNotificationFrame("A")
	if f.Opcode != 0x3667 || !bytes.Equal(f.Payload, []byte{MissionNoticeChannel, 1, 0, 65, 0}) {
		t.Fatalf("mission notification wire opcode=%04x payload=%x", f.Opcode, f.Payload)
	}
}

func TestRenameNotificationFrameUsesItsOwnChannel(t *testing.T) {
	f := RenameNotificationFrame("A")
	if f.Opcode != 0x3667 || !bytes.Equal(f.Payload, []byte{RenameNoticeChannel, 1, 0, 65, 0}) {
		t.Fatalf("rename notification wire opcode=%04x payload=%x", f.Opcode, f.Payload)
	}
}

/*
================
TestStatusNotificationFrameClampsItsText

A status line rides its own channel in the plain channel-7 layout, and
text past the client's budget is cut (never inside a surrogate pair)
rather than refused: Activity Honor's lines carry live numbers.
================
*/
func TestStatusNotificationFrameClampsItsText(t *testing.T) {
	f := StatusNotificationFrame("A")
	if f.Opcode != 0x3667 || !bytes.Equal(f.Payload, []byte{StatusNoticeChannel, 1, 0, 65, 0}) {
		t.Fatalf("status frame = %#x % x", f.Opcode, f.Payload)
	}
	// 99 units, then a pair that would end on unit 101: the pair goes whole.
	long := StatusNotificationFrame(strings.Repeat("a", noticeTextUnits-1) + "😀" + "tail")
	units := int(binary.LittleEndian.Uint16(long.Payload[1:3]))
	if units != noticeTextUnits-1 || len(long.Payload) != 3+2*units {
		t.Fatalf("clamped to %d units (%d bytes), want %d", units, len(long.Payload), noticeTextUnits-1)
	}
}
