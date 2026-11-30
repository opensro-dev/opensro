/*
===========================================================================

templetrigger_test.go - the trigger frames' bytes

===========================================================================
*/
package wire

import (
	"bytes"
	"testing"
)

/*
================
TestEncodeEventZoneState
================
*/
func TestEncodeEventZoneState(t *testing.T) {
	open := EncodeEventZoneState(0x01020304, EventZoneKindObject, 1)
	if !bytes.Equal(open, []byte{0x04, 0x03, 0x02, 0x01, 0x10, 0x01}) {
		t.Fatalf("open zone state = %x", open)
	}
	closed := EncodeEventZoneState(0x01020304, EventZoneKindObject, 0)
	if !bytes.Equal(closed, []byte{0x04, 0x03, 0x02, 0x01, 0x10, 0x00}) {
		t.Fatalf("closed zone state = %x", closed)
	}
}

/*
================
TestEncodeGodTriggerNotice
================
*/
func TestEncodeGodTriggerNotice(t *testing.T) {
	key := "UIIT_MGS_GOD_TRIGGER_NOTICE_COMMON_OPEN_DOOR"
	payload := EncodeGodTriggerNotice(TriggerNoticeNotifyWindow, key)
	want := append([]byte{0x1c, 0x0c, 0x01, byte(len(key)), 0}, []byte(key)...)
	if !bytes.Equal(payload, want) {
		t.Fatalf("notice = %x, want %x", payload, want)
	}
	system := EncodeGodTriggerNotice(TriggerNoticeSystemWindow, "KEY")
	if !bytes.Equal(system, []byte{0x1c, 0x0c, 0x02, 0x03, 0x00, 'K', 'E', 'Y'}) {
		t.Fatalf("system notice = %x", system)
	}
}
