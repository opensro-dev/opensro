/*
===========================================================================

temple_attendant_recall_test.go - the attendants' exit and recall lanes

The two conversations the Forgotten World attendants carry
(temple_attendant.go): the instance exit answers 0xB51D, the recall
roster 0xB519, the pick 0xB51B and the member's answer 0xB51C. The
refusal codes are the native 0x1Cxx ones from
forgotten-world-party-recall-exit-v1188.md claims 2-3 and 6.

===========================================================================
*/
package action

import (
	"encoding/binary"
	"testing"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/game/world/temple"
)

/*
================
templeAttendantFixture

One opened Forgotten World layer with its attendant, and every frame the
recall lane pushes to a character captured by name.
================
*/
type templeAttendantFixture struct {
	rt        *Runtime
	clock     *fakeClock
	world     temple.World
	start     simulation.Spawn
	attendant simulation.WorldNpc
	lease     instance.Lease
	pushed    map[string][]wire.Frame
}

func newTempleAttendantFixture(t *testing.T, worldID int, service uint8, characters ...*enterworld.Character) *templeAttendantFixture {
	t.Helper()
	t.Setenv("SRO_FORGOTTEN_WORLD_ENTRY", "on")
	t.Setenv("SRO_CAP110_TEMPLE", "on")
	if err := instance.RegisterPortOnly(instance.TempleDefinitions()); err != nil {
		t.Fatal(err)
	}
	world, start, ok := temple.Entry(worldID)
	if !ok {
		t.Fatal("fixture world")
	}
	rt, clock := newInstanceWorldRuntime(t, characters...)
	f := &templeAttendantFixture{
		rt: rt, clock: clock, world: world,
		start:  simulation.Spawn{RegionID: start.RegionID, X: start.X, Y: start.Y, Z: start.Z},
		pushed: make(map[string][]wire.Frame),
	}
	attendant := attendantNpc(instance.DefinitionID(worldID), service)
	attendant.Npc.Spawn = f.start
	f.attendant = attendant
	rt.NpcSpawn = enterworld.NpcSpawnConfig{Enabled: true}
	rt.worldNpcs = []simulation.WorldNpc{attendant}
	for i, c := range characters {
		c.Level = testInt64(45)
		admitInstanceWorldCharacter(t, rt, c, uint64(300+i), simulation.ChinaStartProfile())
	}
	rt.PushCharacterFrames = func(_ string, name string, frames []wire.Frame) {
		f.pushed[name] = append(f.pushed[name], frames...)
	}
	f.lease = openInstanceWorldOrFail(t, rt, instance.DefinitionID(worldID), 0)
	if status := rt.TransferCharacterToInstance(testDivision, characters[0], f.lease, f.start); status != instance.Success {
		t.Fatalf("leader transfer: status %d", status)
	}
	f.pushed = make(map[string][]wire.Frame)
	return f
}

func (f *templeAttendantFixture) party(t *testing.T, characters ...*enterworld.Character) {
	t.Helper()
	gids := make([]uint32, 0, len(characters))
	for _, c := range characters {
		gids = append(gids, enterworld.ObjectIDForCharacter(c))
	}
	leader := enterworld.ObjectIDForCharacter(characters[0])
	f.rt.RewardParties = func(string) []RewardParty {
		return []RewardParty{{Order: 1, LeaderID: leader, Members: gids}}
	}
}

func (f *templeAttendantFixture) exit(t *testing.T, c *enterworld.Character, gid uint32) OpResult {
	t.Helper()
	return f.rt.HandleTempleAttendantExit(testDivision, c, wire.NewWriter(4).U32(gid).Payload())
}

func (f *templeAttendantFixture) roster(t *testing.T, c *enterworld.Character, gid uint32) OpResult {
	t.Helper()
	return f.rt.HandleTempleRecallRoster(testDivision, c, wire.NewWriter(4).U32(gid).Payload())
}

func (f *templeAttendantFixture) pick(t *testing.T, c *enterworld.Character, gid uint32) OpResult {
	t.Helper()
	return f.rt.HandleTempleRecallPick(testDivision, c, wire.NewWriter(4).U32(gid).Payload())
}

func (f *templeAttendantFixture) answer(c *enterworld.Character, serial, ownGid uint32, accept uint8) OpResult {
	return f.rt.HandleTempleRecallAnswer(testDivision, c,
		wire.NewWriter(9).U32(serial).U32(ownGid).U8(accept).Payload())
}

/*
================
promptSerial

The first word of the last recall prompt pushed to the member: the
pending request's serial the answer echoes. Later pushes (a transfer's
frames) may follow it.
================
*/
func (f *templeAttendantFixture) promptSerial(t *testing.T, c *enterworld.Character) uint32 {
	t.Helper()
	frames := f.pushed[c.Name]
	for i := len(frames) - 1; i >= 0; i-- {
		if frames[i].Opcode == opTempleRecallPrompt {
			return binary.LittleEndian.Uint32(frames[i].Payload[0:4])
		}
	}
	t.Fatalf("member %s was pushed no recall prompt (%d frames)", c.Name, len(frames))
	return 0
}

/*
================
templeResultPayload

The single result frame's payload.
================
*/
func templeResultPayload(t *testing.T, result OpResult, opcode uint16) []byte {
	t.Helper()
	if len(result.Frames) != 1 || result.Frames[0].Opcode != opcode {
		t.Fatalf("frames = %+v, want one 0x%04X answer", result.Frames, opcode)
	}
	return result.Frames[0].Payload
}

/*
================
templeResultCode

A refused result's u16 code, or 0 on success.
================
*/
func templeResultCode(t *testing.T, payload []byte) uint16 {
	t.Helper()
	if len(payload) == 1 && payload[0] == 1 {
		return 0
	}
	if len(payload) != 3 || payload[0] != 2 {
		t.Fatalf("payload = %x, want a success or {2, u16}", payload)
	}
	return binary.LittleEndian.Uint16(payload[1:])
}

/*
================
recallRow

One decoded roster row.
================
*/
type recallRow struct {
	gid      uint32
	status   uint8
	level    uint8
	cooldown uint16
}

func parseRecallRoster(t *testing.T, payload []byte) map[uint32]recallRow {
	t.Helper()
	if len(payload) < 2 || payload[0] != 1 {
		t.Fatalf("payload = %x, want a roster answer", payload)
	}
	count := int(payload[1])
	if len(payload) != 2+8*count {
		t.Fatalf("payload = %x, want %d rows", payload, count)
	}
	rows := make(map[uint32]recallRow)
	for i := 0; i < count; i++ {
		row := payload[2+8*i:]
		gid := binary.LittleEndian.Uint32(row[0:4])
		rows[gid] = recallRow{
			gid: gid, status: row[4], level: row[5],
			cooldown: binary.LittleEndian.Uint16(row[6:8]),
		}
	}
	return rows
}

/*
================
TestTempleAttendantExit

Claim 2: a valid attendant returns the character to its entry anchor, and
the refusals answer in the native order.
================
*/
func TestTempleAttendantExit(t *testing.T) {
	owner := instanceWorldTestCharacter(41, "ExitOwner")
	f := newTempleAttendantFixture(t, 63, simulation.NpcServiceInstanceExit, owner)
	payload := templeResultPayload(t, f.exit(t, owner, f.attendant.Npc.ObjectID), opTempleAttendantExitResult)
	if code := templeResultCode(t, payload); code != 0 {
		t.Fatalf("exit code %04x, want success", code)
	}
	if domain.CharacterWorldInstance(owner) != domain.DefaultWorldInstance || owner.World.InstanceReturn != nil {
		t.Fatal("exit did not return the character")
	}
	pose := f.rt.liveSpawn(simulation.WorldKey(testDivision, owner.Name), owner, f.rt.Now().UnixMilli())
	anchor := simulation.ChinaStartProfile()
	if pose.RegionID != anchor.RegionID || float32(pose.X) != float32(anchor.X) || float32(pose.Z) != float32(anchor.Z) {
		t.Fatalf("returned to %+v, want the entry anchor", pose)
	}
}

/*
================
TestTempleAttendantExitRefusals

A wrong NPC answers 3, a character without an anchor answers 2, death
answers 0x1C36 and a summoned transport 0x1C10.
================
*/
func TestTempleAttendantExitRefusals(t *testing.T) {
	owner := instanceWorldTestCharacter(41, "ExitOwner")
	outsider := instanceWorldTestCharacter(42, "ExitOutsider")
	f := newTempleAttendantFixture(t, 63, simulation.NpcServiceInstanceExit, owner, outsider)
	code := func(result OpResult) uint16 {
		return templeResultCode(t, templeResultPayload(t, result, opTempleAttendantExitResult))
	}
	if got := code(f.exit(t, owner, f.attendant.Npc.ObjectID+1)); got != templeRecallNoAttendant {
		t.Fatalf("wrong npc = %04x", got)
	}
	// A second character stands outside the layer but sees the same
	// authored attendant because its world NPC is placed in world 0.
	attendant := attendantNpc(instance.ID(domain.DefaultWorldInstance).Definition(), simulation.NpcServiceInstanceExit)
	attendant.Npc.Spawn = simulation.ChinaStartProfile()
	f.rt.worldNpcs = append(f.rt.worldNpcs, attendant)
	if got := code(f.exit(t, outsider, attendant.Npc.ObjectID)); got != templeRecallGeneric {
		t.Fatalf("outside instance = %04x", got)
	}
	// A summoned transport refuses before death.
	f.rt.deps.(*enterworld.Deps).Items = testCosSource(testItems())
	owner.ActiveCOS = &enterworld.CharacterCOS{
		GID: 70001, RefObjID: 3914, Codename: "COS_T_DHORSE3",
		Summoned: true, Mounted: true, CurrentHP: 100,
	}
	if got := code(f.exit(t, owner, f.attendant.Npc.ObjectID)); got != templeRecallTransport {
		t.Fatalf("transport = %04x", got)
	}
	owner.ActiveCOS = nil
	hp := int64(0)
	owner.CurrentHP = &hp
	if got := code(f.exit(t, owner, f.attendant.Npc.ObjectID)); got != templeRecallDead {
		t.Fatalf("dead = %04x", got)
	}
}

/*
================
TestTempleRecallRosterRefusals

Claim 3.1's leader checks: no party, not the leader, and a one-member
party.
================
*/
func TestTempleRecallRosterRefusals(t *testing.T) {
	leader := instanceWorldTestCharacter(51, "RecallLeader")
	member := instanceWorldTestCharacter(52, "RecallMember")
	f := newTempleAttendantFixture(t, 63, simulation.NpcServiceRecallParty, leader, member)
	code := func(result OpResult) uint16 {
		return templeResultCode(t, templeResultPayload(t, result, opTempleRecallRosterResult))
	}
	if got := code(f.roster(t, leader, f.attendant.Npc.ObjectID)); got != templeRecallNotParty {
		t.Fatalf("no party = %04x", got)
	}
	f.party(t, leader, member)
	if got := code(f.roster(t, member, f.attendant.Npc.ObjectID)); got != templeRecallNoAttendant {
		t.Fatalf("member outside the layer = %04x", got)
	}
	// The member stands in the leader's layer but does not lead it.
	if status := f.rt.TransferCharacterToInstance(testDivision, member, f.lease, f.start); status != instance.Success {
		t.Fatal(status)
	}
	if got := code(f.roster(t, member, f.attendant.Npc.ObjectID)); got != templeRecallNotLeader {
		t.Fatalf("not leader = %04x", got)
	}
	// A leader alone has nobody to recall.
	f.party(t, leader)
	if got := code(f.roster(t, leader, f.attendant.Npc.ObjectID)); got != templeRecallGeneric {
		t.Fatalf("one-member party = %04x", got)
	}
}

/*
================
TestTempleRecallRosterRows

Status 1 for the leader's own layer, 3 for another layer, 2 with the
cooldown minutes for a member whose keeper names a different layer, and 3
when that cooldown hides a real gate (death).
================
*/
func TestTempleRecallRosterRows(t *testing.T) {
	leader := instanceWorldTestCharacter(51, "RecallLeader")
	inside := instanceWorldTestCharacter(52, "RecallInside")
	elsewhere := instanceWorldTestCharacter(53, "RecallElsewhere")
	cooling := instanceWorldTestCharacter(54, "RecallCooling")
	coolingDead := instanceWorldTestCharacter(55, "RecallCoolingDead")
	f := newTempleAttendantFixture(t, 63, simulation.NpcServiceRecallParty, leader, inside, elsewhere, cooling, coolingDead)
	f.party(t, leader, inside, elsewhere, cooling, coolingDead)
	if status := f.rt.TransferCharacterToInstance(testDivision, inside, f.lease, f.start); status != instance.Success {
		t.Fatal(status)
	}
	other := openInstanceWorldOrFail(t, f.rt, instance.DefinitionID(63), 0)
	if status := f.rt.TransferCharacterToInstance(testDivision, elsewhere, other, f.start); status != instance.Success {
		t.Fatal(status)
	}
	cooldown := map[string]domain.InstanceGroupCooldown{temple.Group: {
		Layer:        uint32(instance.Pack(63, 2)),
		Allocation:   f.rt.instanceAllocation(testDivision, f.lease) ^ 1,
		ExpiryUnixMs: f.clock.NowMs() + 90_000,
	}}
	cooling.InstanceGroupCooldowns = cooldown
	deadHP := int64(0)
	coolingDead.CurrentHP = &deadHP
	coolingDead.InstanceGroupCooldowns = cooldown
	rows := parseRecallRoster(t, templeResultPayload(t, f.roster(t, leader, f.attendant.Npc.ObjectID), opTempleRecallRosterResult))
	if len(rows) != 4 {
		t.Fatalf("rows = %+v, want the four online members", rows)
	}
	if row := rows[enterworld.ObjectIDForCharacter(inside)]; row.status != templeRecallInLayerByte || row.level != 45 {
		t.Fatalf("inside row = %+v", row)
	}
	if row := rows[enterworld.ObjectIDForCharacter(elsewhere)]; row.status != templeRecallImpossible {
		t.Fatalf("elsewhere row = %+v", row)
	}
	row := rows[enterworld.ObjectIDForCharacter(cooling)]
	if row.status != templeRecallPossible || row.cooldown != 2 {
		t.Fatalf("cooldown row = %+v, want possible and 2 minutes", row)
	}
	// The cooldown must not hide the death gate.
	if row := rows[enterworld.ObjectIDForCharacter(coolingDead)]; row.status != templeRecallImpossible || row.cooldown != 2 {
		t.Fatalf("cooldown+dead row = %+v, want impossible and 2 minutes", row)
	}
}

/*
================
TestTempleRecallPickRefusals

Claim 3.2's leader checks and the member gates the pick relays: a self
target, a member in the layer, a cooldown for another layer, and a
member inside another instance.
================
*/
func TestTempleRecallPickRefusals(t *testing.T) {
	leader := instanceWorldTestCharacter(51, "RecallLeader")
	inside := instanceWorldTestCharacter(52, "RecallInside")
	cooling := instanceWorldTestCharacter(53, "RecallCooling")
	other := instanceWorldTestCharacter(54, "RecallOther")
	stranger := instanceWorldTestCharacter(55, "RecallStranger")
	f := newTempleAttendantFixture(t, 63, simulation.NpcServiceRecallParty, leader, inside, cooling, other, stranger)
	f.party(t, leader, inside, cooling, other)
	if status := f.rt.TransferCharacterToInstance(testDivision, inside, f.lease, f.start); status != instance.Success {
		t.Fatal(status)
	}
	pick := func(c *enterworld.Character) uint16 {
		return templeResultCode(t, templeResultPayload(t, f.pick(t, leader, enterworld.ObjectIDForCharacter(c)), opTempleRecallPickResult))
	}
	if got := pick(leader); got != templeRecallNoAttendant {
		t.Fatalf("self pick = %04x", got)
	}
	if got := pick(inside); got != templeRecallInLayer {
		t.Fatalf("member in layer = %04x", got)
	}
	if got := pick(stranger); got != templeRecallNoAttendant {
		t.Fatalf("non-member = %04x", got)
	}
	cooling.InstanceGroupCooldowns = map[string]domain.InstanceGroupCooldown{temple.Group: {
		Layer:        uint32(instance.Pack(63, 2)),
		Allocation:   f.rt.instanceAllocation(testDivision, f.lease) ^ 1,
		ExpiryUnixMs: f.clock.NowMs() + 60_000,
	}}
	if got := pick(cooling); got != templeRecallCooldown {
		t.Fatalf("cooldown = %04x", got)
	}
	another := openInstanceWorldOrFail(t, f.rt, instance.DefinitionID(63), 0)
	if status := f.rt.TransferCharacterToInstance(testDivision, other, another, f.start); status != instance.Success {
		t.Fatal(status)
	}
	if got := pick(other); got != templeRecallInstance {
		t.Fatalf("member in another instance = %04x", got)
	}
}

/*
================
TestTempleRecallPromptLapsesAfterTwentySeconds

Claim 6: the ShardManager drops a pending recall after 20 s and sends
nothing; a late answer then moves nobody. The port does not hold a leader
to one pending recall (the ShardManager's 0x1C3A), so a second pick while
the first waits prompts its member too.
================
*/
func TestTempleRecallPromptLapsesAfterTwentySeconds(t *testing.T) {
	leader := instanceWorldTestCharacter(51, "RecallLeader")
	first := instanceWorldTestCharacter(52, "RecallFirst")
	second := instanceWorldTestCharacter(53, "RecallSecond")
	f := newTempleAttendantFixture(t, 63, simulation.NpcServiceRecallParty, leader, first, second)
	f.party(t, leader, first, second)
	pick := func(c *enterworld.Character) uint16 {
		return templeResultCode(t, templeResultPayload(t, f.pick(t, leader, enterworld.ObjectIDForCharacter(c)), opTempleRecallPickResult))
	}
	if got := pick(first); got != 0 {
		t.Fatalf("first pick = %04x", got)
	}
	lapsed := f.promptSerial(t, first)
	f.clock.Advance(time.Duration(templeRecallAnswerMs-1) * time.Millisecond)
	if got := pick(second); got != 0 {
		t.Fatalf("second pick while the first waits = %04x", got)
	}
	if f.promptSerial(t, second) == lapsed {
		t.Fatal("second prompt reused the first serial")
	}
	f.clock.Advance(2 * time.Millisecond)
	if out := f.answer(first, lapsed, enterworld.ObjectIDForCharacter(first), 1); len(out.Frames) != 0 {
		t.Fatalf("lapsed answer = %+v, want none", out.Frames)
	}
	if domain.CharacterWorldInstance(first) != domain.DefaultWorldInstance {
		t.Fatal("lapsed answer moved the member")
	}
}

/*
================
TestTempleRecallRefusesAMemberInATypeOneWorld

Claim 3.3's second 0x1C37 test reads the member's current world's
_RefGame_World.Type, not the port's instance anchor: a member standing in a
type-1 world refuses even without one, and the roster shows them
Impossible. The open world and the fortress worlds are type 0.
================
*/
func TestTempleRecallRefusesAMemberInATypeOneWorld(t *testing.T) {
	leader := instanceWorldTestCharacter(51, "RecallLeader")
	member := instanceWorldTestCharacter(52, "RecallQuest")
	f := newTempleAttendantFixture(t, 63, simulation.NpcServiceRecallParty, leader, member)
	f.party(t, leader, member)
	worlds := map[instance.DefinitionID]bool{1: false, 2: false, 10: true} // INS_DEFAULT, INS_FORT_JA, INS_QNO_RM_OLDWOMAN_6
	for definition, want := range worlds {
		packed := uint32(instance.Pack(definition, 1))
		probe := &enterworld.Character{World: &domain.CharacterWorld{PackedInstance: &packed}}
		if got := templeRecallFromInstanceWorld(probe); got != want {
			t.Fatalf("world %d: instance world = %v, want %v", definition, got, want)
		}
	}
	packed := uint32(instance.Pack(10, 1))
	if member.World == nil {
		member.World = &domain.CharacterWorld{}
	}
	member.World.PackedInstance = &packed
	member.World.InstanceReturn = nil
	code := templeResultCode(t, templeResultPayload(t, f.pick(t, leader, enterworld.ObjectIDForCharacter(member)), opTempleRecallPickResult))
	if code != templeRecallInstance {
		t.Fatalf("pick of a member in a type-1 world = %04x", code)
	}
	rows := parseRecallRoster(t, templeResultPayload(t, f.roster(t, leader, f.attendant.Npc.ObjectID), opTempleRecallRosterResult))
	if rows[enterworld.ObjectIDForCharacter(member)].status != templeRecallImpossible {
		t.Fatalf("roster row = %+v, want Impossible", rows[enterworld.ObjectIDForCharacter(member)])
	}
}

/*
================
TestTempleRecallPickPromptAndAnswer

A successful pick prompts the member in the native shape {serial,
leaderGid, 5, leaderName}; the member's accept, echoing the serial, moves
it into the leader's layer and stamps the keeper.
================
*/
func TestTempleRecallPickPromptAndAnswer(t *testing.T) {
	leader := instanceWorldTestCharacter(51, "RecallLeader")
	member := instanceWorldTestCharacter(52, "RecallMember")
	f := newTempleAttendantFixture(t, 63, simulation.NpcServiceRecallParty, leader, member)
	f.party(t, leader, member)
	pick := f.pick(t, leader, enterworld.ObjectIDForCharacter(member))
	if code := templeResultCode(t, templeResultPayload(t, pick, opTempleRecallPickResult)); code != 0 {
		t.Fatalf("pick code %04x", code)
	}
	frames := f.pushed[member.Name]
	if len(frames) != 1 || frames[0].Opcode != opTempleRecallPrompt {
		t.Fatalf("member push = %+v", frames)
	}
	prompt := frames[0].Payload
	serial := binary.LittleEndian.Uint32(prompt[0:4])
	leaderGid := binary.LittleEndian.Uint32(prompt[4:8])
	kind := binary.LittleEndian.Uint32(prompt[8:12])
	length := int(binary.LittleEndian.Uint16(prompt[12:14]))
	if serial == 0 || leaderGid != enterworld.ObjectIDForCharacter(leader) || kind != templeRecallPromptKind ||
		string(prompt[14:14+length]) != leader.Name {
		t.Fatalf("prompt = %x", prompt)
	}
	answer := f.answer(member, serial, enterworld.ObjectIDForCharacter(member), 1)
	frames = answer.Frames
	if len(frames) == 0 || frames[len(frames)-1].Opcode != opTempleRecallAnswerResult {
		t.Fatalf("answer frames = %+v, want the success last", frames)
	}
	success := frames[len(frames)-1].Payload
	if len(success) != 1 || success[0] != 1 {
		t.Fatalf("answer success = %x", success)
	}
	// Any entrance frames precede the answer, as the gate path delivers them.
	for _, frame := range frames[:len(frames)-1] {
		if frame.Opcode == opTempleRecallAnswerResult {
			t.Fatalf("answer frames = %+v, want the success last", frames)
		}
	}
	if domain.CharacterWorldInstance(member) != uint32(f.lease.ID) {
		t.Fatal("accept did not move the member")
	}
	keeper := member.InstanceGroupCooldowns[temple.Group]
	if keeper.Layer != uint32(f.lease.ID) || keeper.ExpiryUnixMs <= f.clock.NowMs() {
		t.Fatalf("keeper = %+v", keeper)
	}
}

/*
================
TestTempleRecallAnswerIgnoresAndDeclines

A stale serial or a decline leaves the member where they were; the leader
is told nothing (claim 6: the ShardManager drops a decline).
================
*/
func TestTempleRecallAnswerIgnoresAndDeclines(t *testing.T) {
	leader := instanceWorldTestCharacter(51, "RecallLeader")
	member := instanceWorldTestCharacter(52, "RecallMember")
	f := newTempleAttendantFixture(t, 63, simulation.NpcServiceRecallParty, leader, member)
	f.party(t, leader, member)
	if code := templeResultCode(t, templeResultPayload(t, f.pick(t, leader, enterworld.ObjectIDForCharacter(member)), opTempleRecallPickResult)); code != 0 {
		t.Fatalf("pick code %04x", code)
	}
	serial := f.promptSerial(t, member)
	// A mismatched serial consumes nothing and answers nothing; the
	// leader's gid in its place is no longer accepted either.
	for _, stale := range []uint32{serial + 1, enterworld.ObjectIDForCharacter(leader)} {
		if out := f.answer(member, stale, enterworld.ObjectIDForCharacter(member), 1); len(out.Frames) != 0 {
			t.Fatalf("mismatched answer %d = %+v", stale, out.Frames)
		}
	}
	if domain.CharacterWorldInstance(member) != domain.DefaultWorldInstance {
		t.Fatal("mismatched answer moved the member")
	}
	// The stored recall is still there; a decline consumes it and moves
	// nothing, and the leader is told nothing.
	out := f.answer(member, serial, enterworld.ObjectIDForCharacter(member), 0)
	if len(out.Frames) != 0 {
		t.Fatalf("decline = %+v", out.Frames)
	}
	if domain.CharacterWorldInstance(member) != domain.DefaultWorldInstance || len(f.pushed[member.Name]) != 1 {
		t.Fatal("decline moved the member")
	}
	if len(f.pushed[leader.Name]) != 0 {
		t.Fatalf("leader push = %+v, want none", f.pushed[leader.Name])
	}
	// A consumed recall answers nothing again.
	if out := f.answer(member, serial, enterworld.ObjectIDForCharacter(member), 1); len(out.Frames) != 0 {
		t.Fatalf("second answer = %+v, want none", out.Frames)
	}
	// The member may be picked again after the decline.
	if code := templeResultCode(t, templeResultPayload(t, f.pick(t, leader, enterworld.ObjectIDForCharacter(member)), opTempleRecallPickResult)); code != 0 {
		t.Fatalf("re-pick code %04x", code)
	}
}

/*
================
TestTempleRecallAnswerRefusedWhenLeaderLeft

The answer-time re-check refuses once the leader has left the layer.
================
*/
func TestTempleRecallAnswerRefusedWhenLeaderLeft(t *testing.T) {
	leader := instanceWorldTestCharacter(51, "RecallLeader")
	member := instanceWorldTestCharacter(52, "RecallMember")
	f := newTempleAttendantFixture(t, 63, simulation.NpcServiceRecallParty, leader, member)
	f.party(t, leader, member)
	if code := templeResultCode(t, templeResultPayload(t, f.pick(t, leader, enterworld.ObjectIDForCharacter(member)), opTempleRecallPickResult)); code != 0 {
		t.Fatalf("pick code %04x", code)
	}
	if status := f.rt.ReturnCharacterFromInstance(testDivision, leader); status != instance.Success {
		t.Fatal(status)
	}
	answer := f.answer(member, f.promptSerial(t, member), enterworld.ObjectIDForCharacter(member), 1)
	if code := templeResultCode(t, templeResultPayload(t, answer, opTempleRecallAnswerResult)); code != templeRecallGeneric {
		t.Fatalf("answer after leader left = %04x", code)
	}
	if domain.CharacterWorldInstance(member) != domain.DefaultWorldInstance {
		t.Fatal("refused answer moved the member")
	}
}

/*
================
TestTempleRecallAnswerRefusedInsideAnotherInstance

The answer-time re-check leaves the member-side gates to
recallMemberRefusal: a member who entered another instance meanwhile
answers 0x1C37, not a generic 2.
================
*/
func TestTempleRecallAnswerRefusedInsideAnotherInstance(t *testing.T) {
	leader := instanceWorldTestCharacter(51, "RecallLeader")
	member := instanceWorldTestCharacter(52, "RecallMember")
	f := newTempleAttendantFixture(t, 63, simulation.NpcServiceRecallParty, leader, member)
	f.party(t, leader, member)
	if code := templeResultCode(t, templeResultPayload(t, f.pick(t, leader, enterworld.ObjectIDForCharacter(member)), opTempleRecallPickResult)); code != 0 {
		t.Fatalf("pick code %04x", code)
	}
	other := openInstanceWorldOrFail(t, f.rt, instance.DefinitionID(63), 0)
	if status := f.rt.TransferCharacterToInstance(testDivision, member, other, f.start); status != instance.Success {
		t.Fatal(status)
	}
	answer := f.answer(member, f.promptSerial(t, member), enterworld.ObjectIDForCharacter(member), 1)
	if code := templeResultCode(t, templeResultPayload(t, answer, opTempleRecallAnswerResult)); code != templeRecallInstance {
		t.Fatalf("answer inside another instance = %04x", code)
	}
	if domain.CharacterWorldInstance(member) != uint32(other.ID) {
		t.Fatal("refused answer moved the member")
	}
}

/*
================
TestTempleAttendantHandlersRefuseWhileTheSwitchIsOff

With SRO_FORGOTTEN_WORLD_ENTRY off the exit answers 2, the roster and the
pick 3, and the answer is ignored without consuming its pending recall.
================
*/
func TestTempleAttendantHandlersRefuseWhileTheSwitchIsOff(t *testing.T) {
	t.Setenv("SRO_FORGOTTEN_WORLD_ENTRY", "off")
	character := instanceWorldTestCharacter(61, "SwitchOff")
	rt, _ := newInstanceWorldRuntime(t, character)
	rt.NpcSpawn = enterworld.NpcSpawnConfig{Enabled: true}
	rt.worldNpcs = []simulation.WorldNpc{
		attendantNpc(instance.ID(domain.DefaultWorldInstance).Definition(), simulation.NpcServiceInstanceExit),
	}
	exit := rt.HandleTempleAttendantExit(testDivision, character, wire.NewWriter(4).U32(244000).Payload())
	if code := templeResultCode(t, templeResultPayload(t, exit, opTempleAttendantExitResult)); code != templeRecallGeneric {
		t.Fatalf("exit with switch off = %04x", code)
	}
	roster := rt.HandleTempleRecallRoster(testDivision, character, wire.NewWriter(4).U32(244000).Payload())
	if code := templeResultCode(t, templeResultPayload(t, roster, opTempleRecallRosterResult)); code != templeRecallNoAttendant {
		t.Fatalf("roster with switch off = %04x", code)
	}
	pick := rt.HandleTempleRecallPick(testDivision, character, wire.NewWriter(4).U32(244000).Payload())
	if code := templeResultCode(t, templeResultPayload(t, pick, opTempleRecallPickResult)); code != templeRecallNoAttendant {
		t.Fatalf("pick with switch off = %04x", code)
	}
	nowMs := rt.Now().UnixMilli()
	serial := rt.templeRecalls.put(testDivision, character.Name, templeRecall{
		leaderName: "Leader", leaderGid: 99, expiresMs: nowMs + 60_000,
	})
	answer := rt.HandleTempleRecallAnswer(testDivision, character,
		wire.NewWriter(9).U32(serial).U32(enterworld.ObjectIDForCharacter(character)).U8(1).Payload())
	if len(answer.Frames) != 0 {
		t.Fatalf("answer with switch off = %+v, want none", answer.Frames)
	}
	if !rt.templeRecalls.pending(testDivision, character.Name, nowMs) {
		t.Fatal("switch-off answer consumed the pending recall")
	}
}

/*
================
TestTempleRecallPendingBlocksPartySummon

A member who already holds a recall prompt is busy for the party summon
lane: the roster row reads Impossible and the summon answers the busy
refusal before any prompt reaches that member.
================
*/
func TestTempleRecallPendingBlocksPartySummon(t *testing.T) {
	f := newPartySummonFixture(t, instanceWorldTestPartyDefinition)
	member := f.members[0]
	f.rt.templeRecalls.put(testDivision, member.Name, templeRecall{
		leaderName: f.leader.Name,
		leaderGid:  enterworld.ObjectIDForCharacter(f.leader),
		expiresMs:  f.clock.NowMs() + 60_000,
	})
	_, _, _, rows := rosterRows(t, f.roster(t))
	if row := rows[enterworld.ObjectIDForCharacter(member)]; row[0] != uint16(partySummonImpossible) {
		t.Fatalf("%s row = %v, want impossible", member.Name, row)
	}
	refusal := f.summon(t)
	if len(refusal) != 3 || refusal[0] != partySummonKindRefusal ||
		binary.LittleEndian.Uint16(refusal[1:3]) != partySummonCodeBusy {
		t.Fatalf("refusal = %x, want the busy code", refusal)
	}
	if len(f.pushed[member.Name]) != 0 {
		t.Fatalf("%s push = %+v, want none", member.Name, f.pushed[member.Name])
	}
}

/*
================
TestTempleRecallPendingSkipsInstanceInvite

A member who already holds a recall prompt is skipped by the instance
invite lane, the same busy exclusion the recall member gates carry.
================
*/
func TestTempleRecallPendingSkipsInstanceInvite(t *testing.T) {
	f := newInstanceInviteFixture(t, instanceInviteShareOptions)
	member := f.members[0]
	f.rt.templeRecalls.put(testDivision, member.Name, templeRecall{
		leaderName: f.leader.Name,
		leaderGid:  enterworld.ObjectIDForCharacter(f.leader),
		expiresMs:  f.clock.NowMs() + 60_000,
	})
	result := f.invite(t)
	if len(result.Skipped) != 1 || result.Skipped[0] != member.Name {
		t.Fatalf("skipped = %v, want only %s", result.Skipped, member.Name)
	}
	if len(result.Prompted) != len(f.members)-1 {
		t.Fatalf("prompted = %v, want the other members", result.Prompted)
	}
	if len(f.prompts[member.Name]) != 0 {
		t.Fatalf("%s prompts = %+v, want none", member.Name, f.prompts[member.Name])
	}
}
