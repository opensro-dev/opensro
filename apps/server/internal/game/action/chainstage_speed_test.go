/*
===========================================================================

chainstage_speed_test.go - chain stage pacing under action-speed statuses

A caster under an action-speed status plays the chain's authored clip at
the published rate (100 / percent), so the server must pace the stages at
the percent-scaled action times. An unscaled schedule leaves every later
stage to flush at packet arrival, after the drawn swing (#5163).

===========================================================================
*/
package action

import (
	"encoding/binary"
	"testing"
	"time"

	"opensro.online/server/internal/game/abnormal"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
TestComboStageScheduleScalesWithActionSpeed

Chain A (casting+duration 0/428, 0/612, 0/993) under a level-1 slow
(percent 125) must run its stages at the scaled marks 535 and 1300 ms
(ticks 6 and 13), and the resumed basic attack one settle tick after
the last stage's scaled bracket closes (tick 27) - not at the unscaled
marks 428/1040/2093 (ticks 5, 11, 22) the schedule used before the
percent was applied.
================
*/
func TestComboStageScheduleScalesWithActionSpeed(t *testing.T) {
	rt, clock, c, target := newCombatTestRuntime(t, 100000)
	root := installSwordCombo(t, rt, c)
	record := abnormal.Record{Status: abnormal.Slow, Level: 1, Grade: 1, DurationMs: 120000, SourceGID: target.Gid}
	rt.applyPlayerAbnormalInDoor(testDivision, c, false, []abnormal.Record{record}, clock.NowMs())
	result := rt.HandleTargetInteract(testDivision, c, wire.SkillAction{ActionId: root.ID, HasTarget: true, TargetGid: target.Gid}.Encode())
	if len(result.Frames) == 0 || result.Frames[0].Opcode != wire.OpSkillCastResult {
		t.Fatalf("root refused %+v", result)
	}
	var ids []uint32
	var ticks []int
	for tick := 1; tick <= 40; tick++ {
		for _, route := range rt.TickHook()(clock.At(time.Duration(tick) * 100 * time.Millisecond).UnixMilli()) {
			for _, frame := range route.Frames {
				if frame.Opcode == wire.OpSkillCastResult && frame.Payload[0] == 1 {
					ids = append(ids, binary.LittleEndian.Uint32(frame.Payload[2:6]))
					ticks = append(ticks, tick)
				}
			}
		}
	}
	if len(ids) < 3 || ids[0] != 7 || ids[1] != 8 || ids[2] != 2 {
		t.Fatalf("continuations %v", ids)
	}
	if ticks[0] != 6 || ticks[1] != 13 || ticks[2] != 27 {
		t.Fatalf("slowed continuation ticks %v, want [6 13 27] (percent-scaled marks)", ticks)
	}
}
