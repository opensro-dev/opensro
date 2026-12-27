/*
===========================================================================

record-control.ts - the round Record button and its timer pill

Port-only, custom. Shared by the bug reporter's clip (runtime/bug-report
dialog.ts) and the developer replay recorder (runtime/replay): a round
red Record button; while recording it becomes a pill with a pulsing dot,
the elapsed time against the cap, and a square Stop button. Styled by
bug-report.css (.sro-bug-record); a variant class tells the two apart.

===========================================================================
*/

const SECONDS_PER_MINUTE = 60;
const SECONDS_DIGITS = 2;

/*
================
RecordPhase
================
*/
export type RecordPhase = "idle" | "starting" | "recording" | "finishing";

/*
================
RecordControlHost

What the control's button asks for, and its words per phase: the
button's label and the pill's text outside recording.
================
*/
export interface RecordControlHost {
	record(): void;
	stop(): void;
	readonly labels: Readonly<Record<RecordPhase, string>>;
	readonly status: Readonly<Record<RecordPhase, string>>;
	// A class added beside .sro-bug-record, for a second control's look.
	readonly variant?: string;
}

/*
================
RecordControl
================
*/
export interface RecordControl {
	readonly element: HTMLElement;
	show( phase: RecordPhase, seconds: number, maxSeconds: number ): void;
	// A one-line message in the pill while idle, until the next press.
	message( text: string ): void;
}

/*
================
element
================
*/
function element<K extends keyof HTMLElementTagNameMap>( tag: K, className: string ): HTMLElementTagNameMap[K] {
	const node = document.createElement( tag );
	node.className = className;
	return node;
}

/*
================
minutes

Whole seconds as m:ss, the recording timer's format.
================
*/
export function minutes( seconds: number ): string {
	const value = Math.max( 0, Math.floor( seconds ) );
	const rest = String( value % SECONDS_PER_MINUTE ).padStart( SECONDS_DIGITS, "0" );
	return `${Math.floor( value / SECONDS_PER_MINUTE )}:${rest}`;
}

/*
================
createRecordControl

show() may run every frame: it writes the DOM only when the phase or the
whole second changes.
================
*/
export function createRecordControl( host: RecordControlHost, signal: AbortSignal ): RecordControl {
	const root = element( "div", host.variant ? `sro-bug-record ${host.variant}` : "sro-bug-record" );
	root.hidden = true;
	const time = element( "span", "sro-bug-record__time" );
	time.setAttribute( "role", "timer" );
	time.hidden = true;
	// The length limit after the elapsed time; a narrow window hides it
	// (bug-report.css).
	const limit = element( "span", "sro-bug-record__limit" );
	const button = element( "button", "sro-bug-record__button" );
	button.type = "button";
	button.append( element( "span", "sro-bug-record__icon" ) );
	root.append( time, button );
	let phase: RecordPhase = "idle", shown = "";
	button.addEventListener( "click", () => {
		button.blur();
		if ( phase === "idle" ) host.record();
		else if ( phase !== "finishing" ) host.stop();
	}, { signal } );
	show( "idle", 0, 0 );

	/*
	================
	show
	================
	*/
	function show( next: RecordPhase, seconds: number, maxSeconds: number ) {
		const whole = Math.floor( seconds );
		const key = `${next} ${whole} ${maxSeconds}`;
		if ( key === shown ) return;
		shown = key;
		phase = next;
		root.dataset.phase = next;
		button.title = host.labels[next];
		button.setAttribute( "aria-label", host.labels[next] );
		button.disabled = next === "finishing";
		time.hidden = next === "idle";
		time.textContent = next === "recording" ? minutes( whole ) : host.status[next];
		if ( next !== "recording" ) return;
		limit.textContent = ` / ${minutes( maxSeconds )}`;
		time.append( limit );
	}

	/*
	================
	message
	================
	*/
	function message( text: string ) {
		show( "idle", 0, 0 );
		shown = "";
		time.hidden = false;
		time.textContent = text;
	}

	return { element: root, show, message };
}
