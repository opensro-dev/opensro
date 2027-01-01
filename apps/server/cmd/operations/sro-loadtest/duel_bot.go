/*
===========================================================================

duel_bot.go - one duel bot: queue, fight its rounds, read the verdict

Port-only test tooling for the SRO_PVP_QUEUE end-to-end run (duel.go).
A duel bot is an arena bot (arena_bot.go) with its own frame pump: the
sign-in, the world model, walking, attacking and the party form-up are
the arena bot's, and the 0x3FE1 events are read here. The bot's role
says what it does while a round is fought:

	fight   attacks the nearest opponent standing
	idle    stands still (the side that loses the rounds)
	warmup  leaves in preparation, checks the return, then walks out in combat
	leash   walks out of the duel's radius and stays out (a forfeit)
	logout  closes its connection (a forfeit)

===========================================================================
*/

package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"math"
	"sync"
	"time"

	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/transport"
)

// The duel bot's bounds. The waits return as soon as their frame
// arrives; the bounds only end a run the server stopped answering.
const (
	// duelQueueTimeout bounds the wait from the join to the match.
	duelQueueTimeout = 5 * time.Minute
	// duelMatchTimeout bounds the match: nine rounds of 120 s at most,
	// including the reset and countdown for each round.
	duelMatchTimeout = 24 * time.Minute
	// duelHomeTimeout bounds the trip home after the verdict.
	duelHomeTimeout = 30 * time.Second
	// duelAttackRepeat paces the attacks; the server paces the swings.
	duelAttackRepeat = 2 * time.Second
	duelPollPause    = 200 * time.Millisecond
	// duelLeashMargin is how far past the radius the leash role stops
	// (game units, ten to the metre; the radius is in the same units).
	duelLeashMargin = 30.0
	// duelArriveReach is how near a walk's goal counts as there.
	duelArriveReach = 2.0
	// duelChaseLeg caps one walk toward a foe (units, 15 m). The world
	// holds a moving peer at its destination, which for the idle bot's
	// position probe is a click far east, so the chase walks short legs
	// and reads the foe again after each.
	duelChaseLeg = 150.0
)

// The roles a scenario row names.
const (
	duelRoleFight  = "fight"
	duelRoleIdle   = "idle"
	duelRoleLeash  = "leash"
	duelRoleWarmup = "warmup"
	duelRoleLogout = "logout"
)

// errDuelLeft ends the play of a bot that closed its own connection.
var errDuelLeft = errors.New("the bot left the match")

/*
================
duelBotSpec

One bot's part in the scenario. Lead and Follow form a 2v2 party the
arena bot's way (arena_group.go): the leader queues, the member waits.
================
*/
type duelBotSpec struct {
	Account     string          `json:"account"`
	Password    string          `json:"password"`
	Character   string          `json:"character"`
	Mode        uint8           `json:"mode"`
	Role        string          `json:"role"`
	Lead        *arenaGroupSpec `json:"lead,omitempty"`
	Follow      bool            `json:"follow,omitempty"`
	AttackSkill uint32          `json:"attackSkill,omitempty"`
	// ArriveDelayMs holds the bot's scene-ready answer after the arena
	// teleport this long: a slow scene load (BR-261214-2055-7405 came
	// 32 s after its foe).
	ArriveDelayMs int `json:"arriveDelayMs,omitempty"`
}

/*
================
duelBotReport

One bot's summary row. Timeline holds one line per phase change.
================
*/
type duelBotReport struct {
	Account     string `json:"account"`
	Character   string `json:"character"`
	Role        string `json:"role"`
	Mode        uint8  `json:"mode"`
	FailedStage string `json:"failedStage,omitempty"`
	Error       string `json:"error,omitempty"`
	Queued      bool   `json:"queued"`
	Refusal     *uint8 `json:"refusal,omitempty"`
	// MatchSeconds is the wait from joining to the first running clock.
	MatchSeconds float64  `json:"matchSeconds,omitempty"`
	Opponents    []string `json:"opponents,omitempty"`
	// FirstPhase and FirstPhaseLeftMs are from the first running clock, after loading.
	FirstPhase       uint8    `json:"firstPhase,omitempty"`
	FirstPhaseLeftMs uint32   `json:"firstPhaseLeftMs,omitempty"`
	Timeline         []string `json:"timeline,omitempty"`
	Ours             uint8    `json:"ours"`
	Theirs           uint8    `json:"theirs"`
	WarmupReturn     bool     `json:"warmupReturn,omitempty"`
	LeashWarned      bool     `json:"leashWarned"`
	Attacks          int      `json:"attacks"`
	// SawFoe is whether an opponent stood in the bot's scene during a
	// fought round.
	SawFoe  bool   `json:"sawFoe"`
	Outcome *uint8 `json:"outcome,omitempty"`
	Delta   int16  `json:"delta"`
	Rating  uint16 `json:"rating"`
	// HomeUnits is how far (game units, ten to the metre) from its
	// queue spot the bot stood after the trip home; nil when it never
	// came back.
	HomeUnits  *float64      `json:"homeUnits,omitempty"`
	Board      *duelBoardRow `json:"board,omitempty"`
	BoardTotal uint32        `json:"boardTotal,omitempty"`
	Events     int           `json:"events"`
	Notes      []string      `json:"notes,omitempty"`
}

/*
================
duelBot
================
*/
type duelBot struct {
	spec  duelBotSpec
	arena *arenaBot

	mu      sync.Mutex
	events  []duelEvent
	changed chan struct{}
	report  duelBotReport

	// queuedAt is where the bot stood when it queued; placedRound and
	// placedResets are the round and teleport its position was last
	// read for; fled is whether the leash role walked out.
	queuedAt     botPos
	placedRound  uint8
	placedResets int
	fled         bool
	warmupWalk   bool
	warmupResets int
	// resultResets is the teleport count when the result arrived: the
	// trip home is the next one.
	resultResets int
}

/*
================
newDuelBot
================
*/
func newDuelBot(spec duelBotSpec, cfg runConfig, kit arenaKit, log io.Writer) *duelBot {
	arena := newArenaBot(arenaBotSpec{
		Account: spec.Account, Password: spec.Password, Character: spec.Character,
		Lead: spec.Lead, Follow: spec.Follow, AttackSkill: spec.AttackSkill,
	}, cfg, kit, log)
	return &duelBot{
		spec: spec, arena: arena, changed: make(chan struct{}, 1),
		report: duelBotReport{Account: spec.Account, Character: spec.Character, Role: spec.Role, Mode: spec.Mode},
	}
}

//============================================================================
// The run
//============================================================================

/*
================
duelBot.run

The whole cycle. The report always names the bot; a failure names its
stage.
================
*/
func (b *duelBot) run(parent context.Context, index int) duelBotReport {
	ctx, cancel := context.WithCancel(parent)
	defer cancel()
	skill, err := b.enter(ctx, cancel, index)
	if b.arena.conn != nil {
		defer b.arena.conn.close()
	}
	if err != nil {
		return b.fail("enter", err)
	}
	if err := b.queue(ctx); err != nil {
		return b.fail("queue", err)
	}
	if b.report.Refusal != nil {
		return b.finish()
	}
	if err := b.waitMatch(ctx); err != nil {
		return b.fail("match", err)
	}
	err = b.play(ctx, skill)
	if errors.Is(err, errDuelLeft) {
		return b.finish()
	}
	if err != nil {
		return b.fail("play", err)
	}
	if err := b.goHome(ctx); err != nil {
		return b.fail("home", err)
	}
	if err := b.readBoard(ctx); err != nil {
		return b.fail("board", err)
	}
	return b.finish()
}

/*
================
duelBot.enter

Signs in as the arena bot does, starts the pump, stands up a fallen
character and reads where it stands. Returns the attack skill.
================
*/
func (b *duelBot) enter(ctx context.Context, cancel context.CancelFunc, index int) (uint32, error) {
	var early []transport.Frame
	account := botAccount{ID: b.spec.Account, Password: b.spec.Password, Character: b.spec.Character}
	entered, row := enterBot(ctx, b.arena.cfg, account, index, func(frame transport.Frame) { early = append(early, frame) })
	if entered == nil {
		return 0, fmt.Errorf("%s: %s", row.FailedStage, row.Error)
	}
	b.arena.conn = entered.conn
	b.report.Character = row.Character
	race, err := b.arena.loadReferences(entered.blob)
	if err != nil {
		return 0, fmt.Errorf("references: %w", err)
	}
	for _, frame := range early {
		b.applyFrame(frame)
	}
	go b.pump(ctx, cancel)
	skill := b.spec.AttackSkill
	if skill == 0 && b.arena.skills != nil {
		skill = b.arena.skills(race)
	}
	if err := b.awaitGid(ctx); err != nil {
		return skill, err
	}
	if err := b.arena.reviveOnEntry(ctx); err != nil {
		return skill, err
	}
	if b.arena.selfPos().Region != 0 {
		return skill, nil
	}
	return skill, b.arena.probePosition(ctx)
}

/*
================
duelBot.awaitGid

The gid latch (0x32A6) follows the entry frames; nothing about the
bot's own body can be read before it.
================
*/
func (b *duelBot) awaitGid(ctx context.Context) error {
	deadline := time.Now().Add(arrivalTimeout)
	for {
		if gid, _, _ := b.arena.world.self(); gid != 0 {
			return nil
		}
		if time.Now().After(deadline) {
			return fmt.Errorf("no gid latched within %s", arrivalTimeout)
		}
		if err := pause(ctx, duelPollPause); err != nil {
			return err
		}
	}
}

/*
================
duelBot.queue

The leader forms its party first. A member queues with its leader and
sends nothing; anyone else joins and waits for the queue's answer.
================
*/
func (b *duelBot) queue(ctx context.Context) error {
	b.queuedAt = b.arena.selfPos()
	if b.spec.ArriveDelayMs > 0 {
		b.arena.delayNextReentry(time.Duration(b.spec.ArriveDelayMs) * time.Millisecond)
	}
	if b.spec.Lead != nil {
		if err := b.arena.formGroup(ctx); err != nil {
			return err
		}
	}
	if b.spec.Follow {
		b.report.Queued = true
		return nil
	}
	from := b.eventCount()
	if err := b.arena.send(wire.OpPvpDuelRequest, encodeDuelJoin(b.spec.Mode)); err != nil {
		return err
	}
	answer, err := b.waitDuel(ctx, from, answerTimeout, func(e duelEvent) bool {
		return e.Kind == duelKindRefusal || e.Kind == duelKindStatus && e.QueuedMode == b.spec.Mode
	})
	if err != nil {
		return err
	}
	if answer.Kind == duelKindRefusal {
		b.report.Refusal = &answer.Code
		return nil
	}
	b.report.Queued = true
	return nil
}

/*
================
duelOpening
================
*/
func duelOpening(e duelEvent) bool {
	switch e.Kind {
	case duelKindRefusal:
		return e.Code != wire.PvpDuelRefuseOpponent
	case duelKindState:
		return e.Phase != wire.PvpDuelPhaseCountdown || e.PhaseLeftMs > 0
	case duelKindResult:
		return true
	}
	return false
}

/*
================
duelBot.waitMatch

Skip only the held loading clock. A fight or result without a running
countdown must fail the smoke check, even if a later round starts.
================
*/
func (b *duelBot) waitMatch(ctx context.Context) error {
	queued := time.Now()
	first, err := b.waitDuel(ctx, 0, duelQueueTimeout, duelOpening)
	if err != nil {
		return err
	}
	if first.Kind == duelKindResult {
		return fmt.Errorf("verdict before countdown")
	}
	if first.Kind == duelKindRefusal {
		return fmt.Errorf("dropped from the queue (refusal %d)", first.Code)
	}
	b.report.MatchSeconds = time.Since(queued).Seconds()
	b.report.FirstPhase, b.report.FirstPhaseLeftMs = first.Phase, first.PhaseLeftMs
	b.report.Opponents = theirNames(first)
	return nil
}

/*
================
duelBot.play

Acts on the latest duel frame until the result arrives.
================
*/
func (b *duelBot) play(ctx context.Context, skill uint32) error {
	deadline := time.Now().Add(duelMatchTimeout)
	for time.Now().Before(deadline) {
		if b.resulted() {
			return nil
		}
		if err := b.step(ctx, skill); err != nil {
			return err
		}
	}
	return fmt.Errorf("no result within %s", duelMatchTimeout)
}

/*
================
duelBot.step

One act: outside a fought round, or fallen, the bot waits; inside one,
it reads where it stands once per round or teleport, then plays its
role.
================
*/
func (b *duelBot) step(ctx context.Context, skill uint32) error {
	state, ok := b.lastState()
	_, _, dead := b.arena.world.self()
	if !ok || dead {
		return pause(ctx, duelPollPause)
	}
	if b.spec.Role == duelRoleWarmup && state.Phase == wire.PvpDuelPhaseCountdown && state.PhaseLeftMs > 0 && !b.warmupWalk {
		b.warmupWalk = true
		if err := b.place(ctx, state.Round); err != nil {
			return err
		}
		b.warmupResets = b.worldResets()
		return b.runAway(ctx, state)
	}
	if state.Phase != wire.PvpDuelPhaseFight {
		return pause(ctx, duelPollPause)
	}
	if err := b.place(ctx, state.Round); err != nil {
		return err
	}
	b.noteFoe(state)
	switch b.spec.Role {
	case duelRoleFight:
		return b.strike(ctx, skill, state)
	case duelRoleWarmup:
		if !b.report.WarmupReturn {
			b.report.WarmupReturn = b.warmupWalk && b.worldResets() > b.warmupResets
			b.fled = false
		}
		if !b.report.WarmupReturn {
			return fmt.Errorf("no warmup return")
		}
		return b.runAway(ctx, state)
	case duelRoleLeash:
		return b.runAway(ctx, state)
	case duelRoleLogout:
		b.arena.note("leaving the match in round %d", state.Round)
		b.arena.conn.close()
		return errDuelLeft
	}
	return pause(ctx, duelPollPause)
}

/*
================
duelBot.place

The bot's own position is known only from a movement answer: after a
teleport or at a new round a walking role probes again. The idle and
logout roles never walk, and never probe: the probe's first step is a
click far ahead, and when its stop click lands before the bot has
moved, the zero-length stop is never sent to the peers, who then see
the bot at the far click for the rest of the round.
================
*/
func (b *duelBot) place(ctx context.Context, round uint8) error {
	if b.spec.Role == duelRoleIdle || b.spec.Role == duelRoleLogout {
		return nil
	}
	resets := b.worldResets()
	if round == b.placedRound && resets == b.placedResets {
		return nil
	}
	b.placedRound, b.placedResets = round, resets
	if err := b.arena.probePosition(ctx); err != nil {
		return err
	}
	b.arena.note("round %d: standing at %+v", round, b.arena.selfPos())
	return nil
}

/*
================
duelBot.noteFoe

Records an opponent standing in the bot's scene during a fought round.
================
*/
func (b *duelBot) noteFoe(state duelEvent) {
	foes := map[string]bool{}
	for _, name := range theirNames(state) {
		foes[name] = true
	}
	seen := b.arena.world.nearest(b.arena.selfPos(), func(o *botObject) bool {
		return o.Kind == refKindPlayer && foes[o.Name]
	})
	if seen == nil {
		return
	}
	b.mu.Lock()
	first := !b.report.SawFoe
	b.report.SawFoe = true
	b.mu.Unlock()
	if first {
		b.arena.note("first saw %s in round %d with %d ms of the phase left", seen.Name, state.Round, state.PhaseLeftMs)
	}
}

/*
================
duelBot.strike

Attacks the nearest opponent standing, walking near it first.
================
*/
func (b *duelBot) strike(ctx context.Context, skill uint32, state duelEvent) error {
	foes := map[string]bool{}
	for _, name := range theirNames(state) {
		foes[name] = true
	}
	target := b.arena.world.nearest(b.arena.selfPos(), func(o *botObject) bool {
		return o.Kind == refKindPlayer && !o.Dead && foes[o.Name]
	})
	if target == nil || skill == 0 {
		return pause(ctx, duelPollPause)
	}
	if self := b.arena.selfPos(); self.distance(target.Pos) > attackWalkReach {
		if err := b.arena.walkTo(ctx, duelChaseGoal(self, target.Pos, state), attackWalkReach); err != nil {
			return err
		}
		return pause(ctx, duelPollPause)
	}
	if err := b.arena.send(wire.OpTargetInteract, encodeAttack(skill, target.Gid)); err != nil {
		return err
	}
	b.mu.Lock()
	b.report.Attacks++
	b.mu.Unlock()
	return pause(ctx, duelAttackRepeat)
}

/*
================
duelChaseGoal

Where one chase leg toward a foe ends: at most duelChaseLeg from the bot,
and never past the radius less duelLeashMargin, since a foe seen out
there is either a stale destination or leashing themselves.
================
*/
func duelChaseGoal(self, foe botPos, state duelEvent) botPos {
	goal := approach(self, foe, math.Max(0, self.distance(foe)-duelChaseLeg))
	if state.Center == nil {
		return goal
	}
	limit := float64(state.Radius) - duelLeashMargin
	cx, cz := state.Center.worldXZ()
	gx, gz := goal.worldXZ()
	dx, dz := gx-cx, gz-cz
	length := math.Hypot(dx, dz)
	if length <= limit {
		return goal
	}
	return fromWorldXZ(cx+dx/length*limit, goal.Y, cz+dz/length*limit)
}

/*
================
duelBot.runAway

Walks once to a point past the radius, away from the centre, and stays.
================
*/
func (b *duelBot) runAway(ctx context.Context, state duelEvent) error {
	if b.fled || state.Center == nil {
		return pause(ctx, duelPollPause)
	}
	b.fled = true
	self := b.arena.selfPos()
	cx, cz := state.Center.worldXZ()
	sx, sz := self.worldXZ()
	dx, dz := sx-cx, sz-cz
	length := math.Hypot(dx, dz)
	if length < 1 {
		dx, dz, length = 1, 0, 1
	}
	reach := float64(state.Radius) + duelLeashMargin
	goal := fromWorldXZ(cx+dx/length*reach, self.Y, cz+dz/length*reach)
	b.arena.note("walking %.0f units from the centre (radius %d)", reach, state.Radius)
	return b.arena.walkTo(ctx, goal, duelArriveReach)
}

/*
================
duelBot.goHome

After the verdict the server carries every fighter back to where it
queued: the bot waits for the first teleport after the result (it may
already have come while the bot finished a walk) and measures how near
it landed.
================
*/
func (b *duelBot) goHome(ctx context.Context) error {
	b.mu.Lock()
	resets := b.resultResets
	b.mu.Unlock()
	deadline := time.Now().Add(duelHomeTimeout)
	for b.worldResets() == resets {
		if time.Now().After(deadline) {
			return fmt.Errorf("no trip home within %s", duelHomeTimeout)
		}
		if err := pause(ctx, duelPollPause); err != nil {
			return err
		}
	}
	if err := b.arena.probePosition(ctx); err != nil {
		return err
	}
	units := b.arena.selfPos().distance(b.queuedAt)
	b.report.HomeUnits = &units
	return nil
}

/*
================
duelBot.readBoard

The PvP Kings board's first page for the bot's mode, and its own row.
================
*/
func (b *duelBot) readBoard(ctx context.Context) error {
	from := b.eventCount()
	if err := b.arena.send(wire.OpPvpDuelRequest, encodeDuelBoard(b.spec.Mode, 0)); err != nil {
		return err
	}
	board, err := b.waitDuel(ctx, from, answerTimeout, func(e duelEvent) bool { return e.Kind == duelKindBoard })
	if err != nil {
		return err
	}
	b.report.Board, b.report.BoardTotal = board.Own, board.Total
	return nil
}

/*
================
duelBot.fail
================
*/
func (b *duelBot) fail(stage string, err error) duelBotReport {
	b.arena.logLine(arenaLogLine{At: time.Now(), Kind: "failed", Text: stage + ": " + err.Error()})
	b.report.FailedStage, b.report.Error = stage, err.Error()
	return b.finish()
}

/*
================
duelBot.finish

The report with the arena bot's notes and the event count.
================
*/
func (b *duelBot) finish() duelBotReport {
	b.arena.mu.Lock()
	notes := append([]string(nil), b.arena.report.Notes...)
	b.arena.mu.Unlock()
	b.mu.Lock()
	defer b.mu.Unlock()
	b.report.Notes, b.report.Events = notes, len(b.events)
	return b.report
}

//============================================================================
// Frames
//============================================================================

/*
================
duelBot.pump

The arena bot's pump with the duel frames taken here first.
================
*/
func (b *duelBot) pump(ctx context.Context, closed context.CancelFunc) {
	for {
		select {
		case <-ctx.Done():
			return
		case frame, ok := <-b.arena.conn.frames:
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
duelBot.applyFrame
================
*/
func (b *duelBot) applyFrame(frame transport.Frame) {
	if frame.Opcode != wire.OpPvpDuelEvent {
		b.arena.applyFrame(frame)
		return
	}
	event, err := decodeDuelEvent(frame.Payload, time.Now())
	if err != nil {
		b.arena.note("duel frame: %v", err)
		return
	}
	b.arena.logLine(event)
	resets := b.worldResets()
	b.mu.Lock()
	if event.Kind == duelKindResult {
		b.resultResets = resets
	}
	b.events = append(b.events, event)
	b.noteEvent(event)
	b.mu.Unlock()
	select {
	case b.changed <- struct{}{}:
	default:
	}
}

/*
================
duelBot.noteEvent

The report's running fields; called with mu held.
================
*/
func (b *duelBot) noteEvent(event duelEvent) {
	switch event.Kind {
	case duelKindLeash:
		b.report.LeashWarned = b.report.LeashWarned || event.Outside
	case duelKindResult:
		b.report.Outcome, b.report.Delta, b.report.Rating = event.Outcome, event.Delta, event.Rating
	case duelKindState:
		b.report.Ours, b.report.Theirs = event.Ours, event.Theirs
		b.report.Timeline = append(b.report.Timeline, fmt.Sprintf("%s round %d phase %d %d-%d %.1fs left",
			event.At.Format("15:04:05"), event.Round, event.Phase, event.Ours, event.Theirs, float64(event.PhaseLeftMs)/1000))
	}
}

/*
================
duelBot.waitDuel

The first duel event at or after index from that the predicate admits.
================
*/
func (b *duelBot) waitDuel(ctx context.Context, from int, timeout time.Duration, admit func(duelEvent) bool) (duelEvent, error) {
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	for {
		b.mu.Lock()
		events := b.events[min(from, len(b.events)):]
		from = len(b.events)
		b.mu.Unlock()
		for _, event := range events {
			if admit(event) {
				return event, nil
			}
		}
		select {
		case <-ctx.Done():
			return duelEvent{}, ctx.Err()
		case <-timer.C:
			return duelEvent{}, fmt.Errorf("no matching duel frame within %s", timeout)
		case <-b.changed:
		}
	}
}

/*
================
duelBot.lastState
================
*/
func (b *duelBot) lastState() (duelEvent, bool) {
	b.mu.Lock()
	defer b.mu.Unlock()
	for index := len(b.events) - 1; index >= 0; index-- {
		if b.events[index].Kind == duelKindState {
			return b.events[index], true
		}
	}
	return duelEvent{}, false
}

/*
================
duelBot.resulted
================
*/
func (b *duelBot) resulted() bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.report.Outcome != nil
}

/*
================
duelBot.eventCount
================
*/
func (b *duelBot) eventCount() int {
	b.mu.Lock()
	defer b.mu.Unlock()
	return len(b.events)
}

/*
================
duelBot.worldResets

How many teleports rebuilt the bot's scene.
================
*/
func (b *duelBot) worldResets() int {
	b.arena.world.mu.Lock()
	defer b.arena.world.mu.Unlock()
	return b.arena.world.resets
}

/*
================
theirNames

The opposing fighters a duel frame names.
================
*/
func theirNames(state duelEvent) []string {
	var names []string
	for _, fighter := range state.Fighters {
		if fighter.Side == wire.PvpDuelSideTheirs {
			names = append(names, fighter.Name)
		}
	}
	return names
}
