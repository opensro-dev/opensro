/*
===========================================================================

messages.ts - status messages, filters and the guide-tip schedule

===========================================================================
*/
import { eligibleMessageTips, type MessageTip } from "@/engine/foundation/ui/message-tips";
import type { SystemNotice } from "@/engine/foundation/gameplay/system-notices";
import { noticeText } from "@/engine/foundation/ui/notice-text";

export { noticeText };

const HISTORY_LIMIT = 100;
const TIP_INTERVAL_MS = 60_000;
const STATUS_COLOR = 0xffdbc99b;
const TIP_COLOR = 0xffbacff2;
// Later clients also use unfiltered gold and red lines. Types 0-7
// keep the original beige and blue palette.
const STATUS_COLORS: Readonly<Record<number, number>> = {
	6: TIP_COLOR,
	8: 0xffffd953,
	9: 0xffff4a4a
};
const NATIVE_CATEGORIES = [ "", "gain", "fight", "status", "party", "game", "", "game" ];
const GAIN_KEYS = [ "UIIT_MSG_STATE_GAIN_EXP_NEW", "UIIT_MSG_STATE_LOSE_EXP_NEW", "UIIT_MSG_STATE_GET_SKILL_EXP" ];

interface StatusRow {
	value: string;
	category: string;
	colorArgb: number;
}

/*
================
guideString

6B7AB4 rejects an empty C string. 6B7B50 measures through its first terminator.
================
*/
const guideString = ( value: string ) => value.split( "\0", 1 )[0]!;

/*
================
statusCategory
================
*/
function statusCategory( key: string, nativeType?: number ): string {
	if ( nativeType !== undefined ) return NATIVE_CATEGORIES[nativeType] ?? "";
	return GAIN_KEYS.includes( key ) ? "gain" : "game";
}

/*
================
createHudMessages
================
*/
export function createHudMessages( choose: ( count: number ) => number, onAppend?: () => void ) {
	let due: number | null = null, sequence = 0;
	let rows: StatusRow[] = [];

	/*
	================
	appendRow

	Native 524FDC -> 523B70 -> 544E00 moves the status scrollbar to its
	end after a line is inserted. Trimming a full history also refreshes it.
	================
	*/
	function appendRow( row: StatusRow ) {
		rows.push( row );
		if ( rows.length > HISTORY_LIMIT ) rows.shift();
		onAppend?.();
	}

	return {
		/*
		================
		append
		================
		*/
		append( value: string, colorArgb = STATUS_COLOR ) {
			value = guideString( value );
			if ( value ) appendRow( { value, category: "game", colorArgb } );
		},
		/*
		================
		deadline
		================
		*/
		deadline: () => due ?? 0,
		/*
		================
		reset
		================
		*/
		reset() {
			due = null;
			sequence = 0;
			rows = [];
		},
		/*
		================
		step
		================
		*/
		step(
			now: number,
			tips: readonly MessageTip[],
			level: number,
			country: number | undefined,
			notices: readonly SystemNotice[],
			copy: ( key: string ) => string,
			guides = true,
			filters?: ReadonlySet<string>
		) {
			due ??= now + TIP_INTERVAL_MS;
			/*
			================
			project
			================
			*/
			const project = ( notice: SystemNotice ): StatusRow | null => {
				const group = statusCategory( notice.key, notice.nativeType );
				if ( notice.bannerOnly || group && filters && !filters.has( group ) ) return null;
				const value = guideString( noticeText( copy, notice ) );
				return value ?
					{
						value,
						category: group,
						colorArgb: notice.colorArgb ?? STATUS_COLORS[notice.nativeType ?? 0] ?? STATUS_COLOR
					} :
					null;
			};
			// 67A600 calls 6B7690 before insertion. Consume rejected sequences
			// so a later filter change leaves the history alone.
			for ( const notice of notices ) {
				if ( notice.sequence === undefined || notice.sequence <= sequence ) continue;
				sequence = notice.sequence;
				const row = project( notice );
				if ( row ) appendRow( row );
			}
			// 6875F0 timer 2 routes tips through 67A600. A suspended tab skips missed tips.
			if ( now >= due ) {
				due = now + TIP_INTERVAL_MS;
				const eligible = eligibleMessageTips( tips, level, country );
				if ( guides && eligible.length ) {
					const value = guideString( eligible[choose( eligible.length )]!.text );
					if ( value ) appendRow( { value, category: "", colorArgb: TIP_COLOR } );
				}
			}
			const unsequenced: StatusRow[] = [];
			for ( const notice of notices ) {
				if ( notice.sequence !== undefined ) continue;
				const row = project( notice );
				if ( row ) unsequenced.push( row );
			}
			return [ ...unsequenced, ...rows ];
		}
	};
}
