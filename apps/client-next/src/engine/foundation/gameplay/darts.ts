// Black Gull house rules. Coordinates are fractions of the double ring radius.
export const sectors = [ 20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5 ] as const;
export function throwAt( x: number, y: number ) {
	const r = Math.hypot( x, y ) * 170;
	const n = sectors[(Math.floor( Math.atan2( x, -y ) * 10 / Math.PI + .5 ) + 20) % 20]!;
	const mult = r >= 162 ? 2 : r >= 99 && r <= 107 ? 3 : 1;
	if ( r > 170 ) return { points: 0, double: false, label: "Miss" };
	if ( r <= 6.35 ) return { points: 50, double: true, label: "Bull" };
	if ( r <= 15.9 ) return { points: 25, double: false, label: "25" };
	return { points: n * mult, double: mult === 2, label: (mult === 3 ? "T" : mult === 2 ? "D" : "") + n };
}
export function visit( start: number, darts: ReturnType<typeof throwAt>[] ) {
	let left = start;
	for ( const dart of darts ) {
		left -= dart.points;
		if ( left < 2 ) {
			const win = left === 0 && dart.double;
			return {
				left: win ? 0 : start,
				done: true,
				win,
				bust: !win,
				quest: win && start === 69 && darts.length === 3
			};
		}
	}
	return {
		left,
		done: darts.length === 3,
		win: false,
		bust: false,
		quest: darts.length === 3 && start - left === 69
	};
}

export type Sailor = { GID: number; Name: string; Seated?: boolean; };
export type RecordRow = {
	Name: string;
	Best: number;
	Wins: number;
	Losses: number;
	Secret: boolean;
	Finished: boolean;
};
export type Round = {
	Players: Sailor[];
	Scores: number[];
	Legs: [number, number];
	LegWon: boolean;
	Turn: number;
	Count: number;
	Visit: number;
	Hits: { X: number; Y: number; Label: string; Points: number; }[] | null;
	Serial: number;
	Thrower: number;
	Result: string;
};
export type Hall = {
	Room: number;
	Deadline?: number;
	People: Sailor[];
	Game: Round | null;
	Invite: { From: number; To: number; } | null;
	Host?: Sailor | null;
	Mine: RecordRow;
	Solo: RecordRow[] | null;
	Pvp: RecordRow[] | null;
};
export const op = {
	host: 227,
	join: 228,
	solo: 230,
	invite: 231,
	accept: 232,
	decline: 233,
	leave: 234,
	throw: 235
} as const;
export function shotData( x: number, y: number ) {
	const word = ( v: number ) => Math.round( Math.max( -3, Math.min( 3, v ) ) * 10000 ) & 65535;
	return (word( x ) | word( y ) << 16) >>> 0;
}
// A short compression and a slower return. The reticle shows the actual landing point.
export function aimOffset( now: number, held: number ) {
	const power = Math.min( 1, held / 1100 );
	const sway = .087 + Math.max( 0, held - 950 ) * .00008;
	return {
		x: sway * (Math.sin( now * .0067 ) + .62 * Math.cos( now * .011 )),
		y: sway * (Math.sin( now * .0054 ) + .7 * Math.sin( now * .0092 )) + .66 * (.60 - power),
		power
	};
}
