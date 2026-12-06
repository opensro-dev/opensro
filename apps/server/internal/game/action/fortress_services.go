/*
===========================================================================

fortress_services.go - which viewers a fortress NPC's services serve

In a siege world the reference server filters each fortress NPC's
service set per viewer (read for #5316): the manager's services stay
only for the holder guild (the temporary holder first) and its
allies; the battle aide's, smith's and trainer's stay only for the
holder while that staff member is hired (Record.StaffFlags). A
viewer the filter refuses is offered none of the NPC's services, its
shop and repair included, and the service handlers re-check per
action. The port judges the same way in the
two places a service is used: the select answer's talk word
(fortressOfferedFlags) and the service query's admission
(fortressServiceRequestAdmitted). NPCs without those options (the
official included) are never filtered.

===========================================================================
*/
package action

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/siege"
	"opensro.online/server/internal/game/world/fortress"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
)

// The hired-staff bits of fortress.Record.StaffFlags (the byte the
// visible-service filter tests): battle aide, smith, trainer.
const (
	fortressStaffAideBit    uint8 = 1
	fortressStaffSmithBit   uint8 = 2
	fortressStaffTrainerBit uint8 = 4
)

// fortressStaffServices maps each filtered service option to the talk
// bit that offers it and the staff bit that hires it (zero for the
// manager, whose rule is the holder-or-ally one instead).
var fortressStaffServices = []struct {
	option  uint8
	talkBit uint32
	staff   uint8
}{
	{simulation.NpcServiceFortressManager, simulation.NpcTalkFlagFortressManager, 0},
	{simulation.NpcServiceFortressAide, simulation.NpcTalkFlagFortressAide, fortressStaffAideBit},
	{simulation.NpcServiceFortressSmith, simulation.NpcTalkFlagFortressSmith, fortressStaffSmithBit},
	{simulation.NpcServiceFortressTrainer, simulation.NpcTalkFlagFortressTrainer, fortressStaffTrainerBit},
}

/*
================
fortressServiceRecord

The record a fortress service judges against: the request's fortress
when it names one (the sub-handlers act on that record), else the
fortress of the viewer's world (a request like the aide entry names
none). False when neither resolves.
================
*/
func (rt *Runtime) fortressServiceRecord(division string, c *enterworld.Character, fortressID uint32) (fortress.Record, bool) {
	if rt.Fortresses == nil {
		return fortress.Record{}, false
	}
	if fortressID != 0 {
		return rt.Fortresses.Get(division, fortressID)
	}
	world, ok := instance.Lookup(instance.ID(domain.CharacterWorldInstance(c)).Definition())
	if !ok {
		return fortress.Record{}, false
	}
	id, ok := rt.Fortresses.ForWorld(world)
	if !ok {
		return fortress.Record{}, false
	}
	return rt.Fortresses.Get(division, id)
}

/*
================
fortressServiceAdmitted

May this viewer use the given service option of the fortress? The
manager serves the holder and its allies (fortressDefender); a staff
service serves the holder while its bit stands hired. An unheld
fortress has no holder to protect, so its manager answers everyone.
An option the filter does not name always serves.
================
*/
func (rt *Runtime) fortressServiceAdmitted(division string, c *enterworld.Character, option uint8, record fortress.Record) bool {
	for _, service := range fortressStaffServices {
		if service.option != option {
			continue
		}
		var guild int64
		if c.GuildID != nil {
			guild = *c.GuildID
		}
		if service.staff == 0 {
			return record.Holder() == 0 || rt.fortressDefender(division, record, guild)
		}
		return guild != 0 && guild == record.Holder() && record.StaffFlags&service.staff != 0
	}
	return true
}

/*
================
fortressServiceRequestAdmitted

The service query's half of the filter, judged on the record the
request names (or the viewer's fortress). The staff queries and the
aide entry refuse a viewer the filter does not admit; the order,
repair and construction actions keep the ownership doors of their
own services. Of the manager's actions only the doorless reads are
judged here (the tax query, the war schedule, the staff panel); its
write actions keep their own membership doors and refusal codes
below. Unfiltered actions pass.
================
*/
func (rt *Runtime) fortressServiceRequestAdmitted(division string, c *enterworld.Character, request siege.Interaction) bool {
	option := siege.InteractionService(request.Action)
	filtered := false
	for _, service := range fortressStaffServices {
		if service.option == option && service.staff != 0 {
			switch request.Action {
			case siege.ActionAide, siege.ActionSmithQuery, siege.ActionTrainerQuery:
				filtered = true
			}
		}
	}
	if option == simulation.NpcServiceFortressManager {
		switch request.Action {
		case siege.ActionTaxQuery, siege.ActionSchedule, siege.ActionStaffQuery:
			filtered = true
		}
	}
	if !filtered {
		return true
	}
	record, ok := rt.fortressServiceRecord(division, c, request.Fortress)
	if !ok {
		return false
	}
	return rt.fortressServiceAdmitted(division, c, option, record)
}

/*
================
fortressOfferedFlags

The select answer's half of the filter: the NPC's talk word for this
viewer. As the reference server's filter does, the first fortress
service the NPC carries, in fortressStaffServices order, judges the
viewer, and a refused viewer has the whole service set cleared: the
word is 0, so the client shows no talk window (client 5D8FC3). An
admitted viewer keeps the word whole. When no record resolves for the
viewer's world the word stands as composed; the query's admission
above is the door that refuses.
================
*/
func (rt *Runtime) fortressOfferedFlags(division string, c *enterworld.Character, npc simulation.NpcDef) uint32 {
	flags := npc.TalkFlags
	for _, service := range fortressStaffServices {
		if flags&service.talkBit == 0 {
			continue
		}
		record, ok := rt.fortressServiceRecord(division, c, 0)
		if !ok || rt.fortressServiceAdmitted(division, c, service.option, record) {
			return flags
		}
		return 0
	}
	return flags
}
