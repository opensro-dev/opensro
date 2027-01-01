/*
===========================================================================

missions.go - parallel missions inside one quest's acceptance and reward

A parallel quest runs several counters (collect, kill) under one journal
record and one reward. This file loads them, maps persisted nodes back to
their missions, and rebuilds counters from inventory and kills.

===========================================================================
*/
package quest

import (
	"errors"
	"fmt"
	"slices"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
)

/*
================
MissionSpec

Describes simultaneous counters within one acceptance/reward
transaction. Native collection data has a separate item, count and target
array per mission (the server's collection-mission loader fills them from
the quest configuration); these are not tutorial stages.
================
*/
type MissionSpec struct {
	ContentsSymbol       string
	Objective            ObjectiveKind
	CollectItemCodename  string
	CollectCount         uint32
	KillMonsterCodenames []string
	KillCount            uint32
	KillRanks            []uint8
	MonsterDrop          *MonsterDropRule
	collectRef           uint32
	// A delivery mission is a two-leg hand-over at its own NPC (QuestSpec's
	// fields of the same names). Its items are granted at acceptance with
	// every other mission's, and its node latches when it is handed over
	// (the server's delivery latch keeps quest-user +3 as a bit per mission).
	DeliveryItems       []RewardItemLead
	DeliveryKeepsItems  bool
	HandOverNpcCodename string
	HandOverSymbol      string
	HandOverPages       []OfferPage
	ExchangeItems       []RewardItemLead
	ExchangeFullSymbol  string
	NotAchievedSymbol   string
	// RepeatSymbol is a dialogue (visit) mission's line after its talk
	// stands heard: the native dialogue mission's second word (+0x22),
	// where HandOverSymbol carries its prompt (+0x1E). A visit mission
	// (ObjectiveTalk at HandOverNpcCodename) latches on that talk, as a
	// hand-over latches on its delivery, and answers RepeatSymbol after.
	RepeatSymbol string
	// PendingNoticeSymbol (mission +0x108) is sent when another mission is
	// handed over while this one still waits ("Doji's medicine has been
	// delivered. Deliver Bori's book to Chau."). Inference: its only writer is
	// the server's quest-configuration loader, and neither the deliver handler
	// nor the delivery latch reads it; every line reads as that reminder.
	PendingNoticeSymbol string
	// SolePendingSymbol is the start NPC's not-achieved line while this
	// mission is the only one left (the server's TRADE_*_SPECIAL start talks
	// read record byte 3's mission bits to pick it).
	SolePendingSymbol string
	// Optional is a mission past the class's required count (the N the
	// server reads as its required-mission count): it runs, drops and shows,
	// but never gates the pay. QNO_EU_ADVENTURER_1's Shiny Moss gather is one.
	Optional       bool
	deliveryRefs   []uint32
	handOverNpcRef uint32
}

/*
================
loadMissions
================
*/
func loadMissions(def *Definition, symbols []string, shipped func(string) bool, items enterworld.ItemRefSource) error {
	if def.Objective != ObjectiveParallel {
		if len(def.Objectives) != 0 {
			return fmt.Errorf("quest %s missions on a scalar objective", def.Codename)
		}
		return nil
	}
	if len(def.Objectives) < 2 || len(def.Objectives) > 255 || len(def.Stages) != 0 || def.MonsterDrop != nil || def.CollectCount != 0 || def.KillCount != 0 {
		return fmt.Errorf("quest %s invalid parallel mission contract", def.Codename)
	}
	// An optional mission never gates the pay, so at least one must.
	if !slices.ContainsFunc(def.Objectives, func(m MissionSpec) bool { return !m.Optional }) {
		return fmt.Errorf("quest %s has no required mission", def.Codename)
	}
	def.Objectives = append([]MissionSpec(nil), def.Objectives...)
	collected := map[string]bool{}
	for i := range def.Objectives {
		m := &def.Objectives[i]
		// The quest's contents row, or a caption the client ships as text
		// (Catalog.ContentsTextShipped): never a symbol the client lacks.
		if !slices.Contains(symbols, m.ContentsSymbol) && (shipped == nil || !shipped(m.ContentsSymbol)) {
			return fmt.Errorf("quest %s mission %d missing contents", def.Codename, i)
		}
		switch m.Objective {
		case ObjectiveCollect:
			if items == nil || m.CollectCount == 0 || m.CollectItemCodename == "" || collected[m.CollectItemCodename] || m.KillCount != 0 || len(m.KillMonsterCodenames) != 0 {
				return fmt.Errorf("quest %s mission %d invalid collection", def.Codename, i)
			}
			ref, ok := items.ItemRefByCodename(m.CollectItemCodename)
			if !ok || ref == nil {
				return fmt.Errorf("quest %s mission %d unresolved item", def.Codename, i)
			}
			m.collectRef = ref.RefObjID
			collected[m.CollectItemCodename] = true
		case ObjectiveKill:
			if m.KillCount == 0 || len(m.KillMonsterCodenames) == 0 || m.CollectCount != 0 || m.CollectItemCodename != "" {
				return fmt.Errorf("quest %s mission %d invalid kill targets", def.Codename, i)
			}
		case ObjectiveTalk:
			// A visit: the talk at its own NPC latches the mission, as a
			// hand-over latches on its delivery, so it names that NPC and
			// its prompt; nothing is carried, hunted or exchanged.
			if m.HandOverNpcCodename == "" || m.HandOverSymbol == "" ||
				len(m.DeliveryItems) != 0 || len(m.ExchangeItems) != 0 || m.MonsterDrop != nil ||
				m.CollectCount != 0 || m.CollectItemCodename != "" || m.KillCount != 0 || len(m.KillMonsterCodenames) != 0 {
				return fmt.Errorf("quest %s mission %d invalid visit", def.Codename, i)
			}
		case ObjectiveDelivery:
			// A parallel delivery completes only through the report, so each
			// one is a two-leg hand-over at its own NPC.
			if m.HandOverNpcCodename == "" {
				return fmt.Errorf("quest %s mission %d parallel delivery without a hand-over", def.Codename, i)
			}
			md := missionDefinition(def, i)
			if err := loadDelivery(md, items); err != nil {
				return err
			}
			if err := validateDeliveryExtras(md.QuestSpec, items); err != nil {
				return err
			}
			m.deliveryRefs = md.deliveryRefs
		default:
			return fmt.Errorf("quest %s mission %d unsupported kind", def.Codename, i)
		}
		if err := validateKillRanks(missionDefinition(def, i).QuestSpec); err != nil {
			return err
		}
		if err := validateMonsterDrop(missionDefinition(def, i).QuestSpec); err != nil {
			return err
		}
	}
	return nil
}

/*
================
missionCount
================
*/
func missionCount(def *Definition) int {
	if def.Objective == ObjectiveParallel {
		return len(def.Objectives)
	}
	return 1
}

/*
================
missionDefinition
================
*/
func missionDefinition(def *Definition, index int) *Definition {
	if def.Objective != ObjectiveParallel {
		return def
	}
	m := def.Objectives[index]
	d := *def
	d.Objectives = nil
	d.Objective, d.ContentsSymbol = m.Objective, m.ContentsSymbol
	d.missionIndex = uint8(index)
	d.CollectItemCodename, d.CollectCount, d.CollectItemRefID = m.CollectItemCodename, m.CollectCount, m.collectRef
	d.KillRanks = m.KillRanks
	d.KillMonsterCodenames, d.KillCount, d.MonsterDrop = m.KillMonsterCodenames, m.KillCount, m.MonsterDrop
	d.DeliveryItems, d.DeliveryKeepsItems, d.deliveryRefs = m.DeliveryItems, m.DeliveryKeepsItems, m.deliveryRefs
	d.HandOverNpcCodename, d.HandOverSymbol, d.HandOverPages = m.HandOverNpcCodename, m.HandOverSymbol, m.HandOverPages
	d.repeatSymbol = m.RepeatSymbol
	d.ExchangeItems, d.ExchangeFullSymbol, d.handOverNpcRef = m.ExchangeItems, m.ExchangeFullSymbol, m.handOverNpcRef
	if m.NotAchievedSymbol != "" {
		d.NotAchievedSymbol = m.NotAchievedSymbol
	}
	return &d
}

/*
================
notAchievedSymbol

The not-achieved line of an active quest: a parallel quest whose one
remaining mission names its own line answers with that, else the quest's.
================
*/
func notAchievedSymbol(c *enterworld.Character, def *Definition, record enterworld.ActiveQuestRecord) string {
	if def.ToolMissingSymbol != "" && captureItemCount(c, def.ToolCodename) == 0 {
		return def.ToolMissingSymbol
	}
	if def.Objective != ObjectiveParallel {
		return def.NotAchievedSymbol
	}
	pending := -1
	for i := range def.Objectives {
		m := missionDefinition(def, i)
		if def.Objectives[i].Optional || objectiveMet(c, m, missionRecord(record, m)) {
			continue
		}
		if pending >= 0 {
			return def.NotAchievedSymbol
		}
		pending = i
	}
	if pending >= 0 && def.Objectives[pending].SolePendingSymbol != "" {
		return def.Objectives[pending].SolePendingSymbol
	}
	return def.NotAchievedSymbol
}

/*
================
missionNodeIndex

The client publishes mission-data +8 plus one as the wire tag
(CharacterInfo_ParseAndRegisterRow).
Captions are not identities: compiled EU_GENERAL_2 uses the same caption
for two independent missions. Old port records used tag 1 for every node;
migrate those only when the caption identifies exactly one persisted node.
A record's only node is its mission under any caption: the caption is table
text, and a corrected table must not cost a player the saved count.
================
*/
func missionNodeIndex(nodes []enterworld.ActiveQuestContentsNode, tag uint8, description string) int {
	for i, node := range nodes {
		if node.Tag == tag && node.Description == description {
			return i
		}
	}
	found := -1
	for i, node := range nodes {
		if node.Description == description {
			if found != -1 {
				return -1
			}
			found = i
		}
	}
	if found == -1 && len(nodes) == 1 && nodes[0].Tag == tag {
		return 0
	}
	return found
}

/*
================
missionRecord
================
*/
func missionRecord(record enterworld.ActiveQuestRecord, def *Definition) enterworld.ActiveQuestRecord {
	if i := missionNodeIndex(record.Contents, def.missionIndex+1, def.ContentsSymbol); i >= 0 {
		record.Contents = []enterworld.ActiveQuestContentsNode{record.Contents[i]}
		return record
	}
	record.Contents = nil
	return record
}

/*
================
NormalizeEntryRecords

Operates on the detached bootstrap snapshot. Legacy
tag-1 siblings must be repaired before the client's tag-keyed merge sees
them, not deferred until the next kill. No acceptance or reward is replayed.
A character who finished a superseded chain before its replacement existed
is shown the replacement as done (CompletedBy); the server's own gates read
the same rule, so nothing is persisted here. A record this build cannot read
leaves the snapshot, and the error names it; the saved one stays.
================
*/
func (rt *Runtime) NormalizeEntryRecords(c *enterworld.Character) error {
	creditPredecessorCompletions(c, rt.Defs)
	var unreadable []error
	kept := make([]enterworld.ActiveQuestRecord, 0, len(c.ActiveQuests))
	for i := range c.ActiveQuests {
		if err := rt.normalizeEntryRecord(c, i); err != nil {
			unreadable = append(unreadable, err)
			continue
		}
		kept = append(kept, c.ActiveQuests[i])
	}
	if len(unreadable) > 0 {
		c.ActiveQuests = kept
	}
	return errors.Join(unreadable...)
}

/*
================
normalizeEntryRecord

NormalizeEntryRecords for the record at i; an error says why this build
cannot read its saved state.
================
*/
func (rt *Runtime) normalizeEntryRecord(c *enterworld.Character, i int) error {
	record := c.ActiveQuests[i]
	root, ok := rt.Defs.ByRefID(record.RefID)
	if !ok {
		return nil
	}
	def, ok := definitionAtStage(root, record.Stage)
	if !ok {
		return fmt.Errorf("quest %s invalid persisted stage %d", root.Codename, record.Stage)
	}
	// Records saved before the journal carried targets gain them here, so
	// the enter-world section already names the NPC to visit.
	c.ActiveQuests[i], _ = withJournalTargets(c, def, c.ActiveQuests[i])
	if def.Objective == ObjectiveParallel {
		if err := normalizeMissionNodes(c, def, i); err != nil {
			return err
		}
	} else {
		c.ActiveQuests[i].Contents = recaptionedMission(def, c.ActiveQuests[i].Contents)
	}
	// Native gather and change-item counts are never stored: the server's
	// gather and change-item missions count the held items each time they
	// judge or publish. The Collection Book theme count is derived the
	// same way, so a theme finished before the quest was taken (or before
	// the character logged out) stands complete here (claim 3.4).
	// A saved count that lags the saved bag (a restart between the two
	// writes, a catalog change) is re-derived here, as an inventory
	// change would; once the drop cap is held nothing else would.
	if refreshesOnItemChange(def) && !(def.TimeLimitSeconds > 0 && timedSecondsLeft(c.ActiveQuests[i]) == 0) {
		c.ActiveQuests[i], _ = refreshMissions(c, def, c.ActiveQuests[i], "", 0)
	}
	return nil
}

/*
================
recaptionedMission

A record saved before its quest's caption was corrected shows the current
one. The saved nodes may be shared with the live character, so a changed one
is a copy.
================
*/
func recaptionedMission(def *Definition, nodes []enterworld.ActiveQuestContentsNode) []enterworld.ActiveQuestContentsNode {
	if len(nodes) != 1 || nodes[0].Description == def.ContentsSymbol {
		return nodes
	}
	nodes = slices.Clone(nodes)
	nodes[0].Description = def.ContentsSymbol
	return nodes
}

/*
================
normalizeMissionNodes

A parallel quest's saved nodes in mission order, each under its mission's
tag; an unresolved or orphan node makes the record unreadable.
================
*/
func normalizeMissionNodes(c *enterworld.Character, def *Definition, i int) error {
	record := c.ActiveQuests[i]
	nodes := make([]enterworld.ActiveQuestContentsNode, missionCount(def))
	used := make(map[int]bool)
	for j := range nodes {
		m := missionDefinition(def, j)
		at := missionNodeIndex(record.Contents, m.missionIndex+1, m.ContentsSymbol)
		if at < 0 || used[at] {
			return fmt.Errorf("quest %s unresolved persisted mission %d", def.Codename, j)
		}
		used[at] = true
		nodes[j] = record.Contents[at]
		nodes[j].Tag = m.missionIndex + 1
	}
	if len(used) != len(record.Contents) {
		return fmt.Errorf("quest %s orphan persisted mission", def.Codename)
	}
	c.ActiveQuests[i].Contents = nodes
	return nil
}

/*
================
collectsItems
================
*/
func collectsItems(def *Definition) bool {
	if def.Objective == ObjectiveDelivery {
		return true
	}
	for i := 0; i < missionCount(def); i++ {
		if kind := missionDefinition(def, i).Objective; kind == ObjectiveCollect || kind == ObjectiveDelivery {
			return true
		}
	}
	return false
}

/*
================
refreshesOnItemChange

Whether an item transaction can move this quest's objective: a collect or
delivery (the held items) or a Collection Book theme (the talismans
registered, which a talisman use changes and no bag change does).
================
*/
func refreshesOnItemChange(def *Definition) bool {
	return def.Objective == ObjectiveCollectionTheme || collectsItems(def)
}

/*
================
collectionConsumption

What the turn-in takes: each collect mission's count, or the delivery
items unless the mission keeps them (QuestSpec.DeliveryKeepsItems).
================
*/
func collectionConsumption(def *Definition) []inventory.ItemAmount {
	if def.Objective == ObjectiveDelivery {
		// A hand-over already took the items at its own NPC.
		if def.DeliveryKeepsItems || def.HandOverNpcCodename != "" {
			return nil
		}
		return deliveryAmounts(def)
	}
	var out []inventory.ItemAmount
	for i := 0; i < missionCount(def); i++ {
		m := missionDefinition(def, i)
		if m.Objective == ObjectiveCollect && !missionOptional(def, i) {
			out = append(out, inventory.ItemAmount{Codename: m.CollectItemCodename, Count: m.CollectCount})
		}
	}
	return out
}

/*
================
completionConsumption

What one completion takes of the paid items. The pay removes a
counting gathering's item stack after stack until none is held, and
a delivery's handed-back items likewise, so a surplus over the
goal's count leaves with the quest instead of counting toward a
repeatable quest's next run. A collect mission with no drop rule
hands in a received item at its authored count only - the Roc
prize quests take 7, 10 and 15 tokens apiece of the many held, and
the surplus funds the next run. The resuscitation exchange also
keeps its multiplied count: it pays per complete group, so a
partial group - and any group past its potion cap - stays held.
Parallel missions gathering one item merge into its one held total.
================
*/
func completionConsumption(c *enterworld.Character, def *Definition, count uint32) []inventory.ItemAmount {
	consume := collectionConsumption(def)
	for index := range consume {
		consume[index].Count *= count
	}
	if def.Codename == resuscitationQuest {
		return consume
	}
	takesAll := make(map[string]bool, len(consume))
	if def.Objective == ObjectiveDelivery {
		for _, item := range consume {
			takesAll[item.Codename] = true
		}
	}
	for i := 0; i < missionCount(def); i++ {
		m := missionDefinition(def, i)
		if m.Objective == ObjectiveCollect && !missionOptional(def, i) && m.MonsterDrop != nil {
			takesAll[m.CollectItemCodename] = true
		}
	}
	merged := make([]inventory.ItemAmount, 0, len(consume))
	slots := make(map[string]int, len(consume))
	for _, item := range consume {
		if takesAll[item.Codename] {
			item.Count = max(item.Count, captureItemCount(c, item.Codename))
		}
		if at, ok := slots[item.Codename]; ok {
			if takesAll[item.Codename] {
				merged[at].Count = max(merged[at].Count, item.Count)
				continue
			}
			merged[at].Count += item.Count
			continue
		}
		slots[item.Codename] = len(merged)
		merged = append(merged, item)
	}
	return merged
}

/*
================
missionOptional
================
*/
func missionOptional(def *Definition, index int) bool {
	return def.Objective == ObjectiveParallel && def.Objectives[index].Optional
}

/*
================
optionalMissionCleanup

What an optional collect mission gathered leaves with the paid quest, as
much as is held. INFERENCE: the base pay takes the quest's own mission
items (the server's class talks delete every matching item stack after
+0x104); an optional mission's count was never owed, so the held
stacks go rather than the count.
================
*/
func optionalMissionCleanup(c *enterworld.Character, def *Definition) []inventory.ItemAmount {
	var out []inventory.ItemAmount
	for i := 0; i < missionCount(def); i++ {
		m := missionDefinition(def, i)
		if m.Objective != ObjectiveCollect || !missionOptional(def, i) {
			continue
		}
		if held := captureItemCount(c, m.CollectItemCodename); held > 0 {
			out = append(out, inventory.ItemAmount{Codename: m.CollectItemCodename, Count: held})
		}
	}
	return out
}

/*
================
refreshMissions

Rebuild contents while retaining the envelope (run number, timers, targets,
stage). Inventory changes must never erase a simultaneous kill counter.
================
*/
func refreshMissions(c *enterworld.Character, def *Definition, record enterworld.ActiveQuestRecord, killed string, rarity uint8) (enterworld.ActiveQuestRecord, bool) {
	// A waiting branch's progress is its timer (the server's per-minute
	// wait tick), never item counts.
	if waitingBranch(def, record) {
		return record, false
	}
	updated := record
	updated.Contents = nil
	changed := false
	for i := 0; i < missionCount(def); i++ {
		m := missionDefinition(def, i)
		old := missionRecord(record, m)
		progress := recordProgress(old)
		if m.Objective == ObjectiveCollect {
			progress = heldCollectCount(c, m)
		}
		if m.Objective == ObjectiveCollectionTheme {
			progress = collectionThemeRegistered(c, m)
		}
		if m.Objective == ObjectiveKill && killed != "" && killTargetMatches(m, killed, rarity) && progress < m.KillCount {
			progress++
		}
		next := BuildActiveQuestRecord(m, progress).Contents[0]
		if len(old.Contents) == 1 {
			next.CompletionReached = next.CompletionReached || missionCompletionReached(old.Contents[0])
		}
		// A handed-over delivery stays complete in the journal: no later
		// inventory change undoes the server hand-over's latch.
		if m.Objective == ObjectiveDelivery && next.CompletionReached {
			next.Kind = 0
		}
		if len(old.Contents) != 1 || old.Contents[0].Tag != next.Tag || old.Contents[0].Kind != next.Kind || !slices.Equal(old.Contents[0].ObjectiveValues, next.ObjectiveValues) {
			changed = true
		}
		updated.Contents = append(updated.Contents, next)
	}
	updated, retargeted := withJournalTargets(c, def, updated)
	return updated, changed || retargeted
}

/*
================
missionCompletionReached
================
*/
func missionCompletionReached(node enterworld.ActiveQuestContentsNode) bool {
	return node.CompletionReached || node.Kind == 0 || node.Kind == 2
}

/*
================
encodeMissionProgress

Native mission gates return 2 only on the first threshold hit. Persisted
complete state is 0; the edge belongs to the ordered publication, not login.
================
*/
func encodeMissionProgress(previous, next enterworld.ActiveQuestRecord) []byte {
	next.Flags &^= 4 // Contents updates must not rearm the independent client timer.
	next.Contents = slices.Clone(next.Contents)
	for i := range next.Contents {
		node := &next.Contents[i]
		if node.Kind != 0 {
			continue
		}
		at := missionNodeIndex(previous.Contents, node.Tag, node.Description)
		if at >= 0 && !missionCompletionReached(previous.Contents[at]) {
			node.Kind = 2
		}
	}
	return EncodeQuestUpdateUpdate(next)
}

/*
================
missionProgressFrames

The journal update for one refreshed record, then the quest's ACHIEVED_NOW
banner on the publication where every mission first stands complete. The
completion edge is the same one encodeMissionProgress marks with kind 2;
collection completion is sticky, so dropping and regaining an item does
not repeat the banner.
================
*/
func missionProgressFrames(def *Definition, previous, next enterworld.ActiveQuestRecord) []wire.Frame {
	frames := []wire.Frame{{Opcode: OpQuestUpdate, Payload: encodeMissionProgress(previous, next)}}
	if def.AchievedNowSymbol != "" && !allMissionsReached(def, previous) && allMissionsReached(def, next) {
		frames = append(frames, questNotification(def.AchievedNowSymbol))
	}
	return frames
}

/*
================
allMissionsReached
================
*/
func allMissionsReached(def *Definition, record enterworld.ActiveQuestRecord) bool {
	if len(record.Contents) == 0 {
		return false
	}
	for _, node := range record.Contents {
		// A node's tag is its mission index plus one (missionNodeIndex).
		index := int(node.Tag) - 1
		if def.Objective == ObjectiveParallel && index >= 0 && index < len(def.Objectives) && def.Objectives[index].Optional {
			continue
		}
		if !missionCompletionReached(node) {
			return false
		}
	}
	return true
}

/*
================
killTargetMatches

The server's kill-monster mission indexes the rank by the matching species, and
the server's monster class read returns only the low rarity nibble.
================
*/
func killTargetMatches(def *Definition, code string, rarity uint8) bool {
	for i, target := range def.KillMonsterCodenames {
		if target == code && (len(def.KillRanks) == 0 || i < len(def.KillRanks) && def.KillRanks[i] == rarity&15) {
			return true
		}
	}
	return false
}

/*
================
validateKillRanks
================
*/
func validateKillRanks(spec QuestSpec) error {
	if len(spec.KillRanks) == 0 {
		return nil
	}
	if spec.Objective != ObjectiveKill || len(spec.KillRanks) != len(spec.KillMonsterCodenames) {
		return fmt.Errorf("quest %s rank/species arity mismatch", spec.Codename)
	}
	for _, rank := range spec.KillRanks {
		if rank > 15 {
			return fmt.Errorf("quest %s rank outside native nibble", spec.Codename)
		}
	}
	return nil
}
