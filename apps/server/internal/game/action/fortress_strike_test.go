package action

import (
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/fortress"
	"opensro.online/server/internal/game/world/monster"
	"testing"
	"time"
)

/*
================
TestFortressWeaponBasicAttack
================
*/
func TestFortressWeaponBasicAttack(t *testing.T) {
	for _, tc := range []struct {
		name, code string
		eu         bool
		role       uint8
		itemID     uint32
	}{
		{"hammer EU commander", fortressStrikeEurope, true, 1, 19574},
		{"hammer China commander", fortressStrikeChina, false, 1, 19574},
		{"axe EU engineer", fortressStrikeEurope, true, 0x20, 19581},
		{"axe China deputy", fortressStrikeChina, false, 0x02, 19581},
		{"no siege role", fortressStrikeEurope, true, 0, 19574},
	} {
		t.Run(tc.name, func(t *testing.T) {
			const gateHP = 100000
			rt, clock, c, gate := newCombatTestRuntimeMonsterTuned(t, gateHP, 1, structureKindGate, func(ref *monster.MonsterRef) {
				ref.Structure, ref.TidWord = true, structureTestTidWord
				ref.BodyRadius = 0
			})
			rt.Fortresses = fortress.New([]fortress.Catalog{{ID: 1}})
			rt.Fortresses.SetPeriod(testDivision, fortress.PeriodWar, true)
			if tc.eu {
				c.RaceIndex = testInt64(enterworld.RaceEurope)
				c.ModelCodename = "CHAR_EU_MAN_NOBLE"
			}
			c.GuildID = testInt64(77)
			rt.Guilds = fortressGuilds{guild: domain.GuildRecord{ID: 77}, members: []domain.GuildMemberRecord{{CharID: c.ID, FortressRole: tc.role}}}
			item, ok := shippedItems(t).ItemRefByID(tc.itemID)
			if !ok {
				t.Fatal("missing D9 siege equipment")
			}
			weapon := &c.MissionInventory[0]
			weapon.RefObjID = item.RefObjID
			weapon.Codename = item.Codename
			weapon.TypeFlags = item.TypeFlags()
			rt.deps.ItemReferences().(staticItemSource)[item.Codename] = item
			for _, code := range []string{fortressStrikeChina, fortressStrikeEurope} {
				row, ok := shippedSkills(t).SkillByCodename(code)
				if !ok {
					t.Fatal(code)
				}
				rt.deps.SkillData().(staticSkillSource)[row.ID] = row
			}
			skill, _, why := rt.resolveBasicAttack(c)
			if why != "" || skill.Codename != tc.code || enterworld.SkillLearned(c, skill.ID) {
				t.Fatalf("strike %s: %s", skill.Codename, why)
			}
			out := rt.HandleTargetInteract(testDivision, c, wire.BasicAttackEngage{TargetGid: gate.Gid}.Encode())
			admitted, ok := findFrame(out.Frames, wire.OpSkillCastResult)
			if !ok || len(admitted.Payload) == 0 || (admitted.Payload[0] == 1) != (tc.role != 0) {
				t.Fatalf("attack %v: %s", admitted.Payload, out.DiagnosticRefusal)
			}
			if tc.role == 0 && (len(admitted.Payload) != 2 || admitted.Payload[1] != 0x47) {
				t.Fatalf("role refusal %x", admitted.Payload)
			}
			for tick := 1; tick <= 30; tick++ {
				rt.TickHook()(clock.At(time.Duration(tick) * 100 * time.Millisecond).UnixMilli())
			}
			if after, found := rt.Monsters.Get(testDivision, gate.Gid); !found || (after.CurrentHP < gateHP) != (tc.role != 0) {
				t.Fatalf("gate HP %d", after.CurrentHP)
			}
		})
	}
}
