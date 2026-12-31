/*
===========================================================================

fortress_capture.go - structures falling, and the fortress changing hands

A structure's death natively: it stays where
it stood with its destroyed state, and the fortress world hears it
(the native structure state broadcast, 0x3887 subtype 0x0B). The
last guard tower's fall starts the stone's countdown (0x0A); the fort
stone's fall hands the fortress to the guild that dealt it the most
damage, drops every structure one level for that guild, sends the attackers in
the fortress back to its gate and tells the shard (subtype 8). A war's end
settles the holder as the occupying guild and settles the structures by the
capture's outcome (kept as they stand, or at base level under a new owner).
The settlement rules live in fortress_settle.go; the capture rules live in
the fortress authority (capture.go).

The stone's damage per guild is credited at hit time
(fortress_stone_damage.go).

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/siege"
	"opensro.online/server/internal/game/social/guild"
	"opensro.online/server/internal/game/world/fortress"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// TypeID4 of the CICATStruct band: fort stone 1, guard tower 2 (the
	// kinds the native fortress counts as standing towers).
	structureKindFortStone  uint8 = 1
	structureKindGuardTower uint8 = 2
)

/*
================
structureDeath
================
*/
type structureDeath struct {
	division string
	gid      uint32
}

/*
================
structureFortress

The fortress a structure belongs to and its world, joined through the
structure's world code.
================
*/
func (rt *Runtime) structureFortress(division string, target monster.Instance) (fortress.Record, instance.ID, bool) {
	if rt.Fortresses == nil {
		return fortress.Record{}, 0, false
	}
	for _, definition := range instance.Shipped() {
		if definition.CodeName != target.Nest.WorldCode {
			continue
		}
		fortressID, ok := rt.Fortresses.ForWorld(definition)
		if !ok {
			return fortress.Record{}, 0, false
		}
		record, ok := rt.Fortresses.Get(division, fortressID)
		return record, instance.Pack(definition.ID, portalWorldLayer), ok
	}
	return fortress.Record{}, 0, false
}

/*
================
queueStructureDeath

A dead structure is not defeated: its state changes on the next tick.
================
*/
func (rt *Runtime) queueStructureDeath(division string, gid uint32) {
	rt.structureDeathsMu.Lock()
	rt.structureDeaths = append(rt.structureDeaths, structureDeath{division: division, gid: gid})
	rt.structureDeathsMu.Unlock()
}

/*
================
drainStructureDeaths
================
*/
func (rt *Runtime) drainStructureDeaths(nowMs int64) []simulation.DivisionFrames {
	rt.structureDeathsMu.Lock()
	due := rt.structureDeaths
	rt.structureDeaths = nil
	rt.structureDeathsMu.Unlock()
	var out []simulation.DivisionFrames
	for _, death := range due {
		out = append(out, rt.settleStructureDeath(death, nowMs)...)
	}
	return out
}

/*
================
settleStructureDeath

The native structure death, then the fortress's answer to the structure that fell.
================
*/
func (rt *Runtime) settleStructureDeath(death structureDeath, nowMs int64) []simulation.DivisionFrames {
	if rt.Monsters == nil {
		return nil
	}
	row, ok := rt.Monsters.MarkStructureDestroyed(death.division, death.gid)
	if !ok {
		return nil
	}
	record, world, ok := rt.structureFortress(death.division, row)
	if !ok {
		return nil
	}
	unlock := rt.lockDivision(death.division)
	defer unlock()
	rt.pushFortressWorld(death.division, world, siege.EncodeStructureState3887(siege.StructureState{
		FortressID: record.ID, GID: row.Gid, EventStructID: row.Nest.EventStructID, State: row.StructureState,
		Headquarters: row.Ref.TypeID4 == structureKindHeadquarters,
	}))
	switch row.Ref.TypeID4 {
	case structureKindGuardTower:
		if rt.Monsters.StandingStructures(death.division, world, structureKindGuardTower) == 0 &&
			rt.Fortresses.TowersFallen(death.division, record.ID, nowMs) {
			rt.pushFortressWorld(death.division, world, siege.EncodeTowersFallen3887(record.ID))
		}
	case structureKindFortStone:
		guild := rt.fortressStoneDamage.take(stoneDamageKey{death.division, record.ID})
		return rt.captureFortress(death.division, record, world, guild, nowMs)
	case structureKindBarricade:
		rt.settleDestroyedBarricade(death.division, record, world, row, nowMs)
	case structureKindHeadquarters:
		rt.settleDestroyedCamp(death.division, record, world, row, nowMs)
	}
	return nil
}

/*
================
captureFortress

The native fort-stone break, through the temporary owner's
result: the guild holds the fortress, its structures drop one level
for it, its barricades, camps and siege objects are swept,
the shard hears the conquest, and the fortress world resets: the new
holder's side stays where it stands and hears the new fortress list,
while every attacker (the old owner included) is sent back to the
fortress's own gate point.

Guild 0 on top (only guildless damage, or none a player dealt) is not
skipped natively: the reference server queues guild 0 as the temporary
owner with no zero check, which its database refuses
(@TempOwnerGuildID = 0), while in memory the temporary guild 0 means no
temporary holder, and the finished query's result still respawns the
structures and tells the shard of a conquest by guild 0 with no name.
INFERENCE: so here the holder stays as it was, and the rest of the break
runs for that holder.
================
*/
func (rt *Runtime) captureFortress(division string, record fortress.Record, world instance.ID, guild int64, nowMs int64) []simulation.DivisionFrames {
	holder := guild
	if guild == 0 {
		holder = record.Holder()
	} else if !rt.Fortresses.Capture(division, record.ID, guild, nowMs) {
		return nil
	}
	settle := structureSettle{division: division, fortressID: record.ID, world: world, holder: holder, nowMs: nowMs}
	rt.removeFortressBarricades(settle)
	rt.clearFortressCamps(division, record.ID, world, nowMs)
	rt.settleFortressStructures(settle)
	rt.sweepFortressSiegeObjects(division, record.ID, world, true)
	rt.forceFortressSave(division)
	rt.pushStructureRoster(division, record.ID, world)
	fresh, _ := rt.Fortresses.Get(division, record.ID)
	gate, haveGate := rt.randomGate(rt.worldGates(world.Definition(), gateKindFortressGate))
	for _, c := range rt.worldResidents(division, world) {
		switch rt.captureSide(division, record, fresh, c) {
		case captureSideDefender:
			rt.pushFortressState(division, c.Name, fresh, holder)
		case captureSideAttacker:
			if haveGate {
				rt.relocateCharacter(division, c, "fortress-capture-reset", func() (travelPoint, bool) { return gate, true })
			}
		}
	}
	return rt.conquestFrames(division, record.ID, guild)
}

// Which side of a capture a resident of the fortress world stands on.
const (
	captureSideOutside uint8 = iota
	captureSideDefender
	captureSideAttacker
)

/*
================
captureSide

The native capture's two sets, judged on the fortress as it stood
before the capture (record: its owner and applicants) and after it
(fresh: its holder the capturing guild). The defenders are the new
holder and the applied guilds of its union; the attackers are every
other applied guild and the old owner, applied or not. Anyone else in
the world stands outside the war and keeps their place.
================
*/
func (rt *Runtime) captureSide(division string, record fortress.Record, fresh fortress.Record, c *enterworld.Character) uint8 {
	if c.GuildID == nil || *c.GuildID == 0 {
		return captureSideOutside
	}
	guild := *c.GuildID
	if guild == fresh.Holder() {
		return captureSideDefender
	}
	if guild == record.GuildID {
		return captureSideAttacker
	}
	if _, applied := record.Applicants[guild]; !applied {
		return captureSideOutside
	}
	if rt.fortressDefender(division, fresh, guild) {
		return captureSideDefender
	}
	return captureSideAttacker
}

/*
================
FortressHolder

A holding guild as the fortress list and conquest rows name it: its
name and crest revision, and its union's id and crest revision. A guild
the store does not know is sent by id alone.
================
*/
func (rt *Runtime) FortressHolder(division string, guild int64) siege.FortressHolder {
	holder := siege.FortressHolder{GuildID: uint32(guild)}
	if rt.Guilds != nil {
		if record, ok := rt.Guilds.GuildRecord(division, guild); ok {
			holder.Name, holder.GuildCrest = record.Name, record.CrestParam
		}
	}
	if alliance, ok := rt.Unions.Of(division, guild); ok {
		holder.AllianceID, holder.AllianceCrest = uint32(alliance.AllianceID), alliance.Crest
	}
	return holder
}

/*
================
FortressHolderIntroduce

A holding guild's About text for the tooltip rows (#3917); empty while
the guild is unknown or wrote none.
================
*/
func (rt *Runtime) FortressHolderIntroduce(division string, guild int64) string {
	if rt.Guilds == nil {
		return ""
	}
	if record, ok := rt.Guilds.GuildRecord(division, guild); ok {
		return record.Introduce
	}
	return ""
}

/*
================
conquestFrames

0x3887 subtype 8 to the whole division, naming the holding guild. The
new holder's About row (#3917) rides beside it: the conquest ends the
old holder's text on every client, and a written one names the new
holder's from this moment.
================
*/
func (rt *Runtime) conquestFrames(division string, fortressID uint32, guild int64) []simulation.DivisionFrames {
	frames := []simulation.Frame{{Opcode: opFortressWarState, Payload: siege.EncodeConquest3887(fortressID, rt.FortressHolder(division, guild))}}
	if text := rt.FortressHolderIntroduce(division, guild); text != "" {
		payload := siege.EncodeHolderIntroduces3887([]siege.HolderIntroduceRow{{FortressID: fortressID, Introduce: text}})
		frames = append(frames, simulation.Frame{Opcode: opFortressWarState, Payload: payload})
	}
	return []simulation.DivisionFrames{{DivisionID: division, Frames: frames}}
}

/*
================
beginFortressWar

The native war start for every fortress: the stone is guarded
while its guard towers stand.
================
*/
func (rt *Runtime) beginFortressWar(division string) {
	if rt.Fortresses == nil || rt.Monsters == nil {
		return
	}
	for _, definition := range instance.Shipped() {
		fortressID, ok := rt.Fortresses.ForWorld(definition)
		if !ok {
			continue
		}
		world := instance.Pack(definition.ID, portalWorldLayer)
		rt.Fortresses.BeginWar(division, fortressID, rt.Monsters.StandingStructures(division, world, structureKindGuardTower) > 0)
	}
}

/*
================
finishFortressWar

The native occupation restore for every fortress: the holder
occupies it, its structures are settled, and its holder is announced,
whether it changed hands or was defended. An unoccupied fortress after
its war is not announced: the v1.150 notice names a guild, and the
reference server's "[] guild occupied" line for it is left out.
================
*/
func (rt *Runtime) finishFortressWar(division string, nowMs int64) []simulation.DivisionFrames {
	if rt.Fortresses == nil || rt.Monsters == nil {
		return nil
	}
	var out []simulation.DivisionFrames
	for _, definition := range instance.Shipped() {
		fortressID, ok := rt.Fortresses.ForWorld(definition)
		if !ok {
			continue
		}
		out = append(out, rt.settleFortressWar(division, definition, fortressID, nowMs)...)
	}
	rt.siegeQuests.reset(division)
	return out
}

/*
================
settleFortressWar

One fortress's war end, the native _SiegeFortressFinished: the
holder occupies it, the barricades and the attackers' camps go, a
fortress that stayed with its holder keeps its structures as they
stand while one that changed hands starts again at base level, and the
holder is announced. The reference server sends the conquest message
on every war-end path, a defended fortress included.
================
*/
func (rt *Runtime) settleFortressWar(division string, definition instance.Definition, fortressID uint32, nowMs int64) []simulation.DivisionFrames {
	former, _ := rt.Fortresses.Get(division, fortressID)
	owner, changed := rt.Fortresses.FinishWar(division, fortressID)
	rt.fortressStoneDamage.take(stoneDamageKey{division, fortressID})
	var staff []simulation.DivisionFrames
	if changed {
		staff = rt.resetFormerHolderStaff(division, former.GuildID)
	}
	world := instance.Pack(definition.ID, portalWorldLayer)
	rt.payFortressWarRewards(division, fortressID, owner, world)
	war := rt.fortressHonor.take(fortressHonorKey{division, fortressID})
	rt.earnFortressWarHonor(division, fortressID, owner, war)
	rt.noteFortressWarAchievements(division, owner, war)
	settle := structureSettle{division: division, fortressID: fortressID, world: world, holder: owner, nowMs: nowMs, base: true}
	rt.removeFortressBarricades(settle)
	rt.clearFortressCamps(division, fortressID, world, nowMs)
	if changed {
		rt.settleFortressStructures(settle)
		rt.sweepFortressSiegeObjects(division, fortressID, world, true)
	} else {
		rt.sweepFortressSiegeObjects(division, fortressID, world, false)
	}
	rt.forceFortressSave(division)
	if owner != 0 {
		return append(staff, rt.conquestFrames(division, fortressID, owner)...)
	}
	return staff
}

/*
================
resetFormerHolderStaff

A fortress that changed hands takes its staff positions from the guild
that lost it, the native war-end settle's role reset: every member
holding a position from the engineer up (4, 8, 0x10, the mercenary
0x20) is stored with no position, while the commander (1) and the
deputy (2) keep theirs. The guild hears one batch frame naming every
member reset, as the v1.188 server sends it; the players around each
reset member who is online hear 0x37D4 with role 0, the same send as a
role grant's (guild/peerface.go), so their overhead title goes at once
(#5439). The returned frames carry those sends.
================
*/
func (rt *Runtime) resetFormerHolderStaff(division string, guildID int64) []simulation.DivisionFrames {
	store := rt.Guilds
	if guildID == 0 || store == nil {
		return nil
	}
	_, members, ok := store.Guild(division, guildID)
	if !ok {
		return nil
	}
	// The guild door edits as a member; the master stands for the war-end settle.
	master := int64(0)
	for _, member := range members {
		if member.Grade == domain.GuildLeaderGrade {
			master = member.CharID
		}
	}
	var reset []uint32
	var resetMembers []domain.GuildMemberRecord
	snapshot, refusal := store.UpdateGuildAs(division, master, "fortress-staff-reset", domain.GuildAuthorization{},
		func(record domain.GuildRecord, members []domain.GuildMemberRecord) (domain.GuildRecord, []domain.GuildMemberRecord, bool) {
			reset, resetMembers = nil, nil
			next := append([]domain.GuildMemberRecord(nil), members...)
			for i := range next {
				if next[i].FortressRole >= guild.FortressRoleEngineer {
					next[i].FortressRole = guild.FortressRoleNone
					reset = append(reset, next[i].JID)
					resetMembers = append(resetMembers, next[i])
				}
			}
			return record, next, len(reset) > 0
		})
	if refusal.Refused() {
		return nil
	}
	frame := wire.Frame{Opcode: guild.OpGuildUpdatePush, Payload: guild.EncodeMemberFortressRoleReset3B29(reset)}
	rt.pushGuildMembers(division, guildID, snapshot.Members, 0, []wire.Frame{frame})
	var out []simulation.DivisionFrames
	for _, member := range resetMembers {
		// An offline member has no character to send around.
		if _, online := rt.characterAdmissions.Load(simulation.WorldKey(division, member.Name)); !online {
			continue
		}
		payload := guild.EncodePeerFortressRole(uint32(guildID), member.Name, guild.FortressRoleNone)
		out = append(out, simulation.DivisionFrames{DivisionID: division, SourceGID: simulation.PlayerObjectID(member.CharID),
			Frames: []simulation.Frame{{Opcode: guild.OpPeerFortressRole, Payload: payload}}})
	}
	return out
}

/*
================
FortressBootSettle

The reference server's post-boot restore: outside a war, each fortress
still temporarily held (a war a crash cut short) is finished at once -
its temporary holder becomes the owner and that fortress alone runs the
war-end phase (evacuation, rank-buff retirement, registration
release). The other fortresses keep their applicants and structures.
================
*/
func (rt *Runtime) FortressBootSettle(division string, nowMs int64) []simulation.DivisionFrames {
	if rt.Fortresses == nil || rt.Monsters == nil {
		return nil
	}
	endKeep := rt.fortressEndGuilds(division)
	only := map[uint32]bool{}
	var out []simulation.DivisionFrames
	for _, definition := range instance.Shipped() {
		fortressID, ok := rt.Fortresses.ForWorld(definition)
		if !ok {
			continue
		}
		record, ok := rt.Fortresses.Get(division, fortressID)
		if !ok || record.TempGuildID == 0 {
			continue
		}
		only[fortressID] = true
		out = append(out, rt.settleFortressWar(division, definition, fortressID, nowMs)...)
	}
	if len(only) > 0 {
		rt.fortressPhasesMu.Lock()
		rt.fortressPhases = append(rt.fortressPhases, fortressPhase{division: division, mode: fortressPhaseEnd, dueMs: nowMs, endKeep: endKeep, only: only})
		rt.fortressPhasesMu.Unlock()
	}
	return out
}

/*
================
pushFortressWorld

One 0x3887 frame to every PC in a fortress world (the native world send,
siege vtable +0x64).
================
*/
func (rt *Runtime) pushFortressWorld(division string, world instance.ID, payload []byte) {
	if rt.PushCharacterFrames == nil {
		return
	}
	for _, c := range rt.worldResidents(division, world) {
		rt.PushCharacterFrames(division, c.Name, []wire.Frame{{Opcode: opFortressWarState, Payload: payload}})
	}
}
