/*
===========================================================================

generalorder4_layer.go - Removing the Danger: the four guardians

The instance programme of QNO_TQ_GENERALORDER_4 (generalorder.go),
second programme slice of #5734 after Rahid 6. Sonhyeon's talk carries
a "Pass Through the Secret Gate" row: the party leader picks it, the
native talk gates answer in order (a shared party, its master, no
trade transport, not entered today, no meeting already open), and the
invitation lane opens the guardian layer (instance definition 18) and
prompts the members who are doing or have finished this quest and
have not entered today.

Inside, the programme owns the encounter clock, on the native
encounter update's own state machine: 30 s after the world opens the
first guardian appears at the room's centre and speaks; 5 s later the
battle begins and the 20-minute clock starts. Each guardian who falls
speaks his death line, and the next appears 10 s after the kill, in
the native order North, South, West, East. The clock warns at 10 and
5 minutes left; at its end the standing guardian takes his leave and
10 s later the party is returned and the layer closes. A party wipe
ends the meeting with the instance-condition line. When the East
guardian falls the quest's kill mission is complete (the kill lane
credits every near holder); the room then holds a 60 s grace before
returning the party.

The entered-today stamp rides the persisted quest supply day
(QuestSupplies) under this quest's own reference id, like Rahid 6's
summon stamp, so no store schema step is owed.

Presentation: the guardians' lines are native say-lines over the
monster; the port has no say plane yet, so the same text arrives as
banners in the native order (the Rahid 6 presentation choice). The
native holds each guardian passive for its 5 s speech; the port's
quest spawn has no passive body mode, so appearance and speech share
one tick and the battle is live from the spawn - timing of every
later beat is the native one.

The entry pose and the spawn centre are the tomb floor's own centre:
the four guardians' shipped nests stand at region 32771's extremes
(N 268/15841, S 416/-15677, W -15095/1671, E 16085/-193), and the
party is set down at their middle. The exact native start pose is
authored in the native instance start table, which no readable copy
survives in this checkout; the region and the centred pose are the
recorded inference, and the guardians spawn around that centre
wherever the party stands.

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
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/instance"
	"opensro.online/server/internal/game/world/simulation"
)

const (
	// generalOrder4Definition is INS_QNO_TQ_GENERALORDER_4 in the
	// shipped gameworld table: layer limit 100, player limit 8.
	generalOrder4Definition = instance.DefinitionID(18)

	// generalOrder4TravelPrefix marks the dialogue token of
	// Sonhyeon's travel row, the capture-supply token shape
	// (AdvanceNpcQuest routes it).
	generalOrder4TravelPrefix = "generalorder4:"

	// Encounter timing, read off the native encounter update: the
	// first guardian 30,000 ms after the world opens, the next
	// 10,000 ms after each kill, a 5,000 ms speech before the battle
	// begins, then the 1,200,000 ms battle clock with warnings every
	// 300,000 ms and a 10,000 ms farewell tail before the return.
	generalOrder4SpawnDelayMs   = 30_000
	generalOrder4RespawnDelayMs = 10_000
	generalOrder4SpeechMs       = 5_000
	generalOrder4BattleMs       = 1_200_000
	generalOrder4WarningStepMs  = 300_000
	generalOrder4FarewellTailMs = 10_000

	// The layer deadline (the native TeleportQuestArgs lifetime
	// word, 0x1C61A0): the whole programme, 30 min 10 s of clock
	// plus the spawn and speech lead-in, with slack.
	generalOrder4LayerLifetimeMs = 1_860_000

	// The kill leaves the room a 60,000 ms grace (the native
	// 0xEA60 word): the party collects itself, then is returned.
	generalOrder4KillGraceMs = 60_000

	// The guardians appear at the room's centre: radius 190 for the
	// first, 90 for each later one, each with the native 10 span
	// (the encounter update's rand*10+190 and rand*10+90).
	generalOrder4RadiusFirst = 190
	generalOrder4RadiusNext  = 90
	generalOrder4RadiusSpan  = 10
)

// generalOrder4EntrySpawn is where an invited party lands: the
// guardians' floor (region 32771) at the middle of their four shipped
// nests; see the file banner for the inference.
var generalOrder4EntrySpawn = simulation.Spawn{RegionID: 32771, X: 418, Y: -47, Z: 410, Angle: 0}

// The four guardians in the native spawn order, with the lines each
// speaks on appearing, on falling, and at the clock's farewell.
const (
	generalOrder4NorthGuardian = "MOB_QT_TQ_NORTHGUARDIAN"
	generalOrder4SouthGuardian = "MOB_QT_TQ_SOUTHGUARDIAN"
	generalOrder4WestGuardian  = "MOB_QT_TQ_WESTGUARDIAN"
	generalOrder4EastGuardian  = "MOB_QT_TQ_EASTGUARDIAN"
)

var generalOrder4Guardians = []string{
	generalOrder4NorthGuardian, generalOrder4SouthGuardian,
	generalOrder4WestGuardian, generalOrder4EastGuardian,
}

var generalOrder4SpeechLines = []string{
	"SN_TALK_QNO_TQ_GENERALORDER_4_06", "SN_TALK_QNO_TQ_GENERALORDER_4_09",
	"SN_TALK_QNO_TQ_GENERALORDER_4_12", "SN_TALK_QNO_TQ_GENERALORDER_4_15",
}

var generalOrder4DeathLines = []string{
	"SN_TALK_QNO_TQ_GENERALORDER_4_07", "SN_TALK_QNO_TQ_GENERALORDER_4_10",
	"SN_TALK_QNO_TQ_GENERALORDER_4_13", "SN_TALK_QNO_TQ_GENERALORDER_4_16",
}

var generalOrder4FarewellLines = []string{
	"SN_TALK_QNO_TQ_GENERALORDER_4_08", "SN_TALK_QNO_TQ_GENERALORDER_4_11",
	"SN_TALK_QNO_TQ_GENERALORDER_4_14", "SN_TALK_QNO_TQ_GENERALORDER_4_17",
}

// Removing the Danger dialogue and notice symbols
// (SN_TALK_QNO_TQ_GENERALORDER_4_*).
const (
	generalOrder4SymTravelTitle = "SN_TALK_QNO_TQ_GENERALORDER_4_28" // "Pass Through the Secret Gate"
	generalOrder4SymTravelAsk   = "SN_TALK_QNO_TQ_GENERALORDER_4_27" // "Are you truly ready..."
	generalOrder4SymNoParty     = "SN_TALK_QNO_TQ_GENERALORDER_4_26" // form a shared party / no way in now
	generalOrder4SymNotLeader   = "SN_TALK_QNO_TQ_GENERALORDER_4_21" // not the party master
	generalOrder4SymTransport   = "SN_TALK_QNO_TQ_GENERALORDER_4_25" // a trade transport is summoned
	generalOrder4SymEnteredDay  = "SN_TALK_QNO_TQ_GENERALORDER_4_36" // already entered today
	generalOrder4SymWarn10      = "SN_TALK_QNO_TQ_GENERALORDER_4_22" // terminated in 10 minutes
	generalOrder4SymWarn5       = "SN_TALK_QNO_TQ_GENERALORDER_4_23" // terminated in 5 minutes
	generalOrder4SymBattleBegun = "SN_TALK_QNO_TQ_GENERALORDER_4_24" // "The battle has begun."
	generalOrder4SymCondition   = "UIIT_MSG_QUEST_INS_CONDITION"
)

// The encounter's phases (the native update's Step word).
const (
	generalOrder4PhaseAwaitSpawn uint8 = 0
	generalOrder4PhaseSpeech     uint8 = 1
	generalOrder4PhaseBattle     uint8 = 2
	generalOrder4PhaseFarewell   uint8 = 3
)

/*
================
generalOrder4Layer

One open guardian layer, keyed by its world. Residents are the names
currently inside; the lease arrives with the invitation outcome (the
setup event can be delivered before it lands), so spawn and close
read it lazily. Times are absolute on the runtime clock.
================
*/
type generalOrder4Layer struct {
	division  string
	leader    string
	residents map[string]bool
	lease     instance.Lease
	openedMs  int64
	phase     uint8
	current   int
	nextMs    int64
	clockMs   int64
	stage     int
	completed bool
	graceEnd  int64
	ended     bool
}

/*
================
generalOrder4Programme

The programme's runtime state: one layer per open world, the leases
the invitations returned, which leader already holds a layer, and
the entered-day fallback the persisted stamp's refusal leaves
behind. Process-local, like the leases themselves.
================
*/
type generalOrder4Programme struct {
	mu         sync.Mutex
	layers     map[instance.ID]*generalOrder4Layer
	leases     map[instance.ID]instance.Lease
	leaderOpen map[string]instance.ID
	enteredDay map[string]uint16
}

/*
================
generalOrder4Now

The programme clock: milliseconds on the runtime clock, zero when
unwired (detached tests then see no elapsed time and nothing fires).
================
*/
func (rt *Runtime) generalOrder4Now() int64 {
	if rt.NowMs == nil {
		return 0
	}
	return rt.NowMs()
}

/*
================
RegisterGeneralOrder4Programme

Subscribes the Removing the Danger programme to its instance
definition's lifecycle. Death reaches the programme through the
quest kill updater (noteGeneralOrder4Kill), which knows the monster
and the killer's world; party-change and invitation-answer go
unregistered, as on Rahid 6.
================
*/
func (rt *Runtime) RegisterGeneralOrder4Programme() {
	rt.RegisterInstanceHandler(generalOrder4Definition, InstanceHandler{
		Setup:     rt.generalOrder4Setup,
		Enter:     rt.generalOrder4Enter,
		Leave:     rt.generalOrder4Leave,
		Update:    rt.generalOrder4Update,
		Activated: rt.generalOrder4Activated,
	})
}

/*
================
GeneralOrder4MemberEligible

The invitation predicate: members doing this quest, or having
finished it, who have not entered today may come (the native
per-member entry checks). Wired as the invite call's Eligible
closure at the composition root.
================
*/
func (rt *Runtime) GeneralOrder4MemberEligible(c *enterworld.Character) bool {
	def, ok := rt.Defs.ByCodename(generalOrder4QuestCodename)
	if !ok || c == nil {
		return false
	}
	if activeQuestIndex(c, def.RefID) < 0 && !questCompleted(c, def.RefID) {
		return false
	}
	return !rt.generalOrder4EnteredToday(c, def)
}

/*
================
generalOrder4EnteredToday

The once-a-day gate: the persisted quest-supply day under this
quest's reference id holds the last entry's day (capture supplies
never read this quest's entry - it has no supply row), with the
programme's own record as the fallback the stamp's refusal leaves.
================
*/
func (rt *Runtime) generalOrder4EnteredToday(c *enterworld.Character, def *Definition) bool {
	today := rt.CalendarNow().Day
	if state, exists := c.QuestSupplies[def.RefID]; exists && state.Day == today {
		return true
	}
	rt.generalorder4.mu.Lock()
	defer rt.generalorder4.mu.Unlock()
	held, recorded := rt.generalorder4.enteredDay[c.Name]
	return recorded && held == today
}

/*
================
generalOrder4TravelOption

Sonhyeon's "Pass Through the Secret Gate" row, offered while the
quest runs unachieved at Sonhyeon. It takes the plain not-achieved
row's place; choosing and confirming it runs the gates and the
invitation in advanceGeneralOrder4Travel.
================
*/
func (rt *Runtime) generalOrder4TravelOption(c *enterworld.Character, def *Definition, npc string) (NpcOption, bool) {
	if def.Codename != generalOrder4QuestCodename || npc != generalOrderNpcCodename {
		return NpcOption{}, false
	}
	if activeQuestIndex(c, def.RefID) < 0 {
		return NpcOption{}, false
	}
	return NpcOption{
		Codename:     generalOrder4TravelPrefix + def.Codename,
		TitleSymbol:  generalOrder4SymTravelTitle,
		PromptSymbol: generalOrder4SymTravelAsk,
		Complete:     true,
	}, true
}

/*
================
advanceGeneralOrder4Travel

The confirmed secret-gate row. Native gate order: no shared party
(_26), not its master (_21), a summoned trade transport (_25), the
party options unshared (_26), already entered today (_36), a layer
already open for this leader (_26); then the invitation. A layer
that would not open, or a leader who never landed, answers the same
busy line.
================
*/
func (rt *Runtime) advanceGeneralOrder4Travel(c *enterworld.Character, npc string) (OpResult, error) {
	def, ok := rt.Defs.ByCodename(generalOrder4QuestCodename)
	if !ok || npc != generalOrderNpcCodename {
		return OpResult{}, fmt.Errorf("quest %s wrong travel NPC", generalOrder4QuestCodename)
	}
	if activeQuestIndex(c, def.RefID) < 0 {
		return OpResult{}, fmt.Errorf("quest %s is not active", generalOrder4QuestCodename)
	}
	if rt.InstanceInvite == nil || rt.InstancePartyFacts == nil {
		return OpResult{}, fmt.Errorf("instance owner unavailable")
	}
	facts := rt.InstancePartyFacts(c)
	switch {
	case !facts.Found:
		return OpResult{}, fmt.Errorf("travel character unavailable")
	case !facts.InParty:
		return OpResult{}, &dialogueRefusal{fmt.Errorf("not in a party"), generalOrder4SymNoParty}
	case !facts.Leader:
		return OpResult{}, &dialogueRefusal{fmt.Errorf("not the party master"), generalOrder4SymNotLeader}
	case facts.Transported:
		return OpResult{}, &dialogueRefusal{fmt.Errorf("trade transport summoned"), generalOrder4SymTransport}
	case !facts.Shared:
		return OpResult{}, &dialogueRefusal{fmt.Errorf("party options not shared"), generalOrder4SymNoParty}
	case rt.generalOrder4EnteredToday(c, def):
		return OpResult{}, &dialogueRefusal{fmt.Errorf("already entered today"), generalOrder4SymEnteredDay}
	case rt.generalorder4.leaderHasLayer(c.Name):
		return OpResult{}, &dialogueRefusal{fmt.Errorf("a layer is already open"), generalOrder4SymNoParty}
	}
	outcome := rt.InstanceInvite(c, InstanceInviteCall{
		Definition: generalOrder4Definition,
		Entry:      generalOrder4EntrySpawn,
		DeadlineMs: rt.generalOrder4Now() + generalOrder4LayerLifetimeMs,
		Eligible:   rt.GeneralOrder4MemberEligible,
	})
	if !outcome.Opened || !outcome.LeaderIn {
		return OpResult{}, &dialogueRefusal{fmt.Errorf("the layer would not open"), generalOrder4SymNoParty}
	}
	rt.generalorder4.rememberLease(outcome.Lease, c.Name)
	return OpResult{}, nil
}

/*
================
leaderHasLayer

Whether this leader already holds an open layer.
================
*/
func (p *generalOrder4Programme) leaderHasLayer(name string) bool {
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
func (p *generalOrder4Programme) rememberLease(lease instance.Lease, leader string) {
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
	// yet, and generalOrder4ForgetLayer sweeps every entry naming
	// the world, so a layer that already ended cannot refuse its
	// leader forever.
	p.leaderOpen[leader] = lease.ID
}

/*
================
layerFor

The layer state for one world, created on first sight (setup, or an
enter that raced it).
================
*/
func (rt *Runtime) generalOrder4LayerFor(event InstanceEvent) *generalOrder4Layer {
	p := &rt.generalorder4
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.layers == nil {
		p.layers = make(map[instance.ID]*generalOrder4Layer)
	}
	layer := p.layers[event.World]
	if layer == nil {
		layer = &generalOrder4Layer{
			division:  event.Division,
			residents: make(map[string]bool),
			openedMs:  rt.generalOrder4Now(),
			nextMs:    rt.generalOrder4Now() + generalOrder4SpawnDelayMs,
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
func (rt *Runtime) generalOrder4ForgetLayer(world instance.ID) {
	p := &rt.generalorder4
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
generalOrder4Setup

A layer opened: start its encounter clock.
================
*/
func (rt *Runtime) generalOrder4Setup(event InstanceEvent) {
	rt.generalOrder4LayerFor(event)
}

/*
================
generalOrder4Enter

A resident arrived: the first through the door is the leader (the
invitation moves the leader in before any member answers), and
every arrival takes the entered-today stamp.
================
*/
func (rt *Runtime) generalOrder4Enter(event InstanceEvent) {
	layer := rt.generalOrder4LayerFor(event)
	rt.generalorder4.mu.Lock()
	layer.residents[event.Name] = true
	if layer.leader == "" {
		layer.leader = event.Name
	}
	rt.generalorder4.mu.Unlock()
	rt.generalOrder4StampEntry(event)
}

/*
================
generalOrder4StampEntry

Writes the entered-today stamp for one arrival: the persisted quest
supply day when the character door takes it, the programme's own
record when it refuses (the leader stopped being authoritative
between the invitation and the write; the gate still answers).
================
*/
func (rt *Runtime) generalOrder4StampEntry(event InstanceEvent) {
	def, ok := rt.Defs.ByCodename(generalOrder4QuestCodename)
	if !ok {
		return
	}
	character := rt.generalOrder4Character(event.Division, event.Name)
	if character == nil {
		return
	}
	day := rt.CalendarNow().Day
	if rt.deps.Update(character, "generalorder4-entry", func() bool {
		if character == nil || character.DeletePending {
			return false
		}
		setCaptureSupply(character, def.RefID, day, false)
		return true
	}) {
		return
	}
	rt.generalorder4.mu.Lock()
	if rt.generalorder4.enteredDay == nil {
		rt.generalorder4.enteredDay = make(map[string]uint16)
	}
	rt.generalorder4.enteredDay[event.Name] = day
	rt.generalorder4.mu.Unlock()
}

/*
================
generalOrder4Leave

A resident returned. When the last one leaves a layer that is not
already ending, the room closes behind them instead of idling to
its deadline.
================
*/
func (rt *Runtime) generalOrder4Leave(event InstanceEvent) {
	rt.generalorder4.mu.Lock()
	layer := rt.generalorder4.layers[event.World]
	rt.generalorder4.mu.Unlock()
	if layer == nil {
		// The layer already ended and was forgotten; this leave is
		// its echo (the returns the end itself issued).
		return
	}
	rt.generalorder4.mu.Lock()
	delete(layer.residents, event.Name)
	empty := len(layer.residents) == 0
	ended := layer.ended
	lease := layer.lease
	if lease.ID == 0 {
		lease = rt.generalorder4.leases[event.World]
	}
	rt.generalorder4.mu.Unlock()
	if !empty || ended {
		return
	}
	rt.generalOrder4ForgetLayer(event.World)
	if rt.InstanceClose != nil && lease.ID != 0 {
		rt.InstanceClose(lease)
	}
}

/*
================
generalOrder4Activated

The post-entry checkpoint: a resident who is neither doing nor has
finished this quest does not belong to the meeting - they hear the
instance-condition line and are returned (the native tail loop).
The entered-today rule is an invitation gate, not an ejection: a
member who entered earlier today is never prompted in.
================
*/
func (rt *Runtime) generalOrder4Activated(event InstanceEvent) {
	character := rt.generalOrder4Character(event.Division, event.Name)
	if character == nil {
		return
	}
	def, ok := rt.Defs.ByCodename(generalOrder4QuestCodename)
	if !ok {
		return
	}
	if activeQuestIndex(character, def.RefID) >= 0 || questCompleted(character, def.RefID) {
		return
	}
	rt.generalOrder4PushOne(event.Name, generalOrder4SymCondition)
	if rt.InstanceReturn != nil {
		rt.InstanceReturn(character)
	}
}

/*
================
generalOrder4Character

One division character by name, from the character source.
================
*/
func (rt *Runtime) generalOrder4Character(division, name string) *enterworld.Character {
	for _, candidate := range rt.deps.CharactersForDivision(division) {
		if candidate != nil && strings.EqualFold(candidate.Name, name) {
			return candidate
		}
	}
	return nil
}

/*
================
generalOrder4PushOne

One quest-notification frame to one character, when the push door
is wired.
================
*/
func (rt *Runtime) generalOrder4PushOne(name, symbol string) {
	if rt.PushCharacterFrames == nil || name == "" {
		return
	}
	rt.PushCharacterFrames(name, []wire.Frame{questNotification(symbol)})
}

/*
================
generalOrder4Push

One notice to every resident, in name order so a test (and a log)
reads the same sequence every time.
================
*/
func (rt *Runtime) generalOrder4Push(layer *generalOrder4Layer, symbol string) {
	for _, name := range generalOrder4ResidentNames(layer) {
		rt.generalOrder4PushOne(name, symbol)
	}
}

/*
================
generalOrder4ResidentNames

A layer's residents, sorted.
================
*/
func generalOrder4ResidentNames(layer *generalOrder4Layer) []string {
	names := make([]string, 0, len(layer.residents))
	for name := range layer.residents {
		names = append(names, name)
	}
	sort.Strings(names)
	return names
}

/*
================
noteGeneralOrder4Kill

A guardian fell in a layer: mark its encounter. Called from the
quest kill updater, which runs inside the killer's character
transaction - so this only records and banners; the sequence
advances at the layer's next update, lock-free. The East guardian's
fall completes the encounter (the kill lane credits the mission);
the room then holds its grace.
================
*/
func (rt *Runtime) noteGeneralOrder4Kill(c *enterworld.Character, codename string) {
	index := -1
	for i, guardian := range generalOrder4Guardians {
		if guardian == codename {
			index = i
		}
	}
	if index < 0 || c == nil || c.World == nil || c.World.InstanceReturn == nil {
		return
	}
	world := instance.ID(domain.CharacterWorldInstance(c))
	if world.Definition() != generalOrder4Definition {
		return
	}
	rt.generalorder4.mu.Lock()
	layer := rt.generalorder4.layers[world]
	if layer == nil || layer.ended || layer.completed || index != layer.current || layer.phase == generalOrder4PhaseAwaitSpawn {
		rt.generalorder4.mu.Unlock()
		return
	}
	layer.completed = index == len(generalOrder4Guardians)-1
	if layer.completed {
		layer.graceEnd = rt.generalOrder4Now() + generalOrder4KillGraceMs
	} else {
		layer.phase = generalOrder4PhaseAwaitSpawn
		layer.current++
		layer.nextMs = rt.generalOrder4Now() + generalOrder4RespawnDelayMs
	}
	rt.generalorder4.mu.Unlock()
	rt.generalOrder4Push(layer, generalOrder4DeathLines[index])
}

/*
================
generalOrder4Update

The encounter clock. One pass per layer tick; elapsed time comes
from the runtime clock, never from counting ticks.
================
*/
func (rt *Runtime) generalOrder4Update(event InstanceEvent) {
	layer := rt.generalOrder4LayerFor(event)
	rt.generalorder4.mu.Lock()
	if layer.lease.ID == 0 {
		layer.lease = rt.generalorder4.leases[event.World]
	}
	ended := layer.ended
	rt.generalorder4.mu.Unlock()
	if ended {
		return
	}
	now := rt.generalOrder4Now()
	if layer.completed {
		if now >= layer.graceEnd {
			rt.generalOrder4EndLayer(event, layer)
		}
		return
	}
	if rt.generalOrder4Wiped(event, layer) {
		rt.generalOrder4Push(layer, generalOrder4SymCondition)
		rt.generalOrder4EndLayer(event, layer)
		return
	}
	switch layer.phase {
	case generalOrder4PhaseAwaitSpawn:
		if now >= layer.nextMs {
			layer.phase = generalOrder4PhaseSpeech
			layer.nextMs = now + generalOrder4SpeechMs
			rt.generalOrder4SpawnGuardian(event.Division, layer)
			rt.generalOrder4Push(layer, generalOrder4SpeechLines[layer.current])
		}
	case generalOrder4PhaseSpeech:
		if now >= layer.nextMs {
			layer.phase = generalOrder4PhaseBattle
			armGeneralOrder4BattleClock(layer, now)
			rt.generalOrder4Push(layer, generalOrder4SymBattleBegun)
		}
	case generalOrder4PhaseBattle:
		rt.generalOrder4AdvanceBattle(event, layer, now)
	case generalOrder4PhaseFarewell:
		if now >= layer.nextMs {
			rt.generalOrder4EndLayer(event, layer)
		}
	}
}

/*
================
armGeneralOrder4BattleClock

Arms the twenty-minute battle clock at the first guardian's
activation. The clock keeps its absolute deadlines across the later
guardians, so a clock already armed is left alone.
================
*/
func armGeneralOrder4BattleClock(layer *generalOrder4Layer, now int64) {
	if layer.clockMs != 0 {
		return
	}
	layer.stage = 0
	layer.clockMs = now + generalOrder4BattleMs
}

/*
================
generalOrder4AdvanceBattle

The battle clock's stages: the 10-minutes warning, the 5-minutes
warning, then the standing guardian's farewell and the 10 s tail
that returns the party. A guardian who falls mid-clock hands the
sequence back to the spawn phase (noteGeneralOrder4Kill); the clock
keeps its absolute deadlines across guardians, as the native
EVENT_TIMER does.
================
*/
func (rt *Runtime) generalOrder4AdvanceBattle(event InstanceEvent, layer *generalOrder4Layer, now int64) {
	if now < layer.clockMs {
		return
	}
	switch layer.stage {
	case 0:
		layer.stage = 1
		layer.clockMs += generalOrder4WarningStepMs
		rt.generalOrder4Push(layer, generalOrder4SymWarn10)
	case 1:
		layer.stage = 2
		layer.clockMs += generalOrder4WarningStepMs
		rt.generalOrder4Push(layer, generalOrder4SymWarn5)
	default:
		layer.phase = generalOrder4PhaseFarewell
		layer.nextMs = now + generalOrder4FarewellTailMs
		rt.generalOrder4Push(layer, generalOrder4FarewellLines[layer.current])
	}
}

/*
================
generalOrder4Wiped

Whether every resident is dead or gone: the native update's tail
ends the encounter there, with the instance-condition line.
================
*/
func (rt *Runtime) generalOrder4Wiped(event InstanceEvent, layer *generalOrder4Layer) bool {
	names := generalOrder4ResidentNames(layer)
	if len(names) == 0 {
		return false
	}
	for _, name := range names {
		character := rt.generalOrder4Character(event.Division, name)
		if character != nil && enterworld.CharacterAlive(character) {
			return false
		}
	}
	return true
}

/*
================
generalOrder4SpawnGuardian

Places the current guardian at the room's centre in the layer's
population, inside a resident's character door, the quest-spawn
contract: radius 190 for the first guardian, 90 for each later one.
================
*/
func (rt *Runtime) generalOrder4SpawnGuardian(division string, layer *generalOrder4Layer) {
	if rt.SpawnQuestMonster == nil {
		return
	}
	host := layer.leader
	if !layer.residents[host] {
		names := generalOrder4ResidentNames(layer)
		if len(names) == 0 {
			return
		}
		host = names[0]
	}
	character := rt.generalOrder4Character(division, host)
	if character == nil {
		return
	}
	radius := float64(generalOrder4RadiusNext)
	if layer.current == 0 {
		radius = float64(generalOrder4RadiusFirst)
	}
	request := simulation.QuestMonsterSpawn{
		Division:      division,
		Population:    layer.lease,
		Codename:      generalOrder4Guardians[layer.current],
		Position:      generalOrder4EntrySpawn,
		FixedPosition: true,
		RadiusMin:     radius,
		RadiusSpan:    generalOrder4RadiusSpan,
		NowMs:         rt.generalOrder4Now(),
	}
	rt.deps.Update(character, "generalorder4-spawn", func() bool {
		return rt.SpawnQuestMonster(character, request)
	})
}

/*
================
generalOrder4EndLayer

Returns every resident to their anchor and closes the layer; the
close evacuates anyone the returns missed, so nobody is stranded.
================
*/
func (rt *Runtime) generalOrder4EndLayer(event InstanceEvent, layer *generalOrder4Layer) {
	rt.generalorder4.mu.Lock()
	if layer.ended {
		rt.generalorder4.mu.Unlock()
		return
	}
	layer.ended = true
	lease := layer.lease
	if lease.ID == 0 {
		// No update has adopted the invitation's lease yet; the close
		// below must still name the layer.
		lease = rt.generalorder4.leases[event.World]
	}
	rt.generalorder4.mu.Unlock()
	for _, name := range generalOrder4ResidentNames(layer) {
		if character := rt.generalOrder4Character(event.Division, name); character != nil && rt.InstanceReturn != nil {
			rt.InstanceReturn(character)
		}
	}
	rt.generalOrder4ForgetLayer(event.World)
	if rt.InstanceClose != nil && lease.ID != 0 {
		rt.InstanceClose(lease)
	}
}
