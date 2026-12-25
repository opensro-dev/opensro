/*
===========================================================================

wire.go - the roster frame of the decorations (port-only, not native)

0x3FDD is a port-only S->C opcode of this build, free in the server's wire
and in the client's dispatch. A client that predates it drops it.

Body, little-endian, the names in sorted order:

	u16 length, the address of the pictures' book (SRO_DECOR_BOOK) or nothing
	u16 count
	count x { u8 length, name; u16 length, the decoration as compact JSON }

The name bytes are the stored name, as the spawn row carries it, so the
client matches a nameplate or a chat sender against the same text.

===========================================================================
*/
package decor

import (
	"bytes"
	"encoding/binary"
	"sort"
)

// OpRoster is the port-only S->C roster push.
const OpRoster uint16 = 0x3FDD

const (
	// rosterMax and maxRosterBytes bound one frame; characters past either
	// are left out.
	rosterMax      = 1024
	maxRosterBytes = 60_000
	// maxBookBytes bounds the book's address.
	maxBookBytes = 512
	// maxNameBytes bounds one name; a longer one is no character name.
	maxNameBytes = 64
	// pushIntervalMs paces the pass: an arrival learns the roster within it.
	pushIntervalMs = 2000
	// refreshIntervalMs sends an unchanged roster again, for a client that
	// lost it.
	refreshIntervalMs = 30_000
)

/*
================
Online

One entered session as the roster pass sees it.
================
*/
type Online struct {
	SessionID string
	AccountID string
	Name      string
}

/*
================
roster

The payload every session in sent holds, and when the pass runs again.
================
*/
type roster struct {
	payload      []byte
	sent         map[string]bool
	pushDueMs    int64
	refreshDueMs int64
}

/*
================
Book.Push

What the pass sends now: a changed or due roster to everyone (all), else the
known one to the sessions that never had it. A nil payload sends nothing.
================
*/
func (b *Book) Push(online []Online, nowMs int64) (payload []byte, targets []string, all bool) {
	b.mu.Lock()
	defer b.mu.Unlock()
	r := &b.roster
	if nowMs < r.pushDueMs {
		return nil, nil, false
	}
	r.pushDueMs = nowMs + pushIntervalMs
	next := b.encodeLocked(online)
	all = !bytes.Equal(next, r.payload) || nowMs >= r.refreshDueMs
	if all {
		r.payload, r.refreshDueMs = next, nowMs+refreshIntervalMs
	}
	last := r.sent
	r.sent = make(map[string]bool, len(online))
	for _, o := range online {
		r.sent[o.SessionID] = true
		if !all && !last[o.SessionID] {
			targets = append(targets, o.SessionID)
		}
	}
	if !all && len(targets) == 0 {
		return nil, nil, false
	}
	return r.payload, targets, all
}

/*
================
Book.encodeLocked

The same roster always encodes to the same bytes, so Push sees a change.
================
*/
func (b *Book) encodeLocked(online []Online) []byte {
	shown := make(map[string][]byte, len(online))
	names := make([]string, 0, len(online))
	for _, o := range online {
		worn := b.worn[o.AccountID]
		if _, twice := shown[o.Name]; twice || worn == nil || len(o.Name) > maxNameBytes {
			continue
		}
		shown[o.Name] = worn
		names = append(names, o.Name)
	}
	sort.Strings(names)
	var rows []byte
	count := 0
	for _, name := range names[:min(len(names), rosterMax)] {
		row := append([]byte{uint8(len(name))}, name...)
		row = appendLong(row, shown[name])
		if len(rows)+len(row) > maxRosterBytes {
			break
		}
		rows = append(rows, row...)
		count++
	}
	head := appendLong(nil, []byte(b.pictures))
	return append(binary.LittleEndian.AppendUint16(head, uint16(count)), rows...)
}

/*
================
appendLong
================
*/
func appendLong(out, text []byte) []byte {
	return append(binary.LittleEndian.AppendUint16(out, uint16(len(text))), text...)
}
