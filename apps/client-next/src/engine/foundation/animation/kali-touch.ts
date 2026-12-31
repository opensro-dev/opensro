// Screen space uses the same fixed composition and short-axis FOV as kaliCamera.
export const parlorFov = .58;
export function silkTarget( x: number, y: number, width: number, height: number ) {
	const scale = Math.min( width, height ) / (2 * Math.tan( parlorFov / 2 ) * 22.3);
	if ( !(scale > 0) ) return -1;
	const u = (x - width / 2) / scale - .11, v = (y - height / 2) / scale - .25;
	const side = u < 0 ? 0 : 1;
	return ((Math.abs( u ) - .59) / .56) ** 2 + (v / .55) ** 2 <= 1 ? side : -1;
}

export function createSilkTouch() {
	// Keep the impulse clock independent of the four-second pose loop.
	const impacts = [ -Infinity, -Infinity ];
	function reset() {
		impacts.fill( -Infinity );
	}
	function tap( side: number, now: number ) {
		if ( (side !== 0 && side !== 1) || now - impacts[side]! < .16 ) return;
		impacts[side] = now;
	}
	function offset( side: number, now: number ) {
		const t = now - impacts[side]!;
		if ( t < 0 || t >= 1.35 ) return 0;
		return -.235 * Math.sin( 19 * t ) * Math.exp( -4.6 * t ) * Math.min( 1, (1.35 - t) * 5 );
	}
	return { tap, reset, sample: ( now: number ) => [ offset( 0, now ), offset( 1, now ) ] as const };
}
