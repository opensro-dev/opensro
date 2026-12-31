/** @param {readonly {gid:number, name?:string, pose:{regionId:number,x:number,y:number,z:number,angle:number}, board?:boolean,crew:readonly {gid:number,x:number,z:number,facing:number,walking:boolean}[]}[]} rows */
export function fleetPacket( rows ) {
	const b = Buffer.alloc( 4096 );
	let k = b.writeUInt16LE( rows.length );
	for ( const s of rows ) {
		k = b.writeUInt32LE( s.gid, k );
		const name = Buffer.from( s.name ?? "" );
		k = b.writeUInt16LE( name.length, k );
		k += name.copy( b, k );
		k = b.writeUInt16LE( s.pose.regionId, k );
		for ( const v of [ s.pose.x, s.pose.y, s.pose.z ] ) k = b.writeFloatLE( v, k );
		k = b.writeUInt16LE( s.pose.angle, k );
		k = b.writeUInt16LE( s.crew.length | (s.board ? 32768 : 0), k );
		for ( const m of s.crew ) {
			k = b.writeUInt32LE( m.gid, k );
			k = b.writeInt16LE( m.x, k );
			k = b.writeInt16LE( m.z, k );
			k = b.writeUInt16LE( (Math.round( m.facing * 128 / Math.PI ) & 255) | (m.walking ? 256 : 0), k );
		}
	}
	return b.subarray( 0, k );
}
