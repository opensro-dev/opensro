/*
===========================================================================

protocol.ts - the release identity this client build speaks

RELEASE_PROTOCOL names the complete set of browser-facing wire contracts
(the server owner is apps/server/internal/releaseprotocol). Every request
to the title and agent services declares it; a server speaking another
answers 426 Upgrade Required, and the page offers the newer release.

ASSET_SCHEMA is the format of the published asset data this client reads
(the pipeline owner is scripts/build/assetSchema.mjs). The release build
refuses to package data of another schema.

This file imports nothing, so Node tooling (probes, the release build and
checks) reads the same numbers the client ships.

===========================================================================
*/

// The port-only 0x3FCE saved reverse-return location (reverse-user-point.ts,
// #3903) rides protocol 20 unbumped: a tab that predates it meets an
// unmatched opcode, which the receive chain drops silently, so the tab
// simply never learns a saved location until it reloads.
// The port-only 0x3FC8 Styria Clash status (styria.ts, #3648) rides
// protocol 20 unbumped the same way: only a shard running the arena
// sends it, and a tab that predates it drops the frame and simply
// never shows the arena windows.
// The Battle Arena's native 0x34D2 notices (battle-arena.ts, #3910) ride
// protocol 20 unbumped as well: a tab that predates them, or one on a
// shard without SRO_BATTLE_ARENA, drops the frame. Its manager's NPC grant does not:
// the v1.188 server appends a u16 to it (13 bytes), which a tab before
// #3910 refuses as an unsupported grant, so a shard with
// SRO_BATTLE_ARENA on serves only protocol 26 (the shard's
// releaseprotocol.RequireFrom): an older tab gets the 426 that reloads it
// at its next enter-world or transport token.
// The port-only 0x3FD2 / 0x7FD2 attendance calendar snapshot and request
// (attendance.ts, #3255) rode protocol 20 unbumped like Styria's 0x3FC8: a
// tab that predates them drops the snapshot and never sends the request.
// Protocol 29 (the server's AttendanceContract 1) gives each 0x3FD2 tier a
// list of items with counts; a protocol-28 tab reads that body as
// malformed and ends its session, so a shard with SRO_ATTENDANCE on serves
// only 29 (releaseprotocol.AttendanceProtocol) and reloads an older tab.
// The port-only 0x3FD4 Collection Book snapshot (#4898) rides the current
// protocol unbumped the same way: only a shard with SRO_CAP110_TEMPLE
// sends it, and a tab that predates it drops the frame and shows no book.
// The port-only 0x3FD3 staff nameplates off (staff-roster.ts, #4851) rides
// the current protocol unbumped the same way: a tab that predates it drops
// the frame and draws every rostered name plain, and only a client that
// knows /NAMEPLATE sends its 0x75B6 subcommand 0xFD.
// The port-only 0x3FD5 honor points column (academy.ts, SRO_ACTIVITY_HONOR)
// rides the current protocol unbumped the same way: only a shard running
// Activity Honor sends it, before each 0xB2D0, and a tab that predates
// it drops the frame and keeps the native "Graduation" head.
// Protocol 20 admits the port-only skill reset control (opcode 21,
// commerce-controls.ts SKILL_RECALL_CONTROL; SRO_SKILL_RESET_SCROLL), which
// 19's world gate ended the session on.
// Protocol 19 adds the port-only 0x3FCB Blue Berserk level (cap-110 content,
// hwan-level.ts), which 18 would drop as an unknown frame.
// Protocol 18 admits the port-only consignment market's control frame
// (opcode 20, commerce-controls.ts MARKET_CONTROL; SRO_CONSIGNMENT), which
// the server pushes unasked to a seller or offer party and 17's world gate
// ended the session on.
// Protocol 17 filters the seasonal decoration by its world layer (a region
// bundle placement's `layer`, world-layers.ts), which 16 ignored and drew
// every season's props at once.
// Protocol 16 names the pet a chat item link means ([u32 gid] after the
// slot of a pet-source ref; chat-item-links.ts), which 15 misread.
// Protocol 15 adds pet passive cooldowns, paid Bond feedback and public
// buffs, with crow wind moved to 0x3FBE so most-wanted keeps 0x3FBA.
// Protocol 14 carries the port-only item links in player chat
// (SRO_CHAT_ITEM_LINKS, chat-item-links.ts): a link block after the text of
// 0x7367 and of the Global Chatting 0x75BD, and the linked item bodies after
// the text of a player 0x3667 line, which 13 read as trailing bytes and
// failed its session on. Protocol 13 grew the 0x3FBA most-wanted body.
// Protocol 12 shows the port-only 0x3FBA most-wanted state on the buff
// board (most-wanted.ts); the frame is never offered to an 11 browser,
// whose release the server refuses with 426 at connect, so no client
// ignore path exists for it. Protocol 11 reads the 0xB738
// movement acknowledgement's source block as f32 x/y/z (#1744), which 10
// read as i16 x10 words that fail its length check and drop every walk.
// Protocol 10 shows the port-only 0x3667 notice channels 0x80 (job kills)
// and 0x81 (seal drops, +8..+11), which 9 dropped (system-notices.ts); 0x81
// also carries the player and item it names after its text (notice-links.ts).
// Protocol 9 answers the friend request's prompt (S->C 0x7164, C->S 0x3012
// consent; #965/#966), which 8 ignored until the request cancelled.
// Protocol 8 retires the token-0 attached effects every heal, cure and
// revival sends (attached-effects.ts roomForAttachedEffect), which 7 kept
// until it threw; 7 decodes a COS bag of any one-byte capacity (#801:
// item-mall transports hold 141 to 177 slots, which 6 refused); 6 publishes
// every creatable monster's row in the reference file (#369); 5 added
// populated persistent summoners and concurrent COS lifetimes.
// Protocol 17 also adds survival checkpoint rewards (#3189).
// Protocol 21 reads the rent deadline leg on every row of a rental kind, 0
// on a permanent one (inventory-item.ts, #4240); 19 and 20 are refused.
// Protocol 22 states the session-constants digest in EnterWorld (#4421):
// a held answer omits the entry's reference snapshot, magic options and
// commerce seed, which 21 would wait on forever, so 21 is refused.
// Protocol 23 admits the port-only smallest-stack reload control
// (opcode 22, commerce-controls.ts AMMO_RELOAD_CONTROL; #4527), which
// only a client with the Experimental row composes. A protocol-22 tab
// computes nothing wrong - it never declares the byte and there is no
// answer to read - so 22 stays served.
// Protocol 24 reads the trade table's gold as a u64 above the u32 range
// (exchange.ts readTableGold; SRO_WIDE_TRADE_GOLD, #4264). Only a wide
// amount a protocol-24 tab sends reaches those frames, and an older
// partner keeps showing the last narrow amount, never more than the table
// holds, so 22 and 23 stay served.
// Protocol 25 publishes the v1.696 Magic POP pool and category tree
// (gachaPool, reference file contract 4): the server rolls that table's
// entry ids 1..12, which a 24 tab shows as its hard-coded v1.150 prizes
// (gacha-catalog.ts), so it would pay a prize other than the one it
// shows. 24, 23 and 22 are refused.
// Protocol 26 reads ten-second Blood Hunt shields on 0x3FB2. Older tabs reject the hunt flag.
// Protocol 27 reads the Battle Arena manager's state word on the 0xB45A
// select grant (#3910); 26 stays served, except by a shard with the
// opt-in SRO_BATTLE_ARENA on, which serves only 27.
// Protocol 28 reads asset schema 6, every archive image as its .texture
// container (#5301, #5302); 27 and older ask for PNGs that are gone, so
// they are refused.
// Protocol 30 reads bound inventory references and explicit disposal confirmations.
// Protocol 31 removes the one-sale bit before looking up an inventory reference.
// 32 reads the ranked round totals and spectator health following the roster.
// Protocol 33 reads level and max HP on scaled solo Survival Arena spawns.
// Protocol 34 ends a skill action on its own last clip (cast-motion-end.ts):
// the server no longer closes a normal action end with 0xB505 mode 2, which
// 33 waited on, so a 33 tab would hold its caster after every chain skill.
// 33 and older are refused.
// Protocol 35 names the entrant as the payer of the Cave of Discipline's
// gold (#4981). A shard running the cave (SRO_SIEGE_DUNGEON) serves only 35:
// a 34 tab says the guild pays it.
export const RELEASE_PROTOCOL = 35;
// The public reference file's contract (releaseprotocol.ReferencesContract).
export const REFERENCES_CONTRACT = 4;
export const RELEASE_PROTOCOL_HEADER = "X-OpenSRO-Protocol";
// 426 Upgrade Required: the server speaks another release protocol.
export const RELEASE_OUTDATED_STATUS = 426;
export const ASSET_SCHEMA = 6;
