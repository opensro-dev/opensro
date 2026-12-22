/*
===========================================================================

baekryoung17_layer.go - the Blood of the White Snake: three stages

The instance programme of QNO_TQ_BAEKRYOUNG_17 (baekryoung.go), the
Baekryoung chain's finale hunt (#5987). Moonshadow's talk carries a
secret-passage row: the party master picks it, the native talk gates
answer in order (a shared party, its master, no trade transport),
and the invitation lane opens the first stage (instance definition
25) and prompts the members who are doing or have finished this
quest.

Inside, the programme owns the encounter clock on the native
encounter update's own state machine, once per stage: 30 s after a
stage world opens its boss appears at his shipped nest and speaks,
5 s later the battle begins and the 20-minute clock starts. Each
boss who falls speaks his death line; 60 s later the party is
carried to the next stage (definitions 26, then 27) and every
member who lacks it receives the empty bottle (the native stage
passage grants ITEM_QNO_TQ_BAEKRYEONG_17_01 the same way). The
White Snake's fall fills the bottle in the bag - the native item
check deletes the empty bottle and grants the blood
(ITEM_QNO_TQ_BAEKRYEONG_17_02) on the kill credit - and after the
same 60 s grace the party is returned to report at Moonshadow. The
clock warns at 10 and 5 minutes left; at its end, or on a party
wipe, the standing boss speaks his farewell and the party is
returned. A fresh passage always starts at the first stage: the
native keeps a per-member stage word and would reopen a later
stage world for them, which the port's one travel row does not
split (recorded on #5987).

Bosses stand where their shipped nests stand: Sinmu on the flame
master's floor in region 32771 (the step 10 hall), the Black Snake
and the White Snake at their region 32770 extremes. The native
stage passages teleport the whole party; the port's only party
door is the invitation, so a passage prompts the members again
instead of carrying them - the one presentation difference.

===========================================================================
*/
package quest

import (
	"fmt"
	"sort"
	"strings"
	"sync"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/inventory"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// The three stage definitions are INS_QNO_TQ_BAEKRYEONG_17_1/2/3
	// in the shipped gameworld table: layer limit 100, player
	// limit 8 each.
	baekryoung17Stage1Definition = instance.DefinitionID(25)
	baekryoung17Stage2Definition = instance.DefinitionID(26)
	baekryoung17Stage3Definition = instance.DefinitionID(27)

	// baekryoung17TravelPrefix marks the dialogue token of
	// Moonshadow's passage row (AdvanceNpcQuest routes it).
	baekryoung17TravelPrefix = "baekryoung17:"

	// Encounter timing, read off the native encounter update: its
	// boss 30,000 ms (0x7530) after the world opens, a 5,000 ms
	// (0x1388) speech before the battle, the 1,200,000 ms
	// (0x124F80) battle clock with 300,000 ms (0x493E0) warning
	// steps, the 60,000 ms (0xEA60) passage grace after each fall,
	// and a 10,000 ms (0x2710) farewell tail.
	baekryoung17SpawnDelayMs   = 30_000
	baekryoung17SpeechMs       = 5_000
	baekryoung17BattleMs       = 1_200_000
	baekryoung17WarningStepMs  = 300_000
	baekryoung17PassageGraceMs = 60_000
	baekryoung17FarewellTailMs = 10_000

	// The layer deadlines (the native TeleportQuestArgs lifetime
	// words): 0x150EA0 into the second stage and 0x1E3660 into
	// the third; the first stage takes the second's word (the
	// native first-entry lifetime does not survive separately).
	baekryoung17Stage1LifetimeMs = 1_380_000
	baekryoung17Stage2LifetimeMs = 1_380_000 // 0x150EA0
	baekryoung17Stage3LifetimeMs = 1_980_000 // 0x1E3660
)

// The three stage bosses in the native order (the initializer's one
// mission counts only the White Snake; the first two falls drive
// the passages).
const (
	baekryoung17BossFlameMaster = "MOB_QT_TQ_FLAMEMASTER"
	baekryoung17BossBlackSnake  = "MOB_QT_TQ_BLACKSNAKE"
	baekryoung17BossWhiteSnake  = "MOB_QT_TQ_WHITESNAKE"
)

var baekryoung17Definitions = []instance.DefinitionID{
	baekryoung17Stage1Definition, baekryoung17Stage2Definition, baekryoung17Stage3Definition,
}

var baekryoung17Bosses = []string{
	baekryoung17BossFlameMaster, baekryoung17BossBlackSnake, baekryoung17BossWhiteSnake,
}

var baekryoung17Lifetimes = []int64{
	baekryoung17Stage1LifetimeMs, baekryoung17Stage2LifetimeMs, baekryoung17Stage3LifetimeMs,
}

// The stage floors: each boss's shipped nest (the MOB_TQ_* rows of
// qinshi_tomb_nests.tsv name the same ground), and where an invited
// party lands in each stage.
var baekryoung17StageSpawns = []simulation.Spawn{
	{RegionID: 32771, X: -1215, Y: -51, Z: -950, Angle: 0},
	{RegionID: 32770, X: 8227, Y: 133, Z: -8, Angle: 0},
	{RegionID: 32770, X: 37, Y: 133, Z: 8200, Angle: 0},
}

var baekryoung17IntroLines = []string{
	"SN_TALK_QNO_TQ_BAEKRYEONG_17_07", // Sinmu: "I will show no mercy"
	"SN_TALK_QNO_TQ_BAEKRYEONG_17_10", // the Black Snake's challenge
	"SN_TALK_QNO_TQ_BAEKRYEONG_17_13", // the White Snake's challenge
}

var baekryoung17DeathLines = []string{
	"SN_TALK_QNO_TQ_BAEKRYEONG_17_08", // Sinmu admits defeat
	"SN_TALK_QNO_TQ_BAEKRYEONG_17_11", // "Lady... Baekryeong..."
	"SN_TALK_QNO_TQ_BAEKRYEONG_17_14", // "Someone stronger than me..."
}

var baekryoung17FarewellLines = []string{
	"SN_TALK_QNO_TQ_BAEKRYEONG_17_09", // "Grow stronger and come find me"
	"SN_TALK_QNO_TQ_BAEKRYEONG_17_12", // "Have you seen my skill?"
	"SN_TALK_QNO_TQ_BAEKRYEONG_17_15", // "go grow your skill a little more"
}

const (
	baekryoung17SymTravelAsk = "SN_TALK_QNO_TQ_BAEKRYEONG_17_02" // "Use the secret passage to meet Sinmu"
	baekryoung17SymNoParty   = "SN_TALK_QNO_TQ_BAEKRYEONG_17_17" // not an EXP-share, even-distribution party
	baekryoung17SymNotLeader = "SN_TALK_QNO_TQ_BAEKRYEONG_17_18" // not the party master
	baekryoung17SymTransport = "SN_TALK_QNO_TQ_BAEKRYEONG_17_22" // a trade transport is summoned
	baekryoung17SymWarn10    = "SN_TALK_QNO_TQ_BAEKRYEONG_17_19" // terminated in 10 minutes
	baekryoung17SymWarn5     = "SN_TALK_QNO_TQ_BAEKRYEONG_17_20" // terminated in 5 minutes
	baekryoung17SymBattle    = "SN_TALK_QNO_TQ_BAEKRYEONG_17_21" // "The battle has begun."
	baekryoung17SymCondition = "UIIT_MSG_QUEST_INS_CONDITION"
)

// The encounter's phases (the native update's Step word, per stage).
const (
	baekryoung17PhaseAwaitSpawn uint8 = 0
	baekryoung17PhaseSpeech     uint8 = 1
	baekryoung17PhaseBattle     uint8 = 2
	baekryoung17PhaseFarewell   uint8 = 3
	baekryoung17PhasePassage    uint8 = 4
)

/*
================
baekryoung17Layer

One open stage layer, keyed by its world. Residents are the names
currently inside; the lease arrives with the invitation outcome
(the setup event can be delivered before it lands), so spawn and
close read it lazily. Times are absolute on the runtime clock.
================
*/
type baekryoung17Layer struct {
	division   string
	leader     string
	residents  map[string]bool
	lease      instance.Lease
	openedMs   int64
	stage      int
	phase      uint8
	nextMs     int64
	clockMs    int64
	warnings   int
	completed  bool
	fillDue    []string
	graceEnd   int64
	ended      bool
	answerByMs int64 // keep the source open while members can still accept
}

/*
================
baekryoung17Programme

The programme's runtime state: one layer per open stage world, the
leases the invitations returned, and which leader already holds a
layer (across all three stages). Process-local, like the leases
themselves.
================
*/
type baekryoung17Programme struct {
	mu         sync.Mutex
	layers     map[instance.ID]*baekryoung17Layer
	leases     map[instance.ID]instance.Lease
	leaderOpen map[string]instance.ID
}

/*
================
baekryoung17Now

The programme clock: milliseconds on the runtime clock, zero when
unwired (detached tests then see no elapsed time and nothing fires).
================
*/
func (rt *Runtime) baekryoung17Now() int64 {
	if rt.NowMs == nil {
		return 0
	}
	return rt.NowMs()
}

/*
================
baekryoung17StageOf

Which stage (0..2) a definition runs, or -1 for any other.
================
*/
func baekryoung17StageOf(definition instance.DefinitionID) int {
	for stage, candidate := range baekryoung17Definitions {
		if candidate == definition {
			return stage
		}
	}
	return -1
}

/*
================
RegisterBaekryoung17Programme

Subscribes the White Snake hunt to its three stage definitions'
lifecycles. Boss deaths reach the programme through the quest kill
updater (noteBaekryoung17Kill), which knows the monster and the
killer's world; party-change and invitation-answer go unregistered.
================
*/
func (rt *Runtime) RegisterBaekryoung17Programme() {
	handler := InstanceHandler{
		Setup:     rt.baekryoung17Setup,
		Enter:     rt.baekryoung17Enter,
		Leave:     rt.baekryoung17Leave,
		Update:    rt.baekryoung17Update,
		Activated: rt.baekryoung17Activated,
	}
	for _, definition := range baekryoung17Definitions {
		rt.RegisterInstanceHandler(definition, handler)
	}
}

/*
================
Baekryoung17MemberEligible

The invitation predicate: members doing this quest, or having
finished it, may come (the native per-member entry checks). Wired
as the invite call's Eligible closure at the composition root.
================
*/
func (rt *Runtime) Baekryoung17MemberEligible(c *enterworld.Character) bool {
	def, ok := rt.Defs.ByCodename(baekryoung17QuestCodename)
	if !ok || c == nil {
		return false
	}
	return activeQuestIndex(c, def.RefID) >= 0 || questCompleted(c, def.RefID)
}

/*
================
baekryoung17TravelOption

Moonshadow's secret-passage row, offered while the hunt runs with
the White Snake still standing. It takes the plain not-achieved
row's place; choosing and confirming it runs the gates and the
invitation in advanceBaekryoung17Travel.
================
*/
func (rt *Runtime) baekryoung17TravelOption(c *enterworld.Character, def *Definition, npc string) (NpcOption, bool) {
	if def.Codename != baekryoung17QuestCodename || npc != baekryoungNpcMoonshadow {
		return NpcOption{}, false
	}
	index := activeQuestIndex(c, def.RefID)
	if index < 0 || objectiveMet(c, def, c.ActiveQuests[index]) {
		return NpcOption{}, false
	}
	return NpcOption{
		Codename:     baekryoung17TravelPrefix + def.Codename,
		TitleSymbol:  def.TitleSymbol,
		PromptSymbol: baekryoung17SymTravelAsk,
		Complete:     true,
	}, true
}

/*
================
advanceBaekryoung17Travel

The confirmed passage row. Native gate order: no shared party
(_17), not its master (_18), a summoned trade transport (_22), a
layer already open for this leader (_17); then the invitation. A
layer that would not open, or a leader who never landed, answers
the busy line.
================
*/
func (rt *Runtime) advanceBaekryoung17Travel(c *enterworld.Character, npc string) (OpResult, error) {
	def, ok := rt.Defs.ByCodename(baekryoung17QuestCodename)
	if !ok || npc != baekryoungNpcMoonshadow {
		return OpResult{}, fmt.Errorf("quest %s wrong travel NPC", baekryoung17QuestCodename)
	}
	if activeQuestIndex(c, def.RefID) < 0 {
		return OpResult{}, fmt.Errorf("quest %s is not active", baekryoung17QuestCodename)
	}
	if rt.InstanceInvite == nil || rt.InstancePartyFacts == nil {
		return OpResult{}, fmt.Errorf("instance owner unavailable")
	}
	facts := rt.InstancePartyFacts(c)
	switch {
	case !facts.Found:
		return OpResult{}, fmt.Errorf("travel character unavailable")
	case !facts.InParty || !facts.Shared:
		return OpResult{}, &dialogueRefusal{fmt.Errorf("not in a shared party"), baekryoung17SymNoParty}
	case !facts.Leader:
		return OpResult{}, &dialogueRefusal{fmt.Errorf("not the party master"), baekryoung17SymNotLeader}
	case facts.Transported:
		return OpResult{}, &dialogueRefusal{fmt.Errorf("trade transport summoned"), baekryoung17SymTransport}
	case rt.baekryoung17.leaderHasLayer(c.Name):
		return OpResult{}, &dialogueRefusal{fmt.Errorf("a layer is already open"), baekryoung17SymNoParty}
	}
	outcome := rt.InstanceInvite(c, InstanceInviteCall{
		Definition: baekryoung17Definitions[0],
		Entry:      baekryoung17StageSpawns[0],
		DeadlineMs: rt.baekryoung17Now() + baekryoung17Lifetimes[0],
		Eligible:   rt.Baekryoung17MemberEligible,
	})
	if !outcome.Opened || !outcome.LeaderIn {
		return OpResult{}, &dialogueRefusal{fmt.Errorf("the layer would not open"), baekryoung17SymNoParty}
	}
	rt.baekryoung17.rememberLease(outcome.Lease, c.Name)
	return OpResult{}, nil
}

/*
================
leaderHasLayer

Whether this leader already holds an open layer, on any stage.
================
*/
func (p *baekryoung17Programme) leaderHasLayer(name string) bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	_, open := p.leaderOpen[name]
	return open
}

/*
================
rememberLease

Keeps the invitation's lease and its leader under the world the
layer opened as. The setup event may already have been delivered;
the layer adopts the lease at its next update.
================
*/
func (p *baekryoung17Programme) rememberLease(lease instance.Lease, leader string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.leases == nil {
		p.leases = make(map[instance.ID]instance.Lease)
	}
	if p.leaderOpen == nil {
		p.leaderOpen = make(map[string]instance.ID)
	}
	p.leases[lease.ID] = lease
	// Recorded unconditionally: the setup event may not have landed
	// yet, and baekryoung17ForgetLayer sweeps every entry naming
	// the world, so a layer that already ended cannot refuse its
	// leader forever.
	p.leaderOpen[leader] = lease.ID
}

/*
================
layerFor

The layer state for one world, created on first sight (setup, or
an enter that raced it); its stage rides the event's definition.
================
*/
func (rt *Runtime) baekryoung17LayerFor(event InstanceEvent) *baekryoung17Layer {
	p := &rt.baekryoung17
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.layers == nil {
		p.layers = make(map[instance.ID]*baekryoung17Layer)
	}
	layer := p.layers[event.World]
	if layer == nil {
		layer = &baekryoung17Layer{
			division:  event.Division,
			residents: make(map[string]bool),
			openedMs:  rt.baekryoung17Now(),
			stage:     baekryoung17StageOf(event.Definition),
			nextMs:    rt.baekryoung17Now() + baekryoung17SpawnDelayMs,
		}
		p.layers[event.World] = layer
	}
	return layer
}

/*
================
forgetLayer

Drops a finished layer and everything that pointed at it.
================
*/
func (rt *Runtime) baekryoung17ForgetLayer(world instance.ID) {
	p := &rt.baekryoung17
	p.mu.Lock()
	defer p.mu.Unlock()
	for name, id := range p.leaderOpen {
		if id == world {
			delete(p.leaderOpen, name)
		}
	}
	delete(p.layers, world)
	delete(p.leases, world)
}

/*
================
baekryoung17Setup

A stage layer opened: start its encounter clock.
================
*/
func (rt *Runtime) baekryoung17Setup(event InstanceEvent) {
	rt.baekryoung17LayerFor(event)
}

/*
================
baekryoung17Enter

A resident arrived: the first through the door is the leader (the
invitation moves the leader in before any member answers).
================
*/
func (rt *Runtime) baekryoung17Enter(event InstanceEvent) {
	layer := rt.baekryoung17LayerFor(event)
	rt.baekryoung17.mu.Lock()
	layer.residents[event.Name] = true
	if layer.leader == "" {
		layer.leader = event.Name
	}
	rt.baekryoung17.mu.Unlock()
}

/*
================
baekryoung17Leave

A resident returned. When the last one leaves a layer that is not
already ending, the room closes behind them instead of idling to
its deadline.
================
*/
func (rt *Runtime) baekryoung17Leave(event InstanceEvent) {
	rt.baekryoung17.mu.Lock()
	layer := rt.baekryoung17.layers[event.World]
	rt.baekryoung17.mu.Unlock()
	if layer == nil {
		// The layer already ended and was forgotten; this leave is
		// its echo (the returns the end itself issued).
		return
	}
	// The last one out forgets the layer, and the fills it still owes.
	rt.baekryoung17FillBottles(layer)
	rt.baekryoung17.mu.Lock()
	delete(layer.residents, event.Name)
	empty := len(layer.residents) == 0
	closing := layer.ended && layer.answerByMs == 0
	lease := layer.lease
	if lease.ID == 0 {
		lease = rt.baekryoung17.leases[event.World]
	}
	rt.baekryoung17.mu.Unlock()
	if !empty || closing {
		return
	}
	rt.baekryoung17ForgetLayer(event.World)
	if rt.InstanceClose != nil && lease.ID != 0 {
		rt.InstanceClose(lease)
	}
}

/*
================
baekryoung17Activated

The post-entry checkpoint: a resident who is neither doing nor has
finished this quest does not belong in the stage - they hear the
instance-condition line and are returned (the native entry check).
================
*/
func (rt *Runtime) baekryoung17Activated(event InstanceEvent) {
	character := rt.baekryoung17Character(event.Division, event.Name)
	if character == nil {
		return
	}
	def, ok := rt.Defs.ByCodename(baekryoung17QuestCodename)
	if !ok {
		return
	}
	if activeQuestIndex(character, def.RefID) >= 0 || questCompleted(character, def.RefID) {
		return
	}
	rt.baekryoung17PushOne(event.Name, baekryoung17SymCondition)
	if rt.InstanceReturn != nil {
		rt.InstanceReturn(character)
	}
}

/*
================
baekryoung17Character

One division character by name, from the character source.
================
*/
func (rt *Runtime) baekryoung17Character(division, name string) *enterworld.Character {
	for _, candidate := range rt.deps.CharactersForDivision(division) {
		if candidate != nil && strings.EqualFold(candidate.Name, name) {
			return candidate
		}
	}
	return nil
}

/*
================
baekryoung17PushOne

One quest-notification frame to one character, when the push door
is wired.
================
*/
func (rt *Runtime) baekryoung17PushOne(name, symbol string) {
	if rt.PushCharacterFrames == nil || name == "" {
		return
	}
	rt.PushCharacterFrames(name, []wire.Frame{questNotification(symbol)})
}

/*
================
baekryoung17Push

One notice to every resident, in name order so a test (and a log)
reads the same sequence every time.
================
*/
func (rt *Runtime) baekryoung17Push(layer *baekryoung17Layer, symbol string) {
	for _, name := range baekryoung17ResidentNames(layer) {
		rt.baekryoung17PushOne(name, symbol)
	}
}

/*
================
baekryoung17ResidentNames

A layer's residents, sorted.
================
*/
func baekryoung17ResidentNames(layer *baekryoung17Layer) []string {
	names := make([]string, 0, len(layer.residents))
	for name := range layer.residents {
		names = append(names, name)
	}
	sort.Strings(names)
	return names
}

/*
================
noteBaekryoung17Kill

A stage boss fell in a layer: mark its encounter. Called from the
quest kill updater, which runs inside the killer's character
transaction - so this only records and banners; the sequence
advances at the layer's next update, lock-free. The White Snake's
fall also earns every resident of that moment the blood (the native
item check on the kill credit): they are noted here and filled by
baekryoung17FillBottles. The room then holds its passage grace.
================
*/
func (rt *Runtime) noteBaekryoung17Kill(c *enterworld.Character, codename string) {
	if c == nil || c.World == nil || c.World.InstanceReturn == nil {
		return
	}
	world := instance.ID(domain.CharacterWorldInstance(c))
	stage := baekryoung17StageOf(world.Definition())
	if stage < 0 || codename != baekryoung17Bosses[stage] {
		return
	}
	rt.baekryoung17.mu.Lock()
	layer := rt.baekryoung17.layers[world]
	if layer == nil || layer.ended || layer.completed || layer.stage != stage || layer.phase == baekryoung17PhaseAwaitSpawn {
		rt.baekryoung17.mu.Unlock()
		return
	}
	layer.completed = true
	layer.phase = baekryoung17PhasePassage
	layer.graceEnd = rt.baekryoung17Now() + baekryoung17PassageGraceMs
	if stage == len(baekryoung17Bosses)-1 {
		layer.fillDue = baekryoung17ResidentNames(layer)
	}
	rt.baekryoung17.mu.Unlock()
	rt.baekryoung17Push(layer, baekryoung17DeathLines[stage])
}

/*
================
baekryoung17Update

The encounter clock. One pass per stage layer tick; elapsed time
comes from the runtime clock, never from counting ticks.
================
*/
func (rt *Runtime) baekryoung17Update(event InstanceEvent) {
	rt.baekryoung17.mu.Lock()
	layer := rt.baekryoung17.layers[event.World]
	if layer == nil {
		// A queued update can follow the last departure. Only setup
		// and entry start a new encounter.
		rt.baekryoung17.mu.Unlock()
		return
	}
	if layer.lease.ID == 0 {
		layer.lease = rt.baekryoung17.leases[event.World]
	}
	ended, answerUntil := layer.ended, layer.answerByMs
	rt.baekryoung17.mu.Unlock()
	if ended {
		if answerUntil != 0 && rt.baekryoung17Now() > answerUntil {
			// Close by lease so only players still in this room return.
			rt.baekryoung17ForgetLayer(event.World)
			rt.baekryoung17CloseLease(event, layer)
		}
		return
	}
	now := rt.baekryoung17Now()
	if layer.completed {
		rt.baekryoung17FillBottles(layer)
		if now >= layer.graceEnd {
			rt.baekryoung17Passage(event, layer)
		}
		return
	}
	fighting := layer.phase == baekryoung17PhaseSpeech || layer.phase == baekryoung17PhaseBattle
	if fighting && rt.baekryoung17Wiped(event, layer) {
		layer.phase = baekryoung17PhaseFarewell
		layer.nextMs = now + baekryoung17FarewellTailMs
		rt.baekryoung17Push(layer, baekryoung17FarewellLines[layer.stage])
	}
	switch layer.phase {
	case baekryoung17PhaseAwaitSpawn:
		if now >= layer.nextMs {
			layer.phase = baekryoung17PhaseSpeech
			layer.nextMs = now + baekryoung17SpeechMs
			rt.baekryoung17SpawnBoss(event.Division, layer)
			rt.baekryoung17Push(layer, baekryoung17IntroLines[layer.stage])
		}
	case baekryoung17PhaseSpeech:
		if now >= layer.nextMs {
			layer.phase = baekryoung17PhaseBattle
			layer.clockMs = now + baekryoung17BattleMs
			rt.baekryoung17Push(layer, baekryoung17SymBattle)
		}
	case baekryoung17PhaseBattle:
		rt.baekryoung17AdvanceBattle(event, layer, now)
	case baekryoung17PhaseFarewell:
		if now >= layer.nextMs {
			rt.baekryoung17EndLayer(event, layer)
		}
	}
}

/*
================
baekryoung17AdvanceBattle

The battle clock's stages: the 10-minutes warning, the 5-minutes
warning, then the standing boss's farewell and the 10 s tail that
returns the party.
================
*/
func (rt *Runtime) baekryoung17AdvanceBattle(event InstanceEvent, layer *baekryoung17Layer, now int64) {
	if now < layer.clockMs {
		return
	}
	switch layer.warnings {
	case 0:
		layer.warnings = 1
		layer.clockMs += baekryoung17WarningStepMs
		rt.baekryoung17Push(layer, baekryoung17SymWarn10)
	case 1:
		layer.warnings = 2
		layer.clockMs += baekryoung17WarningStepMs
		rt.baekryoung17Push(layer, baekryoung17SymWarn5)
	default:
		layer.phase = baekryoung17PhaseFarewell
		layer.nextMs = now + baekryoung17FarewellTailMs
		rt.baekryoung17Push(layer, baekryoung17FarewellLines[layer.stage])
	}
}

/*
================
baekryoung17Wiped

Whether every resident is dead or gone: the native update's tail
ends the encounter there, with the standing boss's farewell. Asked
only once the boss is out: a leader who died in the last room waits
here alone while the members answer the invitation, whose window is
over by then.
================
*/
func (rt *Runtime) baekryoung17Wiped(event InstanceEvent, layer *baekryoung17Layer) bool {
	names := baekryoung17ResidentNames(layer)
	if len(names) == 0 {
		return false
	}
	for _, name := range names {
		character := rt.baekryoung17Character(event.Division, name)
		if character != nil && enterworld.CharacterAlive(character) {
			return false
		}
	}
	return true
}

/*
================
baekryoung17SpawnBoss

Places the stage's boss at his shipped nest in the layer's
population, inside a resident's character door, the quest-spawn
contract.
================
*/
func (rt *Runtime) baekryoung17SpawnBoss(division string, layer *baekryoung17Layer) {
	if rt.SpawnQuestMonster == nil {
		return
	}
	host := layer.leader
	if !layer.residents[host] {
		names := baekryoung17ResidentNames(layer)
		if len(names) == 0 {
			return
		}
		host = names[0]
	}
	character := rt.baekryoung17Character(division, host)
	if character == nil {
		return
	}
	request := simulation.QuestMonsterSpawn{
		Division:      division,
		Population:    layer.lease,
		Codename:      baekryoung17Bosses[layer.stage],
		Position:      baekryoung17StageSpawns[layer.stage],
		FixedPosition: true,
		NowMs:         rt.baekryoung17Now(),
	}
	rt.deps.Update(character, "baekryoung17-spawn", func() bool {
		return rt.SpawnQuestMonster(character, request)
	})
}

/*
================
baekryoung17GrantBottles

The stage passage's hand-out: every resident doing the hunt who
holds no empty bottle receives one, inside their character door.
================
*/
func (rt *Runtime) baekryoung17GrantBottles(layer *baekryoung17Layer) {
	def, ok := rt.Defs.ByCodename(baekryoung17QuestCodename)
	if !ok || rt.PlanInventory == nil {
		return
	}
	for _, name := range baekryoung17ResidentNames(layer) {
		character := rt.baekryoung17Character(layer.division, name)
		if character == nil || activeQuestIndex(character, def.RefID) < 0 {
			continue
		}
		rt.deps.Update(character, "baekryoung17-bottle", func() bool {
			if captureItemCount(character, baekryoungItemEmptyBottle) > 0 {
				return false
			}
			rows, _, err := rt.PlanInventory(character, nil,
				[]inventory.ItemAmount{{Codename: baekryoungItemEmptyBottle, Count: 1}})
			if err != nil {
				return false
			}
			character.MissionInventory = rows
			return true
		})
	}
}

/*
================
baekryoung17FillBottles

The White Snake's fall fills the bottle in the bag: everyone in the
room at the kill and doing the hunt trades all their empty bottles
for the blood (the native item check's exchange on the kill
credit), once. Each fill takes that character's own update door and
the store lock is not reentrant, so only the layer's queued events
call this, never the kill itself.
================
*/
func (rt *Runtime) baekryoung17FillBottles(layer *baekryoung17Layer) {
	def, ok := rt.Defs.ByCodename(baekryoung17QuestCodename)
	if !ok || rt.PlanInventory == nil {
		return
	}
	rt.baekryoung17.mu.Lock()
	due := layer.fillDue
	layer.fillDue = nil
	rt.baekryoung17.mu.Unlock()
	for _, name := range due {
		character := rt.baekryoung17Character(layer.division, name)
		if character == nil || activeQuestIndex(character, def.RefID) < 0 {
			continue
		}
		rt.deps.Update(character, "baekryoung17-fill", func() bool {
			held := captureItemCount(character, baekryoungItemEmptyBottle)
			if held == 0 {
				return false
			}
			rows, _, err := rt.PlanInventory(character,
				[]inventory.ItemAmount{{Codename: baekryoungItemEmptyBottle, Count: held}},
				[]inventory.ItemAmount{{Codename: baekryoungItemWhiteSnakeBlood, Count: 1}})
			if err != nil {
				return false
			}
			character.MissionInventory = rows
			return true
		})
	}
}

/*
================
baekryoung17Passage

The grace after a fall: the last stage returns the party to report;
an earlier stage hands every resident the empty bottle and opens
the next stage world for the party (the invitation prompts the
members, where the native passage carries them). The old stage
closes as it empties; a passage that would not open returns the
party instead.
================
*/
func (rt *Runtime) baekryoung17Passage(event InstanceEvent, layer *baekryoung17Layer) {
	rt.baekryoung17.mu.Lock()
	if layer.ended {
		rt.baekryoung17.mu.Unlock()
		return
	}
	layer.ended = true
	stage := layer.stage
	leader := layer.leader
	rt.baekryoung17.mu.Unlock()
	if stage >= len(baekryoung17Definitions)-1 {
		rt.baekryoung17ReturnResidents(event, layer)
		rt.baekryoung17ForgetLayer(event.World)
		rt.baekryoung17CloseLease(event, layer)
		return
	}
	rt.baekryoung17GrantBottles(layer)
	inviter := rt.baekryoung17Character(event.Division, leader)
	if inviter == nil || rt.InstanceInvite == nil {
		rt.baekryoung17ReturnResidents(event, layer)
		rt.baekryoung17ForgetLayer(event.World)
		rt.baekryoung17CloseLease(event, layer)
		return
	}
	outcome := rt.InstanceInvite(inviter, InstanceInviteCall{
		FromStage:  layer.lease,
		Definition: baekryoung17Definitions[stage+1],
		Entry:      baekryoung17StageSpawns[stage+1],
		DeadlineMs: rt.baekryoung17Now() + baekryoung17Lifetimes[stage+1],
		Eligible:   rt.Baekryoung17MemberEligible,
	})
	if !outcome.Opened || !outcome.LeaderIn {
		rt.baekryoung17ReturnResidents(event, layer)
		rt.baekryoung17ForgetLayer(event.World)
		rt.baekryoung17CloseLease(event, layer)
		return
	}
	rt.baekryoung17.rememberLease(outcome.Lease, leader)
	if outcome.AnswerByMs != 0 {
		rt.baekryoung17.mu.Lock()
		layer.answerByMs = outcome.AnswerByMs
		rt.baekryoung17.mu.Unlock()
		return
	}
	rt.baekryoung17ForgetLayer(event.World)
	rt.baekryoung17CloseLease(event, layer)
}

/*
================
baekryoung17ReturnResidents

Returns every resident to their anchor.
================
*/
func (rt *Runtime) baekryoung17ReturnResidents(event InstanceEvent, layer *baekryoung17Layer) {
	for _, name := range baekryoung17ResidentNames(layer) {
		if character := rt.baekryoung17Character(event.Division, name); character != nil && rt.InstanceReturn != nil {
			rt.InstanceReturn(character)
		}
	}
}

/*
================
baekryoung17CloseLease

Closes one layer's world; the close evacuates anyone the returns
missed, so nobody is stranded.
================
*/
func (rt *Runtime) baekryoung17CloseLease(event InstanceEvent, layer *baekryoung17Layer) {
	lease := layer.lease
	if lease.ID == 0 {
		lease = rt.baekryoung17.leases[event.World]
	}
	if rt.InstanceClose != nil && lease.ID != 0 {
		rt.InstanceClose(lease)
	}
}

/*
================
baekryoung17EndLayer

Returns every resident to their anchor and closes the layer; the
close evacuates anyone the returns missed, so nobody is stranded.
================
*/
func (rt *Runtime) baekryoung17EndLayer(event InstanceEvent, layer *baekryoung17Layer) {
	rt.baekryoung17.mu.Lock()
	if layer.ended {
		rt.baekryoung17.mu.Unlock()
		return
	}
	layer.ended = true
	rt.baekryoung17.mu.Unlock()
	rt.baekryoung17ReturnResidents(event, layer)
	rt.baekryoung17ForgetLayer(event.World)
	rt.baekryoung17CloseLease(event, layer)
}
