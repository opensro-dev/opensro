/*
===========================================================================

macro-scroll-layouts.mjs - in-memory v1.696 Macro authoring fixture

===========================================================================
*/
/*
================
scrollLayouts

Serve the authored control IDs with synthetic geometry so the real later
renderer and wheel dispatch run even without the optional v1.696 pack.
================
*/
export function scrollLayouts() {
	const encode = value => new TextEncoder().encode( JSON.stringify( value ) );
	const layout = ( name, rect, entries ) => {
		const node = ( key, rect, parent, children ) => ({
			key,
			id: Number( key.split( "/" ).at( -1 ) ),
			rect,
			parent,
			children,
			type: key.endsWith( "/40/44" ) ? 11 : 0, // RES_LAYOUT_TYPE_CHECKBOX; the hit belongs to this child.
			className: "",
			frame: "",
			texture: "",
			text: "",
			color: 0,
			flags: 0,
			rootWord: 0
		});
		const root = "1";
		const parent = key => key.includes( "/" ) ? key.slice( 0, key.lastIndexOf( "/" ) ) : root;
		const children = key =>
			entries.map( ( [child] ) => String( child ) ).filter( child => parent( child ) === key );
		return encode( {
			format: "res-ui-layout",
			version: 1,
			name,
			root,
			controls: [
				node( root, rect, null, children( root ) ),
				...entries.map( ( [key, box] ) =>
					node( String( key ), box, parent( String( key ) ), children( String( key ) ) )
				)
			]
		} );
	};
	const cells = ( start, count, x, y ) =>
		Array.from( { length: count }, ( _, i ) => [
			start + i,
			[ x + (i % 8) * 36, y + Math.floor( i / 8 ) * 36, 32, 32 ]
		] );
	const shell = [ 3, 4, 5, 6, 7, 11 ].map( ( key, i ) => [ key, [ 20 + i * 70, 32, 60, 24 ] ] );
	shell.push( [ 95, [ 20, 100, 660, 240 ] ] );
	const page = [
		[ 243, [ 10, 0, 60, 24 ] ],
		[ 244, [ 80, 0, 60, 24 ] ],
		[ 42, [ 10, 30, 288, 180 ] ],
		[ 21, [ 298, 30, 16, 180 ] ],
		[ 49, [ 340, 40, 288, 108 ] ],
		[ 37, [ 628, 40, 16, 108 ] ],
		[ 17, [ 340, 170, 32, 32 ] ],
		[ 18, [ 380, 170, 32, 32 ] ],
		...cells( 116, 40, 10, 30 ),
		...cells( 160, 24, 340, 40 )
	];
	const hunt = [ [ 46, [ 10, 0, 100, 24 ] ], [ 713, [ 0, 0, 660, 240 ] ], [ "713/97", [ 0, 30, 660, 200 ] ], [
		"713/100",
		[ 640, 30, 16, 200 ]
	] ];
	for ( let i = 0; i < 5; i++ ) {
		const row = `713/97/${57 + i}`, y = 30 + i * 36;
		hunt.push(
			[ row, [ 0, y, 640, 30 ] ],
			[ row + "/20", [ 10, y, 220, 28 ] ],
			[ row + `/20/${51 + i}`, [ 12, y, 200, 24 ] ],
			[ row + "/40", [ 230, y, 400, 28 ] ],
			[ row + "/40/44", [ 230, y, 350, 24 ] ]
		);
	}
	return {
		"/assets/data/res-ui-v1696/index.json": encode( { layouts: [ "macro_1", "macro_2", "macro_3" ] } ),
		"/assets/data/res-ui-v1696/macro_start.json": { absent: true },
		"/assets/data/res-ui-v1696/macro_1.json": layout( "macro_1", [ 0, 0, 700, 360 ], shell ),
		"/assets/data/res-ui-v1696/macro_2.json": layout( "macro_2", [ 0, 0, 660, 240 ], page ),
		"/assets/data/res-ui-v1696/macro_3.json": layout( "macro_3", [ 0, 0, 660, 240 ], hunt )
	};
}
