/*
===========================================================================

character_bag.go - the bag of a character's record, encoded row by row

Most of a character's record is the bag: 13.1 of 14.6 KB for the players
of the load test. Most of what makes a character dirty is something else
(a hit taken, a step, experience), so between two commits nearly every
row reads the same. A commit encodes every dirty character under the
store lock, on the tick and inside the requests the tick waits for, and
spelling out the same rows again was most of that encode: 7.6% of the
GameWorld's CPU at 250 players (#4587).

The store keeps the JSON text of each online character's bag beside the
rows it was written from. A commit encodes the rows that differ, copies
the text of the rest, and sets the result into the record where the bag
belongs. The record's bytes stay json.Marshal's; the tests hold one
against the other after every kind of change.

A saved text says what its own rows encode to. That stays true when the
commit rolls back, so it needs no staging, unlike the committed copies.

===========================================================================
*/
package store

import (
	"bytes"
	"fmt"
	"slices"

	"opensro.online/server/internal/domain"
	"opensro.online/server/internal/platform/jsonscratch"
)

// The bag's place in a record, as a record without a bag spells it. The
// fields in front of it hold numbers, texts and plain structs, and a quote
// inside a text is escaped, so the first match is the field itself.
const (
	bagField = `"missionInventory":`
	noBag    = "null"
)

/*
================
savedBag

One character's bag as a JSON array. rows is the detached copy text was
written from, and ends holds where each row's text ends.
================
*/
type savedBag struct {
	rows []domain.InventoryRow
	text []byte
	ends []int
}

/*
================
savedBag::rowText

A row's text without the bracket or comma in front of it.
================
*/
func (b *savedBag) rowText(i int) []byte {
	start := 0
	if i > 0 {
		start = b.ends[i-1]
	}
	return b.text[start+1 : b.ends[i]]
}

/*
================
savedBag::sameInFront

How many rows in front still read as they were saved.
================
*/
func (b *savedBag) sameInFront(rows []domain.InventoryRow) int {
	same := 0
	for same < min(len(rows), len(b.rows)) && inventoryRowsEqual(&rows[same], &b.rows[same], typedEquals) {
		same++
	}
	return same
}

//============================================================================

/*
================
bagTexts

Every saved bag, and the buffers one encode builds its result in. The
store's write lock covers all of it.
================
*/
type bagTexts struct {
	saved map[committedCharacterKey]*savedBag
	// next is the bag being encoded, row the encoder of its changed rows.
	next savedBag
	row  jsonscratch.Scratch
	// shell is the character being encoded, without its bag.
	shell  domain.Character
	record []byte
}

/*
================
bagTexts::forget
================
*/
func (t *bagTexts) forget(key committedCharacterKey) {
	delete(t.saved, key)
}

/*
================
bagTexts::encode

The JSON array of the live rows, valid until this character's next
encode. detached is the copy of them the store keeps anyway; nothing
writes it again. The unchanged rows in front keep their text in one
piece.
================
*/
func (t *bagTexts) encode(key committedCharacterKey, live, detached []domain.InventoryRow) ([]byte, error) {
	bag := t.saved[key]
	if bag == nil {
		bag = &savedBag{}
	}
	same := bag.sameInFront(live)
	if same == len(live) && same == len(bag.rows) {
		bag.rows = detached
		return bag.text, nil
	}
	t.next.text, t.next.ends = t.next.text[:0], append(t.next.ends[:0], bag.ends[:same]...)
	if same > 0 {
		t.next.text = append(t.next.text, bag.text[:bag.ends[same-1]]...)
	}
	from := same
	for i := same; i < len(live); i++ {
		var err error
		if from, err = t.appendRow(bag, &live[i], from); err != nil {
			return nil, err
		}
	}
	bag.text = append(append(bag.text[:0], t.next.text...), ']')
	bag.ends = append(bag.ends[:0], t.next.ends...)
	bag.rows = detached
	if t.saved == nil {
		t.saved = make(map[committedCharacterKey]*savedBag)
	}
	t.saved[key] = bag
	return bag.text, nil
}

/*
================
bagTexts::appendRow

One row more in the text being built: the saved text of the row in its
slot if that still reads the same, else a new encode. A row that came or
went moves the ones behind it, so the search for a slot starts at from,
and the answer is where the next row's search starts.
================
*/
func (t *bagTexts) appendRow(bag *savedBag, row *domain.InventoryRow, from int) (int, error) {
	separator := byte(',')
	if len(t.next.ends) == 0 {
		separator = '['
	}
	t.next.text = append(t.next.text, separator)
	text, err := []byte(nil), error(nil)
	at := slices.IndexFunc(bag.rows[from:], func(saved domain.InventoryRow) bool { return saved.Slot == row.Slot })
	if at >= 0 {
		at, from = from+at, from+at+1
	}
	if at >= 0 && inventoryRowsEqual(row, &bag.rows[at], typedEquals) {
		text = bag.rowText(at)
	} else if text, err = t.row.Marshal(row); err != nil {
		return from, err
	}
	t.next.text = append(t.next.text, text...)
	t.next.ends = append(t.next.ends, len(t.next.text))
	return from, nil
}

//============================================================================

/*
================
characterRowCommit::encodeRecord

encodeCharacterBorrowed's bytes with the bag from its saved text, borrowed
until the next encode. detached is the bag of c's staged copy.
================
*/
func (w *characterRowCommit) encodeRecord(key committedCharacterKey, c *domain.Character, detached []domain.InventoryRow) ([]byte, error) {
	if len(c.MissionInventory) == 0 {
		return encodeCharacterBorrowed(w.scratch, key.division, c, w.residues[key])
	}
	bag, err := w.bags.encode(key, c.MissionInventory, detached)
	if err != nil {
		return nil, fmt.Errorf("marshaling the bag of character %s/%s: %w", key.division, c.Name, err)
	}
	// The cubes in the bag are packed beside it (cubestorage.go), so
	// pack before the bag comes out.
	w.bags.shell = *packCharacterForStore(c)
	w.bags.shell.MissionInventory = nil
	record, err := encodeCharacterBorrowed(w.scratch, key.division, &w.bags.shell, w.residues[key])
	w.bags.shell = domain.Character{}
	if err != nil {
		return nil, err
	}
	before, after, found := bytes.Cut(record, []byte(bagField+noBag))
	if !found {
		return nil, fmt.Errorf("character %s/%s encodes without a %s field", key.division, c.Name, bagField)
	}
	w.bags.record = append(append(w.bags.record[:0], before...), bagField...)
	w.bags.record = append(append(w.bags.record, bag...), after...)
	return w.bags.record, nil
}
