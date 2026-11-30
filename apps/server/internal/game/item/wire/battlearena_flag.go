/*
===========================================================================

battlearena_flag.go - the Battle Arena Flag rule's frames (port-only)

Port-only, not native to v1.150: the later client's own 0x34D2 {0xFF,
sub} frames for a Capture the Flag arena, as the v1.188 reference
server writes them and the later client reads them (client 89C940
subs 0x80-0x88) (#3910 slice 5):

  - {0xFF}{0x80}{str name}: a flag was taken by the reader's own side
    (UIIT_MSG_FLAGWAR_PICKUP_FLAG_OURTEAM, the taker's name).
  - {0xFF}{0x81}: a flag was taken by the other side.
  - {0xFF}{0x82}: the reader's take or placement has begun (the
    reference server sends it to the actor; the later client runs the
    player's 5-second gauge, its dress bar, and prints nothing).
  - {0xFF}{0x83}: a carrier dropped the flag.
  - {0xFF}{0x84}{u8 side}{str name}: a flag was placed in a side's pole
    ("[%s] [%s] placed a flag in flagpole.", side 0 red, 1 blue).
  - {0xFF}{0x85}: someone else is already taking that pole's flag.
  - {0xFF}{0x86}: someone else is already placing a flag in that pole.
  - {0xFF}{0x87}: a flag cannot be taken in the safe zone.
  - {0xFF}{0x88}{u32 side A}{u32 side B}: the two sides' scores (a
    side's flying poles times 1000 plus its kills).
  - {0xFF}{0x89}: the reader already carries a flag.

===========================================================================
*/
package wire

// The Flag rule's 0xFF subs.
const (
	BattleArenaFlagTakenOurs     uint8 = 0x80
	BattleArenaFlagTakenTheirs   uint8 = 0x81
	BattleArenaFlagActionBegun   uint8 = 0x82
	BattleArenaFlagDropped       uint8 = 0x83
	battleArenaFlagPlaced        uint8 = 0x84
	BattleArenaFlagTakeBusy      uint8 = 0x85
	BattleArenaFlagPlaceBusy     uint8 = 0x86
	BattleArenaFlagSafeZone      uint8 = 0x87
	battleArenaFlagScores        uint8 = 0x88
	BattleArenaFlagAlreadyCarry  uint8 = 0x89
	battleArenaFlagBodylessBytes       = 2
)

/*
================
EncodeBattleArenaFlagEvent

A bodyless flag sub: {0xFF}{sub}.
================
*/
func EncodeBattleArenaFlagEvent(sub uint8) []byte {
	return NewWriter(battleArenaFlagBodylessBytes).U8(battleArenaAnswerTag).U8(sub).Payload()
}

/*
================
EncodeBattleArenaFlagTakenOurs

{0xFF}{0x80}{str taker}.
================
*/
func EncodeBattleArenaFlagTakenOurs(name string) []byte {
	return NewWriter(4 + len(name)).U8(battleArenaAnswerTag).U8(BattleArenaFlagTakenOurs).Str(name).Payload()
}

/*
================
EncodeBattleArenaFlagPlaced

{0xFF}{0x84}{u8 side}{str placer}.
================
*/
func EncodeBattleArenaFlagPlaced(side uint8, name string) []byte {
	return NewWriter(5 + len(name)).U8(battleArenaAnswerTag).U8(battleArenaFlagPlaced).U8(side).Str(name).Payload()
}

/*
================
EncodeBattleArenaFlagScores

{0xFF}{0x88}{u32 side A}{u32 side B}.
================
*/
func EncodeBattleArenaFlagScores(sideA, sideB uint32) []byte {
	return NewWriter(10).U8(battleArenaAnswerTag).U8(battleArenaFlagScores).U32(sideA).U32(sideB).Payload()
}
