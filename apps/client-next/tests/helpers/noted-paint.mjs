/*
===========================================================================

noted-paint.mjs - a window's drawing, noted instead of drawn

A window under runtime/ui/hud draws through the painters it is handed.
painted runs one with painters that only note what they are asked for, so a
test needs no published pictures or fonts. node and layout make the authored
pages such a window reads.

===========================================================================
*/

const SCREEN = /** @type {const} */ ([ 0, 0, 1600, 900 ]);
// Where a painted window stands.
export const PLACED = [ 300, 200, 371, 440 ];
// What the two painters a window reads from return: its first quad, control,
// block and path, and its place.
const RETURNED = { beginWindow: [ 0, 0, 0, 0 ], windowOrigin: PLACED };
// Every letter of the noted text is this wide.
export const LETTER_WIDTH = 6;
// And every line this high.
export const LINE_HEIGHT = 12;

/*
================
node

An authored control named "N" and its id, unless more names it.
================
*/
export const node = ( id, more = {} ) => ({
	id,
	name: "N" + id,
	text: "T" + id,
	rect: [ id, 0, 100, 10 ],
	texture: "",
	client: [ 0, 0, 0, 0 ],
	...more
});

/*
================
layout
================
*/
export const layout = ( ...nodes ) => /** @type {any} */ (Object.fromEntries( nodes.map( n => [ n.name, n ] ) ));

/*
================
painted

Runs draw and returns what it returned, each painter's calls by name, the
authored texts by control id and the frame's published controls.
================
*/
export function painted( draw ) {
	/** @type {Record<string, any[]>} */ const calls = {};
	const painter = /** @type {any} */ (new Proxy( {}, {
		get: ( _, name ) => ( frame, ...rest ) => {
			(calls[String( name )] ??= []).push( name === "messageChrome" ? rest : rest.at( -1 ) );
			return RETURNED[String( name )];
		}
	} ));
	const frame = /** @type {any} */ ({
		w: SCREEN[2],
		h: SCREEN[3],
		full: SCREEN,
		white: [ 1, 1, 1, 1 ],
		quads: [],
		controls: [],
		blocks: [],
		paths: [],
		hover: null,
		pressed: null,
		copy: key => key,
		resources: { has: () => true, size: () => [ 16, 16 ] },
		text: {
			run: part => ({ width: part.length * LETTER_WIDTH }),
			boardHeight: () => LINE_HEIGHT,
			quads: ( value, rect ) => [ { value, rect } ]
		}
	});
	const result = draw( frame, painter );
	const texts = Object.fromEntries( (calls.authoredText ?? []).map( t => [ t.node.id, t.value ] ) );
	return { result, calls, frame, texts, control: id => frame.controls.find( c => c.id === id ) };
}
