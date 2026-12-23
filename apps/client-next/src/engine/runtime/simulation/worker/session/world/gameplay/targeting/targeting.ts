/*
===========================================================================

targeting.ts - owns selection grants and the untagged release barrier.

Closing publishes local UI intent after a successful send. The pending release
remains owned until acknowledgement, so latency cannot redirect a late reply.

===========================================================================
*/
import type { GateRow } from "@/engine/contracts/gameplay";
import { TARGET_RELEASE_TIMEOUT, type WireFrame } from "@/engine/contracts/network";
import { viewOf } from "@/engine/foundation/binary/byte-view";
import { isAttendantCodename } from "@/engine/foundation/gameplay/party-recall";

/*
================
Pending
================
*/
type Pending = {
	kind: "select" | "release";
	gid: number;
	deadline: number;
	// The latest deadline an inbound hold may reach, fixed by the first hold.
	answerLimit?: number;
	family?: string;
	fortress?: boolean;
};
/*
================
SelectionOptions

The conversation owner supplies whether its pane has closed while a service
still retains the target. Reopening requires a fresh authoritative grant.
================
*/
type SelectionOptions = { inspect?: boolean; fortress?: boolean; reopen?: boolean; };
const REPLY_TIMEOUT_MS = 10_000;
// While the inbound stream still delivers, an untagged answer is in
// transit behind it, not lost: holds reach at most this far past the
// first frame seen (#2148; the movement receipt rule of #1978).
const REPLY_LIMIT_MS = 90_000;
// GATE_ROWS_FLAG is the teleport-gate service (0x1C) bit whose rows follow
// the grant.
const GATE_ROWS_FLAG = 0x8000000;
// A teleport gate's grant: result byte, gid, capability word.
const TELEPORT_GRANT_BYTES = 9;
// The character arm's grants: an NPC's [u8 vitals=0][u32 word][u8 event]
// and a monster's or COS's [u8 vitals=1][u32 hp][u32 word].
const NPC_GRANT_BYTES = 11;
const VITALS_GRANT_BYTES = 14;
// Port-only (#3910): the v1.188 server appends a u16 to a Battle Arena
// manager's NPC grant (CGObjNPC_WriteSelectInfo 4A9877 writes
// CBattleArena_WriteManagerState 669DD0's word after the event byte).
// A shard without the arena never sends it.
const ARENA_MANAGER_GRANT_BYTES = NPC_GRANT_BYTES + 2;
// 764E82: a grant whose word carries the gate pulley bit (option 0x1F)
// reads the gate's state word right after the word (764E8C) and only then
// the event byte (764EAC), so the event byte moves past the state (#5504).
const GATE_PULLEY_FLAG = 0x40000000;
const GATE_PULLEY_GRANT_BYTES = NPC_GRANT_BYTES + 2;
const NPC_WORD_END = 10; // result, gid, vitals mask and the u32 capability word
// 764EF9: the signed tax ratio a fortress-bound object's grant ends with.
const TAX_WORD_BYTES = 2;
// CPSMission_OnNpcSelectResponse0xB45A gates a CICMonster or CICCos
// target's talk pane on its grant word: talk 0x2 set and 0x10 clear.
const MONSTER_TALK_BIT = 0x2;
const MONSTER_TALK_BLOCK_BIT = 0x10;
// Where the capability word sits: after the vitals byte on the NPC arm,
// after the vitals byte and the u32 HP on the vitals arm (764E15).
const NPC_WORD_AT = 6;
// A teleport gate's grant carries no vitals byte: the word follows the gid.
const GATE_WORD_AT = 5;
const VITALS_WORD_AT = 10;

/*
================
talkPaneOpens

Whether a granted selection opens the talk pane, by the target's kind as
CPSMission_OnNpcSelectResponse0xB45A branches (#3280): a CICNPC (a
CICGuard too: fortress guards and flags) builds its menu from the grant
(5D9100), but the window, hidden at 764F73, comes back only when the
capability word is nonzero (CIFNPCTalk_CommitMenuRows 5D8FC3 reads the
word SetCapabilities 5D21A4 stored), so a zero word selects without a
talk window. Its other door, mission state 0x10001 (5D8FBC), is a
tutorial state the port does not model. A CITeleportGate takes the same
word check (765198 commits through the same CommitMenuRows), its pane
greeting with the gate caption (0x7650b8); a CICMonster or CICCos only when
its word has the talk bit and not 0x10. A target of another kind, or one
this client has not spawned, is judged by the grant's shape, which the
server writes by the same class: the NPC arm (11 bytes, no vitals) takes
the NPC rule, the vitals arm the monster rule. Inferred, as no other kind
has a recorded grant.
================
*/
export function talkPaneOpens( kind: string | undefined, gate: boolean, p: Uint8Array ): boolean {
	const view = viewOf( p );
	if ( gate ) return view.getUint32( GATE_WORD_AT, true ) !== 0;
	const monsterRule = ( word: number ) => (word & MONSTER_TALK_BLOCK_BIT) === 0 && (word & MONSTER_TALK_BIT) !== 0;
	const vitalsArm = p.length === VITALS_GRANT_BYTES && p[5] === 1;
	const word = view.getUint32( vitalsArm ? VITALS_WORD_AT : NPC_WORD_AT, true );
	if ( kind === "npc" ) return word !== 0;
	if ( kind === "monster" || kind === "cos" ) return vitalsArm && monsterRule( word );
	if ( kind !== undefined && kind !== "structure" ) return false;
	if ( (p.length === NPC_GRANT_BYTES || p.length === ARENA_MANAGER_GRANT_BYTES) && p[5] === 0 ) return word !== 0;
	return vitalsArm && monsterRule( word );
}

/*
================
decodeGateRows

A quest exit gate's rows: [u8 count], then per row [u8 kind] - 0 the
return (no payload), 1 an ascii text symbol ([u16 length][bytes]), 2 a
u16 point id. Null when the bytes after the base are not exactly that.
================
*/
function decodeGateRows( p: Uint8Array, at: number ): GateRow[] | null {
	const view = viewOf( p );
	if ( at >= p.length ) return null;
	const count = p[at++]!;
	const rows: GateRow[] = [];
	for ( let i = 0; i < count; i++ ) {
		if ( at >= p.length ) return null;
		const kind = p[at++]!;
		if ( kind === 0 ) {
			rows.push( { kind } );
		} else if ( kind === 1 ) {
			if ( at + 2 > p.length ) return null;
			const length = view.getUint16( at, true );
			at += 2;
			if ( at + length > p.length ) return null;
			rows.push( { kind, symbol: String.fromCharCode( ...p.subarray( at, at + length ) ) } );
			at += length;
		} else if ( kind === 2 ) {
			if ( at + 2 > p.length ) return null;
			rows.push( { kind, point: view.getUint16( at, true ) } );
			at += 2;
		} else {
			return null;
		}
	}
	return at === p.length && rows.length > 0 ? rows : null;
}

/*
================
createTargeting
================
*/
export function createTargeting(
	send: ( frame: WireFrame ) => void,
	readEntity: ( gid: number ) => import("@/engine/contracts/world").EntityState | undefined = () => undefined
) {
	let capabilities = 0, taxRate = 0, flagWarMode = 0;
	// The talk context's fortress (+0x800): the one whose tax ratio the
	// grant carried, 0 for an unbound target. Subtype 7 refreshes by it.
	let taxFortress = 0;
	// Port-only (#3910): the Battle Arena manager's word, or undefined.
	let arenaManager: number | undefined;
	// The gate pulley's requested-state latch (the talk context's +0x92):
	// the grant's tail seeds it and each pulley click overwrites it, so
	// the operate row always offers the opposite of the last request.
	let gateState: number | undefined;
	// talkPane is the granted target's talk-pane decision (talkPaneOpens).
	let talkPane = false;
	let gateRows: GateRow[] = [];
	let localSelection = false;
	let target = 0, pending: Pending | null = null, error: string | null = null;
	// The selection the server holds. The target window's X (dismiss) and a
	// local selection change target and tell it nothing, and it refuses a
	// release naming any other gid, so a release names this one.
	let held = 0;
	// What the server held before a select it does not grant (a player, a
	// drop): a refusal of that select leaves the older selection standing.
	let heldBefore = 0;
	// The player closed the held NPC's window while a select was in flight.
	// A grant replaces the selection; a refusal keeps it, so release then.
	let releaseOnRefusal = false;
	/*
================
forgetGrant

Drops everything the last grant carried; the target and the pending
transaction are each caller's own to settle.
================
	*/
	function forgetGrant() {
		capabilities = 0;
		flagWarMode = 0;
		arenaManager = undefined;
		gateState = undefined;
		taxRate = 0;
		taxFortress = 0;
		gateRows = [];
		talkPane = false;
	}
	/*
================
request
================
	*/
	function request( opcode: number, gid: number ) {
		const payload = new Uint8Array( 4 );
		new DataView( payload.buffer ).setUint32( 0, gid, true );
		const frame = { opcode, payload };
		send( frame );
		return frame;
	}
	/*
================
release
================
	*/
	function release( now: number ) {
		if ( pending?.kind === "select" && held ) {
			releaseOnRefusal = true;
			return null;
		}
		if ( pending ) throw new Error( "Target request pending" );
		const gid = held || target;
		if ( !gid ) return null;
		const frame = request( 0x74b3, gid );
		pending = { kind: "release", gid, deadline: now + REPLY_TIMEOUT_MS };
		held = 0;
		releaseOnRefusal = false;
		// Display intent is local; the untagged protocol transaction remains pending.
		target = 0;
		localSelection = false;
		forgetGrant();
		error = null;
		return frame;
	}
	/*
================
selectRefused

The server kept its earlier selection. A close asked for meanwhile, or one
that named the refused object, still has to end that one.
================
	*/
	function selectRefused( now: number ) {
		if ( pending?.kind === "select" ) {
			pending = null;
			error = null;
			if ( releaseOnRefusal ) release( now );
			return;
		}
		if ( !heldBefore ) return;
		held = heldBefore;
		heldBefore = 0;
	}
	return {
		/*
================
select
================
		*/
		select( gid: number, now = 0, kind = "npc", options: SelectionOptions = {} ) {
			if ( !Number.isInteger( gid ) || gid <= 0 || gid > 0xffffffff ) {
				throw new Error( "Invalid target identity" );
			}
			// 6B3E90 calls 6813E0 directly for the portrait. A pending wire
			// transaction retains its reply ownership while display intent changes.
			if ( kind === "local-player" || options.inspect && kind === "player" ) {
				target = gid;
				forgetGrant();
				error = null;
				localSelection = true;
				return null;
			}
			// 692BC8..692BEC suppresses the same NPC only while its talk pane
			// is visible. Pending grants still coalesce without extending timeouts.
			const reopen = options.reopen && (kind === "npc" || kind === "teleport");
			if ( pending?.kind === "select" && pending.gid === gid || !pending && target === gid && !reopen ) {
				return null;
			}
			if ( pending ) throw new Error( "Target request pending" );
			const frame = request( 0x745a, gid );
			localSelection = false;
			error = null;
			// NPCs, monsters and gates have distinct native grants. Other objects
			// have a local selection intent, not an invented server acknowledgement.
			if ( kind === "npc" || kind === "monster" || kind === "teleport" ) {
				pending = {
					kind: "select",
					gid,
					deadline: now + REPLY_TIMEOUT_MS,
					family: kind,
					fortress: options.fortress
				};
			} else {
				target = gid;
				heldBefore = held === gid ? 0 : held;
				held = gid;
				forgetGrant();
			}
			return frame;
		},
		release: ( now = 0 ) => release( now ),
		/*
================
releaseOrphaned

Releases a selection only the server still holds: the player closed its
target window or selected someone locally. With a select in flight, its answer decides.
================
		*/
		releaseOrphaned( now: number ) {
			return pending?.kind === "release" || !held || held === target ? null : release( now );
		},
		/*
================
step
================
		*/
		/*
================
waitingSince

When the pending select or release left (its deadline less the reply
window), or undefined: the world session's stall detector reads it with
the other lanes' (#1472).
================
		*/
		waitingSince(): number | undefined {
			return pending ? pending.deadline - REPLY_TIMEOUT_MS : undefined;
		},
		/*
================
noteInboundProgress

Every frame (gameplay's receive wrapper) proves the inbound stream is
delivering, so the pending answer waits a full reply window past it
instead of expiring behind a burst it is ordered behind. The first
frame fixes the hard limit the holds cannot pass.
================
		*/
		noteInboundProgress( now: number ) {
			if ( !pending ) return;
			const answerLimit = pending.answerLimit ?? now + REPLY_LIMIT_MS;
			const deadline = Math.max( pending.deadline, Math.min( now + REPLY_TIMEOUT_MS, answerLimit ) );
			pending = { ...pending, deadline, answerLimit };
		},
		step( now: number ) {
			if ( !pending || now < pending.deadline ) return false;
			// B4B3 has no identity. Reusing this channel after a missing release
			// could apply its late reply to a newer target: reconnect to resync.
			if ( pending.kind === "release" ) {
				throw new Error( "Target release timed out; reconnect to resynchronize", {
					cause: TARGET_RELEASE_TIMEOUT
				} );
			}
			pending = null;
			if ( releaseOnRefusal ) release( now );
			target = 0;
			localSelection = false;
			forgetGrant();
			error = "Target selection was not confirmed; select again";
			return true;
		},
		/*
================
receive
================
		*/
		receive( op: number, p: Uint8Array, now = 0 ) {
			if ( op === 0xb4b3 ) {
				if ( !((p.length === 1 && p[0] === 1) || (p.length === 2 && p[0] === 2)) ) {
					throw new Error( "Invalid target release" );
				}
				target = 0;
				localSelection = false;
				forgetGrant();
				pending = null;
				error = null;
				heldBefore = 0;
				// The release named an object whose select was refused.
				if ( held ) release( now );
				return true;
			}
			if ( op !== 0xb45a ) return false;
			// Native 7651F1 consumes a refusal without granting a new target.
			// Do not let an untagged selection reply release a B4B3 barrier.
			if ( p[0] === 2 ) {
				if ( p.length !== 2 ) throw new Error( "Invalid target rejection" );
				selectRefused( now );
				return true;
			}
			if ( p[0] !== 1 ) throw new Error( "Unsupported target result" );
			// Native 764C60 picks the shape from the entity's class when the
			// reply arrives, never from the click. The port's click-time family
			// can disagree during the entry burst, and 9 bytes is only ever a
			// teleport gate, so the length settles that case (#2149); an
			// 11-byte answer is a fortress gate's tax tail or an NPC grant,
			// which only the replied entity's class settles (#2870).
			const gid = p.length >= 5 ?
				viewOf( p ).getUint32( 1, true ) :
				0;
			const replied = gid ? readEntity( gid ) : undefined;
			const gate = replied?.kind === "teleport" || pending?.family === "teleport" ||
				p.length === TELEPORT_GRANT_BYTES;
			const fortress = replied ? !!replied.teleport?.fortressId : pending?.fortress;
			// 764EF0: an NPC whose reference names a fortress (record +0x118)
			// ends its grant with the fortress's tax ratio, after every other
			// tail; the rest of the grant reads as any NPC's.
			const npcFortress = !gate && replied?.kind === "npc" ? replied.fortressId ?? 0 : 0;
			const npcTax = npcFortress && p.length >= NPC_GRANT_BYTES + TAX_WORD_BYTES ?
				viewOf( p ).getInt16( p.length - TAX_WORD_BYTES, true ) :
				undefined;
			if ( npcFortress && npcTax === undefined ) throw Error( "Missing fortress tax word" );
			if ( npcFortress ) p = p.subarray( 0, p.length - TAX_WORD_BYTES );
			// A teleport gate's word may carry 0x8000000, a quest exit gate's
			// rows after the base (CIFNPCTalk_AppendTeleportRows 5D32C0).
			const base = gate ? (fortress ? 11 : TELEPORT_GRANT_BYTES) : 0;
			const rows = gate && p.length > base && p.length >= 9 &&
					(viewOf( p ).getUint32( 5, true ) & GATE_ROWS_FLAG) !== 0 ?
				decodeGateRows( p, base ) :
				null;
			if ( gate && p.length !== base && !rows ) throw Error( "Invalid teleport grant" );
			const npcGrant = !gate && p[5] === 0 &&
				(p.length === NPC_GRANT_BYTES || p.length === ARENA_MANAGER_GRANT_BYTES);
			if (
				!((gate && (p.length === base || rows)) || npcGrant ||
					(p.length === VITALS_GRANT_BYTES && p[5] === 1))
			) throw new Error( "Unsupported target grant" );
			if ( pending?.kind !== "select" || gid !== pending.gid ) return true;
			target = gid;
			held = gid;
			heldBefore = 0;
			releaseOnRefusal = false;
			localSelection = false;
			taxRate = gate && fortress ?
				viewOf( p ).getInt16( 9, true ) :
				npcTax ?? 0;
			taxFortress = gate && fortress ? replied?.teleport?.fortressId ?? 0 : npcFortress;
			capabilities = gate ?
				viewOf( p ).getUint32( GATE_WORD_AT, true ) :
				npcGrant ?
				viewOf( p ).getUint32( NPC_WORD_AT, true ) :
				0;
			// A pulley's word is followed by the gate's state word seeding
			// the pulley latch (764E8C), before the event byte (764EAC).
			gateState = npcGrant && p.length === GATE_PULLEY_GRANT_BYTES &&
					(capabilities & GATE_PULLEY_FLAG) !== 0 ?
				viewOf( p ).getUint16( NPC_WORD_END, true ) :
				undefined;
			// The event byte is the flag-war row mode (the reference server's
			// event byte: 1 offers sign-up, 2 offers cancel, else no row).
			flagWarMode = npcGrant ? p[gateState === undefined ? NPC_WORD_END : GATE_PULLEY_GRANT_BYTES - 1]! : 0;
			// The two bytes after the event byte are the arena manager's
			// word (port-only, #3910).
			arenaManager = npcGrant && p.length === ARENA_MANAGER_GRANT_BYTES && gateState === undefined ?
				viewOf( p ).getUint16( NPC_GRANT_BYTES, true ) :
				undefined;
			gateRows = rows ?? [];
			// The click-time family can be stale (above); an unspawned
			// target is judged by the grant's shape instead. The two
			// Forgotten World attendants carry later-client services with
			// no capability-word bit, so their word is 0; the later client
			// opens their window from the select answer's option set, and
			// the port does the same by codename (party-recall.ts).
			talkPane = talkPaneOpens( replied?.kind, gate, p ) ||
				(npcGrant && isAttendantCodename( replied?.codename ));
			pending = null;
			error = null;
			return true;
		},
		/*
================
remove

Drops a despawned target. The server keeps its selection, and an NPC
window opened through it, so held stays until that is released.
================
		*/
		remove( gid: number, now = 0 ) {
			if ( target === gid ) {
				target = 0;
				localSelection = false;
				forgetGrant();
			}
			// Preserve a release barrier until its untagged acknowledgement arrives.
			if ( pending?.kind !== "select" || pending.gid !== gid ) return;
			pending = null;
			// Its answer is no longer waited for, so a close cannot wait either.
			if ( releaseOnRefusal ) release( now );
		},
		/*
================
dismiss

The target window's close (CIFTargetWindow_OnClose 582020): the window
forgets its target and sends nothing, so the server's selection and any
NPC function opened through it (an open warehouse) stay as they are
until that window closes and releases it (held).
================
		*/
		dismiss() {
			if ( pending ) return;
			target = 0;
			localSelection = false;
			forgetGrant();
			error = null;
		},
		/*
================
clear
================
		*/
		clear() {
			target = 0;
			held = 0;
			heldBefore = 0;
			releaseOnRefusal = false;
			localSelection = false;
			forgetGrant();
			pending = null;
			error = null;
		},
		error: () => error,
		/*
================
opensTalkPane

Whether the current target's grant opens the talk pane (talkPaneOpens).
================
		*/
		opensTalkPane: () => !!target && !localSelection && talkPane,
		/*
================
selectionIntent

The object the player last chose: a selection still awaiting its grant,
else the granted target, and nothing while a release is in flight. A skill
request names its own target (the server does not read the selection), so
a press right after a click aims at the clicked monster instead of waiting
for the B45A grant or reusing the previous target. Inferred: retail's
target window lags the grant too, yet an immediate press casts.
================
		*/
		selectionIntent: () =>
			localSelection ? target : pending?.kind === "select" ? pending.gid : pending ? 0 : target,
		/*
================
noteGateRequest

5D8E45: a pulley click copies the row's state into the talk latch
(+0x88A) as it sends, so the next menu offers the opposite row; the
0x15 answer's state is never copied back.
================
		*/
		noteGateRequest( state: number ) {
			gateState = state;
		},
		/*
================
settleFlagWar

The register and cancel requests have the same acknowledgement. Set
the next offer from the request, never by flipping a newer NPC grant.
================
		*/
		settleFlagWar( type: string, requested: number ) {
			if ( type === "joinResult" ) {
				if ( flagWarMode && requested ) flagWarMode = requested === 1 ? 2 : 1;
				return true;
			}
			if ( type === "levelError" ) return true;
			if (
				type === "enteredError" || type === "gameCancel" || type === "gameStart" || type === "startNotEnter"
			) {
				flagWarMode = 0;
				return true;
			}
			return false;
		},
		/*
================
refreshTax

0x3887 subtype 7 (76D28E): a fortress's new ratio replaces the talk
context's when the context is that fortress; other targets keep theirs.
================
		*/
		refreshTax( fortress: number, rate: number ) {
			if ( !taxFortress || taxFortress !== fortress ) return false;
			taxRate = rate;
			return true;
		},
		state: () => ({
			targetTaxRate: taxRate,
			...(taxFortress ? { targetTaxFortress: taxFortress } : {}),
			target,
			targetPending: pending?.gid ?? 0,
			...(capabilities ? { targetCapabilities: capabilities } : {}),
			...(flagWarMode ? { targetFlagWarMode: flagWarMode } : {}),
			...(arenaManager !== undefined ? { targetArenaManager: arenaManager } : {}),
			...(gateState !== undefined ? { targetGateState: gateState } : {}),
			...(gateRows.length ? { targetGateRows: gateRows } : {})
		})
	};
}
