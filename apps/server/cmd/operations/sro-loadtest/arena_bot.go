/*
===========================================================================

arena_bot.go - one headless Battle Arena player, scripted end to end

Port-only test tooling (#3910). The bot enters through the load bot's
production path (enterBot), then plays one arena cycle the way a
player would, on the native wire only:

  1. Goes to the arena manager - the GM /movetonpc by codename when it
     holds the grant, else on foot to a manager it can see - and
     selects it, reading the manager's state word off the select answer.
  2. Waits for its mode's registration to open, applies (0x74D3) and
     reads the ack or the refusal.
  3. Is moved into the match (the server's re-entry; the bot acks the
     reset and announces game-ready again), learns its place from one
     angular step's acknowledgement and its side from the nearest gate.
  4. Plays the rule: Score hunts the nearest arena monster or enemy;
     Flag takes a flag from a pole it may take from, carries it to its
     own side's empty pole and places it, fighting between. It revives
     when it dies.
  5. Reads its result, waits for the way back, then goes to the arena
     exchanger and tries one purchase.

Every 0x34D2 frame lands in the bot's JSON-lines log with its time;
arena.go turns the logs into the run report and its assertions.

===========================================================================
*/

package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"os"
	"sync"
	"time"

	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/game/world/battlearena"
	"opensro.online/server/internal/game/world/styria"
	"opensro.online/server/internal/transport"
)

// The bot's timing. The waits are bounds, never sleeps the result
// depends on: each returns as soon as its frame arrives.
const (
	arrivalTimeout = 30 * time.Second
	answerTimeout  = 15 * time.Second
	// probeTimeout bounds the place probe; probeRepeat paces its steps:
	// a step sent while the scene still loads (after a GM move) is
	// refused, never answered, so the probe steps again.
	probeTimeout = 45 * time.Second
	probeRepeat  = 3 * time.Second
	attackRepeat = 3 * time.Second
	// flagRetryPause is the wait after a refused take or place.
	flagRetryPause = 2 * time.Second
	flagHoldTime   = 11 * time.Second
	reviveGrace    = 6 * time.Second
	returnTimeout  = 3 * time.Minute
	walkSlack      = 400 * time.Millisecond
	walkLegCap     = 20 * time.Second
	// stuckNoteEvery spaces the notes of a walk that got no closer.
	stuckNoteEvery     = 15 * time.Second
	defaultRunSpeed    = 50.0
	npcReach           = 4.0
	flagReach          = 3.0
	poleApproachOffset = 2.0
	// attackWalkReach is how near a fighter walks the planner's route
	// before it attacks. The server pursues an out-of-reach target with
	// one straight move (action/basicattack.go commitIntentMovement, the
	// reference server's pursuit through the move handler), and from a
	// Score gate that line meets the gate yard's wall for most spots
	// (30 of the 38 gate-to-spot chords clip), so a bot that only sent
	// attacks never left its gate. The pursuit covers the last stretch.
	attackWalkReach = 15.0
)

/*
================
arenaBotSpec

One bot's part in the scenario.
================
*/
type arenaBotSpec struct {
	Account   string `json:"account"`
	Password  string `json:"password"`
	Character string `json:"character"`
	// Mode and Rule are the application (battlearena.Mode*, Rule*).
	Mode uint8 `json:"mode"`
	Rule uint8 `json:"rule"`
	// Entrants are a guild master's entrants, by character name.
	Entrants []string `json:"entrants,omitempty"`
	// Lead is the party or guild the bot forms at the manager before
	// it applies (arena_group.go); Follow marks a member, who joins and
	// leaves the application to its leader.
	Lead   *arenaGroupSpec `json:"lead,omitempty"`
	Follow bool            `json:"follow,omitempty"`
	// GM sends /movetonpc instead of walking to the officers.
	GM bool `json:"gm"`
	// Job ("thief" or "hunter") is what the character is dressed in
	// for the Job mode (run recipe step 4 in arena.go); the bot itself
	// only carries it.
	Job string `json:"job,omitempty"`
	// AttackSkill is the skill the bot attacks with (a skill id); 0
	// resolves the race's base attack from the skill data.
	AttackSkill uint32 `json:"attackSkill,omitempty"`
	// Shop is the purchase after the match: the exchanger's tab and
	// slot. Absent: no purchase.
	Shop *struct {
		Tab  uint8 `json:"tab"`
		Slot uint8 `json:"slot"`
	} `json:"shop,omitempty"`
}

/*
================
arenaBotReport

One bot's summary row.
================
*/
type arenaBotReport struct {
	Account      string  `json:"account"`
	Character    string  `json:"character"`
	FailedStage  string  `json:"failedStage,omitempty"`
	Error        string  `json:"error,omitempty"`
	Mode         uint8   `json:"mode"`
	Rule         uint8   `json:"rule"`
	ManagerState *uint16 `json:"managerState,omitempty"`
	// ManagerStateAfter is the state word re-read after the application.
	ManagerStateAfter *uint16  `json:"managerStateAfter,omitempty"`
	Applied           bool     `json:"applied"`
	Refusal           *uint8   `json:"refusal,omitempty"`
	Side              *int     `json:"side,omitempty"`
	World             string   `json:"world,omitempty"`
	Frames            uint64   `json:"frames"`
	ArenaFrames       int      `json:"arenaFrames"`
	Points            uint32   `json:"points"`
	ScoreA            uint32   `json:"scoreA"`
	ScoreB            uint32   `json:"scoreB"`
	FlagsTaken        int      `json:"flagsTaken"`
	FlagsPlaced       int      `json:"flagsPlaced"`
	Attacks           int      `json:"attacks"`
	Deaths            int      `json:"deaths"`
	Outcome           *uint8   `json:"outcome,omitempty"`
	Coins             *uint8   `json:"coins,omitempty"`
	SkillExp          *uint32  `json:"skillExp,omitempty"`
	Purchase          string   `json:"purchase,omitempty"`
	Notes             []string `json:"notes,omitempty"`
}

/*
================
arenaBot

One running bot: its connection, world model, event log and report.
================
*/
type arenaBot struct {
	spec    arenaBotSpec
	cfg     runConfig
	planner pathPlanner
	skills  func(race string) uint32
	conn    *gameConn
	// sendFrame replaces conn's writer when set (tests).
	sendFrame func(transport.Frame) error
	// consentWait replaces the form-up's pause and join wait when set (tests).
	consentWait time.Duration
	// probeEvery replaces probeRepeat when set (tests).
	probeEvery time.Duration
	world      *botWorld
	// arena is the match's world, read from the arrival gate.
	arena battlearena.World
	// poleFlying is whether each pole place of arena (PolesFor order)
	// flies a flag, as the bot last knows it: the native start, then
	// what it sees standing there. Only the play loop touches it.
	poleFlying []bool
	log        io.Writer
	logMu      sync.Mutex

	mu       sync.Mutex
	events   []arenaEvent
	changed  chan struct{}
	selects  map[uint32][]byte
	itemMove []byte
	ready    chan struct{}
	resetGen int
	// readyDelay holds the scene-ready answer to teleport readyDelayGen
	// this long (duel arriveDelayMs, delayNextReentry); zero answers at once.
	readyDelay    time.Duration
	readyDelayGen int
	// joins counts the members who came into the bot's party or guild.
	joins int
	// stuckNoted is when noteStuck last wrote.
	stuckNoted time.Time

	runSpeed float64
	report   arenaBotReport
}

/*
================
newArenaBot
================
*/
func newArenaBot(spec arenaBotSpec, cfg runConfig, kit arenaKit, log io.Writer) *arenaBot {
	world := newBotWorld()
	world.effects = kit.effects
	return &arenaBot{
		spec: spec, cfg: cfg, planner: kit.planner, skills: kit.attack, log: log,
		world: world, changed: make(chan struct{}, 1), selects: map[uint32][]byte{},
		ready: make(chan struct{}, 1), runSpeed: defaultRunSpeed,
		report: arenaBotReport{Account: spec.Account, Character: spec.Character, Mode: spec.Mode, Rule: spec.Rule},
	}
}

/*
================
arenaBot.fail
================
*/
func (b *arenaBot) fail(stage string, err error) arenaBotReport {
	b.logLine(arenaLogLine{At: time.Now(), Kind: "failed", Text: stage + ": " + err.Error()})
	b.report.FailedStage = stage
	b.report.Error = err.Error()
	return b.report
}

/*
================
arenaBot.note

A note for the report, also written to the bot's log as it happens, so
a run still going shows where a bot stands.
================
*/
func (b *arenaBot) note(format string, args ...any) {
	text := fmt.Sprintf(format, args...)
	b.logLine(arenaLogLine{At: time.Now(), Kind: "note", Text: text})
	b.mu.Lock()
	defer b.mu.Unlock()
	b.report.Notes = append(b.report.Notes, text)
}

/*
================
arenaBot.noteStuck

A note about a walk that brought the bot no closer, at most once per
stuckNoteEvery: the play loop retries at once, and one line per try
would bury the log.
================
*/
func (b *arenaBot) noteStuck(format string, args ...any) {
	b.mu.Lock()
	due := time.Since(b.stuckNoted) >= stuckNoteEvery
	if due {
		b.stuckNoted = time.Now()
	}
	b.mu.Unlock()
	if due {
		b.note(format, args...)
	}
}

/*
================
arenaLogLine

A line of the bot's log that is not an arena event: a note or the
failure that ended the bot.
================
*/
type arenaLogLine struct {
	At   time.Time `json:"at"`
	Kind string    `json:"kind"`
	Text string    `json:"text"`
}

/*
================
arenaBot.logLine
================
*/
func (b *arenaBot) logLine(line any) {
	if b.log == nil {
		return
	}
	b.logMu.Lock()
	defer b.logMu.Unlock()
	if encoded, err := json.Marshal(line); err == nil {
		_, _ = b.log.Write(append(encoded, '\n'))
	}
}

/*
================
arenaBot.run

The whole cycle. The report always names the bot; a failure names
its stage, as the load bots' rows do.
================
*/
func (b *arenaBot) run(ctx context.Context, index int) arenaBotReport {
	var early []transport.Frame
	entered, row := enterBot(ctx, b.cfg, botAccount{ID: b.spec.Account, Password: b.spec.Password, Character: b.spec.Character}, index,
		func(frame transport.Frame) { early = append(early, frame) })
	if entered == nil {
		b.report.FailedStage, b.report.Error = row.FailedStage, row.Error
		return b.report
	}
	b.conn = entered.conn
	defer b.conn.close()
	b.report.Character = row.Character
	race, err := b.loadReferences(entered.blob)
	if err != nil {
		return b.fail("references", err)
	}
	for _, frame := range early {
		b.applyFrame(frame)
	}
	// A closed connection ends the bot: its loops would otherwise spin on
	// a dead socket (the pump cancels).
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	go b.pump(ctx, cancel)

	skill := b.spec.AttackSkill
	if skill == 0 && b.skills != nil {
		skill = b.skills(race)
	}
	if err := b.reviveOnEntry(ctx); err != nil {
		return b.fail("revive", err)
	}
	if err := b.goToOfficer(ctx, styria.ManagerCodename); err != nil {
		return b.fail("manager", err)
	}
	manager := b.world.nearest(b.selfPos(), func(o *botObject) bool { return o.Codename == styria.ManagerCodename })
	if manager == nil {
		return b.fail("manager", fmt.Errorf("no %s in sight after arriving", styria.ManagerCodename))
	}
	if answer, err := b.selectObject(ctx, manager.Gid); err == nil && len(answer) >= 2 {
		state := uint16(answer[len(answer)-2]) | uint16(answer[len(answer)-1])<<8
		b.report.ManagerState = &state
	}
	if b.spec.Lead != nil {
		if err := b.formGroup(ctx); err != nil {
			return b.fail("group", err)
		}
	}
	if b.spec.Follow {
		// A member is fielded with its unit's application.
		b.report.Applied = true
	} else if err := b.apply(ctx); err != nil {
		return b.fail("apply", err)
	}
	if b.report.Refusal != nil {
		return b.report
	}
	// The manager now answers with the registered bit (the state word's
	// 0x8000): read back what the application left.
	if answer, err := b.selectObject(ctx, manager.Gid); err == nil && len(answer) >= 2 {
		state := uint16(answer[len(answer)-2]) | uint16(answer[len(answer)-1])<<8
		b.report.ManagerStateAfter = &state
		if state&arenaManagerRegistered == 0 {
			b.note("the manager's state word %#04x lacks the registered bit after the application", state)
		}
	}
	arm, err := b.waitEvent(ctx, 0, func(e arenaEvent) bool { return e.Kind == "arm" })
	if err != nil {
		return b.fail("match-arm", err)
	}
	if err := b.placeInMatch(ctx, *arm.Rule); err != nil {
		return b.fail("match-place", err)
	}
	if _, err := b.waitEvent(ctx, 0, func(e arenaEvent) bool { return e.Kind == "begin" }); err != nil {
		return b.fail("match-begin", err)
	}
	b.play(ctx, *arm.Rule, skill)
	result, err := b.waitEvent(ctx, answerTimeout, func(e arenaEvent) bool { return e.Kind == "result" })
	if err != nil {
		return b.fail("result", err)
	}
	b.report.Outcome, b.report.Coins, b.report.SkillExp = result.Outcome, result.Coins, result.SkillExp
	if b.spec.Shop != nil {
		b.report.Purchase = b.shop(ctx)
	}
	return b.report
}

//============================================================================
// Frames
//============================================================================

/*
================
arenaBot.loadReferences

The blob's own rows plus the shared reference file it names, fetched
from the GameWorld the way the browser fetches it. Returns the race
key the base attack is resolved for.
================
*/
func (b *arenaBot) loadReferences(blob []byte) (string, error) {
	boot, err := parseBootstrap(blob)
	if err != nil {
		return "", err
	}
	b.world.addRefs(boot.RefObjSnapshot)
	b.world.addItemTypes(boot.RefItemSnapshot)
	if boot.References != nil && boot.References.Path != "" {
		file, err := fetchReferences(b.cfg.gameURL+boot.References.Path, b.cfg.timeout)
		if err != nil {
			return "", err
		}
		b.world.addRefs(file.RefObjSnapshot)
		b.world.addItemTypes(file.RefItemSnapshot)
	}
	if boot.Character != nil && boot.Character.HP == 0 {
		// The gid is not latched yet: gid 0 names the bot itself.
		b.world.applyLife(0, true)
	}
	if entry := boot.LocalPlayerEntry; entry != nil {
		if entry.RunSpeed > 0 {
			b.runSpeed = float64(entry.RunSpeed)
		}
		if start := entry.StartProfile; start != nil {
			b.world.setSelf(0, &botPos{Region: uint16(start.RegionID), X: start.X, Y: start.Y, Z: start.Z})
		}
	}
	race := ""
	if boot.LocalPlayerEntry != nil {
		race = boot.LocalPlayerEntry.RaceKey
	}
	return race, nil
}

/*
================
fetchReferences
================
*/
func fetchReferences(url string, timeout time.Duration) (referenceFile, error) {
	client := &http.Client{Timeout: timeout}
	response, err := client.Get(url)
	if err != nil {
		return referenceFile{}, err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return referenceFile{}, fmt.Errorf("references %s: HTTP %d", url, response.StatusCode)
	}
	var out referenceFile
	if err := json.NewDecoder(response.Body).Decode(&out); err != nil {
		return referenceFile{}, fmt.Errorf("references %s: %w", url, err)
	}
	return out, nil
}

/*
================
arenaBot.pump

Reads every frame until the connection ends, then ends the bot
(closed): keepalives, the model,
the arena log, the answers the script waits on.
================
*/
func (b *arenaBot) pump(ctx context.Context, closed context.CancelFunc) {
	for {
		select {
		case <-ctx.Done():
			return
		case frame, ok := <-b.conn.frames:
			if !ok {
				closed()
				return
			}
			b.applyFrame(frame)
		}
	}
}

/*
================
arenaBot.applyFrame
================
*/
func (b *arenaBot) applyFrame(frame transport.Frame) {
	b.mu.Lock()
	b.report.Frames++
	b.mu.Unlock()
	switch frame.Opcode {
	case transport.OpPing:
		_ = b.conn.writeFrame(transport.Frame{Opcode: transport.OpPong, Payload: frame.Payload})
	case opResetClient:
		_ = b.conn.writeFrame(transport.Frame{Opcode: opResetClientAck})
		b.world.reset()
		b.mu.Lock()
		b.resetGen++
		b.mu.Unlock()
	case opGidLatch:
		if len(frame.Payload) >= 4 {
			gid := uint32(frame.Payload[0]) | uint32(frame.Payload[1])<<8 | uint32(frame.Payload[2])<<16 | uint32(frame.Payload[3])<<24
			b.world.setSelf(gid, nil)
			b.mu.Lock()
			reentry := b.resetGen > 0
			b.mu.Unlock()
			if reentry {
				b.answerReentry()
			}
			select {
			case b.ready <- struct{}{}:
			default:
			}
		}
	case opObjectListStart:
		if len(frame.Payload) > 0 {
			b.world.mu.Lock()
			b.world.listMode = frame.Payload[0]
			b.world.mu.Unlock()
		}
	case opObjectListChunk:
		b.world.mu.Lock()
		mode := b.world.listMode
		b.world.mu.Unlock()
		if mode == objectListRemoveMode {
			for at := 0; at+4 <= len(frame.Payload); at += 4 {
				p := frame.Payload[at:]
				b.world.applyDespawn(uint32(p[0]) | uint32(p[1])<<8 | uint32(p[2])<<16 | uint32(p[3])<<24)
			}
		} else if err := b.world.applySpawn(frame.Payload, false); err != nil {
			b.note("spawn chunk: %v", err)
		}
	case opObjectListFinalize:
		b.world.mu.Lock()
		b.world.listMode = 0
		b.world.mu.Unlock()
	case opSingleObjectSpawn:
		if err := b.world.applySpawn(frame.Payload, true); err != nil {
			b.note("spawn: %v", err)
		}
	case opObjectDespawn:
		if despawn, err := wire.DecodeObjectDespawn(frame.Payload); err == nil {
			b.world.applyDespawn(despawn.Gid)
		}
	case opMovementAck:
		if ack, err := decodeMovementAck(frame.Payload); err == nil {
			b.world.applyMove(ack)
		}
	case opObjectStateRefresh:
		if state, err := wire.DecodeObjectStateRefresh(frame.Payload); err == nil && state.StateType == wire.StateChannelLife {
			b.world.applyLife(state.Gid, state.Value == wire.LifeStateDead)
		}
	case opObjectSelectResult:
		if len(frame.Payload) >= 5 && frame.Payload[0] == 1 {
			p := frame.Payload[1:]
			gid := uint32(p[0]) | uint32(p[1])<<8 | uint32(p[2])<<16 | uint32(p[3])<<24
			b.mu.Lock()
			b.selects[gid] = append([]byte(nil), frame.Payload...)
			b.mu.Unlock()
			b.signal()
		}
	case opItemMoveResponse:
		b.mu.Lock()
		b.itemMove = append([]byte(nil), frame.Payload...)
		b.mu.Unlock()
		b.signal()
	case opArenaNotice:
		b.recordArena(frame.Payload)
	case opInvitationPrompt:
		b.answerPrompt(frame.Payload)
	case opPartyInfo:
		if len(frame.Payload) > 0 && frame.Payload[0]&partyInfoRoster != 0 {
			b.noteJoin()
		}
	case opPartyUpdate:
		if len(frame.Payload) > 0 && frame.Payload[0] == partyUpdateJoin {
			b.noteJoin()
		}
	case opGuildUpdate:
		if len(frame.Payload) > 0 && frame.Payload[0] == guildUpdateJoin {
			b.noteJoin()
		}
	}
}

/*
================
arenaBot.recordArena

One 0x34D2: the log line, the event list, the report's running
fields.
================
*/
func (b *arenaBot) recordArena(payload []byte) {
	event, err := decodeArenaNotice(payload, time.Now())
	if err != nil {
		event = arenaEvent{At: time.Now(), Kind: "malformed", Raw: fmt.Sprintf("%x: %v", payload, err)}
	}
	b.logLine(event)
	name := b.report.Character
	b.mu.Lock()
	b.events = append(b.events, event)
	b.report.ArenaFrames++
	switch event.Kind {
	case "points":
		b.report.Points += *event.Points
	case "scores", "flag-scores":
		b.report.ScoreA, b.report.ScoreB = *event.ScoreA, *event.ScoreB
	case "flag-taken-ours":
		if event.Name == name {
			b.report.FlagsTaken++
		}
	case "flag-placed":
		if event.Name == name {
			b.report.FlagsPlaced++
		}
	}
	b.mu.Unlock()
	b.signal()
}

/*
================
arenaBot.signal
================
*/
func (b *arenaBot) signal() {
	select {
	case b.changed <- struct{}{}:
	default:
	}
}

/*
================
arenaBot.waitEvent

The first arena event since the bot's last wait that the predicate
admits. timeout 0 waits until the context ends.
================
*/
func (b *arenaBot) waitEvent(ctx context.Context, timeout time.Duration, admit func(arenaEvent) bool) (arenaEvent, error) {
	var deadline <-chan time.Time
	if timeout > 0 {
		timer := time.NewTimer(timeout)
		defer timer.Stop()
		deadline = timer.C
	}
	seen := 0
	for {
		b.mu.Lock()
		events := b.events[seen:]
		seen = len(b.events)
		b.mu.Unlock()
		for _, event := range events {
			if admit(event) {
				return event, nil
			}
		}
		select {
		case <-ctx.Done():
			return arenaEvent{}, ctx.Err()
		case <-deadline:
			return arenaEvent{}, fmt.Errorf("no matching arena frame within %s", timeout)
		case <-b.changed:
		}
	}
}

/*
================
arenaBot.hasEvent

Whether an event the predicate admits has arrived since index from.
================
*/
func (b *arenaBot) hasEvent(from int, admit func(arenaEvent) bool) bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	for _, event := range b.events[min(from, len(b.events)):] {
		if admit(event) {
			return true
		}
	}
	return false
}

/*
================
arenaBot.eventCount
================
*/
func (b *arenaBot) eventCount() int {
	b.mu.Lock()
	defer b.mu.Unlock()
	return len(b.events)
}

//============================================================================
// Acts
//============================================================================

/*
================
arenaBot.answerReentry

Ends the loading state a teleport opened (0x3012). The teleport
delayNextReentry named may wait readyDelay, as a slow scene load does;
the frame pump never blocks on it.
================
*/
func (b *arenaBot) answerReentry() {
	b.mu.Lock()
	delay := time.Duration(0)
	if b.resetGen == b.readyDelayGen {
		delay = b.readyDelay
	}
	b.mu.Unlock()
	if delay <= 0 {
		_ = b.send(opGameReady, nil)
		return
	}
	b.note("answering the arena teleport %s late", delay)
	time.AfterFunc(delay, func() { _ = b.send(opGameReady, nil) })
}

/*
================
arenaBot.delayNextReentry

The next teleport (a match's arena entry) answers delay late.
================
*/
func (b *arenaBot) delayNextReentry(delay time.Duration) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.readyDelay = delay
	b.readyDelayGen = b.resetGen + 1
}

/*
================
arenaBot.send
================
*/
func (b *arenaBot) send(opcode uint16, payload []byte) error {
	frame := transport.Frame{Opcode: opcode, Payload: payload}
	if b.sendFrame != nil {
		return b.sendFrame(frame)
	}
	return b.conn.writeFrame(frame)
}

/*
================
arenaBot.selfPos
================
*/
func (b *arenaBot) selfPos() botPos {
	_, pos, _ := b.world.self()
	return pos
}

/*
================
arenaBot.goToOfficer

Reaches an officer by codename: a GM moves there with /movetonpc and
waits for the re-entry; anyone else walks to the nearest one it can
see.
================
*/
func (b *arenaBot) goToOfficer(ctx context.Context, codename string) error {
	if b.spec.GM {
		drain(b.ready)
		if err := b.send(opGmCommand, encodeGmMoveToNpc(codename)); err != nil {
			return err
		}
		if err := waitSignal(ctx, b.ready, arrivalTimeout); err != nil {
			return fmt.Errorf("/movetonpc %s: %w", codename, err)
		}
		if err := b.probePosition(ctx); err != nil {
			return err
		}
	}
	officer := b.world.nearest(b.selfPos(), func(o *botObject) bool { return o.Codename == codename })
	if officer == nil {
		// Name what the bot knew, so a run report tells a missing
		// reference from an officer out of sight.
		return fmt.Errorf("no %s in sight (reference %d of %d known, %d objects seen, at region %d)",
			codename, b.world.refByCodename(codename), b.world.refCount(), b.world.objectCount(), b.selfPos().Region)
	}
	return b.walkTo(ctx, officer.Pos, npcReach)
}

/*
================
arenaBot.probePosition

After a re-entry the bot knows its gid but not its place: an angular
step makes the server acknowledge with the source block, and a click
on that spot stops the walk. A step the server refuses while the scene
loads is answered by nothing, so the probe steps again every
probeRepeat until one is acknowledged.
================
*/
func (b *arenaBot) probePosition(ctx context.Context) error {
	gid, _, _ := b.world.self()
	if gid == 0 {
		return fmt.Errorf("no gid latched")
	}
	b.world.mu.Lock()
	b.world.selfPos = botPos{}
	b.world.mu.Unlock()
	every := probeRepeat
	if b.probeEvery > 0 {
		every = b.probeEvery
	}
	deadline := time.Now().Add(probeTimeout)
	for time.Now().Before(deadline) {
		if err := b.send(opMovementRequest, encodeAngularStep(0)); err != nil {
			return err
		}
		next := time.Now().Add(every)
		for time.Now().Before(next) {
			if pos := b.selfPos(); pos.Region != 0 {
				return b.send(opMovementRequest, encodeMoveTo(pos))
			}
			if err := pause(ctx, 100*time.Millisecond); err != nil {
				return err
			}
		}
	}
	return fmt.Errorf("no movement acknowledgement placed the bot")
}

/*
================
arenaBot.walkTo

Walks the planner's waypoints until within reach of the goal, waiting
each leg's travel time at the bot's run speed.
================
*/
func (b *arenaBot) walkTo(ctx context.Context, goal botPos, reach float64) error {
	from := b.selfPos()
	if from.distance(goal) <= reach {
		return nil
	}
	for _, point := range b.planner.route(from, approach(from, goal, reach*0.5)) {
		leg := b.selfPos().distance(point)
		if err := b.send(opMovementRequest, encodeMoveTo(point)); err != nil {
			return err
		}
		wait := time.Duration(leg/b.runSpeed*float64(time.Second)) + walkSlack
		if math.IsInf(leg, 0) || wait > walkLegCap {
			wait = walkLegCap
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(wait):
		}
	}
	return nil
}

/*
================
approach

The point short of goal by offset on the line from where the bot
stands, so a click never lands inside the NPC's body.
================
*/
func approach(from, goal botPos, offset float64) botPos {
	distance := from.distance(goal)
	if distance <= offset || math.IsInf(distance, 0) {
		return goal
	}
	fx, fz := from.worldXZ()
	gx, gz := goal.worldXZ()
	t := (distance - offset) / distance
	return fromWorldXZ(fx+(gx-fx)*t, goal.Y, fz+(gz-fz)*t)
}

/*
================
arenaBot.selectObject

Selects a gid and waits for the select answer naming it.
================
*/
func (b *arenaBot) selectObject(ctx context.Context, gid uint32) ([]byte, error) {
	b.mu.Lock()
	delete(b.selects, gid)
	b.mu.Unlock()
	if err := b.send(wire.OpObjectSelectRequest, encodeObjectSelect(gid)); err != nil {
		return nil, err
	}
	return b.waitAnswer(ctx, func() []byte {
		b.mu.Lock()
		defer b.mu.Unlock()
		return b.selects[gid]
	})
}

/*
================
arenaBot.waitAnswer
================
*/
func (b *arenaBot) waitAnswer(ctx context.Context, read func() []byte) ([]byte, error) {
	timer := time.NewTimer(answerTimeout)
	defer timer.Stop()
	for {
		if answer := read(); answer != nil {
			return answer, nil
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-timer.C:
			return nil, fmt.Errorf("no answer within %s", answerTimeout)
		case <-b.changed:
		}
	}
}

/*
================
arenaBot.apply

Waits for the bot's mode to open, then applies and reads the answer.
================
*/
func (b *arenaBot) apply(ctx context.Context) error {
	if _, err := b.waitEvent(ctx, 0, func(e arenaEvent) bool {
		return (e.Kind == "open" || e.Kind == "period") && e.Mode != nil && *e.Mode == b.spec.Mode
	}); err != nil {
		return fmt.Errorf("registration never opened: %w", err)
	}
	var entrants []uint32
	for _, name := range b.spec.Entrants {
		if gid := b.world.gidByName(name); gid != 0 {
			entrants = append(entrants, gid)
		} else {
			b.note("guild entrant %s not in sight; applied without them", name)
		}
	}
	if self, _, _ := b.world.self(); b.spec.Mode == arenaModeGuild {
		entrants = append([]uint32{self}, entrants...)
	}
	if err := b.send(wire.OpBattleArenaRequest, encodeArenaApply(b.spec.Mode, b.spec.Rule, entrants)); err != nil {
		return err
	}
	answer, err := b.waitEvent(ctx, answerTimeout, func(e arenaEvent) bool { return e.Kind == "ack" || e.Kind == "refusal" })
	if err != nil {
		return err
	}
	if answer.Kind == "refusal" {
		b.report.Refusal = answer.Refusal
		return nil
	}
	b.report.Applied = true
	return nil
}

/*
================
waitSignal

Waits for one signal on ch, bounded by timeout and the context.
================
*/
func waitSignal(ctx context.Context, ch <-chan struct{}, timeout time.Duration) error {
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	select {
	case <-ch:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	case <-timer.C:
		return fmt.Errorf("nothing within %s", timeout)
	}
}

/*
================
drain
================
*/
func drain(ch chan struct{}) {
	for {
		select {
		case <-ch:
		default:
			return
		}
	}
}

/*
================
openBotLog

One bot's JSON-lines arena log in the run directory.
================
*/
func openBotLog(dir, character string) (*os.File, error) {
	return os.Create(dir + "/arena-" + character + ".jsonl")
}
