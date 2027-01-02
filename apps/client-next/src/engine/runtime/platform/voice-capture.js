// AudioWorklet runs at the voice context's 16 kHz rate. Send only complete blocks.
class TableMicrophone extends AudioWorkletProcessor {
	samples = new Uint8Array( 1024 );
	index = 0;
	process( inputs ) {
		const channel = inputs[0]?.[0];
		if ( !channel ) return true;
		for ( const x of channel ) {
			const level = Math.log1p( 255 * Math.min( 1, Math.abs( x ) ) ) / Math.log( 256 );
			this.samples[this.index++] = 128 + Math.round( 127 * Math.sign( x ) * level );
			if ( this.index === 1024 ) {
				this.port.postMessage( this.samples );
				this.index = 0;
			}
		}
		return true;
	}
}
registerProcessor( "table-mic", TableMicrophone );
