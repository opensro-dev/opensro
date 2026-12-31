/*
===========================================================================

runtime.go - authoritative quest acceptance, progress and reward transactions

Inventory, scalar rewards and journal state commit through one character
door. Network frames describe committed state; they never drive progression.

===========================================================================
*/
package quest

import (
	"fmt"
	"math"
	"sync"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/calendar"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
)

const maxQuestWireRecords = 255

/*
================
Runtime

Owns definition lookups and quest mutations. Completion pays rewards and
appends history; abandonment removes only the active record.
CPSMission_OnNetProcessInLog0x31ED shares their presentation branch, but
persistence preserves the distinction.
================
*/
type Runtime struct {
	gatherMu   sync.Mutex
	gatherJobs map[int64]gatherJob
	// SpawnQuestMonster places a script monster RadiusMin + fraction *
	// RadiusSpan from the request's FixedPosition, or from the character
	// when it names none, inside the caller's character door.
	SpawnQuestMonster func(c *enterworld.Character, request simulation.QuestMonsterSpawn) bool
	CaptureRoll       func() (uint32, error)
	CalendarNow       func() calendar.Value
	// DailyNow is the real calendar day (packed YYYYMMDD) the daily
	// quest reset reads; nil reads the server's day (daily.go).
	DailyNow       func() uint32
	calendarMu     sync.Mutex
	periodStarts   map[uint32]uint32
	calendarHour   uint8
	calendarNextMs int64
	PlanInventory  func(*enterworld.Character, []inventory.ItemAmount, []inventory.ItemAmount) ([]enterworld.InventoryRow, []wire.Frame, error)
	// RewardRoom reports whether a completion's grants fit once its
	// removals leave the bag (empty places only): the finisher
	// talk's room test beside PlanInventory's transaction. Nil
	// never tests, so the talk always offers completion.
	RewardRoom func(*enterworld.Character, []inventory.ItemAmount, []inventory.ItemAmount) bool
	deps       Dependencies
	Defs       *Definitions
	// ApplyRoadExperience grants a fixed contract inside the same transaction.
	ApplyRoadExperience func(*enterworld.Character, int64, int64, uint32) ([]wire.Frame, bool)
	// ApplyExperience is the progression updater used inside the
	// quest-reward authority transaction. It opens no door itself, allowing
	// quest completion, gold, and experience to commit atomically.
	ApplyExperience func(character *enterworld.Character, expDelta, skillExpDelta int64, sourceGid uint32) ([]wire.Frame, bool)
	// ApplySkillPoints is the progression updater that pays a
	// definition's direct skill-point reward inside the same
	// transaction (the Forgotten World RS quests).
	ApplySkillPoints func(character *enterworld.Character, skillPoints int64) ([]wire.Frame, bool)
	// ApplyJobExperience is the progression updater that pays a
	// definition's job EXP (percent of the grade's requirement, at most
	// ceiling: RewardJobExpPercent, RewardJobExp) into the current job
	// inside the same transaction; it opens no door. Nil refuses such a
	// turn-in rather than drop the reward. Port-only, custom.
	ApplyJobExperience func(character *enterworld.Character, percent, ceiling int64) ([]wire.Frame, bool)
	// HonorAwards pays a quest's Activity Honor (honor_reward.go); nil is
	// Activity Honor off. Port-only, custom (#6167).
	HonorAwards HonorAwarder
	// AwardTempleAP pays a quest reward's temple area points
	// (temple_ap_reward.go): job is the dressed job byte read under the
	// character door, apType the reward row's association string and
	// points its AP dword. The composition root binds the division and
	// the action lane owns the book; nil is SRO_PHARAOH_TEMPLE off or a
	// detached test, and the native reward stands without points.
	AwardTempleAP func(job uint8, apType string, points int32) error
	// instanceHandlers is the instanced-world handler registry
	// (instance_handlers.go), keyed by instance definition.
	instanceHandlers instanceHandlerTable
	// The instanced-world doors below serve the quest programmes
	// (rahid6.go is the first). The action lane owns parties, layers and
	// transfers; the composition root wires these to it, binding the
	// division there - quest code is division-agnostic, like the
	// SpawnQuestMonster door above. All are nil in detached tests.
	// InstanceInvite opens a layer, moves the leader in and prompts the
	// eligible members; InstancePartyFacts answers the talk gates;
	// InstanceReturn returns one character to its transfer anchor and
	// InstanceClose ends a layer; PushCharacterFrames delivers frames
	// to one character by name; NowMs is the runtime clock.
	InstanceInvite     func(leader *enterworld.Character, call InstanceInviteCall) InstanceInviteOutcome
	InstancePartyFacts func(c *enterworld.Character) InstancePartyFacts
	InstanceReturn     func(c *enterworld.Character) bool
	InstanceClose      func(lease instance.Lease)
	// InSharingParty answers whether the character stands in a party
	// sharing both experience and items - the auto-share pair a party
	// quest (DivideType 1) requires to be offered, to start and to
	// count. The action lane owns parties; the composition root wires
	// it to the kill fan-out's own share test, which reads the party
	// registry without the division lock, so the kill and drop credit
	// doors (running inside character doors) may ask it too. Nil in
	// detached tests - and a party quest then starts for nobody and
	// counts for nobody.
	InSharingParty func(c *enterworld.Character) bool
	// InNpcConversation answers whether the character has an NPC
	// conversation open: an NPC selected for talk, or a live dialog
	// choice within one. The action lane owns selection and dialog
	// state; the composition root wires it there. Its stores lock
	// themselves, so the give-up door (running inside the character
	// door) may ask it without the division lock. Nil in detached
	// tests - and no conversation then blocks a give-up.
	InNpcConversation func(c *enterworld.Character) bool
	// SpawnExitGate raises a quest instance's exit gate beside the point
	// its boss fell, and RemoveExitGates takes a world's gates down when
	// its layer closes (action/questgate.go). Nil raises nothing.
	SpawnExitGate       func(world instance.ID, fell simulation.Spawn) bool
	RemoveExitGates     func(world instance.ID)
	PushCharacterFrames func(name string, frames []wire.Frame)
	NowMs               func() int64
	// rahid6 is the Rahid 6 programme's state (rahid6.go).
	rahid6 rahid6Programme
	// generalorder4 is the Removing the Danger programme's state
	// (generalorder4_layer.go).
	generalorder4 generalOrder4Programme
	// baekryoung10 is the White Snake programme's state
	// (baekryoung10_layer.go).
	baekryoung10 baekryoung10Programme
	// baekryoung13 is the letter to Sinmu programme's state
	// (baekryoung13_layer.go), baekryoung14 the escort's
	// (baekryoung14_layer.go).
	baekryoung13 baekryoung13Programme
	baekryoung14 baekryoung14Programme
	// baekryoung15 is The Truth 1 programme's state
	// (baekryoung15_layer.go), baekryoung16 The Truth 2 escort's
	// (baekryoung16_layer.go).
	baekryoung15 baekryoung15Programme
	baekryoung16 baekryoung16Programme
	// baekryoung17 is the Blood of the White Snake programme's
	// state (baekryoung17_layer.go).
	baekryoung17 baekryoung17Programme
	// easteu21 is the EASTEU 21 programme's state (easteu21.go).
	easteu21 easteu21Programme
	// ivy3 is the IVY 3 programme's state (ivy3.go).
	ivy3 ivy3Programme
	// goria7 is the GORIA 7 programme's state (goria7.go).
	goria7 goria7Programme
	// hwan is the Blue Berserk arenas' state (hwan_arena.go).
	hwan hwanProgramme
	// HwanLevelFrames builds the frames that announce a raised Blue Berserk
	// level (port-only, not native); the composition root wires it to the
	// action lane, which knows the character's world identity. Nil in
	// detached tests: the level still rises, nothing is announced.
	HwanLevelFrames func(c *enterworld.Character) []wire.Frame
	// SelectedMonster answers the codename and position of the monster the
	// character has selected (the Mountain Essence acts on it); the composition
	// root wires it to the action lane. Nil refuses the tool.
	SelectedMonster func(c *enterworld.Character) (string, simulation.Spawn, bool)
	// RetireSelectedMonster retires the selected monster where it stands
	// (taken, not killed: no loot, no kill credit); the composition root
	// wires it to the action lane. Nil refuses the capture.
	RetireSelectedMonster func(c *enterworld.Character) bool
	// RaiseCapturedFollower raises a capture-escort quest's captured
	// monster beside its captor and answers the frames that publish it;
	// the composition root wires it to the action lane. Nil refuses.
	RaiseCapturedFollower func(c *enterworld.Character, codename string) []wire.Frame
	// DismissCapturedFollower retires the captured follower for good and
	// answers its removal frames; the composition root wires it to the
	// action lane.
	DismissCapturedFollower func(c *enterworld.Character) []wire.Frame
	// CharacterPosition answers the character's live world pose (the
	// escort's cave probes read it); the composition root wires it to
	// the action lane. Nil never arrives anywhere.
	CharacterPosition func(c *enterworld.Character) (simulation.Spawn, bool)
	// hwanGM holds the levels /SETBERSERK set (hwan_level.go).
	hwanGM hwanOverrides
	// Hwan holds the operator knobs of the Blue Berserk quests (hwanknobs.go).
	// The zero value is the original behaviour.
	Hwan HwanKnobs
}

/*
================
OpResult

Quest state and rewards remain private. Only the level-up presentation may
fan out to peers through Broadcast.
================
*/
type OpResult struct {
	Frames    []wire.Frame
	Broadcast []wire.Frame
}

/*
================
NewRuntime

Reject incomplete reward wiring before any character can accept a quest.
================
*/
func NewRuntime(
	deps Dependencies,
	defs *Definitions,
	applyExperience func(*enterworld.Character, int64, int64, uint32) ([]wire.Frame, bool),
	applySkillPoints func(*enterworld.Character, int64) ([]wire.Frame, bool),
) (*Runtime, error) {
	if defs == nil {
		return nil, fmt.Errorf("quest runtime: nil definitions")
	}
	if applyExperience == nil {
		for _, def := range defs.All() {
			for _, stage := range def.Stages {
				if stage.RewardExp > 0 || stage.RewardSkillExp > 0 {
					return nil, fmt.Errorf("quest %s stage requires experience granter", def.Codename)
				}
			}
			if def.RewardExp > 0 || def.RewardSkillExp > 0 {
				return nil, fmt.Errorf("quest runtime: definition %s pays %d exp but no exp granter is wired (progression GrantExperience)", def.Codename, def.RewardExp)
			}
		}
	}
	if applySkillPoints == nil {
		for _, def := range defs.All() {
			for _, stage := range def.Stages {
				if stage.RewardSkillPoints > 0 {
					return nil, fmt.Errorf("quest %s stage requires skill-point granter", def.Codename)
				}
			}
			if def.RewardSkillPoints > 0 {
				return nil, fmt.Errorf("quest runtime: definition %s pays %d skill points but no skill-point granter is wired (progression SkillPointsUpdater)", def.Codename, def.RewardSkillPoints)
			}
		}
	}
	rt := &Runtime{deps: deps, Defs: defs, ApplyExperience: applyExperience, ApplySkillPoints: applySkillPoints, CalendarNow: calendar.Current, DailyNow: realToday, periodStarts: make(map[uint32]uint32)}
	for _, def := range defs.All() {
		rt.periodStarts[def.RefID] = def.PeriodStartLimit
	}
	return rt, nil
}

/*
================
BuildActiveQuestRecord

Untimed records omit the duration flag so the client retains its unlimited
sentinel. Objective values format the authored SN_CON text; talk objectives
carry the no-array sentinel. U08 carries the native run/limit nibble pair.
================
*/
func BuildActiveQuestRecord(def *Definition, progress uint32) enterworld.ActiveQuestRecord {
	if len(def.Stages) > 0 {
		def, _ = definitionAtStage(def, 0)
	}
	if def.Objective == ObjectiveParallel {
		record := enterworld.ActiveQuestRecord{RefID: def.RefID, Stage: def.stageIndex, U08: repeatTitleByte(def, 0), Flags: 0x08 | 0x10, U10: def.windowKindByte()}
		for i := 0; i < missionCount(def); i++ {
			record.Contents = append(record.Contents, BuildActiveQuestRecord(missionDefinition(def, i), 0).Contents...)
		}
		return record
	}
	node := enterworld.ActiveQuestContentsNode{
		Tag:         def.missionIndex + 1,
		Kind:        1,
		Description: def.ContentsSymbol,
	}
	switch def.Objective {
	case ObjectiveCollect, ObjectiveKill, ObjectiveCollectionTheme, ObjectiveJobWar, ObjectivePvpMatch, ObjectivePlayerKill:
		// A kill counter and a Collection Book theme's registered count
		// stop at the objective; a collect count is the raw balance
		// (heldCollectCount).
		if def.Objective != ObjectiveCollect && progress > objectiveRequired(def) {
			progress = objectiveRequired(def)
		}
		if progress >= objectiveRequired(def) {
			node.CompletionReached = true
			// The heart counter stays in progress at any count: the
			// reference server's resuscitation quest always reports its
			// hearts as in progress, so every pickup shows its notice.
			if def.Codename != resuscitationQuest {
				node.Kind = 0
			}
		}
		node.ObjectiveValues = []uint32{progress}
	default:
		node.ObjectiveSentinel = true
	}
	return enterworld.ActiveQuestRecord{
		RefID:    def.RefID,
		Stage:    def.stageIndex,
		U08:      repeatTitleByte(def, 0),
		Flags:    0x08 | 0x10,
		U10:      def.windowKindByte(),
		Contents: []enterworld.ActiveQuestContentsNode{node},
	}
}

/*
================
activeQuestIndex

Call under the character read or mutation door while the list can change.
================
*/
func activeQuestIndex(character *enterworld.Character, refID uint32) int {
	for index, record := range character.ActiveQuests {
		if record.RefID == refID {
			return index
		}
	}
	return -1
}

/*
================
questCompleted

Completion history survives logout and governs repeat acceptance.
================
*/
func questCompleted(character *enterworld.Character, refID uint32) bool {
	for _, id := range character.CompletedQuestIds {
		if id == refID {
			return true
		}
	}
	return false
}

/*
================
objectiveMet

Recheck inventory truth at the authority boundary. Persisted counters may
be stale after a catalog correction or an item transaction.
================
*/
func objectiveMet(c *enterworld.Character, def *Definition, record enterworld.ActiveQuestRecord) bool {
	if waitingBranch(def, record) {
		return record.WaitAchieved
	}
	if _, capture := captureRuleForQuest(def.Codename); capture && record.RemainingMinutes == 0 {
		return false
	}
	if def.TimeLimitSeconds > 0 && timedSecondsLeft(record) == 0 {
		return false
	}
	switch def.Objective {
	case ObjectiveParallel:
		if len(def.Objectives) < 2 {
			return false
		}
		for i := range def.Objectives {
			if def.Objectives[i].Optional {
				continue
			}
			m := missionDefinition(def, i)
			met := objectiveMet(c, m, missionRecord(record, m))
			if def.Objectives[i].Objective == ObjectiveTalk {
				// A visit stands on its talk's latch, not on the talk
				// objective's standing truth.
				met = handedOver(missionRecord(record, m))
			}
			if !met {
				return false
			}
		}
		return true
	case ObjectiveTalk:
		return true
	case ObjectiveDelivery:
		if def.HandOverNpcCodename != "" {
			return handedOver(record)
		}
		return deliveryMet(c, def)
	case ObjectiveCollect:
		return heldCollectCount(c, def) >= def.CollectCount
	case ObjectiveKill, ObjectivePvpMatch, ObjectivePlayerKill:
		return recordProgress(record) >= def.KillCount
	case ObjectiveCollectionTheme:
		// The native talisman mission's check: registered count ==
		// CompleteNum (CMissionTalismanCollection::Check).
		return collectionThemeAccomplished(c, def)
	case ObjectiveJobWar:
		// The progress the acceptance and JobWarUpdater set: a daily once
		// done stays done until it is turned in.
		return recordProgress(record) >= jobWarObjectiveCount
	default:
		return false
	}
}

/*
================
heldCollectCount

Return the raw item balance, as the reference server's gather mission
reports it: it sends the held count to the journal unclamped, so 28 held
items show "(28)". Completion compares it against the objective count.
Callers hold the character door while reading mutable inventory rows.
================
*/
func heldCollectCount(character *enterworld.Character, def *Definition) uint32 {
	var held int64
	for _, row := range character.MissionInventory {
		if inventory.InBag(character, row.Slot) && row.RefObjID == def.CollectItemRefID {
			count := row.StackCount
			if count < 1 {
				// A present row with no stack word is one item (the
				// equip rows' shape).
				count = 1
			}
			held += count
		}
	}
	if held < 0 {
		return 0
	}
	if held > math.MaxUint32 {
		return math.MaxUint32
	}
	return uint32(held)
}

/*
================
recordProgress

Reads the first objective counter from the persisted journal projection.
================
*/
func recordProgress(record enterworld.ActiveQuestRecord) uint32 {
	if len(record.Contents) == 0 || len(record.Contents[0].ObjectiveValues) == 0 {
		return 0
	}
	return record.Contents[0].ObjectiveValues[0]
}

/*
================
inSharingParty

Whether the character stands in a party sharing experience and
items, through the wired probe; an unwired runtime answers no, so a
party quest's offer and counting stay shut rather than open.
================
*/
func (rt *Runtime) inSharingParty(character *enterworld.Character) bool {
	return rt.InSharingParty != nil && rt.InSharingParty(character)
}

/*
================
inNpcConversation

Whether the character has an NPC conversation open, through the
wired probe; an unwired runtime answers no, so a detached give-up
keeps its standing behaviour.
================
*/
func (rt *Runtime) inNpcConversation(character *enterworld.Character) bool {
	return rt.InNpcConversation != nil && rt.InNpcConversation(character)
}

/*
================
StartQuest

Acceptance validates availability and plans delivery grants before adding
the journal record. Reacceptance uses current inventory, never stale progress.
================
*/
func (rt *Runtime) StartQuest(character *enterworld.Character, codename string) (OpResult, error) {
	if character == nil {
		return OpResult{}, fmt.Errorf("quest start: nil character")
	}
	codename, branch, branched := parseBranchToken(codename)
	def, ok := rt.Defs.ByCodename(codename)
	if !ok {
		return OpResult{}, fmt.Errorf("quest start: codename %s has no loaded definition", codename)
	}
	// A branching offer is accepted only with one of its replies.
	if branched != (len(def.OfferBranches) > 0) || branch >= max(1, len(def.OfferBranches)) {
		return OpResult{}, fmt.Errorf("quest start: %s needs one of its %d offer replies", codename, len(def.OfferBranches))
	}
	rt.endOnAccept(character, def, branch, branched)
	var refusal error
	var record enterworld.ActiveQuestRecord
	var inventoryFrames []wire.Frame
	changed := rt.deps.Update(character, "quest-start", func() bool {
		rt.calendarMu.Lock()
		defer rt.calendarMu.Unlock()
		if !rt.calendarAvailableLocked(def, false) {
			refusal = fmt.Errorf("quest start: %s calendar condition unavailable", codename)
			return false
		}
		if character.DeletePending {
			refusal = fmt.Errorf("quest start: character is pending deletion")
			return false
		}
		if activeQuestIndex(character, def.RefID) >= 0 {
			refusal = fmt.Errorf("quest start: %s (id %d) is already active", codename, def.RefID)
			return false
		}
		// Natively an offer's Accept row becomes SN_TALK_COMMON_MAXQUEST
		// at 33 quests under way, so no 34th can start; the door refuses
		// a forged acceptance the talk never offered.
		if len(character.ActiveQuests) >= enterworld.MaxActiveQuests {
			refusal = fmt.Errorf("quest start: active quest limit reached")
			return false
		}
		// The native login sections carry u8 counts. Never accept a record
		// which would disappear behind the login composer's 255-row boundary.
		if len(character.ActiveQuests) >= maxQuestWireRecords {
			refusal = fmt.Errorf("quest start: active quest wire capacity reached")
			return false
		}
		if !rt.canAcceptAgain(character, def) {
			refusal = fmt.Errorf("quest start: %s (id %d) is already completed", codename, def.RefID)
			return false
		}
		if !prerequisitesMet(character, def) {
			refusal = fmt.Errorf("quest start: %s prerequisites are incomplete", codename)
			return false
		}
		// A party quest (DivideType 1) starts only in a party sharing
		// experience and items, the native divide type's party test at
		// the offer; the giver holds the same gate in OptionsForNpc.
		if def.StartParty() && !rt.inSharingParty(character) {
			refusal = fmt.Errorf("quest start: %s requires a party sharing experience and items", codename)
			return false
		}
		level := int64(1)
		if character.Level != nil {
			level = *character.Level
		}
		if !levelAdmitted(def, level) || (def.CountryByte != 3 && int(def.CountryByte) != enterworld.NativeCountryByte9C(character)) {
			refusal = fmt.Errorf("quest start: %s is unavailable for this level/country", codename)
			return false
		}
		var acceptanceItems []inventory.ItemAmount
		acceptanceItems = acceptanceGrants(def)
		acceptanceItems = append(acceptanceItems, rahid6AcceptanceItems(def)...)
		acceptanceItems = append(acceptanceItems, easteu21AcceptanceItems(def)...)
		acceptanceItems = append(acceptanceItems, ivy3AcceptanceItems(def)...)
		acceptanceItems = append(acceptanceItems, specAcceptanceGrants(def)...)
		acceptanceItems = append(acceptanceItems, baekryoung12AcceptanceItems(def)...)
		supply, suppliesTraps := captureSupplyForQuest(def.Codename)
		suppliesTraps = suppliesTraps && !supply.afterCompletion
		if suppliesTraps {
			acceptanceItems = append(acceptanceItems, inventory.ItemAmount{Codename: supply.item, Count: uint32(supply.count)})
		}
		// The server's POTION_4 start talk takes what it consumes before it
		// grants the delivery, in the
		// same inventory transaction here.
		acceptanceTaken := acceptanceConsumption(character, def)
		if len(acceptanceItems) > 0 || len(acceptanceTaken) > 0 {
			if rt.PlanInventory == nil {
				refusal = fmt.Errorf("quest acceptance inventory owner unavailable")
				return false
			}
			rows, frames, err := rt.PlanInventory(character, acceptanceTaken, acceptanceItems)
			if err != nil {
				refusal = inventoryRefusal(def, err)
				return false
			}
			character.MissionInventory = rows
			inventoryFrames = frames
		}
		// The server's Cerberus talk grants the first scissors without stamping
		// the day:
		// only a refill spends it.
		if suppliesTraps && !supply.spendAtGrant {
			rt.stampSupplyDay(character, def.RefID)
		}
		progress := uint32(0)
		switch def.Objective {
		case ObjectiveCollect:
			// A collect quest accepted while the character already
			// holds objective items starts at the held count (the
			// recompute-from-inventory rule the action hook keeps).
			progress = heldCollectCount(character, def)
		case ObjectiveCollectionTheme:
			// The native setup and enter-world paths re-check every mission,
			// so a theme finished before the acceptance stands complete at
			// once (the theme-reward quest finding, claim 3.4).
			progress = collectionThemeRegistered(character, def)
		case ObjectiveJobWar:
			// A run taken part in before the acceptance counts: the
			// daily is the participation, not what follows the talk.
			progress = rt.jobWarProgress(character)
		}
		record = BuildActiveQuestRecord(def, progress)
		if def.Codename == easteu21QuestCodename {
			rt.stampEasteu21Acceptance(character, def)
		}
		if def.Codename == ivy3QuestCodename {
			rt.stampIvy3Acceptance(character, def)
		}
		if branched {
			record.Branch = uint8(branch)
			if wait := def.OfferBranches[branch].WaitMinutes; wait > 0 {
				record.WaitMinutes = wait
				record.Progress = packQuestMinutes(wait)
				record.Flags |= 4
			}
		}
		if def.TimeLimitSeconds > 0 {
			record.RemainingSeconds = def.TimeLimitSeconds
			record.Progress = packQuestMinutes(record.RemainingSeconds / secondsPerMinute)
			record.Flags |= 4
		}
		record, _ = refreshMissions(character, def, record, "", 0)
		record.U08 = repeatTitleByte(def, completionCount(character, def.RefID))
		next := make([]enterworld.ActiveQuestRecord, 0, len(character.ActiveQuests)+1)
		next = append(next, character.ActiveQuests...)
		next = append(next, record)
		character.ActiveQuests = next
		if len(acceptanceItems) > 0 || len(acceptanceTaken) > 0 {
			updates, _ := rt.applyInventoryChange(character)
			inventoryFrames = append(inventoryFrames, updates...)
		}
		if def.PeriodStartLimit > 0 {
			rt.periodStarts[def.RefID]--
		}
		return true
	})
	if refusal != nil {
		return OpResult{}, refusal
	}
	if !changed {
		return OpResult{}, fmt.Errorf("quest start: character is no longer authoritative")
	}
	frames := append(inventoryFrames, wire.Frame{Opcode: OpQuestUpdate, Payload: EncodeQuestUpdateInsert(record)})
	if def.AcceptNoticeSymbol != "" {
		frames = append(frames, questNotification(def.AcceptNoticeSymbol))
	}
	return OpResult{Frames: frames}, nil
}

/*
================
NpcOption

Semantic dialog row. Authored symbols remain localized by the client.
================
*/
type NpcOption struct {
	Codename, TitleSymbol, PromptSymbol      string
	AcceptResponseSymbol, DenyResponseSymbol string
	Pages                                    []OfferPage
	Branches                                 []NpcBranch
	Informational                            bool
	// SideTalk rows speak PromptSymbol and record it as heard through
	// AdvanceNpcQuest (the server Rahid 4 dialogue talk's pending bit).
	SideTalk bool
	Complete bool
	// Reward rows speak PromptSymbol and lead to the quest's reward window,
	// where a selection quest is claimed.
	Reward bool
	// AcceptRowSymbol, on an offer, is its one reply row, which accepts
	// (QuestSpec.OfferAcceptRowSymbol).
	AcceptRowSymbol string
}

/*
================
completionOption

The finisher-talk row for a quest whose goals are met: the
completion row as built, or the quest's own inventory-full line in
its place when the reward has no room once the hand-in's removals
are out - the native talk tests the reward's room before it may
say 'done', so a full bag is told at the talk's start, not refused
at the hand-in. A quest carrying no inventory-full line keeps its
completion row whatever the room.
================
*/
func (rt *Runtime) completionOption(character *enterworld.Character, done NpcOption, def *Definition, record enterworld.ActiveQuestRecord) NpcOption {
	if !holdsRewardJob(character, def) {
		return NpcOption{Codename: done.Codename, TitleSymbol: done.TitleSymbol, PromptSymbol: def.JobRequiredSymbol, Informational: true}
	}
	full := rewardFullDefinition(def)
	if full.InventoryFullSymbol == "" || rt.rewardFitsAfterHandIn(character, def, record) {
		return done
	}
	return NpcOption{Codename: done.Codename, TitleSymbol: done.TitleSymbol, PromptSymbol: full.InventoryFullSymbol, Informational: true}
}

/*
================
rewardFitsAfterHandIn

Whether a completion's reward fits once its removals leave the
bag, tested for the finisher's talk: the same movement the reward
transaction runs (rewardInventoryChange), judged by the room test
(RewardRoom). A completion moving no items, an untestable one and
one with no room tester wired all fit - only a proven full bag
holds the talk back.
================
*/
func (rt *Runtime) rewardFitsAfterHandIn(character *enterworld.Character, def *Definition, record enterworld.ActiveQuestRecord) bool {
	if rt.RewardRoom == nil || (len(def.RewardItems) == 0 && !collectsItems(def) && len(def.ClearOnEnd) == 0) {
		return true
	}
	consume, grants, err := rewardInventoryChange(character, def, record, nil, false)
	if err != nil {
		return true
	}
	return rt.RewardRoom(character, consume, grants)
}

/*
================
OptionsForNpc

Project active turn-ins before available offers under the character read door.
================
*/
func (rt *Runtime) OptionsForNpc(character *enterworld.Character, npcCodename string) []NpcOption {
	if character == nil || character.DeletePending {
		return nil
	}
	country := enterworld.NativeCountryByte9C(character)
	level := int64(1)
	if character.Level != nil {
		level = *character.Level
	}
	// A party quest (DivideType 1) is offered only in a party sharing
	// experience and items; without one the giver offers nothing.
	sharingParty := rt.inSharingParty(character)
	var completes, offers []NpcOption
	for _, def := range rt.Defs.All() {
		active := activeQuestIndex(character, def.RefID) >= 0
		// A quest no NPC offers (its start NPC is empty: the escort
		// steps begin in another quest's hands) still talks at its
		// end NPC - its passage and completion rows live there.
		if (def.StartNpcCodename == "" && !(active && def.EndNpcCodename == npcCodename)) ||
			(def.CountryByte != 3 && int(def.CountryByte) != country) {
			continue
		}
		if active {
			def = branchDefinition(def, character.ActiveQuests[activeQuestIndex(character, def.RefID)])
		}
		if active && currentEndNpc(character, def) != npcCodename {
			if row, spoken := sideTalkOption(def, character.ActiveQuests[activeQuestIndex(character, def.RefID)], npcCodename); spoken {
				completes = append(completes, row)
				continue
			}
		}
		if active && len(def.Stages) > 0 {
			record := character.ActiveQuests[activeQuestIndex(character, def.RefID)]
			current, ok := definitionAtStage(def, record.Stage)
			if !ok || current.EndNpcCodename != npcCodename {
				continue
			}
			if stageObjectiveMet(character, current, record) {
				done := NpcOption{Codename: stageToken(def.Codename, record.Stage), TitleSymbol: def.TitleSymbol, PromptSymbol: current.CompletePromptSymbol, Pages: current.TalkPages, Complete: true}
				completes = append(completes, rt.completionOption(character, done, current, record))
			} else if current.NotAchievedSymbol != "" {
				// The stage's own BASIC_MENUSTRING_NOT_ACHIEVED line, as an
				// unstaged quest shows its own below.
				completes = append(completes, NpcOption{Codename: def.Codename, TitleSymbol: def.TitleSymbol, PromptSymbol: current.NotAchievedSymbol, Informational: true})
			}
			continue
		}
		if active && def.DeliveryNpcCodename == npcCodename && npcCodename != "" && heldCollectCount(character, def) < def.CollectCount {
			completes = append(completes, NpcOption{Codename: def.Codename, TitleSymbol: def.TitleSymbol, PromptSymbol: def.DeliveryPromptSymbol, Complete: true})
			continue
		}

		if active {
			if row, handled := handOverRow(character, def, npcCodename); handled {
				if row != nil {
					completes = append(completes, *row)
				}
				continue
			}
		}
		if active && rewardNpcMatches(def, npcCodename) && (def.Objective == ObjectiveTalk || objectiveMet(character, def, character.ActiveQuests[activeQuestIndex(character, def.RefID)])) && rt.baekryoung10TalkReady(character, def) && rt.baekryoung4EscortReady(character, def) && rt.baekryoung14TalkReady(character, def) && rt.baekryoung15TalkReady(character, def) && rt.baekryoung16TalkReady(character, def) {
			// A selection quest claims in the reward window, never at the
			// NPC (the later client's CIFQuestReward): its row leads there.
			choice := len(def.RewardChoices) > 0
			done := NpcOption{
				Codename: def.Codename, TitleSymbol: def.TitleSymbol,
				PromptSymbol: def.CompletePromptSymbol, Pages: def.TalkPages, Complete: !choice, Reward: choice,
			}
			completes = append(completes, rt.completionOption(character, done, def, character.ActiveQuests[activeQuestIndex(character, def.RefID)]))
			continue
		}
		if !active {
			if option, offered := rt.easteu21NoPartyOption(character, def, npcCodename, level); offered {
				completes = append(completes, option)
				continue
			}
			if option, offered := rt.ivy3NoPartyOption(character, def, npcCodename, level); offered {
				completes = append(completes, option)
				continue
			}
		}
		// A daily quest spent for today answers with its count-limit line
		// in the offer's place (daily.go owns the reset behind it).
		if !active && rt.dailySpentToday(character, def) && def.CountLimitSymbol != "" && questNpcMatches(def, def.StartNpcCodename, npcCodename) {
			completes = append(completes, NpcOption{
				Codename: def.Codename, TitleSymbol: def.TitleSymbol,
				PromptSymbol: def.CountLimitSymbol, Informational: true,
			})
		}
		// The level gates taking a quest, never reporting one already taken:
		// a character that lost a level keeps its turn-in (as MarkerStates).
		if !active && levelAdmitted(def, level) && rt.canAcceptAgain(character, def) && prerequisitesMet(character, def) && rt.calendarAvailable(def, false) && (!def.StartParty() || sharingParty) && questNpcMatches(def, def.StartNpcCodename, npcCodename) {
			prompt, accept, row := def.OfferPromptSymbol, def.AcceptResponseSymbol, def.OfferAcceptRowSymbol
			// The server's configured-event dispatch: DifferentString only selects the
			// after-one-clear offer when the persisted completion count > 0.
			if def.RepeatOfferPromptSymbol != "" && completionCount(character, def.RefID) > 0 {
				prompt = def.RepeatOfferPromptSymbol
				if def.RepeatOfferAcceptRowSymbol != "" {
					row = def.RepeatOfferAcceptRowSymbol
				}
				if def.RepeatAcceptResponseSymbol != "" {
					accept = def.RepeatAcceptResponseSymbol
				}
			}
			offers = append(offers, NpcOption{
				Codename: def.Codename, TitleSymbol: def.TitleSymbol,
				PromptSymbol:         prompt,
				AcceptResponseSymbol: accept, DenyResponseSymbol: def.DenyResponseSymbol,
				Pages: def.OfferPages, Branches: offerBranchRows(def), AcceptRowSymbol: row,
			})
		}
		// Supplies belong to the giver. The Niya hunter and the turn-in NPC differ.
		if supply, available := rt.captureSupplyOption(character, def, npcCodename); available {
			completes = append(completes, supply)
			continue
		}
		if active && questNpcMatches(def, def.EndNpcCodename, npcCodename) && def.NotAchievedSymbol != "" {
			if travel, offered := rt.rahid6TravelOption(character, def, npcCodename); offered {
				completes = append(completes, travel)
				continue
			}
			if travel, offered := rt.generalOrder4TravelOption(character, def, npcCodename); offered {
				completes = append(completes, travel)
				continue
			}
			if travel, offered := rt.baekryoung10TravelOption(character, def, npcCodename); offered {
				completes = append(completes, travel)
				continue
			}
			if travel, offered := rt.baekryoung17TravelOption(character, def, npcCodename); offered {
				completes = append(completes, travel)
				continue
			}
			if travel, offered := rt.baekryoung14TravelOption(character, def, npcCodename); offered {
				completes = append(completes, travel)
				continue
			}
			if travel, offered := rt.baekryoung16TravelOption(character, def, npcCodename); offered {
				completes = append(completes, travel)
				continue
			}
			if grant, offered := rt.easteu21GrantOption(character, def, npcCodename); offered {
				completes = append(completes, grant)
				continue
			}
			if grant, offered := rt.ivy3GrantOption(character, def, npcCodename); offered {
				completes = append(completes, grant)
				continue
			}
			if entry, offered := rt.goria7EntryOption(character, def, npcCodename); offered {
				completes = append(completes, entry)
				continue
			}
			if entry, offered := rt.hwanEntryOption(character, def, npcCodename); offered {
				completes = append(completes, entry)
				continue
			}
			prompt := notAchievedSymbol(character, def, character.ActiveQuests[activeQuestIndex(character, def.RefID)])
			completes = append(completes, NpcOption{Codename: def.Codename, TitleSymbol: def.TitleSymbol, PromptSymbol: prompt, Informational: true})
		}
		if travel, offered := rt.baekryoung13TravelOption(character, def, npcCodename); offered {
			completes = append(completes, travel)
			continue
		}
		// The Truth 1's follow-me row stands outside the
		// not-achieved chain above: its class carries no
		// not-achieved line, so that chain never opens for it.
		if travel, offered := rt.baekryoung15TravelOption(character, def, npcCodename); offered {
			completes = append(completes, travel)
			continue
		}
	}
	return append(completes, offers...)
}

/*
================
currentEndNpc

The end NPC of the active quest's current stage.
================
*/
func currentEndNpc(c *enterworld.Character, def *Definition) string {
	at := activeQuestIndex(c, def.RefID)
	if at < 0 {
		return ""
	}
	current, ok := definitionAtStage(def, c.ActiveQuests[at].Stage)
	if !ok {
		return ""
	}
	return current.EndNpcCodename
}

/*
================
CompleteTalkQuest

Talk objectives use the same atomic reward owner as combat and collection.
================
*/
func (rt *Runtime) CompleteTalkQuest(character *enterworld.Character, codename string) (OpResult, error) {
	def, ok := rt.Defs.ByCodename(codename)
	if !ok || def.Objective != ObjectiveTalk {
		return OpResult{}, fmt.Errorf("quest talk complete: invalid objective %s", codename)
	}
	result, err := rt.completeReward(character, def)
	if err != nil {
		return result, err
	}
	if _, escort := escortCaptureRuleForQuest(def.Codename); escort && rt.DismissCapturedFollower != nil {
		// The capture pays with its snake beside the player: the
		// native pay releases it (its 0x1EC) in the same talk.
		result.Frames = append(result.Frames, rt.DismissCapturedFollower(character)...)
	}
	return result, nil
}

/*
================
rewardRefusal

The reward answer a refused selection carries: [2, reason] in the
native acknowledgement grammar (decodeQuestAcknowledgement), with the
v1.188 server's reasons (rewardRefusalUnknown / rewardRefusalCount).
Unmapped failures stay handler errors; the hub answers those [2, 0].
================
*/
func rewardRefusal(reason uint8) OpResult {
	return OpResult{Frames: []wire.Frame{{Opcode: 0xb29a, Payload: []byte{2, reason}}}}
}

/*
================
HandleRewardSelect

The reward-window request: kind-2 quests, and selection quests with
their pick (wire.go). A selection quest without a pick, or a pick the
row refuses, answers the native refusal and settles nothing.
Acknowledge after the reward transaction so failed or replayed
requests cannot signal success.
================
*/
func (rt *Runtime) HandleRewardSelect(character *enterworld.Character, payload []byte) (OpResult, error) {
	refID, picks, err := DecodeQuestRewardRequest(payload)
	if err != nil {
		return OpResult{}, err
	}
	def, ok := rt.Defs.ByRefID(refID)
	if !ok {
		return rewardRefusal(rewardRefusalUnknown), nil
	}
	if def.KindByte != 2 && len(def.RewardChoices) == 0 {
		return OpResult{}, fmt.Errorf("quest reward: %s (id %d) is kind %d - only kind 2 and selection quests open the reward window", def.Codename, refID, def.KindByte)
	}
	var choices []int
	if len(def.RewardChoices) > 0 {
		resolved, reason, ok := resolveRewardPicks(def, enterworld.NativeCountryByte9C(character), picks)
		if !ok {
			return rewardRefusal(reason), nil
		}
		choices = resolved
	} else if len(picks) > 0 {
		return rewardRefusal(rewardRefusalCount), nil
	}

	result, err := rt.completeRewardPicks(character, def, choices)
	if err != nil {
		return result, err
	}
	// CPSMission_OnQuestAcceptResponse0xB29A consumes successful B29A and
	// triggers SND_QUEST. The
	// journal delta alone cannot acknowledge the native reward operation.
	ack := wire.NewWriter(5).U8(1).U32(refID).Payload()
	result.Frames = append(result.Frames, wire.Frame{Opcode: 0xb29a, Payload: ack})
	return result, nil
}

/*
================
completeReward

Unstaged quests enter the shared transaction without a stage confirmation.
================
*/
func (rt *Runtime) completeReward(character *enterworld.Character, def *Definition) (OpResult, error) {
	return rt.completeRewardAt(character, def, nil, "")
}

/*
================
completeRewardAt

Plan inventory before committing any reward. Stage identity, objective truth
and exchange quantities are rechecked inside the same character door.
================
*/
func (rt *Runtime) completeRewardAt(character *enterworld.Character, def *Definition, expectedStage *uint16, npc string) (OpResult, error) {
	return rt.settleReward(character, def, expectedStage, npc, nil, false)
}

/*
================
completeRewardPicks

completeReward with the reward window's picked choices (nil for a quest
without choices). A selection quest refuses any completion without its
SelectionCnt picks.
================
*/
func (rt *Runtime) completeRewardPicks(character *enterworld.Character, def *Definition, picks []int) (OpResult, error) {
	return rt.settleReward(character, def, nil, "", picks, false)
}

/*
================
rewardInventoryChange

The item movement a completion runs: what the hand-in takes (the
pay's own amounts - completionConsumption, so a gathering's surplus
leaves and a received item hands in at its authored count - plus
the cleanup of the quest's own tools) and what it pays, at the
exchange count the character's holdings set. The reward
transaction and the finisher talk's room test read this one
computation, so the talk never promises room the hand-in will
not find.
================
*/
func rewardInventoryChange(character *enterworld.Character, def *Definition, record enterworld.ActiveQuestRecord, picks []int, force bool) (consume, grants []inventory.ItemAmount, err error) {
	count, err := resuscitationExchangeCount(character, def)
	if err != nil {
		return nil, nil, err
	}
	consume = completionConsumption(character, def, count)
	if waitingBranch(def, record) {
		// The server Rahid 2 talk's waiting branch never needed the objective
		// items:
		// whatever was gathered leaves with the quest instead.
		consume = consume[:0]
		for _, item := range collectionConsumption(def) {
			if held := captureItemCount(character, item.Codename); held > 0 {
				consume = append(consume, inventory.ItemAmount{Codename: item.Codename, Count: held})
			}
		}
	}
	consume = append(consume, captureSupplyCleanup(character, def)...)
	consume = append(consume, exchangeReturns(character, def)...)
	consume = append(consume, questToolCleanup(character, def)...)
	consume = append(consume, ivy3CompletionCleanup(character, def)...)
	consume = append(consume, optionalMissionCleanup(character, def)...)
	consume = append(consume, questItemCleanup(character, def, consume)...)
	consume = append(consume, clearOnEndAmounts(character, def)...)
	if force {
		consume = clampToHeld(character, consume)
	}
	for _, r := range rewardItemsWithChoices(def, picks) {
		grants = append(grants, inventory.ItemAmount{Codename: rewardItemForCharacter(character, r.ItemCodename), Count: r.Count * count})
	}
	return consume, grants, nil
}

/*
================
settleReward

The reward transaction. force is the GM /COMPQ: the objective, the turn-in
fee and the choice pick are waived, and consumption takes only what the
character holds, so every other rule (inventory room, experience, history,
stage advance) still runs through the one owner.
================
*/
func (rt *Runtime) settleReward(character *enterworld.Character, def *Definition, expectedStage *uint16, npc string, picks []int, force bool) (OpResult, error) {
	refID := def.RefID
	if force && len(picks) == 0 {
		picks = firstOfferedChoices(def, enterworld.NativeCountryByte9C(character))
	}
	if len(def.RewardChoices) > 0 {
		if len(picks) != def.RewardSelectionCount {
			return OpResult{}, fmt.Errorf("quest reward: %s needs %d of its %d reward choices, got %d picks", def.Codename, def.RewardSelectionCount, len(def.RewardChoices), len(picks))
		}
		seen := make(map[int]bool, len(picks))
		for _, pick := range picks {
			if seen[pick] || !rewardChoiceOffered(def, enterworld.NativeCountryByte9C(character), pick) {
				return OpResult{}, fmt.Errorf("quest reward: %s needs %d of its %d reward choices", def.Codename, def.RewardSelectionCount, len(def.RewardChoices))
			}
			seen[pick] = true
		}
	}
	if len(def.RewardChoices) == 0 && len(picks) > 0 {
		return OpResult{}, fmt.Errorf("quest reward: %s offers no reward choice", def.Codename)
	}
	if (len(def.RewardItems) != 0 || len(def.RewardChoices) != 0 || collectsItems(def) || len(def.ClearOnEnd) != 0 || captureSupplyCompletionMovesItems(def)) && rt.PlanInventory == nil {
		return OpResult{}, fmt.Errorf("quest reward: %s requires an item reward owner", def.Codename)
	}
	// Port-only (#6167): a schedule that is behind refuses before anything
	// pays; the honor itself pays after the commit (honor_reward.go).
	if err := rt.questHonorReady(def); err != nil {
		return OpResult{}, err
	}
	var honorDay uint32
	var templeJob uint8
	var templeAwarded bool
	var refusal error
	var goldFrame *wire.Frame
	var capacityFrame *wire.Frame
	var hwanFrames []wire.Frame
	var experienceFrames []wire.Frame
	var skillPointFrames []wire.Frame
	var jobExpFrames []wire.Frame
	var inventoryFrames []wire.Frame
	var objectiveFrames []wire.Frame
	var advanced *enterworld.ActiveQuestRecord
	root := def
	changed := rt.deps.Update(character, "quest-reward", func() bool {
		if character == nil || character.DeletePending {
			refusal = fmt.Errorf("quest reward: character unavailable")
			return false
		}
		at := activeQuestIndex(character, refID)
		if at < 0 {
			refusal = fmt.Errorf("quest reward: %s (id %d) is not active", def.Codename, refID)
			return false
		}
		if len(root.Stages) == 0 && character.ActiveQuests[at].Stage != 0 {
			refusal = fmt.Errorf("unexpected stage on an unstaged quest")
			return false
		}
		def = branchDefinition(def, character.ActiveQuests[at])
		if len(root.Stages) > 0 {
			if expectedStage == nil || character.ActiveQuests[at].Stage != *expectedStage {
				refusal = fmt.Errorf("quest stage confirmation is stale or absent")
				return false
			}
			var valid bool
			def, valid = definitionAtStage(root, *expectedStage)
			if !valid || npc == "" || npc != def.EndNpcCodename {
				refusal = fmt.Errorf("quest stage/NPC mismatch")
				return false
			}
		}
		if (len(def.RewardItems) > 0 || len(def.RewardChoices) > 0 || collectsItems(def) || captureSupplyCompletionMovesItems(def)) && rt.PlanInventory == nil {
			refusal = fmt.Errorf("quest stage inventory owner unavailable")
			return false
		}
		if !force && !stageObjectiveMet(character, def, character.ActiveQuests[at]) {
			refusal = fmt.Errorf("quest reward: %s (id %d) objective incomplete (%d/%d)", def.Codename, refID, recordProgress(character.ActiveQuests[at]), objectiveRequired(def))
			return false
		}
		turnInGold := def.TurnInGold
		if force {
			turnInGold = 0
		}
		// The server's EXINVENTORY_3 talk asks for the fee once the objective is
		// met, before any
		// reward is paid: a character short of it keeps the quest.
		if turnInGold > 0 && creditGold(character.Gold, 0) < turnInGold {
			refusal = &dialogueRefusal{
				fmt.Errorf("quest reward: %s needs %d gold", def.Codename, def.TurnInGold),
				def.TurnInGoldShortSymbol,
			}
			return false
		}
		if !force && !holdsRewardJob(character, def) {
			refusal = &dialogueRefusal{
				fmt.Errorf("quest reward: %s pays job EXP and the character holds no hunter or thief job", def.Codename),
				def.JobRequiredSymbol,
			}
			return false
		}
		if (len(root.Stages) == 0 || int(def.stageIndex)+1 == len(root.Stages)) && !questCompleted(character, refID) && len(character.CompletedQuestIds) >= maxQuestWireRecords {
			refusal = fmt.Errorf("quest reward: completed quest wire capacity reached")
			return false
		}
		hwanBefore := rt.HwanLevel(character)
		var inventoryRows []enterworld.InventoryRow
		// The gold the quest pays for held items is read before they are taken.
		rewardGold := def.RewardGold + heldItemGold(character, def)
		if len(def.RewardItems) > 0 || len(def.RewardChoices) > 0 || collectsItems(def) || len(def.ClearOnEnd) > 0 || captureSupplyCompletionMovesItems(def) {
			consume, grants, changeErr := rewardInventoryChange(character, def, character.ActiveQuests[at], picks, force)
			if changeErr != nil {
				refusal = changeErr
				return false
			}
			var planErr error
			inventoryRows, inventoryFrames, planErr = rt.PlanInventory(character, consume, grants)
			if planErr != nil {
				refusal = inventoryRefusal(rewardFullDefinition(def), planErr)
				return false
			}
		}
		if def.RewardExp > 0 || def.RewardSkillExp > 0 {
			var applied bool
			experienceFrames, applied = rt.payQuestExperience(character, def)
			// At the level cap the grant clamps to nothing. An ordinary
			// turn-in refuses rather than lose the reward; /COMPQ is a GM
			// test tool and completes for the gold and items it can pay.
			if !applied && !force {
				refusal = fmt.Errorf("quest reward: %s (id %d) experience could not be applied", def.Codename, refID)
				return false
			}
			if !applied {
				experienceFrames = nil
			}
		}
		if def.RewardSkillPoints > 0 {
			var applied bool
			if rt.ApplySkillPoints != nil {
				skillPointFrames, applied = rt.ApplySkillPoints(character, def.RewardSkillPoints)
			}
			// A balance already at the SP cap absorbs the whole payment.
			// An ordinary turn-in refuses rather than lose the reward;
			// /COMPQ is a GM test tool and completes for what it can pay.
			if !applied && !force {
				refusal = fmt.Errorf("quest reward: %s (id %d) skill points could not be applied", def.Codename, refID)
				return false
			}
			if !applied {
				skillPointFrames = nil
			}
		}
		// The last step that may refuse: nothing after it can, so its
		// own refusal only has the job record to put back.
		var jobExpRefused error
		jobExpFrames, jobExpRefused = rt.payJobExperience(character, def, force)
		if jobExpRefused != nil {
			refusal = jobExpRefused
			return false
		}
		if inventoryRows != nil {
			character.MissionInventory = inventoryRows
		}
		if len(root.Stages) > 0 && int(def.stageIndex)+1 < len(root.Stages) {
			nextDef, _ := definitionAtStage(root, def.stageIndex+1)
			progress := uint32(0)
			if nextDef.Objective == ObjectiveCollect {
				progress = heldCollectCount(character, nextDef)
			}
			record, _ := withJournalTargets(character, nextDef, BuildActiveQuestRecord(nextDef, progress))
			character.ActiveQuests[at] = record
			advanced = &record
		} else {
			next := make([]enterworld.ActiveQuestRecord, 0, len(character.ActiveQuests)-1)
			next = append(next, character.ActiveQuests[:at]...)
			next = append(next, character.ActiveQuests[at+1:]...)
			character.ActiveQuests = next
			if def.DailyReset {
				rt.recordDailyCompletion(character, def)
			} else {
				recordCompletion(character, refID)
			}
			if supply, exists := captureSupplyForQuest(def.Codename); exists && supply.afterCompletion && !supply.grantOnlyStamps {
				rt.stampSupplyDay(character, refID)
			}
			completed := make([]uint32, 0, len(character.CompletedQuestIds)+1)
			completed = append(completed, character.CompletedQuestIds...)
			if !questCompleted(character, refID) {
				completed = append(completed, refID)
			}
			character.CompletedQuestIds = completed
			// Finishing a superseded chain completes the quest that replaced it.
			creditPredecessorCompletions(character, rt.Defs)
			forgetQuests(character, def.completeForgetsIDs)
			// The Blue Berserk level is paid with the completion (the reward row's
			// Hwan column); the character store door is held here.
			if rt.HwanLevelFrames != nil && rt.HwanLevel(character) > hwanBefore {
				hwanFrames = rt.HwanLevelFrames(character)
			}
		}
		objectiveFrames, _ = rt.applyInventoryChange(character)
		// The dressed job is read under the character door; the AP save
		// runs after the commit, like the Activity Honor.
		if def.RewardAP > 0 {
			templeJob = enterworld.DressedJob(character)
			templeAwarded = true
		}
		if rewardGold > 0 || turnInGold > 0 {
			// The fee leaves after the reward is paid (as the server's
			// EXINVENTORY_3 talk does), checked above.
			balance := creditGold(character.Gold, rewardGold) - turnInGold
			character.Gold = &balance
			goldFrame = &wire.Frame{
				Opcode:  wire.OpPointsUpdate,
				Payload: wire.GoldRefresh{Balance: uint64(balance), Notify: true}.Encode(),
			}
		}
		// Slots follow the items and gold, as the server's reward-row payout
		// pays them. The grant grows the bag in force at the turn-in and
		// the new size is announced, as native applies the expansion on
		// its completion. A grant past the capacity limit is refused and
		// the quest still completes: the grant's refusal is ignored by
		// its caller.
		if character.GrantInventoryExpansion(def.RewardInventorySlots) {
			capacity := storageCapacityFrame(character.InventoryCapacity())
			capacityFrame = &capacity
		}
		// The day the completion is stamped with names the honor's award.
		if advanced == nil && def.DailyReset {
			honorDay = character.DailyCompletionDays[def.RefID]
		}
		return true
	})
	if refusal != nil {
		return OpResult{}, refusal
	}
	if !changed {
		return OpResult{}, fmt.Errorf("quest reward: character is no longer authoritative")
	}
	if advanced == nil {
		rt.payQuestHonor(character, def, honorDay)
	}
	if templeAwarded {
		rt.payTempleAP(character, def, templeJob)
	}

	frames := []wire.Frame{
		{Opcode: OpQuestUpdate, Payload: EncodeQuestUpdateComplete(refID)},
	}
	if advanced != nil {
		frames[0].Payload = EncodeQuestUpdateUpdate(*advanced)
		// A finished stage's own achieved-now line (Rahid 3's _13 once Ahmok
		// has talked: "Go speak with Town Chief Bukhra").
		if def.AchievedNowSymbol != "" {
			frames = append(frames, questNotification(def.AchievedNowSymbol))
		}
	}
	if goldFrame != nil {
		frames = append(frames, *goldFrame)
	}
	if capacityFrame != nil {
		frames = append(frames, *capacityFrame)
	}
	frames = append(inventoryFrames, frames...)
	frames = append(frames, objectiveFrames...)
	frames = append(frames, experienceFrames...)
	frames = append(frames, skillPointFrames...)
	frames = append(frames, jobExpFrames...)
	frames = append(frames, hwanFrames...)
	// The server's POTION_3 end talk sends its notice before it completes
	// and pays the quest.
	if advanced == nil && def.CompleteNoticeSymbol != "" {
		frames = append([]wire.Frame{questNotification(def.CompleteNoticeSymbol)}, frames...)
	}
	return OpResult{
		Frames:    frames,
		Broadcast: wire.ProgressionBroadcastFrames(experienceFrames),
	}, nil
}

/*
================
creditGold

Saturate positive rewards instead of wrapping a persisted balance. Heal
negative balances to zero, matching the item-operation gold authority.
================
*/
func creditGold(stored *int64, reward int64) int64 {
	balance := int64(0)
	if stored != nil && *stored > 0 {
		balance = *stored
	}
	if reward <= 0 {
		return balance
	}
	if balance > math.MaxInt64-reward {
		return math.MaxInt64
	}
	return balance + reward
}

/*
================
NotifyInventoryChanged

Recompute owned collect objectives from current inventory and publish only
changed progress. Foreign journal records remain untouched.
================
*/
func (rt *Runtime) NotifyInventoryChanged(character *enterworld.Character) []wire.Frame {
	if character == nil || rt.Defs.Len() == 0 {
		return nil
	}
	var frames []wire.Frame
	rt.deps.Update(character, "quest-collect", func() bool {
		var changed bool
		frames, changed = rt.applyInventoryChange(character)
		return changed
	})
	return frames
}

/*
================
InventoryUpdater

Returns the updater that runs inside an existing item transaction. It opens
no nested authority door, so inventory and objective progress commit together.
================
*/
func (rt *Runtime) InventoryUpdater() func(*enterworld.Character) ([]wire.Frame, bool) {
	return rt.applyInventoryChange
}

/*
================
applyInventoryChange

Refresh collection missions without resetting unrelated kill or timer state.
================
*/
func (rt *Runtime) applyInventoryChange(character *enterworld.Character) ([]wire.Frame, bool) {
	if character == nil || character.DeletePending || rt.Defs.Len() == 0 {
		return nil, false
	}
	var frames []wire.Frame
	for index, record := range character.ActiveQuests {
		def, ok := rt.Defs.ByRefID(record.RefID)
		if ok {
			def, ok = definitionAtStage(def, record.Stage)
		}
		if !ok || !refreshesOnItemChange(def) || def.TimeLimitSeconds > 0 && timedSecondsLeft(record) == 0 {
			continue
		}
		updated, changed := refreshMissions(character, def, record, "", 0)
		if !changed {
			continue
		}
		character.ActiveQuests[index] = updated
		frames = append(frames, missionProgressFrames(def, record, updated)...)
	}
	return frames, len(frames) > 0
}
