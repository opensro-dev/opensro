package siege

import (
	"bytes"
	"encoding/binary"
	"testing"
	"time"

	"opensro.online/server/internal/game/world/fortress"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
laneFixture
================
*/
func laneFixture(t *testing.T) (*Lane, *fortress.Authority, *time.Location) {
	t.Helper()
	loc := time.FixedZone("shard", 8*3600)
	authority := fortress.New([]fortress.Catalog{{ID: 1, CodeName: "FORTRESS_JANGAN", MaxEntrance: 300}})
	lane, err := NewLane(LaneConfig{Division: "d", Fortresses: authority, Location: loc,
		Holder: func(id int64) FortressHolder { return FortressHolder{Name: "Owners", GuildID: uint32(id)} }})
	if err != nil {
		t.Fatal(err)
	}
	return lane, authority, loc
}

/*
================
subtypes
================
*/
func subtypes(out []simulation.DivisionFrames) []uint8 {
	var got []uint8
	for _, batch := range out {
		for _, frame := range batch.Frames {
			if frame.Opcode == OpFortressWarState {
				got = append(got, frame.Payload[0])
			}
		}
	}
	return got
}

/*
================
TestLaneRunsAWarWednesday

From Wednesday morning (the tax period running; applications closed the
day before, as the client's window prints) through the war: the 30-minute warning, the begin, the four end warnings and the
end, each once, with the war period following the schedule.
================
*/
func TestLaneRunsAWarWednesday(t *testing.T) {
	lane, authority, loc := laneFixture(t)
	at := func(hour, minute, second int) int64 {
		return time.Date(2026, 10, 7, hour, minute, second, 0, loc).UnixMilli()
	}
	if got := subtypes(lane.Tick(at(9, 0, 0))); !bytes.Equal(got, []byte{0x31}) {
		t.Fatalf("boot inside the tax period sent %x", got)
	}
	var warChanges []bool
	lane.config.WarChanged = func(_ int64, active bool) []simulation.DivisionFrames {
		warChanges = append(warChanges, active)
		return nil
	}
	var sent []uint8
	for second := at(19, 0, 0); second <= at(22, 1, 0); second += 1000 {
		sent = append(sent, subtypes(lane.Tick(second))...)
		if second == at(20, 30, 0) && !authority.WarActive("d") {
			t.Fatal("war period not set during the war")
		}
	}
	if want := []byte{1, 2, 3, 4, 5, 9, 6}; !bytes.Equal(sent, want) {
		t.Fatalf("war evening sent %x, want %x", sent, want)
	}
	if authority.WarActive("d") || len(warChanges) != 2 || !warChanges[0] || warChanges[1] {
		t.Fatalf("war period after the war: active=%v changes=%v", authority.WarActive("d"), warChanges)
	}
	if got := subtypes(lane.Tick(at(23, 59, 59))); !bytes.Equal(got, []byte{0x32}) {
		t.Fatalf("day end sent %x", got)
	}
}

/*
================
TestLaneWithEveryFortressOffSendsNothing

#5322: with every fortress switched off there is no fortress war. The
same Wednesday that sends the war's notices and edges above sends
nothing, and no period opens.
================
*/
func TestLaneWithEveryFortressOffSendsNothing(t *testing.T) {
	loc := time.FixedZone("shard", 8*3600)
	authority := fortress.New([]fortress.Catalog{{ID: 1, CodeName: "FORTRESS_JANGAN", Off: true}})
	lane, err := NewLane(LaneConfig{Division: "d", Fortresses: authority, Location: loc,
		Holder: func(id int64) FortressHolder { return FortressHolder{Name: "Owners", GuildID: uint32(id)} }})
	if err != nil {
		t.Fatal(err)
	}
	start := time.Date(2026, 10, 7, 9, 0, 0, 0, loc).UnixMilli()
	end := time.Date(2026, 10, 7, 23, 59, 59, 0, loc).UnixMilli()
	for second := start; second <= end; second += 1000 {
		if out := lane.Tick(second); len(out) != 0 {
			t.Fatalf("every fortress off sent %+v", out)
		}
	}
	if authority.WarActive("d") || authority.Periods("d") != 0 {
		t.Fatalf("periods opened: %v", authority.Periods("d"))
	}
}

/*
================
TestLaneBootSettlesATemporaryHolder

A shard booting outside a war with a fortress still temporarily held
(a war a crash cut short) finishes that war on its first tick: one
war-end change. A clean boot and every later tick settle nothing.
================
*/
func TestLaneBootSettlesATemporaryHolder(t *testing.T) {
	morning := func(loc *time.Location) int64 {
		return time.Date(2026, 10, 6, 9, 0, 0, 0, loc).UnixMilli()
	}
	clean, _, loc := laneFixture(t)
	var cleanSettles int
	clean.config.BootSettle = func(_ int64) []simulation.DivisionFrames {
		cleanSettles++
		return nil
	}
	clean.Tick(morning(loc))
	if cleanSettles != 0 {
		t.Fatalf("a clean boot settled: %d", cleanSettles)
	}
	boot, authority, loc := laneFixture(t)
	authority.Occupy("d", 1, 7)
	if !authority.Capture("d", 1, 9, 0) {
		t.Fatal("the capture did not stand")
	}
	var settles int
	var warChanges []bool
	boot.config.BootSettle = func(_ int64) []simulation.DivisionFrames {
		settles++
		return nil
	}
	boot.config.WarChanged = func(_ int64, active bool) []simulation.DivisionFrames {
		warChanges = append(warChanges, active)
		return nil
	}
	boot.Tick(morning(loc))
	if settles != 1 || len(warChanges) != 0 {
		t.Fatalf("the boot settle ran %d times, war changes %v; want one settle and no war edge", settles, warChanges)
	}
	boot.Tick(morning(loc) + 1000)
	if settles != 1 {
		t.Fatalf("the settle repeated: %d", settles)
	}
}

/*
================
TestLaneBootInsideTheWarSkipsTheOccurrence

A shard booting in the middle of the war window does not resume the
war the restart cut short: no war subtype (start, finish alerts or
end) is sent, the war never begins, and a fortress still temporarily
held is settled once, like a boot outside the war. The next week's
war then runs normally, notice and begin included.
================
*/
func TestLaneBootInsideTheWarSkipsTheOccurrence(t *testing.T) {
	lane, authority, loc := laneFixture(t)
	at := func(day, hour, minute, second int) int64 {
		return time.Date(2026, 10, day, hour, minute, second, 0, loc).UnixMilli()
	}
	authority.Occupy("d", 1, 7)
	if !authority.Capture("d", 1, 9, 0) {
		t.Fatal("the capture did not stand")
	}
	var settles int
	var warChanges []bool
	lane.config.BootSettle = func(_ int64) []simulation.DivisionFrames {
		settles++
		return nil
	}
	lane.config.WarChanged = func(_ int64, active bool) []simulation.DivisionFrames {
		warChanges = append(warChanges, active)
		return nil
	}
	// Wednesday 21:00, mid-war: only the tax period opens late.
	if got := subtypes(lane.Tick(at(7, 21, 0, 0))); !bytes.Equal(got, []byte{0x31}) {
		t.Fatalf("boot inside the war sent %x, want only the tax start", got)
	}
	if settles != 1 || len(warChanges) != 0 || authority.WarActive("d") {
		t.Fatalf("boot inside the war: settles=%d war changes=%v war active=%v", settles, warChanges, authority.WarActive("d"))
	}
	// The rest of the skipped window, its finish alerts and end
	// included, stays silent.
	for second := at(7, 21, 0, 1); second <= at(7, 22, 0, 30); second += 1000 {
		if got := subtypes(lane.Tick(second)); len(got) != 0 {
			t.Fatalf("the skipped war sent %x inside its window", got)
		}
	}
	if len(warChanges) != 0 || authority.WarActive("d") {
		t.Fatalf("the skipped war changed state: changes=%v active=%v", warChanges, authority.WarActive("d"))
	}
	// Next Wednesday the notice and the war run normally.
	if got := subtypes(lane.Tick(at(14, 19, 30, 0))); !bytes.Equal(got, []byte{1}) {
		t.Fatalf("the next notice sent %x", got)
	}
	if got := subtypes(lane.Tick(at(14, 20, 0, 0))); !bytes.Equal(got, []byte{2}) {
		t.Fatalf("the next war sent %x", got)
	}
	if len(warChanges) != 1 || !warChanges[0] || !authority.WarActive("d") {
		t.Fatalf("the next war: changes=%v active=%v", warChanges, authority.WarActive("d"))
	}
	if settles != 1 {
		t.Fatalf("the boot settle repeated: %d", settles)
	}
}

/*
================
TestLaneBootInsideTheNoticeSkipsOnlyTheNotice

Booting inside the 30-minute notice sends no warning, but the war
itself has not started yet at boot, so it still begins on time;
booting inside the request period still opens it late.
================
*/
func TestLaneBootInsideTheNoticeSkipsOnlyTheNotice(t *testing.T) {
	lane, _, loc := laneFixture(t)
	at := func(day, hour, minute, second int) int64 {
		return time.Date(2026, 10, day, hour, minute, second, 0, loc).UnixMilli()
	}
	var warChanges []bool
	lane.config.WarChanged = func(_ int64, active bool) []simulation.DivisionFrames {
		warChanges = append(warChanges, active)
		return nil
	}
	// Wednesday 19:30, inside the notice: only the tax period opens.
	if got := subtypes(lane.Tick(at(7, 19, 30, 30))); !bytes.Equal(got, []byte{0x31}) {
		t.Fatalf("boot inside the notice sent %x, want only the tax start", got)
	}
	if got := subtypes(lane.Tick(at(7, 20, 0, 0))); !bytes.Equal(got, []byte{2}) {
		t.Fatalf("the war after a notice boot sent %x", got)
	}
	if len(warChanges) != 1 || !warChanges[0] {
		t.Fatalf("war changes %v, want the one begin", warChanges)
	}

	request, _, _ := laneFixture(t)
	// Sunday 09:00 is inside the request period (Sunday to Tuesday).
	if got := subtypes(request.Tick(at(4, 9, 0, 0))); !bytes.Equal(got, []byte{0x33}) {
		t.Fatalf("boot inside the request period sent %x", got)
	}
}

/*
================
TestFortressListMatchesTheClientReadOrder

Client 76C870 case 0: u8 count; per fortress u32 id, sized name, four u32, u8
[+u32], u8 [+u32]; u8 period flags; u32 guild fortress.
================
*/
func TestFortressListMatchesTheClientReadOrder(t *testing.T) {
	lane, authority, _ := laneFixture(t)
	authority.SetPeriod("d", fortress.PeriodRequest, true)
	u32 := func(v uint32) []byte { return binary.LittleEndian.AppendUint32(nil, v) }
	want := append([]byte{0, 1}, u32(1)...)
	want = append(want, 0, 0)
	for range 4 {
		want = append(want, u32(0)...)
	}
	want = append(want, 0, 0, byte(fortress.PeriodRequest))
	want = append(want, u32(0)...)
	if got := lane.FortressList(9); !bytes.Equal(got, want) {
		t.Fatalf("list\n got %x\nwant %x", got, want)
	}
	if got := lane.WarGuilds(fortress.Record{ID: 1}); !bytes.Equal(got, append(append([]byte{0x10}, u32(1)...), 0)) {
		t.Fatalf("empty war guild registry %x", got)
	}
}

/*
================
TestFortressListNamesTheTemporaryHolderWithItsCrests

During a war after a capture the row names the temporary holder, not the
owner, with the holder's guild crest, union and union crest (the
reference server's list row reads the temporary holder first). The
player's own fortress field stays the owned one.
================
*/
func TestFortressListNamesTheTemporaryHolderWithItsCrests(t *testing.T) {
	const owner, captor = int64(7), int64(8)
	authority := fortress.New([]fortress.Catalog{{ID: 1, CodeName: "FORTRESS_JANGAN", MaxEntrance: 300}})
	holders := map[int64]FortressHolder{
		owner:  {Name: "Owners", GuildID: uint32(owner), GuildCrest: 2},
		captor: {Name: "Raiders", GuildID: uint32(captor), GuildCrest: 4, AllianceID: 30, AllianceCrest: 6},
	}
	lane, err := NewLane(LaneConfig{Division: "d", Fortresses: authority,
		Holder: func(id int64) FortressHolder { return holders[id] }})
	if err != nil {
		t.Fatal(err)
	}
	authority.Occupy("d", 1, owner)
	authority.SetPeriod("d", fortress.PeriodWar, true)
	if !authority.Capture("d", 1, captor, 0) {
		t.Fatal("capture refused")
	}
	u32 := func(out []byte, v uint32) []byte { return binary.LittleEndian.AppendUint32(out, v) }
	want := u32([]byte{SubtypeFortressList, 1}, 1)
	want = append(want, byte(len("Raiders")), 0)
	want = append(want, "Raiders"...)
	for _, value := range []uint32{uint32(captor), 4, 30, 6} {
		want = u32(want, value)
	}
	got := lane.FortressList(owner)
	if len(got) < len(want) || !bytes.Equal(got[:len(want)], want) {
		t.Fatalf("list row\n got %x\nwant %x...", got, want)
	}
	if guildFortress := binary.LittleEndian.Uint32(got[len(got)-4:]); guildFortress != 1 {
		t.Fatalf("the owner's own fortress field is %d, want 1", guildFortress)
	}
}

/*
================
TestHolderIntroducesNamesOnlyWrittenAboutTexts

The 0x13 rows (#3917): one per held fortress whose holder wrote an
About text; unheld, unwritten and unwired all stay silent.
================
*/
func TestHolderIntroducesNamesOnlyWrittenAboutTexts(t *testing.T) {
	const holder, silent = int64(7), int64(8)
	authority := fortress.New([]fortress.Catalog{
		{ID: 1, CodeName: "FORTRESS_JANGAN", MaxEntrance: 300},
		{ID: 2, CodeName: "FORTRESS_HOTAN", MaxEntrance: 300},
	})
	texts := map[int64]string{holder: "Hold the west gate"}
	lane, err := NewLane(LaneConfig{Division: "d", Fortresses: authority,
		GuildIntroduce: func(id int64) string { return texts[id] }})
	if err != nil {
		t.Fatal(err)
	}
	if got := lane.HolderIntroduces(); got != nil {
		t.Fatalf("nothing held, want silence, got %x", got)
	}
	authority.Occupy("d", 1, holder)
	authority.Occupy("d", 2, silent)
	want := []byte{0x13, 1, 1, 0, 0, 0, byte(len("Hold the west gate")), 0}
	want = append(want, "Hold the west gate"...)
	if got := lane.HolderIntroduces(); !bytes.Equal(got, want) {
		t.Fatalf("introduces\n got %x\nwant %x", got, want)
	}
	unwired, err := NewLane(LaneConfig{Division: "d", Fortresses: authority})
	if err != nil {
		t.Fatal(err)
	}
	if got := unwired.HolderIntroduces(); got != nil {
		t.Fatalf("an unwired lane sent %x", got)
	}
}

/*
================
TestWarGuildsListsOnlyTheDefendingSide

The subtype-0x10 registry is the defending side: the holder and the
applicants in its union, never the attackers (two of them would rate
each other not attackable). After a capture the new holder's side is
listed and the dethroned owner is not.
================
*/
func TestWarGuildsListsOnlyTheDefendingSide(t *testing.T) {
	authority := fortress.New([]fortress.Catalog{{ID: 1, CodeName: "FORTRESS_JANGAN", MaxEntrance: 300}})
	lane, err := NewLane(LaneConfig{Division: "d", Fortresses: authority,
		Allied: func(holder, guild int64) bool {
			return (holder == 10 && guild == 11) || (holder == 12 && guild == 13)
		}})
	if err != nil {
		t.Fatal(err)
	}
	u32 := func(v uint32) []byte { return binary.LittleEndian.AppendUint32(nil, v) }
	registry := func(ids ...uint32) []byte {
		out := append([]byte{0x10}, u32(1)...)
		out = append(out, byte(len(ids)))
		for _, id := range ids {
			out = append(out, u32(id)...)
		}
		return out
	}
	record := fortress.Record{ID: 1, GuildID: 10, Applicants: map[int64]fortress.RequestKind{
		11: fortress.RequestAlly, 12: fortress.RequestAttack, 13: fortress.RequestAttack,
	}}
	if got := lane.WarGuilds(record); !bytes.Equal(got, registry(10, 11)) {
		t.Fatalf("defending side\n got %x\nwant %x", got, registry(10, 11))
	}
	record.TempGuildID = 12
	record.Applicants[10] = fortress.RequestAttack
	record.Applicants[12] = fortress.RequestAttack
	if got := lane.WarGuilds(record); !bytes.Equal(got, registry(12, 13)) {
		t.Fatalf("after the capture\n got %x\nwant %x", got, registry(12, 13))
	}
}

/*
================
TestWindowsFollowTheWarSchedule

The calendar's windows come from the schedules that drive the war: on war
Wednesday morning registration is running and the war is next, starting
where WarStart says; during the war it is running.
================
*/
func TestWindowsFollowTheWarSchedule(t *testing.T) {
	lane, _, loc := laneFixture(t)
	morning := time.Date(2026, 10, 6, 9, 0, 0, 0, loc).UnixMilli()
	byName := func(nowMs int64) map[string]Window {
		out := map[string]Window{}
		for _, window := range lane.Windows(nowMs) {
			out[window.Name] = window
		}
		return out
	}
	windows := byName(morning)
	request, war := windows["AllowSiegeRequest"], windows["SiegeProgressing"]
	if !request.Running || war.Running || !war.Start.Equal(lane.WarStart(morning)) || !war.End.After(war.Start) {
		t.Fatalf("morning windows %+v", windows)
	}
	// The application days read as one span, Sunday to Tuesday.
	if !request.Start.Equal(time.Date(2026, 10, 4, 0, 0, 0, 0, loc)) || !request.End.Equal(time.Date(2026, 10, 6, 23, 59, 59, 0, loc)) {
		t.Fatalf("registration span %s .. %s", request.Start, request.End)
	}
	during := war.Start.Add(30 * time.Minute).UnixMilli()
	if !byName(during)["SiegeProgressing"].Running {
		t.Fatalf("the war is not running at %v: %+v", time.UnixMilli(during).In(loc), byName(during))
	}
	if (*Lane)(nil).Windows(morning) != nil {
		t.Fatal("a nil lane listed windows")
	}
}

/*
================
TestHoldingsReadTheLiveFortressTable

The site's fortress rows follow the authority: unclaimed until a guild
occupies it, then that guild with the rate it set.
================
*/
func TestHoldingsReadTheLiveFortressTable(t *testing.T) {
	lane, authority, _ := laneFixture(t)
	if got := lane.Holdings(); len(got) != 1 || got[0] != (Holding{CodeName: "FORTRESS_JANGAN"}) {
		t.Fatalf("unclaimed holdings %+v", got)
	}
	if !authority.Occupy("d", 1, 42) || !authority.SetTaxRate("d", 1, -5) {
		t.Fatal("occupy or tax refused")
	}
	if got := lane.Holdings(); len(got) != 1 || got[0] != (Holding{CodeName: "FORTRESS_JANGAN", GuildID: 42, TaxRate: -5}) {
		t.Fatalf("held holdings %+v", got)
	}
	var none *Lane
	if none.Holdings() != nil {
		t.Fatal("a nil lane serves fortresses")
	}
}
