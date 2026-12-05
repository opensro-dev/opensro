/*
===========================================================================

templetrigger.go - the Forgotten World trigger notices and zone switches

Two frames the in-world trigger engine sends (forgotten-world-triggers-
v1188.md claims 5 and 6), plus the layer-close alert:

	0x351E  {u32 gid, u8 kind, u8 flag}  a gate zone opened (flag 1) or
	                                       closed (flag 0); kind 0x10 is
	                                       the OBJECT event zone.
	0x300C  {u16 0x0C1C, u8 window, string key}  a UIIT notice; window 1
	                                       is the notify window and 2 the
	                                       system window. The string is the
	                                       port's usual length-prefixed
	                                       ASCII, as the native writer emits.
	0x300C  {u16 0x0C1A, u8 minutes}  the layer-close alert: the minutes
	                                       left before an instanced layer
	                                       ends, broadcast to its residents
	                                       at each disappearance row (#5284).

===========================================================================
*/
package wire

// OpEventZoneState is the gate-zone switch frame (claim 5).
const OpEventZoneState uint16 = 0x351E

// EventZoneKindObject is the kind byte an OBJECT event zone carries.
const EventZoneKindObject uint8 = 0x10

// OpEventNotice is the trigger notice envelope (claim 6).
const OpEventNotice uint16 = 0x300C

// GodTriggerNoticeSubcode is the trigger notice's u16 sub-code.
const GodTriggerNoticeSubcode uint16 = 0x0C1C

// InstanceCloseNoticeSubcode is the layer-close alert's u16 sub-code
// (#5284).
const InstanceCloseNoticeSubcode uint16 = 0x0C1A

// The trigger notice windows (claim 6).
const (
	TriggerNoticeNotifyWindow uint8 = 1
	TriggerNoticeSystemWindow uint8 = 2
)

/*
================
EncodeEventZoneState
================
*/
func EncodeEventZoneState(gid uint32, kind, flag uint8) []byte {
	return NewWriter(6).U32(gid).U8(kind).U8(flag).Payload()
}

/*
================
EncodeGodTriggerNotice
================
*/
func EncodeGodTriggerNotice(window uint8, key string) []byte {
	return NewWriter(3 + 2 + len(key)).U16(GodTriggerNoticeSubcode).U8(window).Str(key).Payload()
}

/*
================
EncodeInstanceCloseNotice

The layer-close alert: the minutes left before the layer ends (#5284).
================
*/
func EncodeInstanceCloseNotice(minutes uint8) []byte {
	return NewWriter(3).U16(InstanceCloseNoticeSubcode).U8(minutes).Payload()
}
