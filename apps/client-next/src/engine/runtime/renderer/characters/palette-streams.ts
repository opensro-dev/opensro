/*
===========================================================================

palette-streams.ts - batch-owned palettes shared by exact bone bindings

Pose revisions own matrix contents. Appending an animation catalog changes
the GPU sampling source, not the binding layout or retained buffer identity.

===========================================================================
*/
import type { CharacterGpuSample, CharacterModel } from "@/engine/contracts/character";
import type { createCharacterPose } from "@/engine/foundation/animation/animation-pose";
import { paletteBindings } from "@/engine/foundation/animation/palette-bindings";
import type { GeometryCommands, GpuBonesRequest } from "../internal/gpu-contract";
// Floats in one palette matrix.
const PALETTE_FLOATS = 16;
// The diagonal words of a 4x4 matrix.
const IDENTITY_DIAGONAL = [ 0, 5, 10, 15 ] as const;

/*
================
Pose
================
*/
type Pose = ReturnType<typeof createCharacterPose>;

/*
================
Stream

One canonical binding's palettes: their words, each row's offset into them,
the poses and revisions they hold, and whether the CPU wrote them.
================
*/
type Stream = {
	primitive: CharacterModel["primitives"][number];
	data: Float32Array;
	offsets: Uint32Array;
	previous: Pose[];
	versions: number[];
	length: number;
	// data's first length words, the view the draw uploads: rebuilt only when
	// length changes, so a frame that uploads nothing allocates no view.
	words: Float32Array;
	revision: number;
	mappingChanged: boolean;
	cpuValid: boolean;
	// Which slots the GPU pass sampled when the stream last changed: their
	// bone transforms (device/animation.ts) hold the slot's pose.
	sampled: Uint8Array;
};

/*
================
createPaletteStreams

Exact pose identity and identical inverse-bind tables share a stream;
no clock quantization or sampled matrix comparison.
================
*/
export function createPaletteStreams( model: CharacterModel, capacity: number ) {
	const bindings = paletteBindings( model );
	const unique = new Map<Pose, number>(), ordered: Pose[] = [];
	const canonical = new Map<CharacterModel["primitives"][number], Stream>();
	const streams = model.primitives.map( primitive => {
		const key = bindings.get( primitive ) ?? primitive;
		let stream = canonical.get( key );
		if ( !stream ) {
			const data = new Float32Array( capacity * key.joints.length * PALETTE_FLOATS );
			stream = {
				primitive: key,
				data,
				offsets: new Uint32Array( capacity ),
				previous: [],
				versions: [],
				length: 0,
				words: data.subarray( 0, 0 ),
				revision: 0,
				mappingChanged: true,
				cpuValid: true,
				sampled: new Uint8Array( capacity )
			};
			canonical.set( key, stream );
		}
		return stream;
	} );
	// The stream whose GPU bone transforms place this batch's poses: the
	// first with joints (the skeletal pass refuses a jointless one).
	const boneStream = [ ...canonical.values() ].find( stream => stream.primitive.joints.length > 0 );
	// Why each pose of the last update drew without a palette: the GPU pass
	// refused it (gpuRefusal) or declined its batch. Reused every update.
	const refusals: string[] = [];
	// Each distinct pose's revision, and the request handed to the GPU pass:
	// both reused every update. A pose is its skeletal sample's owner, so
	// every stream of every batch drawing it shares one evaluation.
	const versions: number[] = [];
	// Each distinct pose's GPU sample (null for a refused or CPU pose),
	// read only on an update where a stream changed: a steady crowd's
	// clocked poses keep their revisions, so none is read.
	const samples: (CharacterGpuSample | null)[] = [];
	let request: GpuBonesRequest | undefined;
	/*
	================
	collect

	The distinct poses of a batch, in first-seen order.
	================
	*/
	function collect( poses: readonly Pose[] ) {
		unique.clear();
		ordered.length = 0;
		for ( const pose of poses ) {
			if ( unique.has( pose ) ) continue;
			unique.set( pose, ordered.length );
			ordered.push( pose );
		}
	}
	/*
	================
	changedSince

	Whether stream last held other poses, or other revisions of them.
	================
	*/
	function changedSince( stream: Stream ): boolean {
		if ( stream.previous.length !== ordered.length ) return true;
		for ( let i = 0; i < ordered.length; i++ ) {
			if ( stream.previous[i] !== ordered[i] || stream.versions[i] !== ordered[i]!.revision() ) return true;
		}
		return false;
	}
	/*
	================
	gpuStream

	Hands a changed stream's samples to the GPU pass. A refused pose's slot
	holds the identity palette, a pose with no clip its bind palette
	(writeUnsampled). A batch the pass declines (a rig or
	clip set past its limits, a budget, an invalid sample) is named, and
	every slot of it holds the identity palette: the stream's revision still
	advances, so its data is uploaded as it stands, and stale or zero words
	would draw a collapsed or old pose.
	================
	*/
	function gpuStream(
		stream: Stream,
		samples: readonly (CharacterGpuSample | null)[],
		gpu: NonNullable<GeometryCommands["prepareGpuBones"]>,
		source: CharacterModel
	) {
		const stride = stream.primitive.joints.length * PALETTE_FLOATS;
		stream.sampled.fill( 0 );
		for ( let i = 0; i < ordered.length; i++ ) {
			if ( samples[i] === null ) writeUnsampled( stream, ordered[i]!, i * stride );
		}
		// A stream whose every pose has no sample (a model with no clip
		// admitted) is its bind palette, just written: the pass has nothing
		// to sample and would decline it (#5658).
		if ( samples.every( sample => sample === null ) ) return;
		if ( gpu( bonesRequest( stream, samples, source ) ) ) {
			for ( let i = 0; i < ordered.length; i++ ) stream.sampled[i] = samples[i] === null ? 0 : 1;
			return;
		}
		refusals.push( "batch declined" );
		writeIdentity( stream.data, 0, ordered.length * stream.primitive.joints.length );
	}
	/*
	================
	writeUnsampled

	The slot of a pose the GPU pass does not sample. A pose with no clip
	admitted and no refusal is its model's bind pose (#5658): its own
	palette, evaluated once, since an identity palette drops the import
	adapter's root (the mirror and the native offset every joint carries),
	which drew a clip-less drop mirrored, inside out, and off its ground
	height. A refused pose keeps the identity palette: no CPU palette is
	built for drawing while a GPU pass exists.
	================
	*/
	function writeUnsampled( stream: Stream, pose: Pose, at: number ) {
		if ( pose.gpuRefusal() === null ) pose.palette( stream.primitive, stream.data, at );
		else writeIdentity( stream.data, at, stream.primitive.joints.length );
	}
	/*
	================
	bonesRequest

	The reused request for stream's GPU sampling at its next revision.
	================
	*/
	function bonesRequest(
		stream: Stream,
		samples: readonly (CharacterGpuSample | null)[],
		source: CharacterModel
	): GpuBonesRequest {
		request ??= {
			source: stream.data,
			model: source,
			primitive: stream.primitive,
			samples,
			owners: ordered,
			versions,
			revision: 0
		};
		request.source = stream.data;
		request.model = source;
		request.primitive = stream.primitive;
		request.samples = samples;
		request.revision = stream.revision + 1;
		return request;
	}
	/*
	================
	sampleAll

	Every distinct pose's revision, and with a GPU pass its sample and any
	refusal. A pose with no sample and no refusal is its model's bind pose
	(a model with no clips, animation-pose.ts gpuRefusal). True, for the
	caller's once-an-update flag.
	================
	*/
	function sampleAll( gpu: GeometryCommands["prepareGpuBones"] | undefined ): boolean {
		versions.length = ordered.length;
		samples.length = gpu ? ordered.length : 0;
		for ( let i = 0; i < ordered.length; i++ ) {
			versions[i] = ordered[i]!.revision();
			if ( gpu ) samples[i] = ordered[i]!.gpuSample();
		}
		for ( let i = 0; i < samples.length; i++ ) {
			const refusal = samples[i] === null ? ordered[i]!.gpuRefusal() : null;
			if ( refusal ) refusals.push( refusal );
		}
		return true;
	}
	/*
	================
	cpuStream

	The CPU reference: without a GPU pass (headless renderers and tests),
	each pose that changed since the stream last held it is paletted here.
	================
	*/
	function cpuStream( stream: Stream ) {
		const stride = stream.primitive.joints.length * PALETTE_FLOATS;
		for ( let i = 0; i < ordered.length; i++ ) {
			const pose = ordered[i]!;
			if ( stream.cpuValid && stream.previous[i] === pose && stream.versions[i] === pose.revision() ) continue;
			pose.palette( stream.primitive, stream.data, i * stride );
		}
	}
	/*
	================
	remember

	Records which poses and revisions stream now holds, and each row's offset.
	================
	*/
	function remember( stream: Stream, poses: readonly Pose[] ) {
		for ( let i = 0; i < ordered.length; i++ ) {
			stream.previous[i] = ordered[i]!;
			stream.versions[i] = ordered[i]!.revision();
		}
		stream.previous.length = stream.versions.length = ordered.length;
		stream.mappingChanged = false;
		for ( let i = 0; i < poses.length; i++ ) {
			const offset = unique.get( poses[i]! )! * stream.primitive.joints.length;
			if ( stream.offsets[i] === offset ) continue;
			stream.offsets[i] = offset;
			stream.mappingChanged = true;
		}
		stream.length = ordered.length * stream.primitive.joints.length * PALETTE_FLOATS;
		if ( stream.words.length !== stream.length ) stream.words = stream.data.subarray( 0, stream.length );
	}
	return {
		streams,
		/*
		================
		gpuSlot

		The slot of pose in this batch's GPU palettes, or -1 when the GPU pass
		did not sample it (a CPU pose, a refused or declined one, or a pose
		this batch does not hold). A sampled pose's bones are its skeletal
		sample's (device/animation.ts skeleton, keyed by the pose).
		================
		*/
		gpuSlot( pose: Pose ): number {
			const slot = unique.get( pose );
			if ( slot === undefined || !boneStream || !boneStream.sampled[slot] ) return -1;
			return boneStream.previous[slot] === pose ? slot : -1;
		},
		/*
		================
		gpuMatrix

		The first matrix of pose's slot in primitive p's GPU palette (its
		emitter bone, for a particle row), or -1 when this frame's GPU pass
		did not sample the pose there.
		================
		*/
		gpuMatrix( p: number, pose: Pose ): number {
			const stream = streams[p], slot = unique.get( pose );
			if ( !stream || slot === undefined || !stream.sampled[slot] || stream.previous[slot] !== pose ) return -1;
			return slot * stream.primitive.joints.length;
		},
		/*
		================
		update

		Use the current animation catalog for GPU admission while preserving the
		batch's original skeleton bindings, shared storage and palette revisions.
		Returns why each pose drew without a palette (empty when none did).
		================
		*/
		update(
			poses: readonly Pose[],
			gpu?: GeometryCommands["prepareGpuBones"],
			source: CharacterModel = model
		): readonly string[] {
			if ( poses.length > capacity ) throw Error( "Palette stream capacity exceeded" );
			refusals.length = 0;
			collect( poses );
			let sampled = false;
			for ( const stream of canonical.values() ) {
				const changed = changedSince( stream );
				if ( changed && !sampled ) sampled = sampleAll( gpu );
				if ( changed && gpu ) gpuStream( stream, samples, gpu, source );
				else if ( changed ) cpuStream( stream );
				if ( changed && !gpu ) stream.sampled.fill( 0 );
				if ( changed ) stream.cpuValid = !gpu;
				if ( changed ) stream.revision++;
				remember( stream, poses );
			}
			return refusals;
		}
	};
}

/*
================
writeIdentity

count identity matrices into data from at: the bind pose's palette.
================
*/
function writeIdentity( data: Float32Array, at: number, count: number ) {
	data.fill( 0, at, at + count * PALETTE_FLOATS );
	for ( let j = 0; j < count; j++ ) {
		for ( const diagonal of IDENTITY_DIAGONAL ) data[at + j * PALETTE_FLOATS + diagonal] = 1;
	}
}
