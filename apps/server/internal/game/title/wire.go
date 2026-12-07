/*
===========================================================================

wire.go - the peer title frame (later-native titles, #3502 slice 1)

OpPeerTitle is an S->C opcode of this build, the next free one after
the contributor prompt (0x3FC2); server wire and client dispatch were
both searched for 0x3FC3. The later native client keeps the title id
on the character object and prints it on the name line (v1.696 client,
pinned sha256 52118aaf075877851483d400b6b2905943e47b97b971d85b6cf59c3032c32d34:
the client's overhead name builder F5F7C0 reads the id at object+0x88
(at F5F92D), resolves it through the client's by-id RefTitle lookup
907190 and prints the record text at +0x28 through the title's format;
the client's chat renderer CEB3A0 formats the same text as <%s>%s).
Which spawn-stream read stores the id there was not isolated in that
build (searched: every caller of the client's by-id lookup, and the
census of dword writes to +0x88), so no native byte position is
claimed for it. The port
carries the id here instead, because a tab loaded before this release
decodes the player spawn row length-strictly: growing the row would
fail old tabs at the first player spawn, while a client that predates
this frame drops the unknown opcode (the contributor roster's rule,
0x3FC1). The frame rides right after the peer's spawn row, and on its
own when a title changes.

Body, little-endian:

	u32 gid, u32 title id, u16 format length, format bytes (UTF-8)

The format is the server's resolution of the id (title.go), so a tab
needs no title table of its own to print a name line. An id the table
does not know carries an empty format and prints the plain name, as a
native title lookup miss does. Only this port's browser client
consumes the frame.

The title window rides its own pair beside it (0x7FDB ask / 0x3FDB
snapshot, 0x7FDD choose): the later client keeps the window's data in
its own tables, but the browser client holds no title table, so the
server resolves each owned title's category and format into the
snapshot, as the peer frame does for the name line. Both directions
were searched for the three opcodes (server wire, client dispatch)
before they were taken.

===========================================================================
*/
package title

import "encoding/binary"

// OpPeerTitle is the port-carried S->C peer title push.
const OpPeerTitle uint16 = 0x3FC3

// OpTitleWindowRequest is the port-carried C->S title window ask
// (empty body): the window opened and wants its snapshot.
const OpTitleWindowRequest uint16 = 0x7FDB

// OpTitleWindowSnapshot is the port-carried S->C answer to the ask:
// the asker's worn id and owned titles.
const OpTitleWindowSnapshot uint16 = 0x3FDB

// OpTitleChoose is the port-carried C->S wear choice: one u32 title
// id, zero for the untitle. The answer is the wearer's own peer title
// frame (OpPeerTitle), broadcast the same way.
const OpTitleChoose uint16 = 0x7FDD

/*
================
EncodePeerTitle

One peer title frame body for a spawned player. Spawn callers send
it only for a worn title; the choose caller also sends id zero,
which clears the title (the untitle). The format resolves here,
empty when the table does not carry the id. The u16 length always
holds it: ParseTitles refuses a format over maxFormatBytes.
================
*/
func EncodePeerTitle(gid, titleID uint32) []byte {
	// ParseTitles admitted only bounded, valid UTF-8 formats, so the
	// format goes out whole: cutting it here could split a character,
	// and the client decodes the bytes strictly.
	format, _ := FormatFor(titleID)
	out := binary.LittleEndian.AppendUint32(nil, gid)
	out = binary.LittleEndian.AppendUint32(out, titleID)
	out = binary.LittleEndian.AppendUint16(out, uint16(len(format)))
	return append(out, format...)
}

// TitleOwnership is one owned title as the window snapshot carries
// it: the title id and when the grant landed (server milliseconds,
// the window's use-time column).
type TitleOwnership struct {
	ID          uint32
	GrantedAtMs int64
}

/*
================
EncodeTitleWindowSnapshot

One title window snapshot body for the asker: the worn title id and
every owned title in grant order, each with its category and name-line
format resolved here, so the window needs no title table of its own.
An owned id the table no longer carries still rides, with category
zero and an empty format: the window lists what the character owns,
and the plain-name rendering absorbs the unknown row exactly as a
native lookup miss does.

	u32 wornId, u16 count, count x { u32 id, u8 category,
	i64 grantedAtMs, u16 formatLength, format bytes }

================
*/
func EncodeTitleWindowSnapshot(wornID uint32, owned []TitleOwnership) []byte {
	out := binary.LittleEndian.AppendUint32(nil, wornID)
	out = binary.LittleEndian.AppendUint16(out, uint16(len(owned)))
	for _, entry := range owned {
		row, known := Row(entry.ID)
		format := ""
		if known {
			format = row.Format
		}
		out = binary.LittleEndian.AppendUint32(out, entry.ID)
		out = append(out, row.Category)
		out = binary.LittleEndian.AppendUint64(out, uint64(entry.GrantedAtMs))
		out = binary.LittleEndian.AppendUint16(out, uint16(len(format)))
		out = append(out, format...)
	}
	return out
}

/*
================
DecodeTitleChoose

The choose request's title id: exactly one u32, zero for the
untitle. Anything else is not a choice.
================
*/
func DecodeTitleChoose(payload []byte) (uint32, bool) {
	if len(payload) != 4 {
		return 0, false
	}
	return binary.LittleEndian.Uint32(payload), true
}
