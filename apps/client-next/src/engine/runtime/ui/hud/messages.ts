/*
===========================================================================

messages.ts - status messages, filters and the guide-tip schedule

===========================================================================
*/
import { eligibleMessageTips, type MessageTip } from "@/engine/foundation/ui/message-tips";
import { EVENT_NOTICE_COLOR_ARGB, type SystemNotice } from "@/engine/foundation/gameplay/system-notices";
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
	9: EVENT_NOTICE_COLOR_ARGB
};
// Only typed catalogue keys drive special colours. Player text and translated
// prose cannot impersonate announcements. Explicit channel colours win.
const EVENT_INFO = 0xff81d7ff;
const EVENT_SUCCESS = 0xff72f1c0;
const EVENT_REWARD = STATUS_COLORS[8]!;
const MATCH_KEY = /^UIIT_(?:MSG|MGS)_(?:FLAGWAR|ARENA)_/;
const MATCH_ALERT =
	/(?:_ERR|_ERORR|_FAIL|_CANT_|_CANCEL|_TOO_SMALL|_UNKNOWN_USER|_NOT_ENOUGH_|_ALREADY_|_NO_WORLD|_NOT_ENTER|_STANDBY_|_START_ALARM|_JOIN_WINDOW_COMPLETION$)/;
const MATCH_SUCCESS = /(?:_JOIN_SUCCES|_COMPLETION_DISPLAY|_MISSION_CLEAR|_GAME_WIN)$/;
const WORLD_ALERT = /^UIIT_MSG_(?:FORT_WAR_|FORT_(?:CAMP|STRUCTURE)_STATUS_DESTROY|QUEST_ROC_)/;
const WORLD_REWARD = /^UIIT_MSG_(?:APPEAR_|DEAD_|ANYONE_DEAD_|EVENT_051021_BADGEGAIN_|FORT_BATTLERANK_GRANT)/;
const NATIVE_CATEGORIES = [ "", "gain", "fight", "status", "party", "game", "", "game" ];
const GAIN_KEYS = [ "UIIT_MSG_STATE_GAIN_EXP_NEW", "UIIT_MSG_STATE_LOSE_EXP_NEW", "UIIT_MSG_STATE_GET_SKILL_EXP" ];

function statusColor( notice: SystemNotice ): number {
	const native = notice.colorArgb ?? STATUS_COLORS[notice.nativeType ?? 0];
	if ( native !== undefined ) return native;
	const key = notice.key;
	if ( WORLD_ALERT.test( key ) || key === "UIIT_TQ_F4_TELEPORT_CLOSE" ) return EVENT_NOTICE_COLOR_ARGB;
	if ( WORLD_REWARD.test( key ) || key === "UIIT_MGS_ARENA_SCORE_ACQUISITION" ) return EVENT_REWARD;
	if ( key === "UIIT_TQ_F4_TELEPORT_OPEN" ) return EVENT_INFO;
	if ( !MATCH_KEY.test( key ) ) return STATUS_COLOR;
	if ( MATCH_ALERT.test( key ) ) return EVENT_NOTICE_COLOR_ARGB;
	return MATCH_SUCCESS.test( key ) ? EVENT_SUCCESS : EVENT_INFO;
}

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
						colorArgb: statusColor( notice )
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
