package enterworld_test

import (
	"context"
	"path/filepath"
	"testing"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/testsupport/entryauth"
	"opensro.online/server/internal/transport"
)

// TestBubbleGuideAckHubDispatch drives 0x7FDE through the REAL
// registration path (enterworld.Register on a real Hub) and a real
// session handshake: HELLO -> WELCOME, EnterWorld bind, then a
// 4-byte 0x7FDE (the event-guide width — must be refused without
// effect) followed by the golden 88 77 66 55 44 33 22 11, which must
// land mask 0x1122334455667788 on the store record — visible to the
// next bootstrap — push NO reply frame, and leave the event-popup
// mask inside the same mission record untouched (#5735 slice 2).
// This test FAILS if enterworld.Register stops wiring the 0x7FDE
// handler.
func TestBubbleGuideAckHubDispatch(t *testing.T) {
	t.Parallel()
	character := &enterworld.Character{ID: 3, Name: "asd2", ModelCodename: "CHAR_CH_MAN_ADVENTURER"}
	source := enterworld.StaticCharacterSource{enterworld.DefaultDivisionID: {character}}
	// The persist hook doubles as the test's synchronization point: it
	// runs on the session goroutine right AFTER the mask write, so the
	// mask it resolves there is the applied one, and a channel receive
	// in the test happens-after that write — the record reads below
	// are race-free.
	persisted := make(chan uint64, 8)
	admitted := make(chan uint64, 1)
	deps := &enterworld.Deps{
		Roster:            &enterworld.Roster{},
		Characters:        source,
		Items:             enterworld.NewTextdataItems(filepath.Join(t.TempDir(), "missing-textdata")),
		ResolveDivisionID: enterworld.DevResolveDivisionIDFromCatalog(source),
		AdmitCharacterSession: func(division, name string, session uint64) error {
			if division != enterworld.DefaultDivisionID || name != character.Name || session == 0 {
				panic("invalid admitted identity")
			}
			admitted <- session
			return nil
		},
		MutateCharacter: func(c *enterworld.Character, _ string, fn func()) {
			fn()
			select {
			case persisted <- enterworld.ResolveBubbleGuideStateMask(c):
			default:
			}
		},
	}

	srv, err := transport.NewServer(transport.Config{
		CertDir:     t.TempDir(),
		GracePeriod: 100 * time.Millisecond,
	})
	if err != nil {
		t.Fatalf("transport server: %v", err)
	}
	srv.Hub.SetHelloAuth(func([]byte) (transport.AdmissionIdentity, error) {
		return transport.AdmissionIdentity{AccountID: "test-account", ShardID: "global-official"}, nil
	})
	authenticatedSession := entryauth.NewAuthenticatedSessionFixture(t, srv.Hub)
	defer func() {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		srv.Shutdown(ctx)
	}()
	enterworld.Register(srv.Hub, deps)

	conn := newFakeConn()
	go srv.Hub.AcceptConn(conn)

	conn.inbound <- transport.Frame{Opcode: transport.OpHello, Payload: transport.EncodeHello(transport.Hello{AdmissionToken: []byte("test-admission")})}
	waitFor(t, "WELCOME", func() bool {
		for _, f := range conn.frames() {
			if f.Opcode == transport.OpWelcome {
				return true
			}
		}
		return false
	})

	conn.inbound <- transport.Frame{Opcode: transport.OpEnterWorld, Payload: transport.EncodeEnterWorld(
		authenticatedSession.Entry("0", "asd2"),
	)}
	waitFor(t, "EnterWorld result", func() bool {
		for _, f := range conn.frames() {
			if f.Opcode != transport.OpEnterWorldResult {
				continue
			}
			res, decodeErr := transport.DecodeEnterWorldResult(f.Payload)
			if decodeErr != nil {
				t.Fatalf("EnterWorld result does not decode: %v", decodeErr)
			}
			if !res.OK {
				t.Fatalf("EnterWorld refused (code 0x%X, blob %s)", res.NativeErrorCode, res.Blob)
			}
			return true
		}
		return false
	})

	// Let the bootstrap native frames drain, then freeze the write
	// count: nothing after this point may be a native push (the pin:
	// no reply). RegisterEnterWorld sends the result then the natives
	// on the same session goroutine, ending (with these deps) at
	// ObjectListFinalize (0x330A) - wait for that tail, then require
	// the count to hold still.
	waitFor(t, "bootstrap native burst", func() bool {
		sawResult, sawFinalize := false, false
		for _, f := range conn.frames() {
			switch f.Opcode {
			case transport.OpEnterWorldResult:
				sawResult = true
			case enterworld.OpcodeObjectListFinalize:
				sawFinalize = true
			}
		}
		return sawResult && sawFinalize
	})
	waitFrameQuiescence(t, "bootstrap burst quiescence", conn)
	baseline := len(conn.frames())
	// Drain any first-bootstrap seed persist signal now, while no
	// 0x7FDE frame is in flight: the next signal can only be the
	// golden ack's (the malformed frame refuses without persisting).
	for len(persisted) > 0 {
		<-persisted
	}

	// Malformed first: the 4-byte event-guide width must refuse on
	// this lane; exactly 8 bytes is the pin.
	conn.inbound <- transport.Frame{Opcode: enterworld.OpcodeBubbleGuideAck, Payload: []byte{0x78, 0x56, 0x34, 0x12}}
	// Golden: 88 77 66 55 44 33 22 11 -> 0x1122334455667788.
	conn.inbound <- transport.Frame{Opcode: enterworld.OpcodeBubbleGuideAck, Payload: []byte{0x88, 0x77, 0x66, 0x55, 0x44, 0x33, 0x22, 0x11}}

	select {
	case mask := <-persisted:
		if mask != 0x1122334455667788 {
			t.Fatalf("persisted mask = 0x%016X, want 0x1122334455667788 (malformed frame must not persist)", mask)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("no persist after the golden 0x7FDE (handler not registered or not applying)")
	}
	// Happens-after the golden write via the channel receive; no later
	// writer exists, so these record reads are race-free.
	if got := enterworld.ResolveBubbleGuideStateMask(character); got != 0x1122334455667788 {
		t.Fatalf("store mask = 0x%016X, want 0x1122334455667788", got)
	}
	if character.Mission == nil || character.Mission.BubbleGuideStateMaskUpdatedAt == "" {
		t.Error("bubble-guide timestamp not stamped on the store record")
	}
	if character.Mission != nil && character.Mission.EventGuideStateMask != nil {
		t.Error("bubble ack wrote the event-guide mask; the two guide planes must stay separate")
	}

	// The malformed frame ran first on the serial session loop, so
	// state reflects only the golden; now pin the no-reply half.
	waitFrameQuiescence(t, "post-ack quiescence", conn)
	for _, f := range conn.frames()[baseline:] {
		if !isControlOpcode(f.Opcode) {
			t.Errorf("0x7FDE pushed reply frame 0x%04X; the pin says persist only", f.Opcode)
		}
	}
}
