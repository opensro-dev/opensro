/*
===========================================================================

lifecycle_catalog_test.go - durable acceptance and reward coverage

Discover quests from the production catalog and drive their actual objective
owners. Restart the store between transitions so timer and inventory state
must survive persistence before a reward can be paid.

===========================================================================
*/
package quest

import (
	"bytes"
	"encoding/json"
	"opensro.online/server/internal/testsupport/clientdata"
	"opensro.online/server/internal/testsupport/gamedatatest"
	"path/filepath"
	"slices"
	"testing"

	"opensro.online/server/internal/data/store"
	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/action"
	"opensro.online/server/internal/game/collectionbook"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/progression"
	"opensro.online/server/internal/game/world/calendar"
	"opensro.online/server/internal/game/world/simulation"
)

/*
================
TestEveryLoadedQuestSurvivesRestartAndCompletesOnce

Unknown mechanics fail explicitly instead of silently taking the talk branch.
Capture objectives must acquire their item and clock through the capture owner.
================
*/
func TestEveryLoadedQuestSurvivesRestartAndCompletesOnce(t *testing.T) {
	clientdata.RequireNativeGameData(t)
	textdata := gamedatatest.TextdataDir(t)
	items := enterworld.NewTextdataItems(textdata)
	defs, err := LoadDefinitions(NewCatalog(textdata), items)
	if err != nil {
		t.Fatal(err)
	}
	if defs.Len() == 0 {
		t.Fatal("production quest catalog unavailable")
	}
	for _, def := range defs.All() {
		t.Run(def.Codename, func(t *testing.T) {
			// Each row has its own store and runtime; bound parallelism with
			// go test -parallel 4 to amortize durable filesystem flush latency.
			t.Parallel()
			if len(def.Stages) > 0 {
				verifyStagedQuestLifecycle(t, defs, items, def)
				return
			}
			dir := filepath.Join(t.TempDir(), "authority")
			var authority *store.Store
			var rt *Runtime
			var character *enterworld.Character
			open := func() {
				var err error
				authority, err = store.Open(dir, store.Options{DefaultSkills: rewardTestSkillSeeder})
				if err != nil {
					t.Fatal(err)
				}
				deps := &enterworld.Deps{Characters: authority.Characters(), Items: items, Levels: enterworld.NewTextdataLevels(textdata), UpdateCharacter: authority.UpdateCharacter, MutateCharacter: authority.MutateCharacter}
				rt, err = NewRuntime(deps, defs, progression.NewRuntime(deps).ExperienceUpdater(), progression.NewRuntime(deps).SkillPointsUpdater())
				if err != nil {
					t.Fatal(err)
				}
				rt.PlanInventory = action.NewRuntime(deps, nil).PlanQuestInventory
				rt.CaptureRoll = func() (uint32, error) { return 0, nil }
				// The capture escort's world side stands stubbed where
				// the composition root wires it: its snake is always
				// selected, the retirement always lands, the raise
				// always takes and the dismiss always retires it.
				rt.SelectedMonster = func(*enterworld.Character) (string, simulation.Spawn, bool) {
					rule, escort := escortCaptureRuleForQuest(def.Codename)
					if !escort {
						return "", simulation.Spawn{}, false
					}
					return rule.monster, simulation.Spawn{}, true
				}
				rt.RetireSelectedMonster = func(*enterworld.Character) bool { return true }
				rt.RaiseCapturedFollower = func(character *enterworld.Character, codename string) []wire.Frame {
					character.CapturedCOS = &domain.CharacterCOS{Codename: codename, Summoned: true}
					return []wire.Frame{{Opcode: wire.OpCosRecordCreate}}
				}
				rt.DismissCapturedFollower = func(character *enterworld.Character) []wire.Frame {
					character.CapturedCOS = nil
					return []wire.Frame{{Opcode: wire.OpObjectDespawn}}
				}
				// Calendar boundaries and the shared quota have their own
				// discriminating production tests. Keep this restart matrix
				// inside the quest's admitted period.
				rt.CalendarNow = func() calendar.Value {
					if def.DayOrNight == 1 {
						return calendar.Value{Hour: 20}
					}
					return calendar.Value{Hour: 4}
				}
				rows := authority.Characters().CharactersForDivision("global-official")
				if len(rows) > 0 {
					character = rows[0]
				}
			}
			open()
			t.Cleanup(func() { authority.Close() })
			// A turn-in fee leaves the reward's 1000 + RewardGold behind.
			level, gold, experience := max(int64(60), int64(def.Level)), 1000+def.TurnInGold, int64(0)
			model := "CHAR_CH_MAN_ADVENTURER"
			if def.CountryByte == 1 {
				model = "CHAR_EU_MAN_NOBLE"
			}
			character = &enterworld.Character{Name: "questmatrix", ModelCodename: model, Level: &level, Gold: &gold, Experience: &experience, CompletedQuestIds: completedPrerequisites(def)}
			character.QuestCompletionCounts = prerequisiteCounts(def)
			character.EndedQuestIds = slices.Clone(def.RequiredEndedQuestIDs)
			for _, id := range def.RequiredActiveQuestIDs {
				parent, exists := defs.ByRefID(id)
				if !exists {
					t.Fatal("active prerequisite definition missing")
				}
				character.ActiveQuests = append(character.ActiveQuests, BuildActiveQuestRecord(parent, 0))
			}
			if err := authority.CreateCharacter("global-official", "quest-matrix", character); err != nil {
				t.Fatal(err)
			}
			character = authority.Characters().CharactersForDivision("global-official")[0]
			snapshot := func() []byte {
				b, err := json.Marshal(character)
				if err != nil {
					t.Fatal(err)
				}
				return b
			}
			restart := func() {
				before := snapshot()
				authority.Close()
				open()
				if !bytes.Equal(before, snapshot()) {
					t.Fatal("quest/inventory/scalar state changed across restart")
				}
				// The login composer must contain every persisted quest record, not just
				// the starter fixture. It shares the native SQuestInfo body with 31ED.
				payload := enterworld.BuildLocalPlayerEntryPayload(character, &enterworld.LocalPlayerEntry{}, 0, nil)
				for _, record := range character.ActiveQuests {
					encoded := EncodeQuestUpdateInsert(record)[1:]
					if !bytes.Contains(payload, encoded) {
						t.Fatalf("login omitted active quest %d", record.RefID)
					}
				}
			}
			missingSets := [][]uint32{}
			for _, missing := range def.RequiredQuestIDs {
				missingSets = append(missingSets, slices.DeleteFunc(completedPrerequisites(def), func(id uint32) bool { return id == missing }))
			}
			if len(def.RequiredAnyQuestIDs) > 0 {
				missingSets = append(missingSets, slices.Clone(def.RequiredQuestIDs))
			}
			for _, without := range missingSets {
				authority.UpdateCharacter(character, "test-prerequisite", func() bool {
					character.CompletedQuestIds = without
					return true
				})
				before := snapshot()
				if _, err := rt.StartQuest(character, acceptToken(def)); err == nil {
					t.Fatalf("accepted with only predecessors %v", without)
				}
				if !bytes.Equal(before, snapshot()) {
					t.Fatal("prerequisite refusal mutated authority")
				}
				for _, option := range rt.OptionsForNpc(character, def.StartNpcCodename) {
					if option.Codename == def.Codename {
						t.Fatal("NPC offered missing-prerequisite quest")
					}
				}
			}
			authority.UpdateCharacter(character, "test-prerequisites", func() bool {
				character.CompletedQuestIds = completedPrerequisites(def)
				return true
			})
			assertIneligible := func(reason string) {
				t.Helper()
				before := snapshot()
				if _, err := rt.StartQuest(character, acceptToken(def)); err == nil {
					t.Fatalf("accepted despite %s", reason)
				}
				if !bytes.Equal(before, snapshot()) {
					t.Fatalf("%s refusal mutated authority", reason)
				}
				for _, option := range rt.OptionsForNpc(character, def.StartNpcCodename) {
					if option.Codename == def.Codename {
						t.Fatalf("NPC offered quest despite %s", reason)
					}
				}
			}
			// The lowest admitted level: the class's MinLevel, else questdata's.
			if admissionLevel(def) > 1 {
				authority.UpdateCharacter(character, "test-low-level", func() bool {
					low := admissionLevel(def) - 1
					character.Level = &low
					return true
				})
				assertIneligible("insufficient level")
				authority.UpdateCharacter(character, "test-restore-level", func() bool {
					restored := max(int64(60), int64(def.Level))
					character.Level = &restored
					return true
				})
			}
			if def.CountryByte != 3 {
				authority.UpdateCharacter(character, "test-wrong-country", func() bool {
					character.ModelCodename = "CHAR_EU_MAN_NOBLE"
					if def.CountryByte == 1 {
						character.ModelCodename = "CHAR_CH_MAN_ADVENTURER"
					}
					return true
				})
				assertIneligible("wrong country")
				authority.UpdateCharacter(character, "test-restore-country", func() bool {
					character.ModelCodename = model
					return true
				})
			}
			if def.AcceptanceUnavailable != "" {
				assertIneligible("unresolved native prerequisite")
				// Migration case: a quest accepted by an older unrestricted
				// catalog remains finishable, without allowing new acceptance.
				authority.UpdateCharacter(character, "test-existing-active-quest", func() bool {
					character.ActiveQuests = append(character.ActiveQuests, BuildActiveQuestRecord(def, 0))
					return true
				})
			} else {
				// A held-item condition (prerequisite flag 4) refuses the offer
				// until the character carries every item it names.
				if len(def.RequiredHeldItems) > 0 || len(def.RequiredAnyHeldItems) > 0 {
					assertIneligible("missing held items")
					authority.UpdateCharacter(character, "test-held-items", func() bool {
						held := append(append([]string(nil), def.RequiredHeldItems...), def.RequiredAnyHeldItems...)
						var amounts []inventory.ItemAmount
						for _, code := range held {
							amounts = append(amounts, inventory.ItemAmount{Codename: code, Count: 1})
						}
						rows, _, err := rt.PlanInventory(character, nil, amounts)
						if err != nil {
							t.Fatal(err)
						}
						character.MissionInventory = rows
						return true
					})
				}
				// A job condition (prerequisite flag 0x1000) that requires a job
				// refuses the offer until its suit is worn.
				if def.JobCondition != nil && def.JobCondition.Required {
					assertIneligible("undressed job")
					authority.UpdateCharacter(character, "test-job-suit", func() bool {
						dressJob(character, def.JobCondition.Job)
						return true
					})
				}
				if _, err := rt.StartQuest(character, acceptToken(def)); err != nil {
					t.Fatal(err)
				}
			}
			restart()
			before := snapshot()
			if _, err := rt.StartQuest(character, acceptToken(def)); err == nil {
				t.Fatal("duplicate acceptance")
			}
			if !bytes.Equal(before, snapshot()) {
				t.Fatal("duplicate changed state")
			}
			complete := func() (OpResult, error) {
				if def.EndNpcCodename != "" && len(def.RewardChoices) > 0 {
					// A selection quest claims in the reward window with
					// the first pick it offers this character.
					picks := firstOfferedChoices(def, enterworld.NativeCountryByte9C(character))
					if len(picks) == 0 {
						t.Fatal("selection quest offers this character no pick")
					}
					payload := append(append(u32le(def.RefID), 1), u32le(def.RewardChoices[picks[0]].refID)...)
					return rt.HandleRewardSelect(character, payload)
				}
				if def.EndNpcCodename != "" {
					return rt.AdvanceNpcQuest(character, def.Codename, def.EndNpcCodename)
				}
				// Creation-seeded tutorial has no reconstructed NPC script. This tests
				// persistence/core semantics only; it does not certify that missing script.
				return rt.CompleteTalkQuest(character, def.Codename)
			}
			progress := func(count uint32) {
				authority.UpdateCharacter(character, "test-objective-event", func() bool {
					switch def.Objective {
					case ObjectiveKill:
						for recordProgress(character.ActiveQuests[activeQuestIndex(character, def.RefID)]) < count {
							if _, changed := rt.KillUpdater()(character, def.KillMonsterCodenames[0], fixtureKillRank(def)); !changed {
								t.Fatal("kill did not advance")
							}
						}
					case ObjectiveCollect:
						if rule, capture := captureRuleForQuest(def.Codename); capture {
							if _, changed := rt.CaptureQuestTrap(character, rule.skill, rule.monster, func() bool { return true }); !changed {
								t.Fatal("capture did not grant its item and timer")
							}
							break
						}
						rows, _, err := rt.PlanInventory(character, nil, []inventory.ItemAmount{{Codename: def.CollectItemCodename, Count: count - heldCollectCount(character, def)}})
						if err != nil {
							t.Fatal(err)
						}
						character.MissionInventory = rows
						rt.InventoryUpdater()(character)
					case ObjectiveCollectionTheme:
						// One talisman at a time through the book's own
						// registration, then the quest lane's updater: the
						// count is derived from the book, never stored.
						theme, ok := collectionTheme(def)
						if !ok {
							t.Fatalf("quest %s names the unknown theme %s", def.Codename, def.CollectionThemeCodename)
						}
						for registered := collectionThemeRegistered(character, def); registered < count; registered++ {
							book, added := collectionbook.Register(character.CollectionBook, uint8(theme.ID), uint8(registered+1))
							if !added {
								t.Fatalf("theme %s slot %d did not register", theme.CodeName, registered+1)
							}
							character.CollectionBook = book
							rt.InventoryUpdater()(character)
						}
					default:
						t.Fatalf("unhandled objective kind %d", def.Objective)
					}
					return true
				})
			}
			switch def.Objective {
			case ObjectiveTalk:
				if _, escort := escortCaptureRuleForQuest(def.Codename); escort {
					// A capture escort's talk pays only with its snake
					// captured: run the powder through the item lane
					// (the doors above stand stubbed, the roll wins).
					supply, _ := captureSupplyForQuest(def.Codename)
					authority.UpdateCharacter(character, "test-escort-capture", func() bool {
						if _, used := rt.BeginItemUse(character, supply.item, simulation.Spawn{}, 0); !used {
							t.Fatal("escort capture did not land")
						}
						return true
					})
					restart()
				}
			case ObjectiveDelivery:
				if def.AcceptanceUnavailable == "" && !deliveryMet(character, def) {
					t.Fatal("acceptance did not grant delivery")
				}
				authority.UpdateCharacter(character, "test-delivery-loss", func() bool {
					character.MissionInventory = nil
					rt.InventoryUpdater()(character)
					return true
				})
				restart()
				if _, err := complete(); err == nil {
					t.Fatal("delivery completed without items")
				}
				authority.UpdateCharacter(character, "test-delivery-recovery", func() bool {
					rows, _, err := rt.PlanInventory(character, nil, deliveryAmounts(def))
					if err != nil {
						t.Fatal(err)
					}
					character.MissionInventory = rows
					rt.InventoryUpdater()(character)
					return true
				})
				restart()
				if def.HandOverNpcCodename != "" {
					// A two-leg delivery pays only once its items are handed over.
					if _, err := complete(); err == nil {
						t.Fatal("two-leg delivery paid before its hand-over")
					}
					if _, err := rt.AdvanceNpcQuest(character, handOverToken(def.Codename), def.HandOverNpcCodename); err != nil {
						t.Fatal(err)
					}
					restart()
				}
			case ObjectiveParallel:
				for i := range def.Objectives {
					// An optional mission (past vf17C's required count) never
					// gates the pay; the required ones alone are driven.
					if def.Objectives[i].Optional {
						continue
					}
					if _, err := complete(); err == nil {
						t.Fatal("completed before all parallel objectives")
					}
					m := missionDefinition(def, i)
					if m.Objective == ObjectiveTalk {
						// A visit latches on its talk at its own NPC (the
						// hand-over door, without items).
						if _, err := rt.handOverDelivery(character, def.Codename, m.HandOverNpcCodename); err != nil {
							t.Fatal(err)
						}
						restart()
						continue
					}
					if m.Objective == ObjectiveDelivery {
						// Acceptance granted every mission's items; each is
						// handed over at its own NPC (the server's hand-over), through the
						// runtime's own transaction, not inside this one.
						if _, err := rt.handOverDelivery(character, def.Codename, m.HandOverNpcCodename); err != nil {
							t.Fatal(err)
						}
						restart()
						continue
					}
					authority.UpdateCharacter(character, "test-parallel-objective", func() bool {
						switch m.Objective {
						case ObjectiveKill:
							for recordProgress(missionRecord(character.ActiveQuests[activeQuestIndex(character, def.RefID)], m)) < m.KillCount {
								if _, changed := rt.KillUpdater()(character, m.KillMonsterCodenames[0], fixtureKillRank(m)); !changed {
									t.Fatal("parallel kill did not advance")
								}
							}
						case ObjectiveCollect:
							if rule, capture := captureRuleForQuest(def.Codename); capture && rule.item == m.CollectItemCodename {
								if _, changed := rt.CaptureQuestTrap(character, rule.skill, rule.monster, func() bool { return true }); !changed {
									t.Fatal("parallel capture did not grant its item and timer")
								}
								break
							}
							rows, _, err := rt.PlanInventory(character, nil, []inventory.ItemAmount{{Codename: m.CollectItemCodename, Count: m.CollectCount}})
							if err != nil {
								t.Fatal(err)
							}
							character.MissionInventory = rows
							rt.InventoryUpdater()(character)
						default:
							t.Fatal("unsupported parallel objective")
						}
						return true
					})
					restart()
				}
			case ObjectiveKill, ObjectiveCollect:
				if _, err := complete(); err == nil {
					t.Fatal("completed before objective")
				}
				required := objectiveRequired(def)
				if required > 1 {
					progress(required - 1)
					restart()
					if _, err := complete(); err == nil {
						t.Fatal("partial objective completed")
					}
				}
				if def.DeliveryNpcCodename != "" {
					if _, err := rt.AdvanceNpcQuest(character, def.Codename, def.DeliveryNpcCodename); err != nil {
						t.Fatal(err)
					}
				} else {
					progress(required)
				}
				restart()
			case ObjectiveCollectionTheme:
				// The native talisman mission: nothing completes at the NPC
				// until the theme holds its CompleteNum, and a partial theme
				// never does. The reward is a selection, which complete()
				// settles through the reward window.
				if _, err := complete(); err == nil {
					t.Fatal("completed before any talisman was registered")
				}
				required := objectiveRequired(def)
				if required > 1 {
					progress(1)
					restart()
					if _, err := complete(); err == nil {
						t.Fatal("a partially registered Collection Book theme completed")
					}
				}
				progress(required)
				restart()
			default:
				t.Fatalf("new objective %d needs lifecycle acceptance", def.Objective)
			}
			if _, err := complete(); err != nil {
				t.Fatal(err)
			}
			if len(character.ActiveQuests) != len(def.RequiredActiveQuestIDs) || activeQuestIndex(character, def.RefID) >= 0 || !slices.Contains(character.CompletedQuestIds, def.RefID) {
				t.Fatal("completion state missing")
			}
			if character.Gold == nil || *character.Gold != 1000+def.RewardGold {
				t.Fatal("gold reward mismatch")
			}
			if character.Experience == nil || *character.Experience != def.RewardExp {
				t.Fatal("experience reward mismatch")
			}
			if def.RewardSkillExp > 0 && (character.SkillExp == nil || *character.SkillExp != def.RewardSkillExp%progression.SkillExpPerSP || (character.SkillPoints == nil && def.RewardSkillExp >= progression.SkillExpPerSP) || (character.SkillPoints != nil && *character.SkillPoints != def.RewardSkillExp/progression.SkillExpPerSP)) {
				t.Fatal("skill experience reward mismatch")
			}
			for i := 0; i < missionCount(def); i++ {
				m := missionDefinition(def, i)
				if m.Objective == ObjectiveCollect && heldCollectCount(character, m) != 0 {
					t.Fatal("objective item was not consumed")
				}
			}
			// A reward may list one item in several rows (one stack each,
			// QNO_WC_SOLDIER_EA2_3's five stacks of 50): compare totals.
			want := map[string]int64{}
			for _, reward := range def.RewardItems {
				want[reward.ItemCodename] += int64(reward.Count)
			}
			for codename, total := range want {
				var count int64
				for _, row := range character.MissionInventory {
					if row.Codename == codename {
						count += row.StackCount
					}
				}
				if count != total {
					t.Fatalf("reward %s count %d, want %d", codename, count, total)
				}
			}
			restart()
			before = snapshot()
			if _, err := complete(); err == nil {
				t.Fatal("duplicate reward after login")
			}
			if !bytes.Equal(before, snapshot()) {
				t.Fatal("duplicate reward mutated authority")
			}
			// Subtest-local: the parallel rows must not share the outer err.
			_, err := rt.StartQuest(character, acceptToken(def))
			canRepeat := def.AcceptanceUnavailable == "" && (def.Repeatable || def.MaxCompletions > 1)
			if (err == nil) != canRepeat {
				t.Fatalf("repeatability=%v error=%v", def.Repeatable, err)
			}
			if canRepeat {
				restart()
			}
		})
	}
}

/*
================
TestQuestWireCapacityRefusesBeforeMutation

Both login lists have byte-sized counts. Refuse overflow without paying rewards.
================
*/
func TestQuestWireCapacityRefusesBeforeMutation(t *testing.T) {
	clientdata.RequireGameData(t)
	rt := testRuntime(t)
	c := questCharacter()
	// The native cap refuses a 34th quest under way long before the
	// 255-row wire boundary: at enterworld.MaxActiveQuests an offer's
	// Accept row becomes the refusal text, so StartQuest stops there.
	// A start can therefore never reach the wire check that follows the
	// cap in runtime.go; that check stays as a defence for a character
	// authored past the cap, and this half pins the cap instead.
	for i := 0; i < enterworld.MaxActiveQuests; i++ {
		c.ActiveQuests = append(c.ActiveQuests, enterworld.ActiveQuestRecord{RefID: uint32(10000 + i)})
	}
	before, _ := json.Marshal(c)
	if _, err := rt.StartQuest(c, "QNO_CH_SOLDIER_EA1_1"); err == nil {
		t.Fatal("accepted a quest past the native active limit")
	}
	after, _ := json.Marshal(c)
	if !bytes.Equal(before, after) {
		t.Fatal("capacity refusal mutated character")
	}
	c.ActiveQuests = c.ActiveQuests[:enterworld.MaxActiveQuests-1]
	if _, err := rt.StartQuest(c, "QNO_CH_SOLDIER_EA1_1"); err != nil {
		t.Fatal(err)
	}
	def, _ := rt.Defs.ByCodename("QNO_CH_SOLDIER_EA1_1")
	c.ActiveQuests = []enterworld.ActiveQuestRecord{BuildActiveQuestRecord(def, def.KillCount)}
	for i := 0; i < 255; i++ {
		c.CompletedQuestIds = append(c.CompletedQuestIds, uint32(10000+i))
	}
	before, _ = json.Marshal(c)
	if _, err := rt.AdvanceNpcQuest(c, def.Codename, def.EndNpcCodename); err == nil {
		t.Fatal("paid completion that cannot survive login")
	}
	after, _ = json.Marshal(c)
	if !bytes.Equal(before, after) {
		t.Fatal("completion capacity refusal paid or removed quest")
	}
	c.CompletedQuestIds = c.CompletedQuestIds[:254]
	if _, err := rt.AdvanceNpcQuest(c, def.Codename, def.EndNpcCodename); err != nil {
		t.Fatal(err)
	}
	if len(c.CompletedQuestIds) != 255 || !slices.Contains(c.CompletedQuestIds, def.RefID) {
		t.Fatal("last wire slot was not usable")
	}
}

/*
================
TestUnimplementedCatalogQuestsArePreservedThroughLogin

Unknown records retain every field through storage, unrelated progress and login.
================
*/
func TestUnimplementedCatalogQuestsArePreservedThroughLogin(t *testing.T) {
	clientdata.RequireGameData(t)
	textdata := gamedatatest.TextdataDir(t)
	catalog := NewCatalog(textdata)
	defs, err := LoadDefinitions(catalog, enterworld.NewTextdataItems(textdata))
	if err != nil {
		t.Fatal(err)
	}
	if catalog.Len() == 0 {
		t.Fatal("production quest catalog unavailable")
	}
	c := questCharacter()
	codes := make([]string, 0, len(catalog.rows))
	for code := range catalog.rows {
		codes = append(codes, code)
	}
	slices.Sort(codes)
	for _, code := range codes {
		row := catalog.rows[code]
		// The wire list holds maxQuestWireRecords ids; a cap-110 catalog is larger.
		if len(c.CompletedQuestIds) < maxQuestWireRecords {
			c.CompletedQuestIds = append(c.CompletedQuestIds, row.ID)
		}
		if _, implemented := defs.ByRefID(row.ID); implemented {
			continue
		}
		// Synthetic full-field persistence fixtures, not claims about these quests'
		// actual objectives. Unsupported records belong to their future owner.
		c.ActiveQuests = append(c.ActiveQuests, enterworld.ActiveQuestRecord{RefID: row.ID, U08: 2, U09: 1, Flags: 0x5c, Progress: 123, U10: 8, Contents: []enterworld.ActiveQuestContentsNode{{Tag: 1, Kind: 1, Description: "PERSISTENCE_FIXTURE", ObjectiveValues: []uint32{7, 9}}, {Tag: 2, Kind: 2, Description: "PERSISTENCE_SENTINEL", ObjectiveSentinel: true}}, TargetIds: []uint32{1000 + row.ID}})
	}
	if len(c.ActiveQuests) == 0 || len(c.ActiveQuests) > 255 || len(c.CompletedQuestIds) > 255 {
		t.Fatal("catalog does not fit the declared native login boundary")
	}
	dir := t.TempDir()
	seedCalls := 0
	options := store.Options{
		DefaultSkills: rewardTestSkillSeeder,
		DefaultQuests: func(string) ([]enterworld.ActiveQuestRecord, error) {
			seedCalls++
			return nil, nil
		},
	}
	authority, err := store.Open(dir, options)
	if err != nil {
		t.Fatal(err)
	}
	if err := authority.CreateCharacter("global-official", "quest-matrix", c); err != nil {
		authority.Close()
		t.Fatal(err)
	}
	c = authority.Characters().CharactersForDivision("global-official")[0]
	before, _ := json.Marshal(c)
	authority.Close()
	authority, err = store.Open(dir, options)
	if err != nil {
		t.Fatal(err)
	}
	defer authority.Close()
	c = authority.Characters().CharactersForDivision("global-official")[0]
	after, _ := json.Marshal(c)
	if !bytes.Equal(before, after) || seedCalls != 0 {
		t.Fatal("login rewrote/reseeded unsupported quests")
	}
	rt, err := NewRuntime(&enterworld.Deps{Characters: authority.Characters(), UpdateCharacter: authority.UpdateCharacter}, defs, testRuntime(t).ApplyExperience, paySkillPoints)
	if err != nil {
		t.Fatal(err)
	}
	if frames := rt.NotifyInventoryChanged(c); len(frames) != 0 {
		t.Fatal("inventory owner rewrote unknown objectives")
	}
	if frames, changed := rt.KillUpdater()(c, "MOB_CH_GYO", 0); changed || len(frames) != 0 {
		t.Fatal("kill owner rewrote unknown objectives")
	}
	after, _ = json.Marshal(c)
	if !bytes.Equal(before, after) {
		t.Fatal("unsupported records changed")
	}
	payload := enterworld.BuildLocalPlayerEntryPayload(c, &enterworld.LocalPlayerEntry{}, 0, nil)
	for _, q := range c.ActiveQuests {
		if !bytes.Contains(payload, EncodeQuestUpdateInsert(q)[1:]) {
			t.Fatalf("login lost unknown quest %d", q.RefID)
		}
	}
	completed := []byte{byte(len(c.CompletedQuestIds))}
	for _, id := range c.CompletedQuestIds {
		completed = append(completed, u32le(id)...)
	}
	if !bytes.Contains(payload, completed) {
		t.Fatal("login lost completed catalog references")
	}
	t.Logf("catalog=%d executable-definitions=%d unsupported-records-preserved=%d", catalog.Len(), defs.Len(), len(c.ActiveQuests))
}

/*
================
fixtureKillRank

Select an admitted native rank; rank refusal has its own behavioral coverage.
================
*/
func fixtureKillRank(def *Definition) uint8 {
	if len(def.KillRanks) > 0 {
		return def.KillRanks[0]
	}
	return 0
}

/*
================
acceptToken

What the offer dialogue accepts def with: a branching offer (Rahid 2)
needs one of its replies, so the catalog walk takes the first.
================
*/
func acceptToken(def *Definition) string {
	if len(def.OfferBranches) > 0 {
		return branchToken(def.Codename, 0)
	}
	return def.Codename
}

/*
================
completedPrerequisites

The completed quests that admit def: every required quest and the first
of its any-of list.
================
*/
func completedPrerequisites(def *Definition) []uint32 {
	completed := slices.Clone(def.RequiredQuestIDs)
	if len(def.RequiredAnyQuestIDs) > 0 {
		completed = append(completed, def.RequiredAnyQuestIDs[0])
	}
	return completed
}

// prerequisiteCounts completes each prerequisite as often as its count asks.
func prerequisiteCounts(def *Definition) map[uint32]uint32 {
	if len(def.RequiredQuestCompletions) == 0 {
		return nil
	}
	counts := map[uint32]uint32{}
	for i, count := range def.RequiredQuestCompletions {
		counts[def.RequiredQuestIDs[i]] = count
	}
	return counts
}
