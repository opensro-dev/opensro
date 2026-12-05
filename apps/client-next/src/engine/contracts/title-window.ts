/*
===========================================================================

title-window.ts - the owned-titles snapshot a player receives

The later client's title system (#3502), shipped on: the player
asks (0x7FDB, empty body, sent when the Title window opens) and the
server answers with the character's owned titles and the one worn
(0x3FDB). The worker decodes the answer into this shape
(runtime/.../title-window/title-window.ts); the gameplay snapshot
carries the latest answer and the HUD window draws it. Choosing
(0x7FDD, one u32 id, 0 = untitle) is answered by the wearer's own
peer-title frame (0x3FC3) - the same frame watchers receive when
the worn title changed - so no second answer shape exists.

The wire layout is the server's (internal/game/action titles.go):
u32 wornId, u16 count, then per title u32 id, u8 category, i64
grantedAtMs, u16 formatLength and the format's UTF-8 bytes. An
owned id the server's table no longer carries rides with category
0 and an empty format.

===========================================================================
*/

/*
================
TitleWindowRow

One owned title: its RefTitle id, the later client's category byte
(0-4; the window lists grant order and keeps the byte for the
record, it does not group by it), when it was granted (epoch
milliseconds), and the name-line format the server resolved for it
("<Big Spender> %s"); empty when the table does not carry the id.
================
*/
export interface TitleWindowRow {
	readonly id: number;
	readonly category: number;
	readonly grantedAtMs: number;
	readonly format: string;
}

/*
================
TitleWindowFeed

The character's owned titles as last answered by the server: the
worn title's id (0 = untitled), the rows in grant order, and a
revision that rises with every answer and every confirmed change
of the worn title, so the HUD can tell a fresh state from the one
it drew.
================
*/
export interface TitleWindowFeed {
	readonly wornId: number;
	readonly rows: readonly TitleWindowRow[];
	readonly revision: number;
}
