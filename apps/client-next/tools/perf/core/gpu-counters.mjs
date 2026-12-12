/*
===========================================================================

gpu-counters.mjs - WebGPU command counts per frame, for --counts

countGpuCommands is a page start-up hook installed after the frame probe
(frame-probe.mjs instrument): it wraps the WebGPU entry points so each
draw, bind group, pipeline, pass, dispatch, upload and submit counts into
the probe's per-frame tally, and installs the character batch census.
Counting slows the frame, so a counted run's timings are not comparable.
The function is serialized into the page, so it holds every constant and
helper it uses.

===========================================================================
*/

/*
================
countGpuCommands

Counts WebGPU commands into target's frame probe tally (__benchTally).
Bundle recording and playback are distinct costs: a bundle's commands are
charged on every execution, in that execution's frame. Only command counts
are retained, never resource handles.
================
*/
export function countGpuCommands( { target = globalThis } = {} ) {
	// Serialized into the page: its constants live here, at the top.
	// The batch variant fragments the census names; a batch with none is plain.
	const BATCH_REASONS = [ "cloth", "modifier", "glow", "fade", "tint", "light", "deferred" ];
	const PLAIN_BATCH = "plain";
	// The draw entry points of a pass and of a bundle encoder.
	const DRAW_METHODS = [ "draw", "drawIndexed", "drawIndirect", "drawIndexedIndirect" ];
	// A bundle's recorded commands charged again when it executes.
	const BUNDLE_KEYS = [ "draws", "pipelines", "bind groups" ];
	// The pass whose draws are shadow silhouettes.
	const SHADOW_PASS_LABEL = "character-shadow-generate";
	// writeBuffer( buffer, offset, data, dataOffset, size ): the argument
	// slots of the data, its element offset and its element count.
	const WRITE_DATA = 2, WRITE_DATA_OFFSET = 3, WRITE_SIZE = 4;

	const tally = target.__benchTally;
	const encoderCommands = new WeakMap(), bundleCommands = new WeakMap(), shadowPasses = new WeakSet();

	/*
	================
	add
	================
	*/
	function add( key, value ) {
		tally[key] = (tally[key] ?? 0) + value;
	}

	/*
	================
	characterBatch

	Reasons overlap. The combination bucket is exclusive, while a fragment
	bucket answers how much submitted work carries that particular split.
	Never retain model IDs, actor IDs or animation revisions as tally keys.
	================
	*/
	function characterBatch( variant, actors, draws ) {
		const fragments = variant.split( "\0" ).filter( Boolean ).map( value => value.split( ":" )[0] );
		const reasons = BATCH_REASONS.filter( value => fragments.includes( value ) );
		if ( !reasons.length ) reasons.push( PLAIN_BATCH );
		for ( const key of [ "all", "combination:" + reasons.join( "+" ), ...reasons ] ) {
			add( "character-batch groups " + key, 1 );
			add( "character-batch actors " + key, actors );
			add( "character-batch draws " + key, draws );
		}
	}

	/*
	================
	writtenBytes

	The bytes one writeBuffer call uploads.
	================
	*/
	function writtenBytes( args ) {
		const data = args[WRITE_DATA], elementBytes = data.BYTES_PER_ELEMENT ?? 1;
		if ( args[WRITE_SIZE] !== undefined ) return args[WRITE_SIZE] * elementBytes;
		return data.byteLength - (args[WRITE_DATA_OFFSET] ?? 0) * elementBytes;
	}

	/*
	================
	noteBundleCommand

	One more command of kind recorded on a bundle encoder.
	================
	*/
	function noteBundleCommand( encoder, kind ) {
		const commands = encoderCommands.get( encoder ) ?? {};
		commands[kind] = (commands[kind] ?? 0) + 1;
		encoderCommands.set( encoder, commands );
	}

	/*
	================
	countCall

	One wrapped call on encoder: its count, a shadow silhouette draw, a
	shadow pass begun, a bundle command recorded, the bytes uploaded.
	================
	*/
	function countCall( encoder, site, args, result ) {
		const key = site.key ?? site.name;
		tally[key] = (tally[key] ?? 0) + 1;
		if ( site.key === "dispatches" && encoder.label === "index-cull" ) add( "terrain dispatches", 1 );
		if ( site.key === "pass draws" && shadowPasses.has( encoder ) ) add( "shadow silhouette draws", 1 );
		if ( site.name === "beginRenderPass" && args[0]?.label === SHADOW_PASS_LABEL ) shadowPasses.add( result );
		if ( site.bundleKey ) noteBundleCommand( encoder, site.bundleKey );
		if ( site.bundleKey === "draws" ) add( "recorded " + site.name, 1 );
		if ( site.name === "writeBuffer" ) add( "writeBuffer bytes", writtenBytes( args ) );
	}

	/*
	================
	counted

	original wrapped so each call is counted (countCall) after it runs.
	================
	*/
	function counted( original, site ) {
		return function( ...args ) {
			const result = original.apply( this, args );
			countCall( this, site, args, result );
			return result;
		};
	}

	/*
	================
	wrap

	Counts names of prototype under key (else each name), and as bundleKey
	commands of a bundle encoder.
	================
	*/
	function wrap( prototype, names, key, bundleKey ) {
		for ( const name of names ) {
			const original = prototype?.[name];
			if ( typeof original === "function" ) prototype[name] = counted( original, { name, key, bundleKey } );
		}
	}

	/*
	================
	chargeBundle

	An executed bundle's recorded commands, charged to this frame.
	================
	*/
	function chargeBundle( bundle ) {
		const commands = bundleCommands.get( bundle );
		add( "bundles executed", 1 );
		if ( !commands ) {
			add( "untracked bundles executed", 1 );
			return;
		}
		for ( const key of BUNDLE_KEYS ) add( "bundle " + key + " executed", commands[key] ?? 0 );
	}

	/*
	================
	wrapBundleFinish

	A finished bundle keeps its encoder's recorded command counts.
	================
	*/
	function wrapBundleFinish( prototype ) {
		const finish = prototype?.finish;
		if ( !finish ) return;
		prototype.finish = function( ...args ) {
			const bundle = finish.apply( this, args );
			bundleCommands.set( bundle, { ...(encoderCommands.get( this ) ?? {}) } );
			encoderCommands.delete( this );
			return bundle;
		};
	}

	/*
	================
	wrapBundlePlayback

	WebGPU accepts an iterable; it is materialized once, so a generator is
	not consumed by counting before the actual API receives it.
	================
	*/
	function wrapBundlePlayback( prototype ) {
		const executeBundles = prototype?.executeBundles;
		if ( !executeBundles ) return;
		prototype.executeBundles = function( bundles ) {
			const submitted = Array.from( bundles );
			const result = executeBundles.call( this, submitted );
			add( "executeBundles", 1 );
			for ( const bundle of submitted ) chargeBundle( bundle );
			return result;
		};
	}

	target.__worldProbeFrameProfiler.characterBatch = characterBatch;
	const pass = target.GPURenderPassEncoder?.prototype, bundle = target.GPURenderBundleEncoder?.prototype;
	wrap( pass, DRAW_METHODS, "pass draws" );
	wrap( pass, [ "setBindGroup" ], "pass bind groups" );
	wrap( pass, [ "setPipeline" ], "pass pipelines" );
	wrap( bundle, DRAW_METHODS, "bundle draws recorded", "draws" );
	wrap( bundle, [ "setPipeline" ], "bundle pipelines recorded", "pipelines" );
	wrap( bundle, [ "setBindGroup" ], "bundle bind groups recorded", "bind groups" );
	wrapBundleFinish( bundle );
	wrapBundlePlayback( pass );
	const compute = target.GPUComputePassEncoder?.prototype;
	wrap( compute, [ "dispatchWorkgroups", "dispatchWorkgroupsIndirect" ], "dispatches" );
	wrap( compute, [ "setBindGroup" ], "compute bind groups" );
	wrap( target.GPUDevice?.prototype, [ "createRenderBundleEncoder" ], "bundles recorded" );
	wrap( target.GPUQueue?.prototype, [ "writeBuffer" ] );
	wrap( target.GPUQueue?.prototype, [ "writeTexture" ] );
	wrap( target.GPUQueue?.prototype, [ "submit" ] );
	wrap( target.GPUDevice?.prototype, [ "createBindGroup", "createBuffer", "createCommandEncoder" ] );
	wrap( target.GPUCommandEncoder?.prototype, [ "beginRenderPass", "beginComputePass" ], "passes" );
}
