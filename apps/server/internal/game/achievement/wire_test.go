/*
===========================================================================

wire_test.go - the Achievement page snapshot's layout and states (#6176)

===========================================================================
*/
package achievement

import (
	"encoding/binary"
	"testing"

	"opensro.online/server/internal/domain"
)

// fixtureWindow carries one in-progress kill achievement with a label,
// one locked achievement and one a v1.150 world cannot advance.
const fixtureWindow = "# opensro-achievements-v2 fixture\n" +
	"A\t5\tACHIEVE_NORMAL_INVESTMENT_TRADE_01\t1\t0\t10\t20\tFinancier\n" +
	"A\t13\tACHIEVE_UNIQUE_MOB_SNAKE_SLAYER\t70\t2\t10\t20\tSnake Slayer\n" +
	"A\t91\tACHIEVE_REQ_BOSS_DUNGEON_01\t1\t3\t10\t20\tOne more!\n" +
	"C\t5\t12\t21\t10\t0\t\n" +
	"C\t13\t26\t10\t1\t14839\tBeakYung The White Viper\n" +
	"C\t91\t119\t10\t1\t42388\tShadow Tigerwoman\n"

/*
================
TestWindowSnapshotLayout

The snapshot carries every achievement in id order with its state,
window, name, conditions with progress and label, and rewards.
================
*/
func TestWindowSnapshotLayout(t *testing.T) {
	parsed, err := ParseAchievements([]byte(fixtureWindow))
	if err != nil {
		t.Fatal(err)
	}
	loaded = parsed
	level := int64(10)
	c := &domain.Character{Level: &level}
	c.AdvanceAchievement(119, 1)

	body := EncodeWindowSnapshot(c)
	if got := binary.LittleEndian.Uint16(body); got != 3 {
		t.Fatalf("count = %d, want 3", got)
	}
	r := snapshotReader{body: body[2:]}
	wantStates := map[uint32]uint8{5: StateImpossible, 13: StateLocked, 91: StateInProgress}
	for i := 0; i < 3; i++ {
		id, state, name, conditions := r.achievement(t)
		if wantStates[id] != state {
			t.Fatalf("achievement %d state = %d, want %d", id, state, wantStates[id])
		}
		if id == 91 && (name != "One more!" || len(conditions) != 1 || conditions[0].progress != 1 || conditions[0].label != "Shadow Tigerwoman") {
			t.Fatalf("achievement 91 = %q %+v", name, conditions)
		}
	}
	if len(r.body) != 0 {
		t.Fatalf("%d bytes left over", len(r.body))
	}
}

// snapshotCondition is one decoded condition row.
type snapshotCondition struct {
	progress uint32
	label    string
}

// snapshotReader walks a snapshot body the way the client decodes it.
type snapshotReader struct {
	body []byte
}

/*
================
snapshotReader.achievement
================
*/
func (r *snapshotReader) achievement(t *testing.T) (uint32, uint8, string, []snapshotCondition) {
	t.Helper()
	id := r.u32()
	r.take(1)
	state := r.take(1)[0]
	r.take(2 + 8 + 8)
	name := r.str()
	count := int(r.take(1)[0])
	conditions := make([]snapshotCondition, 0, count)
	for i := 0; i < count; i++ {
		r.take(4 + 1 + 4 + 4)
		progress := r.u32()
		conditions = append(conditions, snapshotCondition{progress: progress, label: r.str()})
	}
	rewards := int(r.take(1)[0])
	for i := 0; i < rewards; i++ {
		r.take(4)
		r.str()
	}
	return id, state, name, conditions
}

/*
================
snapshotReader helpers
================
*/
func (r *snapshotReader) take(n int) []byte {
	out := r.body[:n]
	r.body = r.body[n:]
	return out
}

func (r *snapshotReader) u32() uint32 { return binary.LittleEndian.Uint32(r.take(4)) }

func (r *snapshotReader) str() string {
	n := int(binary.LittleEndian.Uint16(r.take(2)))
	return string(r.take(n))
}
