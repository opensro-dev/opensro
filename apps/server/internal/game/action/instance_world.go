/*
===========================================================================

instance_world.go - instanced worlds: layers on demand, transfers, returns

One owner for the lifetime of an instanced (type-1) world layer above the
population registry: OpenInstanceWorld allocates a layer and tracks it,
TransferCharacterToInstance records a return anchor and relocates one
character into the layer, ReturnCharacterFromInstance brings a character
back to its anchor, CloseInstanceWorld evacuates a layer and releases it,
and tickInstanceWorlds closes tracked layers whose deadline passed and
releases retiring populations once they are empty of characters.

The population registry (world/simulation) owns layers, membership and
monster state; this lane owns which layers a programme opened and when
they end. Character movement is relocation.go's: a transfer is a
relocation whose destination world is the instance layer, so poses, pets
and re-entry frames behave exactly like a GM warp, and the anchor rides
the same character record the relocation already rewrites.

The return anchor (domain.InstanceReturnAnchor, schema 29) is written in
its own committed update before the relocation runs and cleared again if
the move fails, so a stored anchor always names a character that actually
entered. A present anchor is also the refusal for a second transfer:
programmes do not nest, and the original return point is never
overwritten.

===========================================================================
*/
package action

import (
	"crypto/rand"
	"encoding/binary"
	"sort"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
)

// instanceCloseWarningMinuteMs is one minute on the layer clock: the
// close alert carries whole minutes, as the native rows are minute
// multiples (#5284).
const instanceCloseWarningMinuteMs int64 = 60 * 1000

/*
================
InstanceOpenRequest

One demand for an instanced world layer. DeadlineMs is absolute on the
runtime clock (the millisecond domain TickHook receives); zero means the
layer ends only when its owner closes it.
================
*/
type InstanceOpenRequest struct {
	Division      string
	Definition    instance.DefinitionID
	DeadlineMs    int64
	EmptyRemainMs int64
	// CloseWarningsMs are the remaining-time marks (descending) at which
	// the layer's residents are warned that it will close: the native
	// disappearance rows of the layer's group, handed over at open as
	// native layer creation hands them to the layer (#5284). Empty means
	// the layer closes without warning.
	CloseWarningsMs []int64
}

/*
================
InstanceTransferResult

The outcome of one character's party transfer. A party transfer has no
single status: every member is answered individually, so a member who
stays behind never hides inside a party-wide success.
================
*/
type InstanceTransferResult struct {
	Gid    uint32
	Name   string // empty when the member is not online to be named
	Status instance.Status
}

/*
================
trackedInstanceWorld

A layer OpenInstanceWorld opened and this lane still owns. The lease pins
the layer generation: a released and reallocated layer with the same ID
is a different world, and the stale record can neither close nor release
it. Tracking is process-local, like the leases themselves.
================
*/
type trackedInstanceWorld struct {
	lease         instance.Lease
	deadlineMs    int64
	allocation    uint64
	emptyRemainMs int64
	emptySinceMs  int64
	// closeWarningsMs is the normalized (descending, distinct) form of
	// the open request's marks; closeWarningsSent counts how many the
	// tick has already fired or skipped past (#5284).
	closeWarningsMs   []int64
	closeWarningsSent int
}

/*
================
instanceWorldKey
================
*/
type instanceWorldKey struct {
	division string
	id       instance.ID
}

/*
================
OpenInstanceWorld

Opens one layer of an instanced definition on demand and tracks it until
it is released. Permanent (type-0) definitions are opened at boot, never
here. Layers are a finite authored resource: when every layer is in use
the answer is AllocationFull and the caller decides what its programme
does with a refused opening.
================
*/
func (rt *Runtime) OpenInstanceWorld(req InstanceOpenRequest) (instance.Lease, instance.Status) {
	if rt.Monsters == nil {
		return instance.Lease{}, instance.MissingWorld
	}
	definition, ok := instance.Lookup(req.Definition)
	if !ok {
		return instance.Lease{}, instance.MissingWorld
	}
	if definition.NativeType == 0 {
		return instance.Lease{}, instance.InvalidLayer
	}
	// Port choice: native records the layer; the port adds an allocation
	// nonce because packed IDs are reused (research/findings/forgotten-world-entry-v1188.md claim 6).
	// This identity is stored on the tracked allocation, never derived
	// from the process-local Lease.Generation.
	var nonce [8]byte
	for binary.LittleEndian.Uint64(nonce[:]) == 0 {
		if _, err := rand.Read(nonce[:]); err != nil {
			return instance.Lease{}, instance.MissingWorld
		}
	}
	lease, opened := rt.Monsters.OpenInstanceLayer(req.Division, req.Definition)
	if !opened {
		return instance.Lease{}, instance.AllocationFull
	}
	rt.instanceWorlds.Store(instanceWorldKey{division: req.Division, id: lease.ID},
		&trackedInstanceWorld{lease: lease, deadlineMs: req.DeadlineMs, allocation: binary.LittleEndian.Uint64(nonce[:]),
			emptyRemainMs: req.EmptyRemainMs, emptySinceMs: rt.Now().UnixMilli(),
			closeWarningsMs: normalizeCloseWarnings(req.CloseWarningsMs)})
	rt.instanceEvent(InstanceEventSetup, req.Division, req.Definition, lease.ID, nil, false)
	return lease, instance.Success
}

/*
================
TransferCharacterToInstance

Moves one admitted character into an opened instance layer at entry: the
character's current world and live pose are recorded as the return anchor
first, then the relocation runs. Capacity is honoured exactly (no
bypass): a full layer answers PlayerLimitReached and the character does
not move. A character already inside a programme (anchor present, or
already in the destination) is refused AlreadyMember, so the recorded
return point always names where the character entered from.
================
*/
func (rt *Runtime) TransferCharacterToInstance(division string, c *enterworld.Character, lease instance.Lease, entry simulation.Spawn) instance.Status {
	unlock := rt.lockDivision(division)
	defer unlock()
	return rt.transferCharacterToInstance(division, c, lease, entry)
}

/*
================
transferCharacterToInstance

The caller holds the division lock.
================
*/
func (rt *Runtime) transferCharacterToInstance(division string, c *enterworld.Character, lease instance.Lease, entry simulation.Spawn) instance.Status {
	return rt.transferCharacterToInstanceAdmitted(division, c, lease, entry, nil)
}

/*
================
transferCharacterToInstanceAdmitted - admission writes share the relocation commit.
================
*/
func (rt *Runtime) transferCharacterToInstanceAdmitted(division string, c *enterworld.Character, lease instance.Lease, entry simulation.Spawn, admit func() bool) instance.Status {
	if rt.Monsters == nil || c == nil {
		return instance.NotMember
	}
	if _, admitted := rt.EntryPopulationLease(division, c.Name); !admitted {
		return instance.NotMember
	}
	current := instance.ID(domain.CharacterWorldInstance(c))
	if current == lease.ID {
		return instance.AlreadyMember
	}
	if c.World != nil && c.World.InstanceReturn != nil {
		return instance.AlreadyMember
	}
	if status := rt.checkInstanceDestination(division, lease); status != instance.Success {
		return status
	}
	nowMs := rt.Now().UnixMilli()
	pose := rt.liveSpawn(simulation.WorldKey(division, c.Name), c, nowMs)
	anchor := domain.InstanceReturnAnchor{
		PackedInstance: uint32(current),
		RegionID:       pose.RegionID,
		X:              float32(pose.X),
		Y:              float32(pose.Y),
		Z:              float32(pose.Z),
		Angle:          pose.Angle,
	}
	if !rt.deps.Update(c, "instance-return-anchor", func() bool {
		if c.DeletePending {
			return false
		}
		if c.World == nil {
			c.World = &domain.CharacterWorld{}
		}
		c.World.InstanceReturn = &anchor
		return true
	}) {
		return instance.NotMember
	}
	if !rt.relocateCharacter(division, c, "instance-transfer", func() (travelPoint, bool) {
		if admit != nil && !admit() {
			return travelPoint{}, false
		}
		return travelPoint{spawn: entry, world: lease.ID}, true
	}) {
		// The relocation rolled its own writes back; the anchor was an
		// earlier commit, so clear exactly the anchor written above.
		rt.deps.Update(c, "instance-return-anchor-clear", func() bool {
			if c.World != nil && c.World.InstanceReturn != nil && *c.World.InstanceReturn == anchor {
				c.World.InstanceReturn = nil
			}
			return true
		})
		return instance.NotMember
	}
	rt.reportInstanceEntry(division, c, lease)
	return instance.Success
}

/*
================
checkInstanceDestination

Both first entry and a passage must honour the live generation and capacity.
================
*/
func (rt *Runtime) checkInstanceDestination(division string, lease instance.Lease) instance.Status {
	live, open := rt.Monsters.PopulationLease(division, lease.ID)
	if !open || live != lease {
		return instance.MissingLayer
	}
	return rt.Monsters.CheckPopulationTransfer(division, lease.ID, false)
}

/*
================
reportInstanceEntry
================
*/
func (rt *Runtime) reportInstanceEntry(division string, c *enterworld.Character, lease instance.Lease) {
	rt.noteInstanceOccupancy(division, lease)
	rt.instanceEvent(InstanceEventEnter, division, lease.ID.Definition(), lease.ID, c, false)
	// The entered character is now fully in - equipment, companions
	// and quest state loaded - so the post-entry checkpoint follows
	// the enter at once: a programme validates the entry conditions
	// there, before any update tick reaches it.
	rt.instanceEvent(InstanceEventActivated, division, lease.ID.Definition(), lease.ID, c, false)
}

/*
================
clearStrandedInstanceReturn

A fresh entry's repair of a return anchor a crash stranded. The anchor
means "inside a programme", but its writes are separate commits: the
transfer commits it before the relocation, and a return (an instance
close, the Battle Arena's reconciliation) commits the move first and
clears the anchor afterwards, on the tick's batch. A process killed
between the two leaves a record standing in the open world with an
anchor, and every programme then refuses the character as already
inside one (TransferCharacterToInstance answers AlreadyMember, the
arenas never field them), with nothing ever clearing it. No transfer
can be in flight for a character not yet admitted, and no programme
keeps a character in a permanent world, so the anchor there is a leftover
and goes. A resumed socket keeps its live state untouched. Runs after
the programmes' own recoveries (world_admission.go), which bring a
record still inside a layer home through its anchor first. The caller
holds the division door.
================
*/
func (rt *Runtime) clearStrandedInstanceReturn(division string, c *enterworld.Character) {
	if c == nil || c.World == nil || c.World.InstanceReturn == nil {
		return
	}
	if !permanentWorld(instance.ID(domain.CharacterWorldInstance(c))) {
		return
	}
	if _, admitted := rt.characterAdmissions.Load(simulation.WorldKey(division, c.Name)); admitted {
		return
	}
	rt.deps.Update(c, "instance-return-anchor-stranded", func() bool {
		if c.World != nil {
			c.World.InstanceReturn = nil
		}
		return true
	})
}

/*
================
dropOldReturn

Drops the return anchor of a character who left a match, unless they entered
another instance since: that anchor is their way out of it. Runs inside the
character's store door.
================
*/
func dropOldReturn(c *enterworld.Character) bool {
	if c.World == nil || !permanentWorld(instance.ID(domain.CharacterWorldInstance(c))) {
		return false
	}
	c.World.InstanceReturn = nil
	return true
}

/*
================
ReturnCharacterFromInstance

Brings one character back to the world and pose its transfer anchor
recorded, and clears the anchor. A character with no anchor was never
transferred by this lane and is answered NotMember. The return itself is
a relocation, so it inherits the permanent-return capacity posture: a
return never queues behind a layer's player limit.
================
*/
func (rt *Runtime) ReturnCharacterFromInstance(division string, c *enterworld.Character) instance.Status {
	unlock := rt.lockDivision(division)
	defer unlock()
	return rt.returnCharacterFromInstance(division, c, rt.handlerDoors())
}

/*
================
returnCharacterFromInstance

The caller holds the division lock.
================
*/
func (rt *Runtime) returnCharacterFromInstance(division string, c *enterworld.Character, doors characterDoors) instance.Status {
	if c == nil || c.World == nil || c.World.InstanceReturn == nil {
		return instance.NotMember
	}
	anchor := *c.World.InstanceReturn
	world := instance.ID(anchor.PackedInstance)
	if world == 0 {
		world = instance.ID(domain.DefaultWorldInstance)
	}
	entry := simulation.Spawn{
		RegionID: anchor.RegionID,
		X:        float64(anchor.X),
		Y:        float64(anchor.Y),
		Z:        float64(anchor.Z),
		Angle:    anchor.Angle,
	}
	return rt.returnCharacterFromInstanceTo(division, c, travelPoint{spawn: entry, world: world}, "instance-return", doors)
}

/*
================
returnCharacterFromInstanceTo

Brings one transferred character out of its instance to a chosen point
(its anchor, or a quest exit gate's destination), clears the anchor and
reports the leave. The caller holds the division lock.
================
*/
func (rt *Runtime) returnCharacterFromInstanceTo(division string, c *enterworld.Character, point travelPoint, label string, doors characterDoors) instance.Status {
	if c == nil || c.World == nil || c.World.InstanceReturn == nil {
		return instance.NotMember
	}
	leaving := instance.ID(domain.CharacterWorldInstance(c))
	if !rt.relocateCharacter(division, c, label, func() (travelPoint, bool) {
		return point, true
	}) {
		return instance.NotMember
	}
	// The relocation's own commit already carried the move; clearing
	// the anchor is bookkeeping nothing after this reads, so the lane
	// chooses its timing: a request answers through the immediate
	// door, an instance close on the tick defers it into the batch
	// (#3099).
	doors.update(c, "instance-return-anchor-clear", func() bool {
		if c.World != nil {
			c.World.InstanceReturn = nil
		}
		return true
	})
	if lease, open := rt.Monsters.PopulationLease(division, leaving); open {
		rt.noteInstanceOccupancy(division, lease)
	}
	rt.instanceEvent(InstanceEventLeave, division, leaving.Definition(), leaving, c, false)
	return instance.Success
}

/*
================
TransferPartyToInstance

Moves the leader's party into the layer at entry: the leader first, then
every online member standing in the leader's world, each under their own
recorded anchor (a party returns scattered to where its members stood,
which is where each of them entered from). Members who are offline or in
another world stay behind and are answered NotMember in their own result;
nothing about their state changes.
================
*/
func (rt *Runtime) TransferPartyToInstance(division string, leader *enterworld.Character, lease instance.Lease, entry simulation.Spawn) []InstanceTransferResult {
	if leader == nil {
		return nil
	}
	unlock := rt.lockDivision(division)
	defer unlock()
	return rt.transferPartyToInstance(division, leader, lease, entry)
}

/*
================
transferPartyToInstance

TransferPartyToInstance with the division lock already held (a gate
request handler runs inside it).
================
*/
func (rt *Runtime) transferPartyToInstance(division string, leader *enterworld.Character, lease instance.Lease, entry simulation.Spawn) []InstanceTransferResult {
	leaderGid := enterworld.ObjectIDForCharacter(leader)
	leaderWorld := instance.ID(domain.CharacterWorldInstance(leader))
	results := []InstanceTransferResult{{
		Gid:    leaderGid,
		Name:   leader.Name,
		Status: rt.transferCharacterToInstance(division, leader, lease, entry),
	}}
	party := rt.rewardPartyOf(division, leaderGid)
	if party == nil {
		return results
	}
	members := append([]uint32(nil), party.Members...)
	sort.Slice(members, func(i, j int) bool { return members[i] < members[j] })
	for _, gid := range members {
		if gid == leaderGid {
			continue
		}
		result := InstanceTransferResult{Gid: gid, Status: instance.NotMember}
		if member := rt.findCharacterByGid(division, gid); member != nil {
			result.Name = member.Name
			if instance.ID(domain.CharacterWorldInstance(member)) == leaderWorld {
				result.Status = rt.transferCharacterToInstance(division, member, lease, entry)
			}
		}
		results = append(results, result)
	}
	return results
}

/*
================
CloseInstanceWorld

Ends a tracked layer: retirement begins, every resident this lane
transferred in is relocated back to their anchor, and the population is
released once no character remains inside. A resident without an anchor
(entered outside this lane) is never stranded by destroying the world
under them: the layer stays tracked and retiring, and the tick keeps
trying until they leave.
================
*/
func (rt *Runtime) CloseInstanceWorld(division string, lease instance.Lease) {
	unlock := rt.lockDivision(division)
	defer unlock()
	rt.closeInstanceWorld(division, lease)
}

/*
================
closeInstanceWorld

The caller holds the division lock.
================
*/
func (rt *Runtime) closeInstanceWorld(division string, lease instance.Lease) {
	if rt.Monsters == nil {
		return
	}
	if _, ok := rt.Monsters.BeginPopulationRetirement(division, lease); !ok {
		rt.untrackInstanceWorld(division, lease)
		return
	}
	rt.removeTempleEntryGates(division, lease)
	rt.releaseTempleTriggers(division, lease)
	rt.endTempleRun(division, lease)
	for _, name := range rt.instanceResidentNames(division, lease) {
		if c := rt.findCharacter(division, name); c != nil {
			rt.returnCharacterFromInstance(division, c, rt.tickDoors())
		}
	}
	rt.releaseInstanceWorldIfEmpty(division, lease)
}

/*
================
TickInstanceWorlds

The instance lane's tick: closes tracked layers whose deadline passed,
retries the evacuation of retiring tracked layers, and drops tracked
records whose layer was released or reallocated underneath them. Runs as
a TickHook step, so each layer is handled under its division lock like
every other character operation.
================
*/
func (rt *Runtime) tickInstanceWorlds(nowMs int64) {
	if rt.Monsters == nil {
		return
	}
	rt.expireInstanceInvites(nowMs)
	type trackedRef struct {
		key     instanceWorldKey
		tracked *trackedInstanceWorld
	}
	var tracked []trackedRef
	rt.instanceWorlds.Range(func(key, value any) bool {
		tracked = append(tracked, trackedRef{key: key.(instanceWorldKey), tracked: value.(*trackedInstanceWorld)})
		return true
	})
	sort.Slice(tracked, func(i, j int) bool {
		if tracked[i].key.division != tracked[j].key.division {
			return tracked[i].key.division < tracked[j].key.division
		}
		return tracked[i].key.id < tracked[j].key.id
	})
	for _, ref := range tracked {
		unlock := rt.lockDivision(ref.key.division)
		// The snapshot was taken before the division lock: reload the
		// record, so a layer reallocated in between (same packed id, new
		// lease) or an occupancy change is judged on its current state.
		current, exists := rt.instanceWorlds.Load(ref.key)
		if !exists || current.(*trackedInstanceWorld).lease != ref.tracked.lease {
			unlock()
			continue
		}
		ref.tracked = current.(*trackedInstanceWorld)
		live, open := rt.Monsters.PopulationLease(ref.key.division, ref.key.id)
		if !open || live != ref.tracked.lease {
			rt.untrackInstanceWorld(ref.key.division, ref.tracked.lease)
			unlock()
			continue
		}
		rt.instanceEvent(InstanceEventUpdate, ref.key.division, ref.key.id.Definition(), ref.key.id, nil, false)
		// Port choice (claim 7.1): an empty layer keeps its gate during
		// the authored empty-remain interval; its absolute deadline still
		// evacuates residents through the existing close path.
		emptyExpired := false
		if ref.tracked.emptyRemainMs > 0 {
			if len(rt.instanceResidentNames(ref.key.division, ref.tracked.lease)) > 0 {
				ref.tracked.emptySinceMs = 0
			} else if ref.tracked.emptySinceMs == 0 {
				ref.tracked.emptySinceMs = nowMs
			}
			emptyExpired = ref.tracked.emptySinceMs != 0 && nowMs-ref.tracked.emptySinceMs >= ref.tracked.emptyRemainMs
			rt.instanceWorlds.Store(ref.key, ref.tracked)
		}
		deadlinePassed := ref.tracked.deadlineMs != 0 && nowMs >= ref.tracked.deadlineMs
		if deadlinePassed || emptyExpired || rt.instanceWorldRetiring(ref.key.division, ref.tracked.lease) {
			rt.closeInstanceWorld(ref.key.division, ref.tracked.lease)
		} else if ref.tracked.closeWarningsSent < len(ref.tracked.closeWarningsMs) {
			// A layer that closes this tick evacuates instead of
			// warning; a surviving one warns at its marks (#5284).
			rt.instanceCloseWarning(ref.key.division, ref.tracked, nowMs)
		}
		unlock()
	}
	// Delayed trigger actions run after the expiry pass, so a layer closed
	// this tick drops its state before any action can land.
	rt.advanceTempleTriggers(nowMs)
}

/*
================
instanceWorldRetiring

Whether the population's retirement has begun (BeginPopulationRetirement
ran, by this lane or by the programme that owns the layer). This read does
not start retirement or change a programme's deadline: it only lets the
cleanup tick retry an evacuation that is already underway, including while
residents remain. The final-release inbox becomes pending later, at empty.
================
*/
func (rt *Runtime) instanceWorldRetiring(division string, lease instance.Lease) bool {
	retiring, _ := rt.Monsters.PopulationRetiring(division, lease)
	return retiring
}

/*
================
instanceResidentNames

The admitted characters inside one layer, by name, sorted: evacuation
order is deterministic so a close answers the same way every time.
================
*/
func (rt *Runtime) instanceResidentNames(division string, lease instance.Lease) []string {
	var names []string
	rt.characterAdmissions.Range(func(_, value any) bool {
		admission := value.(populationAdmission)
		if admission.division == division && admission.lease == lease {
			names = append(names, admission.name)
		}
		return true
	})
	sort.Strings(names)
	return names
}

/*
================
releaseInstanceWorldIfEmpty

Releases the layer's population and untracks it once no admitted
character remains inside; monsters and world state die with the
population, which is what ending an instance means.
================
*/
func (rt *Runtime) releaseInstanceWorldIfEmpty(division string, lease instance.Lease) bool {
	empty := true
	rt.characterAdmissions.Range(func(_, value any) bool {
		admission := value.(populationAdmission)
		if admission.division == division && admission.lease.ID == lease.ID {
			empty = false
			return false
		}
		return true
	})
	if !empty {
		return false
	}
	if !rt.Monsters.ReleasePopulation(division, lease) {
		return false
	}
	rt.untrackInstanceWorld(division, lease)
	return true
}

/*
================
untrackInstanceWorld

Drops the tracked record and its entry gates only while the record still
belongs to this lease: a packed id is reused, and a stale caller must not
untrack the layer that now holds the slot.
================
*/
func (rt *Runtime) untrackInstanceWorld(division string, lease instance.Lease) {
	rt.removeTempleEntryGates(division, lease)
	rt.releaseTempleTriggers(division, lease)
	rt.endTempleRun(division, lease)
	// The holder may create the next Cave of Discipline once this one ended.
	rt.Fortresses.CloseDungeon(division, lease)
	key := instanceWorldKey{division: division, id: lease.ID}
	if value, exists := rt.instanceWorlds.Load(key); exists && value.(*trackedInstanceWorld).lease == lease {
		if rt.instanceWorlds.CompareAndDelete(key, value) && lease.ID.Definition() == tombFloor5Definition {
			rt.tombFloor6Layers.Delete(key)
		}
	}
}

/*
================
instanceAllocation

Only a live tracked lifetime can match a persisted keeper. After restart
no tracked layer remains, even if the same packed slot is allocated again.
================
*/
func (rt *Runtime) instanceAllocation(division string, lease instance.Lease) uint64 {
	value, exists := rt.instanceWorlds.Load(instanceWorldKey{division: division, id: lease.ID})
	if !exists {
		return 0
	}
	tracked := value.(*trackedInstanceWorld)
	if tracked.lease != lease {
		return 0
	}
	return tracked.allocation
}

/*
================
noteInstanceOccupancy

Record the actual last leave time, rather than delaying the authored empty
clock until the next tick. The caller holds the division lock.
================
*/
func (rt *Runtime) noteInstanceOccupancy(division string, lease instance.Lease) {
	key := instanceWorldKey{division: division, id: lease.ID}
	value, exists := rt.instanceWorlds.Load(key)
	if !exists {
		return
	}
	tracked := value.(*trackedInstanceWorld)
	if tracked.lease != lease || tracked.emptyRemainMs == 0 {
		return
	}
	if len(rt.instanceResidentNames(division, lease)) == 0 {
		if tracked.emptySinceMs == 0 {
			tracked.emptySinceMs = rt.Now().UnixMilli()
		}
	} else {
		tracked.emptySinceMs = 0
	}
	rt.instanceWorlds.Store(key, tracked)
}

/*
================
normalizeCloseWarnings

The tracked form of a request's close warnings: descending, positive,
distinct. Native rows arrive sorted; normalizing here keeps a caller
from arming a warning after a nearer one has already fired (#5284).
================
*/
func normalizeCloseWarnings(marks []int64) []int64 {
	out := make([]int64, 0, len(marks))
	for _, mark := range marks {
		if mark > 0 {
			out = append(out, mark)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i] > out[j] })
	kept := out[:0]
	for _, mark := range out {
		if len(kept) == 0 || kept[len(kept)-1] != mark {
			kept = append(kept, mark)
		}
	}
	if len(kept) == 0 {
		return nil
	}
	return kept
}

/*
================
instanceCloseWarning

Sends the close warning due for one tracked layer: the freshest unsent
mark the remaining time has reached, once. A tick that jumps past
several marks (a stalled shard) warns only the nearest one, so
residents never stack stale alerts; the counter still advances past
the skipped marks. The caller holds the division lock and stores the
advanced counter (#5284).
================
*/
func (rt *Runtime) instanceCloseWarning(division string, tracked *trackedInstanceWorld, nowMs int64) {
	remainingMs := tracked.deadlineMs - nowMs
	if remainingMs <= 0 {
		return
	}
	due := int64(0)
	for tracked.closeWarningsSent < len(tracked.closeWarningsMs) && tracked.closeWarningsMs[tracked.closeWarningsSent] >= remainingMs {
		due = tracked.closeWarningsMs[tracked.closeWarningsSent]
		tracked.closeWarningsSent++
	}
	if due == 0 || rt.PushCharacterFrames == nil {
		return
	}
	frame := wire.Frame{Opcode: wire.OpEventNotice, Payload: wire.EncodeInstanceCloseNotice(uint8(due / instanceCloseWarningMinuteMs))}
	for _, name := range rt.instanceResidentNames(division, tracked.lease) {
		rt.PushCharacterFrames(division, name, []wire.Frame{frame})
	}
}
