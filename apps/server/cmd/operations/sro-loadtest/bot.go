/*
===========================================================================

bot.go - one load bot: sign in, enter the world, stay and play

Every stage is the production path and every failure keeps its stage
name, so the report can name why a bot never entered instead of
shrinking the denominator. A bot that enters holds its session for the
step, answers keepalives, acknowledges its stream position, and counts
what the server sends it. The entry itself (enterBot) is shared with
the arena bots (arena_bot.go), which play after it instead of holding.

===========================================================================
*/

package main

import (
	"context"
	"fmt"
	"time"

	"opensro.online/server/internal/transport"
)

// opGameReady ends the client-side loading state server-side; action
// handlers refuse requests until it arrives. It is the enterworld
// package's OpcodeGameReady, mirrored here so the load tool stays a
// transport-level client.
const opGameReady uint16 = 0x3012

// botAccount is one seeded load account and the character it enters with
// (empty: the account's first character).
type botAccount struct {
	ID        string `json:"id"`
	Password  string `json:"password"`
	Character string `json:"character"`
}

// botResult is one bot's row in the step report. FailedStage is empty
// only for a bot that entered and held.
type botResult struct {
	Account     string    `json:"account"`
	Character   string    `json:"character"`
	FailedStage string    `json:"failedStage,omitempty"`
	Error       string    `json:"error,omitempty"`
	EnterMillis int64     `json:"enterMillis,omitempty"`
	FramesIn    uint64    `json:"framesIn"`
	BytesIn     uint64    `json:"bytesIn"`
	HeldSeconds float64   `json:"heldSeconds,omitempty"`
	EnteredAt   time.Time `json:"enteredAt,omitempty"`
}

/*
================
enteredBot

A bot inside the world: its connection (read and ack loops running),
the Agent client it signed in with, and the enter-world answer's
structured blob (the bootstrap DTO), which the arena bot reads for its
references and its own entry.
================
*/
type enteredBot struct {
	conn  *gameConn
	agent *agentClient
	blob  []byte
}

/*
================
enterBot

Sign in, take both tickets, connect and enter the world, then announce
game-ready. early (nil for the load bots) sees every bootstrap frame
that precedes the enter-world answer. On success the caller owns the
connection (close it); on failure the row names the stage and the
connection is already closed.
================
*/
func enterBot(ctx context.Context, cfg runConfig, acct botAccount, index int, early func(transport.Frame)) (*enteredBot, botResult) {
	row := botResult{Account: acct.ID, Character: acct.Character}
	fail := func(stage string, err error) (*enteredBot, botResult) {
		row.FailedStage = stage
		row.Error = err.Error()
		return nil, row
	}
	started := time.Now()

	agent, err := newAgentClient(cfg.agentURL, cfg.serverID, cfg.division, cfg.timeout, botSourceIP(index))
	if err != nil {
		return fail("agent-client", err)
	}
	if err := loginPatiently(ctx, agent, acct.ID, acct.Password, cfg.loginRetries, loginBusyWait); err != nil {
		return fail("login", err)
	}
	if row.Character == "" {
		names, err := agent.characterNames()
		if err != nil {
			return fail("character-list", err)
		}
		if len(names) == 0 {
			return fail("character-list", fmt.Errorf("account %s has no characters on division %s", acct.ID, cfg.division))
		}
		row.Character = names[0]
	}
	ticket, err := agent.transportToken()
	if err != nil {
		return fail("transport-token", err)
	}
	conn, _, err := dialGame(ctx, cfg.gameURL, ticket, cfg.timeout)
	if err != nil {
		return fail("connect", err)
	}
	bound := false
	defer func() {
		if !bound {
			conn.close()
		}
	}()

	bind, err := agent.enterWorldToken(row.Character)
	if err != nil {
		return fail("enterworld-token", err)
	}
	if err := conn.writeFrame(transport.Frame{
		Opcode: transport.OpEnterWorld,
		Payload: transport.EncodeEnterWorld(transport.EnterWorld{
			Division:  cfg.division,
			CharName:  row.Character,
			AuthToken: []byte(bind),
		}),
	}); err != nil {
		return fail("enterworld-send", err)
	}

	go conn.readLoop()
	go conn.ackLoop(ctx)

	// The enter-world answer arrives in order among the bootstrap
	// frames; everything before it is world state the bot counts.
	var blob []byte
	for blob == nil {
		select {
		case <-ctx.Done():
			return fail("enterworld", ctx.Err())
		case frame, ok := <-conn.frames:
			if !ok {
				if conn.overflow.Load() {
					return fail("enterworld", fmt.Errorf("connection closed before the enter-world answer: the bot's frame buffer overflowed"))
				}
				return fail("enterworld", fmt.Errorf("connection closed before the enter-world answer"))
			}
			row.FramesIn++
			if frame.Opcode == transport.OpPing {
				_ = conn.writeFrame(transport.Frame{Opcode: transport.OpPong, Payload: frame.Payload})
				continue
			}
			if frame.Opcode != transport.OpEnterWorldResult {
				if early != nil {
					early(frame)
				}
				continue
			}
			result, err := transport.DecodeEnterWorldResult(frame.Payload)
			if err != nil {
				return fail("enterworld", err)
			}
			if !result.OK {
				return fail("enterworld", fmt.Errorf("refused with native error code %d", result.NativeErrorCode))
			}
			blob = result.Blob
			if blob == nil {
				blob = []byte{}
			}
		}
	}
	if err := conn.writeFrame(transport.Frame{Opcode: opGameReady}); err != nil {
		return fail("game-ready", err)
	}
	row.EnteredAt = time.Now()
	row.EnterMillis = time.Since(started).Milliseconds()
	bound = true
	return &enteredBot{conn: conn, agent: agent, blob: blob}, row
}

/*
================
runBot

Sign in, take both tickets, connect, enter the world, then hold until
the step context ends. The returned row always names the bot; a failure
names its stage.
================
*/
func runBot(ctx context.Context, cfg runConfig, acct botAccount, index int) botResult {
	bot, row := enterBot(ctx, cfg, acct, index, nil)
	if bot == nil {
		return row
	}
	conn := bot.conn
	defer conn.close()
	fail := func(stage string, err error) botResult {
		row.FailedStage = stage
		row.Error = err.Error()
		return row
	}

	// Hold: drain and count until the step ends or the socket dies.
	holdStarted := time.Now()
	for {
		select {
		case <-ctx.Done():
			row.HeldSeconds = time.Since(holdStarted).Seconds()
			row.BytesIn = conn.bytesIn.Load()
			return row
		case frame, ok := <-conn.frames:
			if !ok {
				row.HeldSeconds = time.Since(holdStarted).Seconds()
				row.BytesIn = conn.bytesIn.Load()
				if conn.overflow.Load() {
					return fail("hold", fmt.Errorf("connection closed after %.1fs in world: the bot's frame buffer overflowed (the server kept the session detached; this drop is the bot's)", row.HeldSeconds))
				}
				return fail("hold", fmt.Errorf("connection closed after %.1fs in world", row.HeldSeconds))
			}
			row.FramesIn++
			if frame.Opcode == transport.OpPing {
				_ = conn.writeFrame(transport.Frame{Opcode: transport.OpPong, Payload: frame.Payload})
			}
		}
	}
}
