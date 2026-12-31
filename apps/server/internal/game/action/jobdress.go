/*
===========================================================================

jobdress.go - putting a job suit on and taking it off

A job suit (3/1/7/{1 trader, 2 thief, 3 hunter}) changes job mode, so the
move that wears or removes it is not immediate. The reference server's
suit attach and detach admit the move,
remember it, start a ten-second state changer (state flag 13,
job kind 0xE) and answer nothing yet (0x189B); every observer sees the
overhead dress bar (v1.150 0x3434 [u32 gid][2][2][u8 seconds],
CICUser_SetActionProgressDurationSeconds). When the timer runs out
(state changer case 0xE) the remembered move is
validated again and carried out, and its 0xB06D answer goes out then.

Wearing admits through the native equip step and the game rule
for job suits, notice category 1:

  - no dress in progress (0x47), the socket empty (0x46), not riding (0xCA);
  - the suit's job is the player's (0x9E), the player has an alias (0x9F),
    stands in a town (0xA2, as when taking it off) and is in no party
    and has no party-matching listing (0xA0);
  - the suit's own requirements in the native equip step's order: sex
    (0x16), country (0x2F), level (0x10), job grade (0xA3);
  - then the ordinary equip requirements.

Taking it off refuses in battle (0x48), in a party or with a listing
(0xA0), outside a town (0xA2) or with a full bag (0x07). A
player who dies or travels before the timer ends keeps the old outfit,
and so does one who fights: an accepted move, entering battle either
way, a handled skill command, or a friendly skill result landing on
the wearer cancels the dress (cancelJobDress).

INFERENCE: v1.188 tests the suit's job grade from its own record layout;
v1.150 carries it as requirement type 2..4 (the job grades the tooltip
shows), checked here against the member's grade. v1.188 refuses a
mounted wearer with the code v1.150 names WEARLIMIT and gives RIDE to its
cart check; the port answers a mounted wearer with RIDE, the v1.150 text
for that case.

===========================================================================
*/

package action

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	worldgeom "opensro.online/server/internal/game/world"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	opJobDressBar uint16 = 0x3434
	// opJobDressCancel is v1.150 0x3514 [u32 gid] (75D1E0): it clears the
	// gid's action bar and, for the local player, prints
	// UIIT_MSG_STRIP_CANCEL.
	opJobDressCancel uint16 = 0x3514

	// jobSuitSlot is the job suit's equipment socket.
	jobSuitSlot uint8 = enterworld.JobSuitSlot
	// jobDressSeconds is the native 10.0 s state changer.
	jobDressSeconds = 10
	// jobActivationMs is +0x2178 = 10, counted down once a second
	// by the native state-timer tick.
	jobActivationMs = 10 * 1000
	// jobDressKind and jobDressStep are 0x3434's two lead bytes.
	jobDressKind uint8 = 2
	jobDressStep uint8 = 2

	// Category 1 notices (v1.188 0x18xx low bytes).
	jobWearErrBagFull uint8 = 0x07
	// jobDressErrCancelled answers a cancelled suit move. Client 75AA1D
	// prints category 1 code 2 as nothing, so the answer closes silently
	// and the 0x3514 line is the only text the player sees.
	jobDressErrCancelled uint8 = 0x02
	jobWearErrSwap       uint8 = 0x46
	jobWearErrPending    uint8 = 0x47
	jobWearErrBattle     uint8 = 0x48
	// UIIT_MSG_STRGERR_CANT_DETACH_FREEBATTLEITEM_IN_BATTLESTATE.
	capeStripErrBattle   uint8 = 0x77
	jobWearErrCart       uint8 = 0x5A
	jobWearErrNoPosition uint8 = 0xA2
	jobWearErrNoJob      uint8 = 0x9E
	jobWearErrNoAlias    uint8 = 0x9F
	jobWearErrParty      uint8 = 0xA0
	jobWearErrGradeLimit uint8 = 0xA3
	jobWearErrRide       uint8 = 0xCA

	// suitAnySex and suitAnyCountry are the item record values that
	// admit everyone (ReqGender 2 at +0x19C, Country 3 at +0x88).
	suitAnySex     int64 = 2
	suitAnyCountry int64 = 3
	// suitLevelSlot is the requirement quad the native equip step reads
	// for a suit's level (+0xB4/+0xB8). Its next quad (+0xBC/+0xC0) is
	// the job grade, which jobSuitGrade reads by type (INFERENCE above).
	suitLevelSlot = 0
)

/*
================
jobDress

A suit move waiting for its timer: the original request and when it is
carried out.
================
*/
type jobDress struct {
	division  string
	character *enterworld.Character
	request   wire.ItemMoveRequest
	due       int64
}

// errCodeCantActivateCart is UIIT_MSG_STRGERR_YOU_CANT_ACTIVATE_CART.
const errCodeCantActivateCart uint8 = 0x49

// errCodeThiefCartInTown is UIIT_MSG_STRGERR_ROBBER_CANT_SUMMON_CART_IN_TOWN
// (category 1, code 149): "a thief cannot summon a transport in a town".
const errCodeThiefCartInTown uint8 = 0x95

/*
================
transportJob

A trade transport (COS band 2) answers only a trader or thief in job
mode: the reference server's vehicle summon check refuses a transport
0x1849 unless the summoner's job byte is 1 (trader) or 2 (thief)
(vehicleSummonAdmission step 14); v1.150 keeps the refusal text
(UIIT_MSG_STRGERR_YOU_CANT_ACTIVATE_CART).
================
*/
func transportJob(c *enterworld.Character) bool {
	job := enterworld.DressedJob(c)
	return job == domain.JobTrader || job == domain.JobThief
}

/*
================
inventoryRowAt
================
*/
func inventoryRowAt(c *enterworld.Character, slot uint8) (enterworld.InventoryRow, bool) {
	for _, row := range c.MissionInventory {
		if row.Slot == int64(slot) {
			return row, true
		}
	}
	return enterworld.InventoryRow{}, false
}

/*
================
jobDressed

True while a job suit is worn: job mode.
================
*/
func (rt *Runtime) jobDressed(c *enterworld.Character) bool {
	return enterworld.DressedJob(c) != 0
}

/*
================
jobDressPending
================
*/
func (rt *Runtime) jobDressPending(division, name string) bool {
	_, ok := rt.jobDresses.Load(simulation.WorldKey(division, name))
	return ok
}

/*
================
jobSuitMove

True when the inventory move wears or removes a job suit.
================
*/
func jobSuitMove(c *enterworld.Character, request wire.ItemMoveRequest) bool {
	if request.MovementType != wire.MoveTypeInventory {
		return false
	}
	if request.DestSlot == jobSuitSlot {
		row, ok := inventoryRowAt(c, request.SourceSlot)
		return ok && enterworld.JobSuitJob(row.TypeFlags) != 0
	}
	if request.SourceSlot == jobSuitSlot {
		row, ok := inventoryRowAt(c, jobSuitSlot)
		return ok && enterworld.JobSuitJob(row.TypeFlags) != 0
	}
	return false
}

/*
================
jobSuitGrade

The job grade a suit requires (its requirement of type 2..4), or 0.
================
*/
func jobSuitGrade(ref *enterworld.ItemRef) int64 {
	grade := int64(0)
	for i, kind := range ref.ReqQuadTypes {
		if kind >= 2 && kind <= 4 {
			grade = max(grade, ref.ReqQuadValues[i])
		}
	}
	return grade
}

/*
================
jobSuitLevel

The level a suit requires: its first requirement quad's value when that
quad is set (type >= 0), else 0.
================
*/
func jobSuitLevel(ref *enterworld.ItemRef) int64 {
	if ref.ReqQuadTypes[suitLevelSlot] < 0 {
		return 0
	}
	return ref.ReqQuadValues[suitLevelSlot]
}

/*
================
jobSuitRequirementRefusal

The suit's own requirements in the native equip step's order (after
the game rule): sex, country, level, then job grade.
================
*/
func jobSuitRequirementRefusal(ref *enterworld.ItemRef, c *enterworld.Character) uint8 {
	level := (&characterEquipRequirements{character: c}).characterLevel()
	switch {
	case ref.RequiredSex != suitAnySex && ref.RequiredSex != int64(enterworld.NativeSexSelector1AC(c)):
		return wire.ErrCodeGenderMismatch
	case ref.Country != suitAnyCountry && ref.Country != int64(enterworld.NativeCountryByte9C(c)):
		return wire.ErrCodeCountryMismatch
	case jobSuitLevel(ref) > level:
		return wire.ErrCodeLevelRequired
	case jobSuitGrade(ref) > int64(c.Job.Grade):
		return jobWearErrGradeLimit
	}
	return 0
}

/*
================
partyOrListing

The game rule's party test (and the unequip check's): a
party, or a party-matching listing the player posted while in none
(player +0x1CD0, set by the form's reply, cleared when it goes).
================
*/
func (rt *Runtime) partyOrListing(division string, c *enterworld.Character) bool {
	if len(rt.auraParty(division, c)) != 0 {
		return true
	}
	return rt.PartyListingHeld != nil && rt.PartyListingHeld(division, c.Name)
}

/*
================
jobWearRefusal

The refusal for wearing the suit in source, or 0. The reference server's
game rule order: the suit's job (0x9E), the alias (0x9F), standing where
players may fight (0xA2), a party or listing (0xA0); then the suit's own
requirements and the ordinary equip gates.
================
*/
func (rt *Runtime) jobWearRefusal(division string, c *enterworld.Character, source uint8, now int64) uint8 {
	if _, worn := inventoryRowAt(c, jobSuitSlot); worn {
		return jobWearErrSwap
	}
	if mountedOnCOS(c) {
		return jobWearErrRide
	}
	row, _ := inventoryRowAt(c, source)
	switch {
	case enterworld.JobSuitJob(row.TypeFlags) != c.Job.Type:
		return jobWearErrNoJob
	case c.Job.Alias == "":
		return jobWearErrNoAlias
	case !rt.standsInTown(division, c, now):
		return jobWearErrNoPosition
	case rt.partyOrListing(division, c):
		return jobWearErrParty
	}
	ref, ok := rt.deps.ItemReferences().ItemRefByCodename(row.Codename)
	if !ok || ref == nil {
		return jobWearErrNoJob
	}
	if code := jobSuitRequirementRefusal(ref, c); code != 0 {
		return code
	}
	// The remaining ordinary equip gates on a trial move.
	inv := bagOf(c)
	inv.Requirements = equipRequirements(rt.deps.ItemReferences(), c, rt.guildFortressRole(division, c), rt.Now().Unix())
	if _, fault := inv.Transfer(source, jobSuitSlot, 1, 1); fault != nil {
		return fault.Code
	}
	return 0
}

/*
================
jobStripRefusal

The refusal for taking the worn suit off, or 0, in the native unequip
check's order: riding (0xCA), battle (0x48), a summoned
cart (0x5A), the job activation wait (0x47),
a party or listing (0xA0), standing where players may fight (0xA2);
then the bag.
Native's first test, on both paths, is state +6 == 7 (0x18CD). The byte
is the player's activity (state channel 2): 1 an exchange, 2 and 4
a stall, 5 and 6 an NPC's window. No code stores 7 as a constant (every
function under 6 KB scanned, 2026-12-16), so its activity is unknown, no
port state matches it, and the test has nothing to read.
================
*/
func (rt *Runtime) jobStripRefusal(division string, c *enterworld.Character, dest uint8, now int64) uint8 {
	switch {
	case mountedOnCOS(c):
		return jobWearErrRide
	case c.BattleUntilMs > now:
		return jobWearErrBattle
	case rt.summonedVehicle(c):
		return jobWearErrCart
	case rt.jobActivationPending(division, c, now):
		return jobWearErrPending
	case rt.partyOrListing(division, c):
		return jobWearErrParty
	}
	if !rt.standsInTown(division, c, now) {
		return jobWearErrNoPosition
	}
	if _, taken := inventoryRowAt(c, dest); taken || !inventory.IsBagSlot(dest, inventory.BagEnd(c)) {
		return jobWearErrBagFull
	}
	return 0
}

/*
================
standsInTown

Whether the character stands where players may not fight, the only place
a suit goes on or comes off (region record +2, IsBattleField, clear).
================
*/
func (rt *Runtime) standsInTown(division string, c *enterworld.Character, now int64) bool {
	return townRegion(rt.liveSpawn(simulation.WorldKey(division, c.Name), c, now).RegionID)
}

/*
================
townRegion

A town is a region where players may not fight (the safe zones).
================
*/
func townRegion(regionID uint16) bool {
	allowed, known := worldgeom.RegionPlayerCombat(regionID)
	return known && !allowed
}

/*
================
ThiefCargoTownBlocked

#721, the movement side of the stolen-goods rule: a thief in job mode
whose transport is summoned may not cross from a battlefield region into a
protected one. The reference server's COS region admission refuses a
COS's region change only when its owner's job state is thief (2), the
region it leaves has IsBattleField set and the one it enters has it clear
(region record +2): moving within a protected region, the Thieves' Den
included, is never refused. Thief town is one isolated protected region,
reached through its gates, so a thief walks it freely to sell; re-testing
the destination alone (#726) refused every step there. Movement asks this
rule for every region change a walk makes (thiefCargoCrossingBlocked), as
native tests each step the transport takes. INFERENCE: native refuses the
transport's own transition; the port refuses the owner's move, which the
transport follows.
================
*/
func (rt *Runtime) ThiefCargoTownBlocked(c *enterworld.Character, fromRegion, toRegion uint16) bool {
	return enterworld.DressedJob(c) == domain.JobThief && rt.summonedVehicle(c) &&
		battlefieldRegion(fromRegion) && townRegion(toRegion)
}

/*
================
ThiefCargoTownAreaEntered

#1985, port-only, not native (SRO_THIEF_CART_TOWN_AREAS, on by default):
the same thief and transport test as ThiefCargoTownBlocked, against the
town parts of regioninfo.txt that lie in battlefield regions (townarea).
Natively the rule sees regions only, so a cart reaches a town's outer
walls wherever they stand in a battlefield region.
================
*/
func (rt *Runtime) ThiefCargoTownAreaEntered(c *enterworld.Character, from, to worldgeom.RegionXZ) bool {
	return rt.ThiefCartTownAreas.Len() != 0 && enterworld.DressedJob(c) == domain.JobThief && rt.summonedVehicle(c) &&
		rt.ThiefCartTownAreas.EnteredFromBattlefield(from, to)
}

/*
================
CitySafeZoneAt

Reports whether at lies inside a non-Den city safe zone: either a protected
region other than thiefDenRegion, or a town wall rectangle in regioninfo.txt
(ThiefCartTownAreas).
================
*/
func (rt *Runtime) CitySafeZoneAt(at worldgeom.RegionXZ, thiefDenRegion uint16) bool {
	if at.RegionID != 0 && at.RegionID != thiefDenRegion && townRegion(at.RegionID) {
		return true
	}
	return rt.ThiefCartTownAreas != nil && rt.ThiefCartTownAreas.Contains(at)
}

/*
================
CitySafeZoneEntered

Reports whether moving from -> to enters or lands inside a non-Den city safe
zone (protected town region or ThiefCartTownAreas chord/point).
================
*/
func (rt *Runtime) CitySafeZoneEntered(from, to worldgeom.RegionXZ, thiefDenRegion uint16) bool {
	if rt.CitySafeZoneAt(to, thiefDenRegion) {
		return true
	}
	return rt.ThiefCartTownAreas != nil && rt.ThiefCartTownAreas.EnteredFromBattlefield(from, to)
}

/*
================
battlefieldRegion

A region whose _RefRegion.IsBattleField is set: players may fight there.
================
*/
func battlefieldRegion(regionID uint16) bool {
	allowed, known := worldgeom.RegionPlayerCombat(regionID)
	return known && allowed
}

/*
================
summonedVehicle

Natively a summoned cart or trade animal (vtable +0x2EC).
================
*/
func (rt *Runtime) summonedVehicle(c *enterworld.Character) bool {
	pet := c.ActiveCOS
	if pet == nil || !pet.Summoned {
		return false
	}
	ref, ok := rt.cosReferenceVerdict(pet)
	return ok && isVehicleCOS(ref.TidWord)
}

/*
================
startJobActivation

A worn suit is not active at once: +0x2178 = 10 (when the suit's
equip result 0x3038 goes out) holds the suit's removal (0x47) for ten
state ticks. Job attacks do not wait for it (skillrelations.go).
================
*/
func (rt *Runtime) startJobActivation(division string, c *enterworld.Character, now int64) {
	rt.jobActivations.Store(simulation.WorldKey(division, c.Name), now+jobActivationMs)
}

/*
================
jobActivationPending
================
*/
func (rt *Runtime) jobActivationPending(division string, c *enterworld.Character, now int64) bool {
	end, ok := rt.jobActivations.Load(simulation.WorldKey(division, c.Name))
	return ok && end.(int64) > now
}

/*
================
endJobActivation

Natively a hit taken ends the wait
(entering battle on being attacked). Its 0x30CF broadcast has no v1.150
handler, so nothing is sent.
================
*/
func (rt *Runtime) endJobActivation(division string, c *enterworld.Character) {
	rt.jobActivations.Delete(simulation.WorldKey(division, c.Name))
}

/*
================
jobDressBar
================
*/
func jobDressBar(c *enterworld.Character, seconds uint8) wire.Frame {
	payload := wire.NewWriter(7).U32(enterworld.ObjectIDForCharacter(c)).U8(jobDressKind).U8(jobDressStep).U8(seconds).Payload()
	return wire.Frame{Opcode: opJobDressBar, Payload: payload}
}

/*
================
beginJobDress

Admits a suit move and starts its timer. The move's own answer waits for
the timer (advanceJobDresses).
================
*/
func (rt *Runtime) beginJobDress(division string, c *enterworld.Character, request wire.ItemMoveRequest) OpResult {
	now := rt.Now().UnixMilli()
	key := simulation.WorldKey(division, c.Name)
	if rt.jobDressPending(division, c.Name) {
		return failureResult(jobWearErrPending)
	}
	var code uint8
	if request.DestSlot == jobSuitSlot {
		code = rt.jobWearRefusal(division, c, request.SourceSlot, now)
	} else {
		code = rt.jobStripRefusal(division, c, request.DestSlot, now)
	}
	if code != 0 {
		return failureResult(code)
	}
	rt.jobDresses.Store(key, jobDress{division: division, character: c, request: request, due: now + jobDressSeconds*1000})
	bar := jobDressBar(c, jobDressSeconds)
	return OpResult{Frames: []wire.Frame{bar}, Broadcast: []wire.Frame{bar}}
}

/*
================
cancelJobDress

Ends a suit move still waiting for its timer. The bar is cleared for
every observer (0x3514) and the held item move is answered with the
silent refusal, so the client's inventory lane closes and the suit
stays where it was.

The reference server clears the same state from its move handler, from
both battle entries (striking and being struck), after a skill command
is handled, and from its skill-result application, which clears it on
every player a result lands on. The port calls this from the matching
events: an accepted move (RetireMoveEffects), entering battle
(enterBattleState), a handled skill command (HandleTargetInteract),
and a non-hostile result landing on another player - an instant heal
(skill-target-heal and skill-party-heal), a heal-over-time install
(heal-over-time-install) or a timed buff (timed-target-install) - each
inside the recipient's own update door, the hostile landings already
covered by the battle entry.

INFERENCE: the cancel's own frames are the port's reading; the v1.150
client carries 0x3514 for exactly this bar (75D1E0, "Item unequip
cancelled"). The native event set above is traced. Callers hold the
division lock or the character's own update door.
================
*/
func (rt *Runtime) cancelJobDress(division string, c *enterworld.Character) {
	if c == nil {
		return
	}
	if _, ok := rt.jobDresses.LoadAndDelete(simulation.WorldKey(division, c.Name)); !ok {
		return
	}
	cancel := wire.Frame{Opcode: opJobDressCancel, Payload: wire.NewWriter(4).U32(enterworld.ObjectIDForCharacter(c)).Payload()}
	if rt.PushCharacterFrames != nil {
		rt.PushCharacterFrames(division, c.Name, append([]wire.Frame{cancel}, failureResult(jobDressErrCancelled).Frames...))
	}
	if rt.PushDivisionPeerFrames != nil {
		rt.PushDivisionPeerFrames(division, c.Name, []wire.Frame{cancel})
	}
}

/*
================
reloadJobDress

Re-enters the wearer in place after a suit goes on or comes off, so every
client re-reads the job class and alias.

INFERENCE (no direct call site found): the v1.150 client reads a
character's job class and alias only when it spawns. ItemRecord_GetJobSuitClass
(868D00) has exactly two callers, CICPlayer_OnSpawnInitialize (869160) and
CICUser_DeserializeAppearanceSpawnData (86AFB0), and the equip handler
CharacterDependentData_ApplyEquipItemSlot (596190) only raises event-guide
triggers for a suit. Without a re-spawn, the native wearer would keep the
plain name until the next teleport, which is what players report and not
what they remember from the original: a teleport right after suiting up.
The reference server's dress path (suit attach, suit move completion,
state flag 13) shows no teleport call, so the re-spawn sits behind
an item virtual this audit did not reach. The server's own in-place reload
is the skin change's: its model change sets teleport mode 3 and schedules
the restore after 1.0 s, which this reuses.
================
*/
func (rt *Runtime) reloadJobDress(division string, c *enterworld.Character, now int64, result *OpResult) {
	key := simulation.WorldKey(division, c.Name)
	here := travelPoint{spawn: rt.liveSpawn(key, c, now), world: instance.ID(domain.CharacterWorldInstance(c))}
	// Port-only, not native: SRO_JOB_DRESS_TOWN_SPAWN reloads at the
	// nearest town's spawn instead (jobdresstown.go).
	if rt.JobDressTownSpawn {
		here = rt.jobDressTownPoint(division, c, here)
	}
	var reload OpResult
	if !rt.deps.UpdateDeferred(c, "job-dress-reload", func() bool {
		return rt.startReturnCast(returnCast{division: division, character: c, row: -1, duration: skinReloadMs,
			destination: &here, now: now, mode: skinTeleportMode}, &reload)
	}) {
		return
	}
	result.Frames = append(result.Frames, reload.Frames...)
	result.Broadcast = append(result.Broadcast, reload.Broadcast...)
}

/*
================
advanceJobDresses

Carries out every suit move whose timer ran out: the native completion validates the
remembered move again and answers it.
================
*/
func (rt *Runtime) advanceJobDresses(now int64) {
	var due []jobDress
	rt.jobDresses.Range(func(key, value any) bool {
		dress := value.(jobDress)
		if dress.due <= now {
			rt.jobDresses.Delete(key)
			due = append(due, dress)
		}
		return true
	})
	for _, dress := range due {
		c := dress.character
		if c == nil || rt.findCharacter(dress.division, c.Name) != c {
			continue
		}
		result := rt.completeJobDressInDivision(dress, c, now)
		if rt.PushCharacterFrames != nil {
			rt.PushCharacterFrames(dress.division, c.Name, result.Frames)
		}
		if len(result.Broadcast) != 0 && rt.PushDivisionPeerFrames != nil {
			rt.PushDivisionPeerFrames(dress.division, c.Name, result.Broadcast)
		}
	}
}

/*
================
completeJobDressInDivision
================
*/
func (rt *Runtime) completeJobDressInDivision(dress jobDress, c *enterworld.Character, now int64) OpResult {
	unlock := rt.lockDivision(dress.division)
	defer unlock()
	// A suit move does not outlive its owner's death.
	code := jobWearErrPending
	switch {
	case !enterworld.CharacterAlive(c):
	case dress.request.DestSlot == jobSuitSlot:
		code = rt.jobWearRefusal(dress.division, c, dress.request.SourceSlot, now)
	default:
		code = rt.jobStripRefusal(dress.division, c, dress.request.DestSlot, now)
	}
	result := failureResult(code)
	if code == 0 {
		dressed := rt.jobDressed(c)
		result = rt.applyInventoryMove(dress.division, c, dress.request)
		if dress.request.DestSlot == jobSuitSlot && rt.jobDressed(c) {
			rt.startJobActivation(dress.division, c, now)
		}
		if rt.jobDressed(c) != dressed {
			// #1983: a completed dress or undress changes the owner's public
			// name, so already-summoned companions respawn with the new
			// label (alias while suited, real name once bare).
			rt.reloadJobDress(dress.division, c, now, &result)
			rt.refreshCompanionOwnerLabels(dress.division, c)
			// Port-only, not native: the suit tier starts or stops with
			// the suit, so the stat block and speeds follow the change.
			if rt.JobSuitTiers {
				private, public := rt.jobSuitBuffRefresh(dress.division, c, now)
				result.Frames = append(result.Frames, private...)
				result.Broadcast = append(result.Broadcast, public...)
			}
		}
		// Port-only, not native (#1849): the streak survives the suit
		// now; only its bonuses shelve while it is off, because the
		// projection gates on the dressed job (mostWantedWrites). A
		// dress or undress with a live level re-projects the stats and
		// re-sends the wanted state, so the holder's buff-board row
		// follows the suit. Nothing here clears any more.
		if rt.MostWanted && dressed != rt.jobDressed(c) && c.MostWanted != nil && mostWantedLevel(c) > 0 {
			var private, public []wire.Frame
			rt.deps.UpdateDeferred(c, "most-wanted-dress", func() bool {
				private, public = rt.mostWantedRefresh(dress.division, c, now)
				private = append(private, rt.mostWantedStateFrame(c, now))
				return false
			})
			result.Frames = append(result.Frames, private...)
			result.Broadcast = append(result.Broadcast, public...)
		}
	}
	return result
}
