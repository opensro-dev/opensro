/*
===========================================================================

fortress_query.go - fortress manager tax, dates and aide entry admission

The existing siege lane owns dates and the fortress authority owns the
applications. 754A40 requires the v1.150 dates and guild list, not the
reference server's compact dates and attack-present flag.

===========================================================================
*/
package action

import (
	"sort"
	"time"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/siege"
	"opensro.online/server/internal/game/world/fortress"
	"opensro.online/server/internal/game/world/simulation"
)

const fortressMaxApplicants = 255

/*
================
fortressServiceQuery

The reference server checks the selected NPC's service. Case 9 deliberately returns
without a response after admission.
================
*/
func (rt *Runtime) fortressServiceQuery(division string, c *enterworld.Character, request siege.Interaction) OpResult {
	selected, ok := rt.Selected.Get(division, c.Name)
	if !ok || selected != request.Target {
		return fortressRefusal(request.Action, fortressErrInvalid)
	}
	npc, ok := rt.npcForCurrentViewer(division, c, request.Target)
	if !ok {
		return fortressRefusal(request.Action, fortressErrInvalid)
	}
	// The reference server's NPC function admission refuses a distant NPC
	// with the hit-range code before it reads the NPC's function option.
	if !rt.npcWithinHitRange(division, c, npc) {
		return fortressRefusal(request.Action, hitRangeTooFar)
	}
	if !npc.Services.Has(siege.InteractionService(request.Action)) {
		return fortressRefusal(request.Action, fortressErrInvalid)
	}
	// The visible-service filter's re-check (fortress_services.go): a
	// fortress service serves only the viewers it is offered to.
	if !rt.fortressServiceRequestAdmitted(division, c, request) {
		return fortressRefusal(request.Action, fortressErrInvalid)
	}
	if request.Action == siege.ActionStaffQuery || request.Action == siege.ActionStaffHire {
		return rt.fortressStaffService(division, c, request)
	}
	if request.Action == siege.ActionDungeonQuery || request.Action == siege.ActionDungeonCreate || request.Action == siege.ActionDungeonEnter {
		return rt.fortressDungeonService(division, c, request)
	}
	if request.Action == siege.ActionIntroQuery || request.Action == siege.ActionIntroSet {
		return rt.fortressIntroService(division, c, request)
	}
	if request.Action == siege.ActionBlessing {
		return rt.fortressBlessing(division, c, request)
	}
	if request.Action == siege.ActionTaxCollect {
		return rt.fortressTaxCollect(division, c, request)
	}
	if request.Action == siege.ActionAide {
		return OpResult{}
	}
	if request.Action == siege.ActionStructureQuery {
		return rt.fortressStructureList(division, c, request)
	}
	if request.Action == siege.ActionRepair {
		return rt.fortressStructureRepair(division, c, request)
	}
	if request.Action == siege.ActionUpgrade {
		return rt.fortressStructureUpgrade(division, c, request)
	}
	if request.Action == siege.ActionGate {
		return rt.fortressGatePulley(division, c, npc, request)
	}
	if request.Action >= siege.ActionSmithQuery && request.Action <= siege.ActionTrainerCollect {
		return rt.fortressProductionService(division, c, request)
	}
	if request.Action == siege.ActionTaxQuery || request.Action == siege.ActionTaxRate {
		return rt.fortressTaxService(division, c, request)
	}
	if rt.Fortresses == nil || rt.FortressWarDates == nil || rt.Guilds == nil {
		return fortressRefusal(request.Action, fortressErrUnknown)
	}
	record, ok := rt.Fortresses.Get(division, request.Fortress)
	if !ok {
		return fortressRefusal(request.Action, fortressErrInvalid)
	}
	ids := make([]int64, 0, len(record.Applicants))
	for id := range record.Applicants {
		ids = append(ids, id)
	}
	sort.Slice(ids, func(i, j int) bool { return ids[i] < ids[j] })
	guilds := make([]domain.GuildRecord, 0, len(ids))
	for _, id := range ids {
		if guild, _, exists := rt.Guilds.Guild(division, id); exists {
			guilds = append(guilds, guild)
		}
	}
	if len(guilds) > fortressMaxApplicants {
		return fortressRefusal(request.Action, fortressErrUnknown)
	}
	previous, next := rt.FortressWarDates(rt.Now().UnixMilli())
	w := wire.NewWriter(64).U8(request.Action).U8(1)
	writeFortressDate(w, previous)
	writeFortressDate(w, next)
	w.U8(uint8(len(guilds)))
	for _, guild := range guilds {
		w.U16(uint16(len(guild.Name))).Bytes([]byte(guild.Name)).U8(guild.Level).U8(uint8(record.Applicants[guild.ID]))
	}
	return OpResult{Frames: []wire.Frame{{Opcode: opFortressInteractionResult, Payload: w.Payload()}}}
}

/*
================
fortressTaxService

The reference server permits the admitted manager query, then checks range, period,
fortress, unchanged ratio, the holder (the temporary holder while a war
capture stands) and its master in that order - as the levy door already
does; the rate belonged to the owner alone here, which the capture
inverts.
================
*/
func (rt *Runtime) fortressTaxService(division string, c *enterworld.Character, request siege.Interaction) OpResult {
	const (
		errOwner        = 0x06
		errTaxPeriod    = 0x08
		errTaxRange     = 0x15
		errTaxUnchanged = 0x38
	)
	if rt.Fortresses == nil {
		return fortressRefusal(request.Action, fortressErrUnknown)
	}
	rate := int16(request.Value16)
	if request.Action == siege.ActionTaxRate {
		if rate < -20 || rate > 20 {
			return fortressRefusal(request.Action, errTaxRange)
		}
		if rt.Fortresses.Periods(division)&fortress.PeriodTax == 0 {
			return fortressRefusal(request.Action, errTaxPeriod)
		}
	}
	record, ok := rt.Fortresses.Get(division, request.Fortress)
	if !ok {
		return fortressRefusal(request.Action, fortressErrInvalid)
	}
	w := wire.NewWriter(16).U8(request.Action).U8(1)
	if request.Action == siege.ActionTaxQuery {
		w.U32(record.ID).U16(uint16(record.TaxRate)).U64(uint64(record.TaxGold))
		return OpResult{Frames: []wire.Frame{{Opcode: opFortressInteractionResult, Payload: w.Payload()}}}
	}
	if record.TaxRate == rate {
		return fortressRefusal(request.Action, errTaxUnchanged)
	}
	if c.GuildID == nil || *c.GuildID == 0 || *c.GuildID != record.Holder() {
		return fortressRefusal(request.Action, errOwner)
	}
	if rt.Guilds == nil {
		return fortressRefusal(request.Action, fortressErrUnknown)
	}
	_, members, exists := rt.Guilds.Guild(division, record.Holder())
	if !exists {
		return fortressRefusal(request.Action, errOwner)
	}
	if !guildMaster(members, c.ID) {
		return fortressRefusal(request.Action, fortressErrNotMaster)
	}
	if !rt.Fortresses.SetTaxRate(division, record.ID, rate) {
		return fortressRefusal(request.Action, fortressErrUnknown)
	}
	// The reference server stores the ratio and sends 0x3887 subtype 7 to
	// every player, so an open talk pane bound to this fortress redraws its
	// tax line. The tick delivers it to the whole division.
	payload := siege.EncodeTaxRate3887(record.ID, rate)
	rt.queueMonsterLegFrames([]simulation.DivisionFrames{{DivisionID: division,
		Frames: []simulation.Frame{{Opcode: opFortressWarState, Payload: payload}}}})
	w.U16(uint16(rate))
	return OpResult{Frames: []wire.Frame{{Opcode: opFortressInteractionResult, Payload: w.Payload()}}}
}

/*
================
writeFortressDate

An absent previous/next occurrence is the native zero SYSTEMTIME.
================
*/
func writeFortressDate(w *wire.Writer, at time.Time) {
	if at.IsZero() {
		for range 8 {
			w.U16(0)
		}
		return
	}
	writeSystemTime(w, at)
}
