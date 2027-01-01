package enterworld_test

import (
	"context"
	"errors"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"

	"opensro.online/server/internal/game/enterworld"
	"opensro.online/server/internal/game/item/wire"
	"opensro.online/server/internal/testsupport/entryauth"
	"opensro.online/server/internal/transport"
)

func TestWorldAdmissionFailureRetiresOnlyAClaimedMembership(t *testing.T) {
	for _, refuse := range []bool{false, true} {
		t.Run(map[bool]string{false: "projection-fails", true: "membership-refused"}[refuse], func(t *testing.T) {
			srv, err := transport.NewServer(transport.Config{CertDir: t.TempDir(), GracePeriod: time.Millisecond})
			if err != nil {
				t.Fatal(err)
			}
			defer func() {
				ctx, cancel := context.WithTimeout(context.Background(), time.Second)
				defer cancel()
				srv.Shutdown(ctx)
			}()
			srv.Hub.SetHelloAuth(func([]byte) (transport.AdmissionIdentity, error) {
				return transport.AdmissionIdentity{AccountID: "test-account", ShardID: "global-official"}, nil
			})
			authenticated := entryauth.NewAuthenticatedSessionFixture(t, srv.Hub)
			c := &enterworld.Character{ID: 3, Name: "asd2", ModelCodename: "CHAR_CH_MAN_ADVENTURER"}
			source := enterworld.StaticCharacterSource{enterworld.DefaultDivisionID: {c}}
			retired := make(chan uint64, 1)
			deps := &enterworld.Deps{
				Roster: &enterworld.Roster{}, Characters: source,
				Items:             enterworld.NewTextdataItems(filepath.Join(t.TempDir(), "absent")),
				ResolveDivisionID: enterworld.DevResolveDivisionIDFromCatalog(source),
				AdmitCharacterSession: func(string, string, uint64) error {
					if refuse {
						return errors.New("full")
					}
					return nil
				},
				RetireCharacterSession: func(division, name string, session uint64) { retired <- session },
				EntrySkills:            func(string, string) []enterworld.EntrySkill { return []enterworld.EntrySkill{{ID: 0}} },
			}
			enterworld.RegisterEnterWorld(srv.Hub, deps)
			conn := newFakeConn()
			go srv.Hub.AcceptConn(conn)
			conn.inbound <- transport.Frame{Opcode: transport.OpHello, Payload: transport.EncodeHello(transport.Hello{AdmissionToken: []byte("test")})}
			waitFor(t, "welcome", func() bool {
				for _, f := range conn.frames() {
					if f.Opcode == transport.OpWelcome {
						return true
					}
				}
				return false
			})
			conn.inbound <- transport.Frame{Opcode: transport.OpEnterWorld, Payload: transport.EncodeEnterWorld(authenticated.Entry("0", c.Name))}
			waitFor(t, "refusal", func() bool {
				for _, f := range conn.frames() {
					if f.Opcode == transport.OpEnterWorldResult {
						r, e := transport.DecodeEnterWorldResult(f.Payload)
						if e != nil || r.OK {
							t.Fatal("invalid refusal", r, e)
						}
						return true
					}
				}
				return false
			})
			waitFrameQuiescence(t, "admission return", conn)
			if !refuse {
				select {
				case <-retired:
				default:
					t.Fatal("failed projection leaked membership")
				}
			} else {
				select {
				case <-retired:
					t.Fatal("refused claim retired an existing owner")
				default:
				}
			}
			for _, s := range srv.Hub.Sessions() {
				if _, _, bound := s.CharacterBinding(); bound {
					t.Fatal("failed bootstrap bound an actor")
				}
			}
		})
	}
}

/*
================
TestReplacementBootstrapFailureKeepsTheLiveMembership

#3540: a session already in the world with a character gets a replacement
bootstrap (socket resume). When that bootstrap fails, the live scene's
membership, world and effects stay; retiring them dropped a speed scroll
and reseeded the world at base speed with no 0x376F, so the client kept
running at the scroll's speed while the server timed paths at 50.
================
*/
func TestReplacementBootstrapFailureKeepsTheLiveMembership(t *testing.T) {
	srv, err := transport.NewServer(transport.Config{CertDir: t.TempDir(), GracePeriod: time.Millisecond})
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		ctx, cancel := context.WithTimeout(context.Background(), time.Second)
		defer cancel()
		srv.Shutdown(ctx)
	}()
	srv.Hub.SetHelloAuth(func([]byte) (transport.AdmissionIdentity, error) {
		return transport.AdmissionIdentity{AccountID: "test-account", ShardID: "global-official"}, nil
	})
	authenticated := entryauth.NewAuthenticatedSessionFixture(t, srv.Hub)
	c := &enterworld.Character{ID: 3, Name: "asd2", ModelCodename: "CHAR_CH_MAN_ADVENTURER"}
	source := enterworld.StaticCharacterSource{enterworld.DefaultDivisionID: {c}}
	retired := make(chan uint64, 2)
	var entries atomic.Int32
	deps := &enterworld.Deps{
		Roster: &enterworld.Roster{}, Characters: source,
		Items:                  enterworld.NewTextdataItems(filepath.Join(t.TempDir(), "absent")),
		ResolveDivisionID:      enterworld.DevResolveDivisionIDFromCatalog(source),
		AdmitCharacterSession:  func(string, string, uint64) error { return nil },
		RetireCharacterSession: func(division, name string, session uint64) { retired <- session },
		// The first entry projects; the replacement's projection fails.
		EntrySkills: func(string, string) []enterworld.EntrySkill {
			if entries.Add(1) == 1 {
				return nil
			}
			return []enterworld.EntrySkill{{ID: 0}}
		},
	}
	enterworld.RegisterEnterWorld(srv.Hub, deps)
	conn := newFakeConn()
	go srv.Hub.AcceptConn(conn)
	conn.inbound <- transport.Frame{Opcode: transport.OpHello, Payload: transport.EncodeHello(transport.Hello{AdmissionToken: []byte("test")})}
	waitFor(t, "welcome", func() bool {
		for _, f := range conn.frames() {
			if f.Opcode == transport.OpWelcome {
				return true
			}
		}
		return false
	})
	results := func() (ok, refused int) {
		for _, f := range conn.frames() {
			if f.Opcode != transport.OpEnterWorldResult {
				continue
			}
			if r, e := transport.DecodeEnterWorldResult(f.Payload); e == nil && r.OK {
				ok++
			} else {
				refused++
			}
		}
		return ok, refused
	}
	conn.inbound <- transport.Frame{Opcode: transport.OpEnterWorld, Payload: transport.EncodeEnterWorld(authenticated.Entry("0", c.Name))}
	waitFor(t, "first entry", func() bool { ok, _ := results(); return ok == 1 })
	waitFrameQuiescence(t, "first entry", conn)
	conn.inbound <- transport.Frame{Opcode: transport.OpEnterWorld, Payload: transport.EncodeEnterWorld(authenticated.Entry("0", c.Name))}
	waitFor(t, "replacement refusal", func() bool { _, refused := results(); return refused == 1 })
	waitFrameQuiescence(t, "replacement refusal", conn)
	select {
	case session := <-retired:
		t.Fatalf("a failed replacement bootstrap retired the live membership of session %d", session)
	default:
	}
}

/*
================
TestRefusedGameReadyRetiresTheMembership

A game-ready the server refuses takes the character off the session, so the
session's close cannot name it any more. The refusal gives the membership
back itself, or the character could not enter again.
================
*/
func TestRefusedGameReadyRetiresTheMembership(t *testing.T) {
	srv, err := transport.NewServer(transport.Config{CertDir: t.TempDir(), GracePeriod: time.Millisecond})
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		ctx, cancel := context.WithTimeout(context.Background(), time.Second)
		defer cancel()
		srv.Shutdown(ctx)
	}()
	srv.Hub.SetHelloAuth(func([]byte) (transport.AdmissionIdentity, error) {
		return transport.AdmissionIdentity{AccountID: "test-account", ShardID: "global-official"}, nil
	})
	authenticated := entryauth.NewAuthenticatedSessionFixture(t, srv.Hub)
	c := &enterworld.Character{ID: 4, Name: "asd3", ModelCodename: "CHAR_CH_MAN_ADVENTURER"}
	source := enterworld.StaticCharacterSource{enterworld.DefaultDivisionID: {c}}
	retired := make(chan uint64, 2)
	deps := &enterworld.Deps{
		Roster: &enterworld.Roster{}, Characters: source,
		Items:                  enterworld.NewTextdataItems(filepath.Join(t.TempDir(), "absent")),
		ResolveDivisionID:      enterworld.DevResolveDivisionIDFromCatalog(source),
		AdmitCharacterSession:  func(string, string, uint64) error { return nil },
		RetireCharacterSession: func(division, name string, session uint64) { retired <- session },
		PlayerBaseStats: func(*enterworld.Character) (wire.BaseStats, error) {
			return wire.BaseStats{}, errors.New("no stats")
		},
	}
	enterworld.Register(srv.Hub, deps)
	conn := newFakeConn()
	go srv.Hub.AcceptConn(conn)
	received := func(opcode uint16) func() bool {
		return func() bool {
			for _, f := range conn.frames() {
				if f.Opcode == opcode {
					return true
				}
			}
			return false
		}
	}
	conn.inbound <- transport.Frame{Opcode: transport.OpHello, Payload: transport.EncodeHello(transport.Hello{AdmissionToken: []byte("test")})}
	waitFor(t, "welcome", received(transport.OpWelcome))
	conn.inbound <- transport.Frame{Opcode: transport.OpEnterWorld, Payload: transport.EncodeEnterWorld(authenticated.Entry("0", c.Name))}
	waitFor(t, "entry", received(enterworld.OpcodeObjectListFinalize))
	session := srv.Hub.Sessions()[0].ID
	conn.inbound <- transport.Frame{Opcode: enterworld.OpcodeGameReady}
	select {
	case got := <-retired:
		if got != session {
			t.Fatalf("retired session %d, want %d", got, session)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("the refused game-ready kept the membership")
	}
}

/*
================
TestEnteringASecondCharacterLeavesTheFirst

One session enters a character, repeats the entry (a resumed socket) and then
enters another one. The close knows only the last, so the first must leave the
world at the switch.
================
*/
func TestEnteringASecondCharacterLeavesTheFirst(t *testing.T) {
	srv, err := transport.NewServer(transport.Config{CertDir: t.TempDir(), GracePeriod: time.Millisecond})
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		ctx, cancel := context.WithTimeout(context.Background(), time.Second)
		defer cancel()
		srv.Shutdown(ctx)
	}()
	srv.Hub.SetHelloAuth(func([]byte) (transport.AdmissionIdentity, error) {
		return transport.AdmissionIdentity{AccountID: "test-account", ShardID: "global-official"}, nil
	})
	authenticated := entryauth.NewAuthenticatedSessionFixture(t, srv.Hub)
	first := &enterworld.Character{ID: 4, Name: "asd3", ModelCodename: "CHAR_CH_MAN_ADVENTURER"}
	second := &enterworld.Character{ID: 5, Name: "asd4", ModelCodename: "CHAR_CH_MAN_ADVENTURER"}
	source := enterworld.StaticCharacterSource{enterworld.DefaultDivisionID: {first, second}}
	retired, settled := make(chan string, 2), make(chan string, 2)
	deps := &enterworld.Deps{
		Roster: &enterworld.Roster{}, Characters: source,
		Items:                 enterworld.NewTextdataItems(filepath.Join(t.TempDir(), "absent")),
		ResolveDivisionID:     enterworld.DevResolveDivisionIDFromCatalog(source),
		AdmitCharacterSession: func(string, string, uint64) error { return nil },
		LeaveWorld: func(s *transport.Session) {
			_, name, _ := s.CharacterBinding()
			settled <- name
		},
		RetireCharacterSession: func(division, name string, session uint64) { retired <- name },
	}
	enterworld.RegisterEnterWorld(srv.Hub, deps)
	conn := newFakeConn()
	go srv.Hub.AcceptConn(conn)
	received := func(opcode uint16, count int) func() bool {
		return func() bool {
			seen := 0
			for _, f := range conn.frames() {
				if f.Opcode == opcode {
					seen++
				}
			}
			return seen >= count
		}
	}
	conn.inbound <- transport.Frame{Opcode: transport.OpHello, Payload: transport.EncodeHello(transport.Hello{AdmissionToken: []byte("test")})}
	waitFor(t, "welcome", received(transport.OpWelcome, 1))
	for entries, name := range []string{first.Name, first.Name, second.Name} {
		conn.inbound <- transport.Frame{Opcode: transport.OpEnterWorld, Payload: transport.EncodeEnterWorld(authenticated.Entry("0", name))}
		waitFor(t, "entry", received(enterworld.OpcodeObjectListFinalize, entries+1))
	}
	if len(retired) != 1 {
		t.Fatalf("%d characters left the world, want the first one once", len(retired))
	}
	if got := <-retired; got != first.Name {
		t.Fatalf("%s left the world, want %s", got, first.Name)
	}
	// The close's steps (cargo, trades, party) need the character's name.
	if len(settled) != 1 {
		t.Fatalf("%d characters were settled as a close does, want the first one once", len(settled))
	}
	if got := <-settled; got != first.Name {
		t.Fatalf("%q was settled as a close does, want %s", got, first.Name)
	}
}
