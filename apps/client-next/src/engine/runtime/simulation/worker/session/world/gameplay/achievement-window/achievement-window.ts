/*
===========================================================================

achievement-window.ts - the achievement snapshot

The later client's achievements (#6176), shipped on. The Title
window's Achievement tab asks (0x7FE0, empty body) and the server
answers the snapshot (0x3FE0; contracts/achievement-window.ts has the
layout); a completion pushes the snapshot again. This owner decodes
it into the latest feed. A malformed snapshot is a protocol error,
never a partial list.

===========================================================================
*/
import type { WireFrame } from "@/engine/contracts/network";
import type {
	AchievementCondition,
	AchievementReward,
	AchievementRow,
	AchievementWindowFeed
} from "@/engine/contracts/achievement-window";

export const OP_ACHIEVEMENT_WINDOW_REQUEST = 0x7fe0;
export const OP_ACHIEVEMENT_WINDOW_SNAPSHOT = 0x3fe0;
// The fixed bytes ahead of an achievement's name (id, category, state,
// unlock level, start, end) and of a condition's label.
const ROW_FIXED_BYTES = 24;
const CONDITION_FIXED_BYTES = 17;
const REWARD_FIXED_BYTES = 4;

const text = new TextDecoder( "utf-8", { fatal: true } );

/*
================
SnapshotReader

A cursor over the snapshot that throws on any read past its end.
================
*/
class SnapshotReader {
	private at = 0;
	private readonly bytes: Uint8Array;
	private readonly view: DataView;

	constructor( bytes: Uint8Array ) {
		this.bytes = bytes;
		this.view = new DataView( bytes.buffer, bytes.byteOffset, bytes.byteLength );
	}

	need( n: number ) {
		if ( this.at + n > this.bytes.length ) throw new Error( "Truncated achievement snapshot" );
	}

	u8() {
		this.need( 1 );
		return this.bytes[this.at++]!;
	}

	u16() {
		this.need( 2 );
		const value = this.view.getUint16( this.at, true );
		this.at += 2;
		return value;
	}

	u32() {
		this.need( 4 );
		const value = this.view.getUint32( this.at, true );
		this.at += 4;
		return value;
	}

	i64() {
		this.need( 8 );
		const value = Number( this.view.getBigInt64( this.at, true ) );
		this.at += 8;
		return value;
	}

	str() {
		const length = this.u16();
		this.need( length );
		const value = text.decode( this.bytes.subarray( this.at, this.at + length ) );
		this.at += length;
		return value;
	}

	done() {
		return this.at === this.bytes.length;
	}
}

/*
================
readCondition
================
*/
function readCondition( r: SnapshotReader ): AchievementCondition {
	r.need( CONDITION_FIXED_BYTES );
	const id = r.u32(), kind = r.u8(), detail = r.u32(), required = r.u32(), progress = r.u32();
	return { id, kind, detail, required, progress, label: r.str() };
}

/*
================
readReward
================
*/
function readReward( r: SnapshotReader ): AchievementReward {
	r.need( REWARD_FIXED_BYTES );
	const titleId = r.u32();
	return { titleId, format: r.str() };
}

/*
================
readRow
================
*/
function readRow( r: SnapshotReader ): AchievementRow {
	r.need( ROW_FIXED_BYTES );
	const id = r.u32(), category = r.u8(), state = r.u8(), unlockLevel = r.u16();
	const startUnix = r.i64(), endUnix = r.i64();
	const name = r.str();
	const conditions: AchievementCondition[] = [];
	for ( let i = r.u8(); i > 0; i-- ) conditions.push( readCondition( r ) );
	const rewards: AchievementReward[] = [];
	for ( let i = r.u8(); i > 0; i-- ) rewards.push( readReward( r ) );
	return { id, category, state, unlockLevel, startUnix, endUnix, name, conditions, rewards };
}

/*
================
decodeAchievementSnapshot

The snapshot's rows, in the server's id order.
================
*/
export function decodeAchievementSnapshot( payload: Uint8Array ): AchievementRow[] {
	const r = new SnapshotReader( payload );
	const rows: AchievementRow[] = [];
	for ( let count = r.u16(); count > 0; count-- ) rows.push( readRow( r ) );
	if ( !r.done() ) throw new Error( "Invalid achievement snapshot tail" );
	return rows;
}

/*
================
createAchievementWindow
================
*/
export function createAchievementWindow() {
	let feed: AchievementWindowFeed | null = null;
	// Never reset: the HUD redraws on a rise, so a revision restarting
	// after a teleport would hide a later snapshot.
	let revision = 0;

	return {
		/*
================
receive

Consumes a snapshot frame; false for any other opcode. The snapshot
replaces the rows wholesale.
================
		*/
		receive( frame: WireFrame ): boolean {
			if ( frame.opcode !== OP_ACHIEVEMENT_WINDOW_SNAPSHOT ) return false;
			feed = { rows: decodeAchievementSnapshot( frame.payload ), revision: ++revision };
			return true;
		},
		current: () => feed,
		/*
================
clear

Drops the feed (keeps the revision, see above). The tab asks again
when it next opens.
================
		*/
		clear() {
			feed = null;
		}
	};
}
