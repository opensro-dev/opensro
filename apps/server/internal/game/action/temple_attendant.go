/*
===========================================================================

temple_attendant.go - the Forgotten World attendants' two conversations

The two attendant kinds standing in every Forgotten World layer carry the
later client's recall and exit services: NPC_FWORLD_RECALL_PARTY (0x27)
opens a party roster and recalls one member into the leader's layer, and
NPC_INS_EXIT_TELEPORT (0x29) sends the player back to the point their
entry anchored. Native values: forgotten-world-party-recall-exit-v1188.md
claims 2-4 and 6 (claim 6 is the ShardManager hop between the leader's and
the member's game servers). Port-only to v1.150, behind
SRO_FORGOTTEN_WORLD_ENTRY, which is the switch that opens the layers the
attendants stand in.

The C->S family is 0x7519 (roster), 0x751A (pick), 0x751C (answer) and
0x751D (exit). The native pick is 0x751A, which the v1.150 party join
invite already owns (social/party/wire.go), so the pick rides 0x751B and
its answer 0xB51B - the one deliberate wire departure, marked at the
constants. Every success is {u8 1}; every refusal is {u8 2, u16 code} in
the native 0x1Cxx vocabulary.

The pending recall is session-scoped runtime state, like the party summon
lane beside it: it legitimately dies on process reboot (the party
registry's verdict). It stands in for the ShardManager's pending request
(claim 6): numbered by a serial the member's answer echoes, dropped after
20 s with nothing sent to anyone. The ShardManager also holds a leader to
one pending recall (0x1C3A); the port does not: a leader may recall
several members at once.

===========================================================================
*/
package action

import (
	"slices"
	"strings"
	"sync"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/siegedungeon"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/game/world/temple"
)

// The attendants' wire. 0x751B/0xB51B are the port's pick (native 0x751A
// is the v1.150 party join invite and its 0xB51A ack).
const (
	opTempleRecallRosterRequest uint16 = 0x7519
	opTempleRecallPrompt        uint16 = 0x751A
	opTempleRecallPickRequest   uint16 = 0x751B // port-only: native picks on 0x751A
	opTempleRecallPickResult    uint16 = 0xB51B // port-only: native answers on 0xB51A
	opTempleRecallAnswerRequest uint16 = 0x751C
	opTempleRecallAnswerResult  uint16 = 0xB51C
	opTempleAttendantExit       uint16 = 0x751D
	opTempleAttendantExitResult uint16 = 0xB51D
	opTempleRecallRosterResult  uint16 = 0xB519
)

// The native 0x1Cxx refusals this conversation answers (finding claims 2
// and 3). 2 and 3 are the shared generic and NPC-invalid results.
const (
	templeRecallGeneric     uint16 = 2
	templeRecallNoAttendant uint16 = 3
	templeRecallBusy        uint16 = 0x1c0b
	templeRecallTransport   uint16 = 0x1c10
	templeRecallFull        uint16 = 0x1c25
	templeRecallCooldown    uint16 = 0x1c32
	templeRecallNotParty    uint16 = 0x1c33
	templeRecallNotLeader   uint16 = 0x1c34
	templeRecallInLayer     uint16 = 0x1c35
	templeRecallDead        uint16 = 0x1c36
	templeRecallInstance    uint16 = 0x1c37
	templeRecallBattle      uint16 = 0x1c38
	templeRecallGuild       uint16 = 0x1c39
	templeRecallInLayerByte uint8  = 1
	templeRecallPossible    uint8  = 2
	templeRecallImpossible  uint8  = 3
)

// Claim 6: the ShardManager's request timeout (float 20.0 s at its
// 0x751A case) and the prompt's third word, the constant 5 the leader's
// server writes into the pick it forwards; the client reads it and drops it.
const (
	templeRecallAnswerMs   int64  = 20_000
	templeRecallPromptKind uint32 = 5
)

/*
================
templeRecall

One outstanding recall: who leads, the layer the member would enter and
where, and when the prompt lapses. The party and layer parts are
re-validated at answer time - either may have changed while the box was
up (claim 3.4). The serial is the ShardManager request's number: the
prompt's first word, which the member's answer echoes (claim 6).
================
*/
type templeRecall struct {
	serial     uint32
	leaderName string
	leaderGid  uint32
	lease      instance.Lease
	entry      simulation.Spawn
	expiresMs  int64
}

/*
================
templeRecallBook

The outstanding recalls by invited member. The mutex guards only the
map and the serial counter; every conversation runs under the division
lock.
================
*/
type templeRecallBook struct {
	mu         sync.Mutex
	byMember   map[string]templeRecall
	lastSerial uint32
}

/*
================
put

Stores the member's recall under a fresh serial and returns it. Zero is
skipped: the client refuses a prompt whose first word is zero.
================
*/
func (b *templeRecallBook) put(division, name string, recall templeRecall) uint32 {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.byMember == nil {
		b.byMember = make(map[string]templeRecall)
	}
	b.lastSerial++
	if b.lastSerial == 0 {
		b.lastSerial++
	}
	recall.serial = b.lastSerial
	b.byMember[partySummonKey(division, name)] = recall
	return recall.serial
}

/*
================
pending

Reports a recall still inside its answer window.
================
*/
func (b *templeRecallBook) pending(division, name string, nowMs int64) bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	recall, ok := b.byMember[partySummonKey(division, name)]
	return ok && nowMs <= recall.expiresMs
}

/*
================
take

Consumes the member's recall when the answer echoes its serial. Any other
serial is left alone (a forged or stale answer changes nothing), as the
ShardManager drops an answer it holds no request for; an expired one is
consumed and reports false: the answer came too late to act on.
================
*/
func (b *templeRecallBook) take(division, name string, serial uint32, nowMs int64) (templeRecall, bool) {
	b.mu.Lock()
	defer b.mu.Unlock()
	key := partySummonKey(division, name)
	recall, ok := b.byMember[key]
	if !ok || recall.serial != serial {
		return templeRecall{}, false
	}
	delete(b.byMember, key)
	return recall, nowMs <= recall.expiresMs
}

/*
================
drop

Forgets every recall the named character leads or holds (their session
ended: a fresh client shows no prompt), inside this division only.
Reports whether one dropped.
================
*/
func (b *templeRecallBook) drop(division, name string) bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	prefix := division + ":"
	dropped := false
	for key, recall := range b.byMember {
		if !strings.HasPrefix(key, prefix) {
			continue
		}
		if key == partySummonKey(division, name) || strings.EqualFold(recall.leaderName, name) {
			delete(b.byMember, key)
			dropped = true
		}
	}
	return dropped
}

/*
================
DropTempleRecall

Forgets the recalls the character leads or holds. Wiring calls it from
the session hooks, like the other lanes' drops.
================
*/
func (rt *Runtime) DropTempleRecall(division, name string) bool {
	return rt.templeRecalls.drop(division, name)
}

/*
================
templeAttendantInRange

The NPC request's own validation: the object is an NPC visible to this
viewer, inside the class's hit range, and its service set holds the
option the conversation belongs to.
================
*/
func (rt *Runtime) templeAttendantInRange(division string, c *enterworld.Character, gid uint32, service uint8) bool {
	npc, ok := rt.npcForCurrentViewer(division, c, gid)
	if !ok || !rt.npcWithinHitRange(division, c, npc) {
		return false
	}
	return npc.Services.Has(service)
}

/*
================
templeRecallLayer

The Forgotten World layer the leader stands in: a live type-1 lease whose
definition carries a temple level band. Anything else is not a place this
conversation recalls into. The caller holds the division lock.
================
*/
func (rt *Runtime) templeRecallLayer(division string, c *enterworld.Character) (partySummonLayer, bool) {
	layer, ok := rt.partySummonLeaderLayer(division, c)
	if !ok || !layer.hasBand {
		return partySummonLayer{}, false
	}
	return layer, true
}

/*
================
templeCooldownMinutes

The remaining GROUP_INS_GOD keeper time in whole minutes, rounded up, or
0 when none. The client's status cell shows it beside the row (claim
3.1).
================
*/
func templeCooldownMinutes(c *enterworld.Character, nowMs int64) uint16 {
	cooldown := c.InstanceGroupCooldowns[temple.Group]
	if cooldown.ExpiryUnixMs <= nowMs {
		return 0
	}
	minutes := (cooldown.ExpiryUnixMs - nowMs + 59_999) / 60_000
	if minutes > 0xffff {
		return 0xffff
	}
	return uint16(minutes)
}

/*
================
templeRecallLevel

The level byte the roster row carries.
================
*/
func templeRecallLevel(c *enterworld.Character) uint8 {
	level := int64(1)
	if c.Level != nil {
		level = *c.Level
	}
	if level < 0 {
		return 0
	}
	if level > 255 {
		return 255
	}
	return uint8(level)
}

/*
================
HandleTempleAttendantExit

0x751D {u32 npcGid}, claim 2, from the Forgotten World's exit or the Cave
of Discipline's: the NPC first, then the instance state, then
death, a summoned transport and a stall or exchange, in the native order.
The port reads native's motion-state test as the stall/exchange busy
state. A successful return lands the character on its anchor.
================
*/
func (rt *Runtime) HandleTempleAttendantExit(division string, c *enterworld.Character, payload []byte) OpResult {
	r := wire.NewReader(payload)
	gid, err := r.U32()
	if err != nil || r.Done() != nil || c == nil {
		return OpResult{}
	}
	unlock := rt.lockDivision(division)
	defer unlock()
	nowMs := rt.Now().UnixMilli()
	// Port-only switches: off answers the instance refusal, since an exit
	// never stands in a layer its switch did not open.
	if !monster.ForgottenWorldEntryEnabled() && !siegedungeon.Enabled() {
		return templeAttendantRefusal(opTempleAttendantExitResult, templeRecallGeneric)
	}
	if !rt.templeAttendantInRange(division, c, gid, simulation.NpcServiceInstanceExit) &&
		!rt.templeAttendantInRange(division, c, gid, simulation.NpcServiceSiegeTeleport) {
		return templeAttendantRefusal(opTempleAttendantExitResult, templeRecallNoAttendant)
	}
	if c.World == nil || c.World.InstanceReturn == nil {
		return templeAttendantRefusal(opTempleAttendantExitResult, templeRecallGeneric)
	}
	if !enterworld.CharacterAlive(c) {
		return templeAttendantRefusal(opTempleAttendantExitResult, templeRecallDead)
	}
	if rt.transportSummoned(c) {
		return templeAttendantRefusal(opTempleAttendantExitResult, templeRecallTransport)
	}
	// Native tests the motion byte; the port's equivalent is a stall or
	// exchange, as the party summon lane reads it (finding claim 2 step 5).
	if rt.Stalls != nil && rt.Stalls.Keeping(division, c.Name) ||
		rt.Exchanges != nil && (rt.Exchanges.Trading(division, c.Name) || rt.Exchanges.Pending(division, c.Name, nowMs)) {
		return templeAttendantRefusal(opTempleAttendantExitResult, templeRecallGeneric)
	}
	if rt.returnCharacterFromInstance(division, c, rt.handlerDoors()) != instance.Success {
		return templeAttendantRefusal(opTempleAttendantExitResult, templeRecallGeneric)
	}
	return templeAttendantSuccess(opTempleAttendantExitResult)
}

/*
================
HandleTempleRecallRoster

0x7519 {u32 npcGid}, claim 3.1: the leader's party roster, one row per
online member other than the leader, in party order. Status 1 is the
leader's own layer, 3 every refusal except the cooldown (native keeps the
cooldown out of the status), 2 otherwise.
================
*/
func (rt *Runtime) HandleTempleRecallRoster(division string, c *enterworld.Character, payload []byte) OpResult {
	r := wire.NewReader(payload)
	gid, err := r.U32()
	if err != nil || r.Done() != nil || c == nil {
		return OpResult{}
	}
	unlock := rt.lockDivision(division)
	defer unlock()
	nowMs := rt.Now().UnixMilli()
	if !monster.ForgottenWorldEntryEnabled() || !rt.templeAttendantInRange(division, c, gid, simulation.NpcServiceRecallParty) {
		return templeAttendantRefusal(opTempleRecallRosterResult, templeRecallNoAttendant)
	}
	layer, ok := rt.templeRecallLayer(division, c)
	if !ok {
		return templeAttendantRefusal(opTempleRecallRosterResult, templeRecallNoAttendant)
	}
	party := rt.rewardPartyOf(division, enterworld.ObjectIDForCharacter(c))
	if party == nil {
		return templeAttendantRefusal(opTempleRecallRosterResult, templeRecallNotParty)
	}
	if party.LeaderID != enterworld.ObjectIDForCharacter(c) {
		return templeAttendantRefusal(opTempleRecallRosterResult, templeRecallNotLeader)
	}
	if len(party.Members) < 2 {
		return templeAttendantRefusal(opTempleRecallRosterResult, templeRecallGeneric)
	}
	rows := make([]templeRecallRow, 0, len(party.Members)-1)
	for _, memberGid := range party.Members {
		if memberGid == party.LeaderID {
			continue
		}
		member := rt.findCharacterByGid(division, memberGid)
		if member == nil {
			continue // offline: the port holds no name for them
		}
		row := templeRecallRow{
			gid:             memberGid,
			status:          templeRecallPossible,
			level:           templeRecallLevel(member),
			cooldownMinutes: templeCooldownMinutes(member, nowMs),
		}
		if layer.residents[member.Name] {
			row.status = templeRecallInLayerByte
		} else if rt.recallMemberRefusal(division, member, layer.lease, nowMs, false) != 0 {
			row.status = templeRecallImpossible
		}
		rows = append(rows, row)
	}
	return OpResult{Frames: []wire.Frame{{
		Opcode:  opTempleRecallRosterResult,
		Payload: templeRecallRosterBody(rows),
	}}}
}

/*
================
HandleTempleRecallPick

0x751B {u32 memberGid}, claims 3.2 and 3.3: the leader's checks first (the
NPC is not re-checked natively), then the member's gates, in native order.
A success stores the pending recall, prompts the member and answers the
leader {1}.
================
*/
func (rt *Runtime) HandleTempleRecallPick(division string, c *enterworld.Character, payload []byte) OpResult {
	r := wire.NewReader(payload)
	memberGid, err := r.U32()
	if err != nil || r.Done() != nil || c == nil {
		return OpResult{}
	}
	unlock := rt.lockDivision(division)
	defer unlock()
	nowMs := rt.Now().UnixMilli()
	if !monster.ForgottenWorldEntryEnabled() {
		return templeAttendantRefusal(opTempleRecallPickResult, templeRecallNoAttendant)
	}
	layer, ok := rt.templeRecallLayer(division, c)
	if !ok {
		return templeAttendantRefusal(opTempleRecallPickResult, templeRecallNoAttendant)
	}
	leaderGid := enterworld.ObjectIDForCharacter(c)
	party := rt.rewardPartyOf(division, leaderGid)
	if party == nil {
		return templeAttendantRefusal(opTempleRecallPickResult, templeRecallNotParty)
	}
	if party.LeaderID != leaderGid {
		return templeAttendantRefusal(opTempleRecallPickResult, templeRecallNotLeader)
	}
	if memberGid == leaderGid {
		return templeAttendantRefusal(opTempleRecallPickResult, templeRecallNoAttendant)
	}
	if len(party.Members) < 2 {
		return templeAttendantRefusal(opTempleRecallPickResult, templeRecallGeneric)
	}
	if !slices.Contains(party.Members, memberGid) {
		return templeAttendantRefusal(opTempleRecallPickResult, templeRecallNoAttendant)
	}
	member := rt.findCharacterByGid(division, memberGid)
	if member == nil {
		return templeAttendantRefusal(opTempleRecallPickResult, templeRecallNoAttendant)
	}
	if layer.residents[member.Name] {
		return templeAttendantRefusal(opTempleRecallPickResult, templeRecallInLayer)
	}
	if code := rt.recallMemberRefusal(division, member, layer.lease, nowMs, true); code != 0 {
		return templeAttendantRefusal(opTempleRecallPickResult, code)
	}
	// Claim 3.2: native draws rand() % count from the world's start list
	// (_RefInstance_World_Start_Pos). Every Forgotten World world has
	// exactly one row there, the same point per family that temple.Entry
	// holds, so the authored start is the native pick.
	_, start, placed := temple.Entry(int(layer.lease.ID.Definition()))
	if !placed {
		return templeAttendantRefusal(opTempleRecallPickResult, templeRecallGeneric)
	}
	entry := simulation.Spawn{RegionID: start.RegionID, X: start.X, Y: start.Y, Z: start.Z}
	serial := rt.templeRecalls.put(division, member.Name, templeRecall{
		leaderName: c.Name,
		leaderGid:  leaderGid,
		lease:      layer.lease,
		entry:      entry,
		expiresMs:  nowMs + templeRecallAnswerMs,
	})
	if rt.PushCharacterFrames != nil {
		rt.PushCharacterFrames(division, member.Name, []wire.Frame{{
			Opcode:  opTempleRecallPrompt,
			Payload: templeRecallPromptBody(serial, leaderGid, c.Name),
		}})
	}
	return templeAttendantSuccess(opTempleRecallPickResult)
}

/*
================
HandleTempleRecallAnswer

0x751C {u32 serial, u32 ownGid, u8 accept}, claims 3.4, 3.5 and 6:
consumes the member's recall. The leader is told nothing after an accept,
a decline or a lapse: the ShardManager hands an accept to the member's
server alone and drops a decline. A decline moves nothing. An accept
re-checks the party, the leader's layer and the member's gates before the
move, and answers the member {1} or {2, code}.
================
*/
func (rt *Runtime) HandleTempleRecallAnswer(division string, c *enterworld.Character, payload []byte) OpResult {
	r := wire.NewReader(payload)
	serial, err := r.U32()
	if err != nil {
		return OpResult{}
	}
	ownGid, err := r.U32()
	if err != nil {
		return OpResult{}
	}
	accept, err := r.U8()
	if err != nil || r.Done() != nil || c == nil {
		return OpResult{}
	}
	if ownGid != enterworld.ObjectIDForCharacter(c) {
		return OpResult{}
	}
	unlock := rt.lockDivision(division)
	defer unlock()
	// Port-only switch: the layer may be open under SRO_CAP110_TEMPLE
	// while the entry switch is off, and then the conversation is inert.
	if !monster.ForgottenWorldEntryEnabled() {
		return OpResult{}
	}
	recall, ok := rt.templeRecalls.take(division, c.Name, serial, rt.Now().UnixMilli())
	if !ok {
		return OpResult{}
	}
	if accept != 1 {
		return OpResult{}
	}
	member := rt.findCharacter(division, c.Name)
	if member == nil {
		return templeAttendantRefusal(opTempleRecallAnswerResult, templeRecallGeneric)
	}
	if !rt.templeRecallAcceptEligible(division, member, recall) {
		return templeAttendantRefusal(opTempleRecallAnswerResult, templeRecallGeneric)
	}
	nowMs := rt.Now().UnixMilli()
	if code := rt.recallMemberRefusal(division, member, recall.lease, nowMs, true); code != 0 {
		return templeAttendantRefusal(opTempleRecallAnswerResult, code)
	}
	status, frames := rt.enterTempleLayer(division, member, recall.lease, recall.entry)
	if status != instance.Success {
		return templeAttendantRefusal(opTempleRecallAnswerResult, templeRecallGeneric)
	}
	return OpResult{Frames: append(frames, templeAttendantSuccess(opTempleRecallAnswerResult).Frames...)}
}

/*
================
templeRecallAcceptEligible

The answer-time re-check: the member still belongs to the inviting
leader's party, the leader still leads it and still stands in the recall's
layer. It deliberately does not repeat the member-side gates: those run
next through recallMemberRefusal, so a member who meanwhile entered this
layer reads 0x1C35 and one in another instance 0x1C37, not a generic 2.
The caller holds the division lock.
================
*/
func (rt *Runtime) templeRecallAcceptEligible(division string, member *enterworld.Character, recall templeRecall) bool {
	leader := rt.findCharacter(division, recall.leaderName)
	if leader == nil || instance.ID(domain.CharacterWorldInstance(leader)) != recall.lease.ID {
		return false
	}
	party := rt.rewardPartyOf(division, enterworld.ObjectIDForCharacter(member))
	return party != nil && party.LeaderID == recall.leaderGid
}

/*
================
recallMemberRefusal

One member's recall gates, in the native member-side order (claim 3.3).
The keeper cooldown is checked first when checkCooldown is set, so the
pick and the answer keep native's order; the roster passes false and reads
every remaining gate, which is how a member who also fails a real gate
still reads Impossible there. Free battle answers 0x1C38, the native
battle-state line; the shared layer admission folds the same state into
the gate's outfit code, so it runs without that arm. The caller holds the
division lock.
================
*/
func (rt *Runtime) recallMemberRefusal(division string, member *enterworld.Character, layer instance.Lease, nowMs int64, checkCooldown bool) uint16 {
	if rt.Monsters == nil {
		return templeRecallGeneric
	}
	live, open := rt.Monsters.PopulationLease(division, layer.ID)
	if !open || live != layer {
		return templeRecallGeneric
	}
	if checkCooldown && rt.templeKeeperRefuses(division, member, layer, nowMs) {
		return templeRecallCooldown
	}
	if instance.ID(domain.CharacterWorldInstance(member)) == layer.ID {
		return templeRecallInLayer
	}
	if member.World != nil && member.World.InstanceReturn != nil || templeRecallFromInstanceWorld(member) {
		return templeRecallInstance
	}
	if rt.Monsters.CheckPopulationTransfer(division, layer.ID, false) == instance.PlayerLimitReached {
		return templeRecallFull
	}
	if code := rt.templeLayerAdmission(division, member, layer, nowMs, false, false); code != 0 {
		return 0x1c00 | uint16(code)
	}
	if rt.inFreeBattle(member) {
		return templeRecallBattle
	}
	if member.GuildID != nil && len(rt.GuildWars.Wars(division, *member.GuildID)) > 0 {
		return templeRecallGuild
	}
	if !enterworld.CharacterAlive(member) {
		return templeRecallDead
	}
	if rt.Stalls != nil && rt.Stalls.Keeping(division, member.Name) ||
		rt.Exchanges != nil && (rt.Exchanges.Trading(division, member.Name) || rt.Exchanges.Pending(division, member.Name, nowMs)) ||
		rt.partySummons.pending(division, member.Name, nowMs) ||
		rt.instanceInvites.pending(division, member.Name, nowMs) ||
		rt.ProposalPending != nil && rt.ProposalPending(division, member.Name) ||
		rt.templeRecalls.pending(division, member.Name, nowMs) {
		return templeRecallBusy
	}
	return 0
}

/*
================
templeRecallFromInstanceWorld

Claim 3.3's second 0x1C37 test: the member's current game world must be
_RefGame_World.Type 0. Native looks the member's world id up in its
game-world table and refuses when the row's Type byte is set; only the open
world and the fortress worlds are type 0. An id the catalog does not know
counts as the open world.
================
*/
func templeRecallFromInstanceWorld(member *enterworld.Character) bool {
	definition, ok := enterworld.WorldDefinition(member)
	return ok && definition.NativeType != 0
}

//============================================================================
// THE WIRE
//============================================================================

/*
================
templeRecallRow

One roster row: the member, the native status byte, and the cooldown the
client prints beside it.
================
*/
type templeRecallRow struct {
	gid             uint32
	status          uint8
	level           uint8
	cooldownMinutes uint16
}

/*
================
templeRecallRosterBody

The roster reply, native shape: {u8 1, u8 n, n x {u32 gid, u8 status,
u8 level, u16 cooldownMinutes}}.
================
*/
func templeRecallRosterBody(rows []templeRecallRow) []byte {
	w := wire.NewWriter(2 + 8*len(rows)).U8(1).U8(uint8(len(rows)))
	for _, row := range rows {
		w.U32(row.gid).U8(row.status).U8(row.level).U16(row.cooldownMinutes)
	}
	return w.Payload()
}

/*
================
templeRecallPromptBody

The member's prompt, native shape (claim 6): {u32 serial, u32 leaderGid,
u32 5, string leaderName}. The serial is the pending request's number,
which the answer echoes; the client stores the leader's id and never reads
it, and drops the 5. The name is the u16-length ASCII string the v1.150
reader already reads, as the party summon prompt writes its leader name.
================
*/
func templeRecallPromptBody(serial, leaderGid uint32, leaderName string) []byte {
	return wire.NewWriter(14 + len(leaderName)).
		U32(serial).U32(leaderGid).U32(templeRecallPromptKind).
		U16(uint16(len(leaderName))).Bytes([]byte(leaderName)).Payload()
}

/*
================
templeAttendantSuccess

The success result: {u8 1}.
================
*/
func templeAttendantSuccess(opcode uint16) OpResult {
	return OpResult{Frames: []wire.Frame{{Opcode: opcode, Payload: []byte{1}}}}
}

/*
================
templeAttendantRefusal

The refused result: {u8 2, u16 code} in the native 0x1Cxx vocabulary.
================
*/
func templeAttendantRefusal(opcode uint16, code uint16) OpResult {
	return OpResult{Frames: []wire.Frame{{
		Opcode:  opcode,
		Payload: wire.NewWriter(3).U8(2).U16(code).Payload(),
	}}}
}
