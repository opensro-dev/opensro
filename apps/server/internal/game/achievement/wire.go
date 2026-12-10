/*
===========================================================================

wire.go - the Achievement page's snapshot (#6176)

The later client keeps its achievement tables in its own Media.pk2
and hears progress on 0x3612 (v1.696 client handler CCEA80: a full
list, then one condition or one state at a time). The browser client holds
no later tables, so the port carries one resolved snapshot instead,
the title window's pattern (title/wire.go): the page asks when it
opens, and the server pushes the snapshot again when an achievement
completes, so an open page follows.

Both opcodes were searched in the server wire and the client dispatch
before they were taken (the next free pair after the title window's
0x7FDB/0x3FDB and 0x7FDD).

The snapshot names what the browser cannot resolve - the achievement's
name, each condition's monster or item type, each reward title's
name-line format - and leaves the line text to the client, which
prints the later client's own UIIT_STT_ACHIEVE_TYPE_xx strings.

Body, little-endian; a string is u16 length then UTF-8 bytes:

	u16 count, count x {
	  u32 id, u8 category, u8 state, u16 unlockLevel,
	  i64 startUnix, i64 endUnix, string name,
	  u8 conditions, conditions x {
	    u32 id, u8 kind, u32 detail, u32 required, u32 progress,
	    string label },
	  u8 rewards, rewards x { u32 titleId, string format } }

===========================================================================
*/
package achievement

import (
	"encoding/binary"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/title"
)

// OpAchievementWindowRequest is the port-carried C->S ask (empty body):
// the Achievement page opened and wants its snapshot.
const OpAchievementWindowRequest uint16 = 0x7FE0

// OpAchievementWindowSnapshot is the port-carried S->C snapshot, the
// answer to the ask and the push after a completion.
const OpAchievementWindowSnapshot uint16 = 0x3FE0

// The states, the later client's own (iSRO-R _Achievement.State):
// locked below the unlock level, in progress, completed, and
// impossible - here an achievement whose kind v1.150 cannot produce.
const (
	StateLocked     = 0
	StateInProgress = 1
	StateCompleted  = 2
	StateImpossible = 3
)

/*
================
StateOf

The achievement's state for the character at nowMs. A completion
stands whatever else changed; an achievement outside its window reads
in progress and the page prints its period as expired.
================
*/
func StateOf(c *domain.Character, row Achievement) uint8 {
	if c.AchievementCompleted(row.ID) {
		return StateCompleted
	}
	if !Advanceable(row.ID) {
		return StateImpossible
	}
	if characterLevel(c) < int64(row.UnlockLevel) {
		return StateLocked
	}
	return StateInProgress
}

/*
================
EncodeWindowSnapshot

The snapshot body for the character: every achievement the table
carries, in id order.
================
*/
func EncodeWindowSnapshot(c *domain.Character) []byte {
	rows := All()
	out := binary.LittleEndian.AppendUint16(nil, uint16(len(rows)))
	for _, row := range rows {
		out = appendAchievement(out, c, row)
	}
	return out
}

/*
================
appendAchievement
================
*/
func appendAchievement(out []byte, c *domain.Character, row Achievement) []byte {
	out = binary.LittleEndian.AppendUint32(out, row.ID)
	out = append(out, row.Category, StateOf(c, row))
	out = binary.LittleEndian.AppendUint16(out, uint16(row.UnlockLevel))
	out = binary.LittleEndian.AppendUint64(out, uint64(row.StartUnix))
	out = binary.LittleEndian.AppendUint64(out, uint64(row.EndUnix))
	out = appendString(out, row.Name)
	conditions := loaded.conditionsOf[row.ID]
	out = append(out, uint8(len(conditions)))
	for _, condition := range conditions {
		out = appendCondition(out, c, condition)
	}
	rewards := loaded.rewardsOf[row.ID]
	out = append(out, uint8(len(rewards)))
	for _, titleID := range rewards {
		format, _ := title.FormatFor(titleID)
		out = binary.LittleEndian.AppendUint32(out, titleID)
		out = appendString(out, format)
	}
	return out
}

/*
================
appendCondition
================
*/
func appendCondition(out []byte, c *domain.Character, condition Condition) []byte {
	out = binary.LittleEndian.AppendUint32(out, condition.ID)
	out = append(out, uint8(condition.Kind))
	out = binary.LittleEndian.AppendUint32(out, condition.Detail)
	out = binary.LittleEndian.AppendUint32(out, condition.Required)
	out = binary.LittleEndian.AppendUint32(out, c.AchievementProgressFor(condition.ID))
	return appendString(out, condition.Label)
}

/*
================
appendString

A u16-length UTF-8 string. The table's names are short; a longer one
is cut at the length the prefix holds, which only an edited table
could reach.
================
*/
func appendString(out []byte, text string) []byte {
	if len(text) > int(^uint16(0)) {
		text = text[:^uint16(0)]
	}
	out = binary.LittleEndian.AppendUint16(out, uint16(len(text)))
	return append(out, text...)
}
