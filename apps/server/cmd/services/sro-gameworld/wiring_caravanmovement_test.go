/*
===========================================================================

wiring_caravanmovement_test.go - caravan party movement and Thief Den patrols

===========================================================================
*/
package main

import (
	"context"
	"encoding/binary"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/caravanai"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	livepresence "opensro.online/server/internal/game/social"
	"opensro.online/server/internal/game/social/party"
	"opensro.online/server/internal/game/world/monster"
	"opensro.online/server/internal/game/world/movement"
	"opensro.online/server/internal/game/world/simulation"
	"opensro.online/server/internal/testsupport/gamedatatest"
	"opensro.online/server/internal/transport"
)

/*
================
TestCaravanPartyAndMovementPolish
================
*/
func TestCaravanPartyAndMovementPolish(t *testing.T) {
	paths := gamedatatest.Paths(t)
	authority, err := store.Open(t.TempDir(), store.Options{DefaultSkills: enterworld.DefaultSkillSeeder(enterworld.NewTextdataSkills(paths.TextdataDir))})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(authority.Close)
	roster, err := enterworld.LoadRoster(filepath.Join(paths.CharacterAuthorityDir, "catalog.json"))
	if err != nil {
		t.Fatal(err)
	}
	deps := &enterworld.Deps{
		Roster:            roster,
		Characters:        authority.Characters(),
		Items:             enterworld.NewTextdataItems(paths.TextdataDir),
		Levels:            enterworld.NewTextdataLevels(paths.TextdataDir),
		Skills:            enterworld.NewTextdataSkills(paths.TextdataDir),
		MagicOptions:      enterworld.NewTextdataMagicOptions(paths.TextdataDir),
		EquipItemsEnabled: true,
	}
	deps.ResolveDivisionID = enterworld.DevResolveDivisionIDFromCatalog(deps.Characters)
	deps.MutateCharacter = authority.MutateCharacter
	deps.UpdateCharacter = authority.UpdateCharacter
	deps.MutateCharacters = authority.MutateCharacters
	deps.UpdateCharacters = authority.UpdateCharacters
	deps.ReadCharacter = func(_ string, read func()) { authority.ReadState(read) }

	jangan := caravanai.TownWaypoint(caravanai.TownJangan)
	ptrSpawn := func(r uint16, x, y, z float64) *domain.WorldSpawn {
		ri := int64(r)
		return &domain.WorldSpawn{RegionID: &ri, X: &x, Y: &y, Z: &z}
	}
	spawn := ptrSpawn(jangan.RegionID, float64(jangan.X), float64(jangan.Y), float64(jangan.Z))
	mkPlayer := func(account, name string) *enterworld.Character {
		lvl := int64(90)
		str := int64(300)
		intel := int64(300)
		hp := int64(20000)
		gold := int64(5_000_000)
		c := &enterworld.Character{
			Name:          name,
			ModelCodename: "CHAR_CH_MAN_ADVENTURER",
			RaceIndex:     new(int64),
			Gender:        new(int64),
			Level:         &lvl,
			MaxLevel:      &lvl,
			Strength:      &str,
			Intellect:     &intel,
			CurrentHP:     &hp,
			CurrentMP:     &hp,
			Gold:          &gold,
			World:         &domain.CharacterWorld{Spawn: spawn, SpawnSet: true},
			MissionInventory: []domain.InventoryRow{
				{Slot: enterworld.JobSuitSlot, RefObjID: 8986, Codename: "ITEM_CH_M_TRADE_TRADER_04", TypeFlags: wire.PackTypeFlags(3, 1, 7, domain.JobTrader), StackCount: 1},
			},
			Job: domain.CharacterJob{Type: domain.JobTrader, Grade: 1, Alias: name},
		}
		if err := authority.CreateCharacter(wiringPublicationDivision, account, c); err != nil {
			t.Fatalf("CreateCharacter(%s): %v", name, err)
		}
		return deps.CharacterByName(wiringPublicationDivision, name)
	}
	hirer := mkPlayer("acct-hirer", "PlayerTrader")
	other := mkPlayer("acct-other", "OtherTrader")

	server := wiringPublicationServer(t)
	pres := livepresence.NewDirectory(server.Hub)
	items := action.NewRuntime(deps, nil)
	items.Monsters = simulation.NewMonsterState(monster.TemplateFromParts(nil, nil))
	items.NpcRoster = simulation.LoadNpcWorldRoster(paths.TextdataDir)
	if err := items.ConfigurePortals(paths.TextdataDir); err != nil {
		t.Fatal(err)
	}
	parties := party.NewRuntime(deps, pres)
	parties.UseMemberVitals(items.GameplayVitals)
	parties.UseLivePose(items.LiveSpawnFor)
	parties.Register(server.Hub)

	game := &gameplayPlane{
		divisionID: wiringPublicationDivision,
		deps:       deps,
		hub:        server.Hub,
		presence:   pres,
		items:      items,
		parties:    parties,
	}
	game.water = movement.NewAuthorityValidator(paths.WorldAuthorityDir)
	game.movement = movement.NewRuntime(deps, items.Worlds)
	game.movement.Nav = game.water

	cfg := caravanai.Config{Enabled: true}
	if err := game.configureCaravanHighway(&cfg); err != nil {
		t.Fatal(err)
	}
	rt := caravanai.NewRuntime(cfg, nil, nil, caravanai.WorldHooks{
		Move:      game.caravanMove,
		Ferry:     game.caravanFerry,
		Player:    game.caravanPlayer,
		OnHireFee: game.caravanHireFee,
		OnContractFormed: func(division, playerName, agentName string) {
			game.parties.InvitePlayerFromRuntimeActor(division, agentName, playerName)
		},
	})
	t.Cleanup(func() { _ = rt.Close() })
	game.caravanAgents = rt
	rt.EnsureDivisionRoster(wiringPublicationDivision)
	if err := game.initCaravanActors(); err != nil {
		t.Fatal(err)
	}
	parties.CanPartyWithRuntimeActor = rt.IsContractPartner
	parties.HoldHireOnLogout = rt.HoldHireOnLogout

	var kwanActor *enterworld.Character
	for _, a := range game.caravanActors {
		if a.Name == "[AI]Hunter_Kwan" {
			kwanActor = a
			break
		}
	}
	if kwanActor == nil {
		t.Fatal("missing [AI]Hunter_Kwan actor")
	}
	if speed := game.caravanRunSpeed(kwanActor); speed != caravanHunterRunSpeed {
		t.Fatalf("caravanRunSpeed(JobHunter) = %v, want %v", speed, caravanHunterRunSpeed)
	}
	if label := formatCaravanMapLabel(&caravanai.AgentUnit{
		Name: "[AI]Trader_Jin", Role: caravanai.RoleTrader, State: caravanai.StateTraveling,
		CargoStars: 5, OriginTown: caravanai.TownJangan, DestTown: caravanai.TownDonwhang,
	}); label != "[AI]Trader_Jin (5* Jangan -> Donwhang)" {
		t.Fatalf("formatCaravanMapLabel = %q", label)
	}

	// Place Kwan right beside the players in Jangan and admit him.
	rt.StageRecruiters(wiringPublicationDivision, caravanai.TownJangan, jangan)
	var kwanSnap caravanai.AgentUnit
	for _, u := range rt.EnsureDivisionRoster(wiringPublicationDivision) {
		if u.Name == "[AI]Hunter_Kwan" {
			kwanSnap = *u
			break
		}
	}
	kwanAt := simulation.Spawn{RegionID: kwanSnap.RegionID, X: float64(kwanSnap.X), Y: float64(kwanSnap.Y), Z: float64(kwanSnap.Z)}
	items.SyncServerActor(wiringPublicationDivision, kwanActor, kwanAt, false, 0, false)
	if err := items.AdmitServerActor(wiringPublicationDivision, kwanActor.Name); err != nil {
		t.Fatal(err)
	}
	deps.MutateCharacter(hirer, "stage hirer", func() {
		hirer.World.Spawn = ptrSpawn(kwanAt.RegionID, kwanAt.X, kwanAt.Y, kwanAt.Z)
		gold := int64(5_000_000)
		hirer.Gold = &gold
		hirer.MissionInventory = []domain.InventoryRow{
			{Slot: enterworld.JobSuitSlot, RefObjID: 8986, Codename: "ITEM_CH_M_TRADE_TRADER_04", TypeFlags: wire.PackTypeFlags(3, 1, 7, domain.JobTrader), StackCount: 1},
		}
	})
	deps.MutateCharacter(other, "stage other", func() {
		other.World.Spawn = ptrSpawn(kwanAt.RegionID, kwanAt.X, kwanAt.Y, kwanAt.Z)
		other.MissionInventory = []domain.InventoryRow{
			{Slot: enterworld.JobSuitSlot, RefObjID: 8986, Codename: "ITEM_CH_M_TRADE_TRADER_04", TypeFlags: wire.PackTypeFlags(3, 1, 7, domain.JobTrader), StackCount: 1},
		}
	})

	bindSession := func(account string, c *enterworld.Character) (*transport.Session, *wiringPublicationConn) {
		conn := &wiringPublicationConn{
			in: make(chan transport.Frame, 8), out: make(chan transport.Frame, 64), closed: make(chan struct{}),
		}
		conn.in <- transport.Frame{Opcode: transport.OpHello, Payload: transport.EncodeHello(transport.Hello{AdmissionToken: []byte(account)})}
		go server.Hub.AcceptConn(conn)
		t.Cleanup(func() { _ = conn.Close("test complete") })
		var welcome transport.Frame
		select {
		case welcome = <-conn.out:
		case <-time.After(wiringPublicationTimeout):
			t.Fatal("missing welcome")
		}
		w, err := transport.DecodeWelcome(welcome.Payload)
		if err != nil {
			t.Fatal(err)
		}
		sess, ok := server.Hub.Session(w.SessionID)
		if !ok {
			t.Fatal("missing session")
		}
		sess.BindCharacter(wiringPublicationDivision, c.Name, uint32(c.ID))
		if !sess.TryMarkWorldReady() {
			t.Fatal("world ready failed")
		}
		server.Hub.BindExclusive(wiringPublicationDivision+":"+strings.ToLower(c.Name), sess)
		parties.WorldBound(sess, wiringPublicationDivision, c)
		return sess, conn
	}
	hirerSession, hirerConn := bindSession("acct-hirer", hirer)
	_, otherConn := bindSession("acct-other", other)

	// Agents take only suited players as prey, when observing and at the blow.
	if _, ok := game.caravanPrey(other.Name); !ok || !game.caravanStrikeable(other) {
		t.Fatal("a suited, living player is not prey")
	}
	var suit []domain.InventoryRow
	deps.MutateCharacter(other, "take off suit", func() { suit, other.MissionInventory = other.MissionInventory, nil })
	if _, ok := game.caravanPrey(other.Name); ok {
		t.Fatal("an agent observed a player out of a job suit as prey")
	}
	suitRead := testing.AllocsPerRun(100, func() { game.caravanStrikeable(deps.CharacterByName(wiringPublicationDivision, other.Name)) })
	if passing := testing.AllocsPerRun(100, func() { game.caravanPrey(other.Name) }); passing > suitRead {
		t.Fatalf("passing a player out of a job suit allocates %v times, its suit's read %v: the player is copied first", passing, suitRead)
	}
	if game.caravanStrikeable(other) {
		t.Fatal("an agent may strike a player out of a job suit")
	}
	deps.MutateCharacter(other, "put on suit", func() { other.MissionInventory = suit })

	waitForOpcode := func(conn *wiringPublicationConn, opcode uint16) transport.Frame {
		t.Helper()
		deadline := time.After(2 * time.Second)
		for {
			select {
			case f := <-conn.out:
				if f.Opcode == opcode {
					return f
				}
			case <-deadline:
				t.Fatalf("timed out waiting for opcode 0x%04X", opcode)
			}
		}
	}

	kwanGID := enterworld.ObjectIDForCharacter(kwanActor)
	invitePayload := make([]byte, 5)
	binary.LittleEndian.PutUint32(invitePayload[0:4], kwanGID)
	invitePayload[4] = party.PartyOptionExpShare | party.PartyOptionItemShare | party.PartyOptionJoinAnyone

	// Non-hirer invite must be refused without forming a party.
	otherConn.in <- transport.Frame{Opcode: party.OpPartyInviteRequest, Payload: invitePayload}
	ack := waitForOpcode(otherConn, party.OpCreatePartyAck)
	if len(ack.Payload) != 2 || ack.Payload[0] != 2 || ack.Payload[1] != 0x0c {
		t.Fatalf("expected non-hirer 0x70D5 refusal {2, 0x0c}, got payload=% X", ack.Payload)
	}

	// !hire forms the party at once, the hirer leading it: hiring was the
	// player's consent, so no 0x3393 prompt asks again.
	reply, handled := rt.HandlePlayerCommand(wiringPublicationDivision, hirer.Name, domain.JobTrader, "!hire [AI]Hunter_Kwan", 1000)
	if !handled || !strings.Contains(reply, "joins you for one trade run") {
		t.Fatalf("!hire unexpected reply=%q handled=%v", reply, handled)
	}
	_ = waitForOpcode(hirerConn, party.OpCreatePartyAck)
	_ = waitForOpcode(hirerConn, party.OpPartyInfo)
	if snapshot, ok := parties.Registry().PartyOf(wiringPublicationDivision, "[AI]Hunter_Kwan"); !ok {
		t.Fatal("expected the hire to form the party")
	} else if snapshot.LeaderID != enterworld.ObjectIDForCharacter(hirer) {
		t.Fatalf("the hirer does not lead the hire's party (leader %d)", snapshot.LeaderID)
	}

	// A full disconnect drops the roster. A fresh login inside the paid
	// hire's grace must restore the hunter even between two AI steps.
	order := func(now int64) {
		rt.SetPartyOrder(game.divisionID, hirer.Name, parties.MemberNames(game.divisionID, hirer.Name), now)
	}
	order(1100)
	before := *hirer.Gold
	parties.SessionClosed(hirerSession)
	if len(parties.MemberNames(game.divisionID, hirer.Name)) != 0 {
		t.Fatal("logout kept the stale party")
	}
	hirerSession, hirerConn = bindSession("acct-hirer", hirer)
	order(1200)
	_, hunter, _ := rt.StepAgent(context.Background(), game.divisionID, kwanActor.Name, nil, 1300)
	if hunter == nil || hunter.HiredBy != hirer.Name || *hirer.Gold != before {
		t.Fatal("returning hirer lost the paid hunter or was charged twice")
	}
	_ = waitForOpcode(hirerConn, party.OpCreatePartyAck)
	_ = waitForOpcode(hirerConn, party.OpPartyInfo)
	if got := parties.MemberNames(game.divisionID, hirer.Name); len(got) != 2 || got[1] != kwanActor.Name {
		t.Fatalf("recovered roster = %v", got)
	}
	order(1400)

	// Leaving dissolves bot-only party, then hirer manually sending 0x70D5 auto-accepts immediately.
	hirerConn.in <- transport.Frame{Opcode: party.OpPartyLeaveRequest}
	_ = waitForOpcode(hirerConn, party.OpPartyUpdate)
	if _, ok := parties.Registry().PartyOf(wiringPublicationDivision, "[AI]Hunter_Kwan"); ok {
		t.Fatal("bot-only party should not linger after hirer leaves")
	}

	hirerConn.in <- transport.Frame{Opcode: party.OpPartyInviteRequest, Payload: invitePayload}
	ack = waitForOpcode(hirerConn, party.OpCreatePartyAck)
	if len(ack.Payload) < 1 || ack.Payload[0] != 1 {
		t.Fatalf("expected immediate auto-accept 0xB0D5 from hirer invite, got % X", ack.Payload)
	}
	_ = waitForOpcode(hirerConn, party.OpPartyInfo)
	if _, ok := parties.Registry().PartyOf(wiringPublicationDivision, "[AI]Hunter_Kwan"); !ok {
		t.Fatal("expected party formed after hirer direct 0x70D5 invite")
	}

	// A mixed party must not retain the departing player's hired escort.
	member := party.Member{MemberID: enterworld.ObjectIDForCharacter(other), Name: other.Name}
	if _, refusal := parties.Registry().Join(game.divisionID, hirer.Name, member); refusal != "" {
		t.Fatal(refusal)
	}
	parties.SessionClosed(hirerSession)
	if len(parties.MemberNames(game.divisionID, other.Name)) != 0 {
		t.Fatal("other player inherited the paid escort")
	}
}

/*
================
TestCaravanThiefDenOpenPlazaAndMovement

Verifies against the shipped v1.150 navmesh that:
  - TownThiefDen terminal is on open walkable ground (not inside NPC_TD_THIEF_BUY's stairs),
  - Idle Thieves in Thief Den actually move around instead of stacking stuck on one pixel,
  - Highway patrol Thieves remain out on the roads (outside Thief Den),
  - Traders stay mounted on their Lv.90 COS_T_BUFFALO_90 transport buffaloes.

================
*/
func TestCaravanThiefDenOpenPlazaAndMovement(t *testing.T) {
	paths := gamedatatest.Paths(t)
	authority, err := store.Open(t.TempDir(), store.Options{DefaultSkills: enterworld.DefaultSkillSeeder(enterworld.NewTextdataSkills(paths.TextdataDir))})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(authority.Close)
	roster, err := enterworld.LoadRoster(filepath.Join(paths.CharacterAuthorityDir, "catalog.json"))
	if err != nil {
		t.Fatal(err)
	}
	deps := &enterworld.Deps{Roster: roster, Characters: authority.Characters(), Items: enterworld.NewTextdataItems(paths.TextdataDir), Levels: enterworld.NewTextdataLevels(paths.TextdataDir), Skills: enterworld.NewTextdataSkills(paths.TextdataDir), MagicOptions: enterworld.NewTextdataMagicOptions(paths.TextdataDir), EquipItemsEnabled: true}
	deps.MutateCharacter = authority.MutateCharacter
	deps.UpdateCharacter = authority.UpdateCharacter
	deps.MutateCharacters = authority.MutateCharacters
	deps.UpdateCharacters = authority.UpdateCharacters
	deps.ReadCharacter = func(_ string, read func()) { authority.ReadState(read) }
	game := &gameplayPlane{divisionID: "caravan-thiefden", deps: deps, items: action.NewRuntime(deps, nil)}
	game.water = movement.NewAuthorityValidator(paths.WorldAuthorityDir)
	game.movement = movement.NewRuntime(deps, game.items.Worlds)
	game.movement.Nav = game.water
	game.movement.PathGuard = movement.NewPathGuardFromEnv(game.water)
	game.movement.ClientClip = movement.NewClientClipFromEnv(game.water)
	game.items.NpcRoster = simulation.LoadNpcWorldRoster(paths.TextdataDir)
	if err := game.items.ConfigurePortals(paths.TextdataDir); err != nil {
		t.Fatal(err)
	}
	cfg := caravanai.Config{Enabled: true}
	if err := game.configureCaravanHighway(&cfg); err != nil {
		t.Fatal(err)
	}
	denTerm := cfg.Terminals[caravanai.TownThiefDen]
	t.Logf("ThiefDen terminal: region=%d x=%.2f y=%.2f z=%.2f", denTerm.RegionID, denTerm.X, denTerm.Y, denTerm.Z)
	game.caravanAgents = caravanai.NewRuntime(cfg, nil, nil, caravanai.WorldHooks{Move: game.caravanMove, Ferry: game.caravanFerry})
	t.Cleanup(func() { _ = game.caravanAgents.Close() })
	if err := game.initCaravanActors(); err != nil {
		t.Fatal(err)
	}

	// Step all agents 80 ticks (8 seconds) and verify idle Thieves move freely
	// in Thief Den, 4 highway Thieves stay outside Thief Den, and every Trader
	// mounts its Lv.90 COS_T_BUFFALO_90 transport buffalo.
	initial := map[string]caravanai.Waypoint{}
	for _, u := range game.caravanAgents.EnsureDivisionRoster(game.divisionID) {
		initial[u.Name] = caravanai.Waypoint{RegionID: u.RegionID, X: u.X, Y: u.Y, Z: u.Z}
	}
	now := int64(1_000_000)
	for tick := 0; tick < 80; tick++ {
		now += 100
		for i, u := range game.caravanAgents.EnsureDivisionRoster(game.divisionID) {
			_, updated, _ := game.caravanAgents.StepAgentWithWorldThreat(context.Background(), game.divisionID, u.Name, nil, false, now)
			if updated != nil && i < len(game.caravanActors) {
				c := game.caravanActors[i]
				if updated.Role == caravanai.RoleTrader {
					game.items.ServerActorRide(game.divisionID, c.Name, true)
				}
			}
		}
	}
	movedInDen := 0
	patrollingOutsideDen := 0
	for i, u := range game.caravanAgents.EnsureDivisionRoster(game.divisionID) {
		if u.Role == caravanai.RoleThief {
			moved := caravanai.WaypointDistance(initial[u.Name], caravanai.Waypoint{RegionID: u.RegionID, X: u.X, Z: u.Z})
			t.Logf("Thief %-18s state=%-12s region=%d (%.1f,%.1f) avail=%v moved=%.1f", u.Name, u.State, u.RegionID, u.X, u.Z, u.AvailableForHire, moved)
			if u.RegionID == denTerm.RegionID {
				if moved > 5 {
					movedInDen++
				}
				if !u.AvailableForHire {
					t.Fatalf("idle Thief %s in Thief Den is not hireable (state=%s)", u.Name, u.State)
				}
			} else {
				patrollingOutsideDen++
				if moved <= 5 {
					t.Fatalf("highway Thief %s did not move (region=%d moved=%.1f)", u.Name, u.RegionID, moved)
				}
			}
		}
		if u.Role == caravanai.RoleTrader {
			c := game.caravanActors[i]
			if c.ActiveCOS == nil || !c.ActiveCOS.Mounted || c.ActiveCOS.Codename != "COS_T_BUFFALO_90" {
				t.Fatalf("Trader %s lost mounted COS_T_BUFFALO_90: %+v", c.Name, c.ActiveCOS)
			}
		}
	}
	if movedInDen < 4 {
		t.Fatalf("expected idle Thieves in Thief Den to move freely, only %d moved", movedInDen)
	}
	if patrollingOutsideDen != 4 {
		t.Fatalf("expected 4 highway Thieves outside Thief Den, got %d", patrollingOutsideDen)
	}
}
