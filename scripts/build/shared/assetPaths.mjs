import path from "node:path";

/**
 * Native asset-path case folding: ASCII A-Z only. The client's paths are
 * CP949 byte strings and its pk2 lookup folds only ASCII letters; Unicode
 * toLowerCase() would also fold Latin-1/Hangul-adjacent code points and, on a
 * CP949 name carried as Latin-1, rewrite bytes (0xC1 'Á' -> 0xE1 'á'). That
 * turned `중심벽.ddj` into the unresolvable `áß½éº®.png` (2026-09-23).
 */
export function foldAssetCase( value ) {
	return String( value ).replace( /[A-Z]+/g, ( letters ) => letters.toLowerCase() );
}

/** Canonical case-insensitive native asset identity below an extracted root. */
export function normalizeAssetPath( value ) {
	return foldAssetCase(
		String( value ?? "" )
			.trim()
			.replaceAll( "\\", "/" )
			.replace( /\/+/g, "/" )
			.replace( /^\/+/, "" )
	);
}

/** Canonical browser-public path: forward slashes and exactly one leading slash. */
export function normalizePublicPath( value ) {
	return `/${String( value ).replaceAll( "\\", "/" ).replace( /^\/+/, "" )}`.replace( /\/{2,}/g, "/" );
}

/**
 * Asset-pack boundary: public paths outside the pack index's own subtree
 * are never admissible. The default index's subtree is /assets; the HD
 * set's own index (#2061) names its /hd root explicitly.
 */
export function normalizePublicAssetPath( value, root = "/assets" ) {
	const normalized = normalizePublicPath( value );
	if ( !normalized.startsWith( root + "/" ) ) {
		throw new Error( `Asset packs only accept public ${root} paths, got ${value}` );
	}
	return normalized;
}

/** Convert a disk path below a public root to a browser-facing path. */
export function toPublicPath( filePath, publicRoot, options = {} ) {
	const relative = path.relative( publicRoot, filePath ).replaceAll( "\\", "/" );
	return options.leadingSlash === false ? relative : `/${relative}`;
}

/**
 * Refuse a target outside root (or root itself): every generated-tree write or
 * removal names the root it must stay below.
 */
export function assertInsideRoot( root, target, label ) {
	const relative = path.relative( path.resolve( root ), path.resolve( target ) );
	if ( !relative || relative.startsWith( ".." ) || path.isAbsolute( relative ) ) {
		throw new Error( `${label} must stay below ${root}, got ${target}` );
	}
}

/** Resolve a public path to its file below publicRoot, refusing escapes. */
export function containedPublicFile( publicRoot, publicPath, root = "/assets" ) {
	// The subtree root itself is a valid root to list; anything else must
	// sit below it.
	const normalized = normalizePublicPath( publicPath );
	if ( normalized !== root ) normalizePublicAssetPath( normalized, root );
	const file = path.resolve( publicRoot, normalized.slice( 1 ) );
	assertInsideRoot( publicRoot, file, `public path ${publicPath}` );
	return file;
}

/** Resolve a browser-public path below a caller-selected public root. */
export function publicPathToFile( publicPath, publicRoot ) {
	return path.join( publicRoot, ...normalizePublicPath( publicPath ).slice( 1 ).split( "/" ) );
}

// The file type every archive image publishes as: the native block or
// BGRA container (textures/gameImages.mjs gameImageTexture). The client
// names it through one owner (foundation/assets/native-image-path.ts).
export const NATIVE_IMAGE_SUFFIX = ".texture";

/**
 * Map an archive image reference to its browser path (NATIVE_IMAGE_SUFFIX).
 * Relative extracted paths are case-folded like the game asset resolver while
 * the on-disk extracted-folder name keeps its published casing.
 */
export function toPublicImagePath(
	extractedSubfolder,
	relativePath,
	{ basename = false, replaceExtension = true } = {}
) {
	const folder = String( extractedSubfolder )
		.replaceAll( "\\", "/" )
		.replace( /^\/+|\/+$/g, "" );
	let imagePath = foldAssetCase(
		String( relativePath )
			.replaceAll( "\\", "/" )
			.replace( /\/+/g, "/" )
			.replace( /^\/+/, "" )
	);
	if ( basename ) imagePath = imagePath.split( "/" ).at( -1 ) ?? "";
	if ( replaceExtension ) imagePath = imagePath.replace( /\.[^/.]+$/, NATIVE_IMAGE_SUFFIX );
	return normalizePublicPath( `/assets/images/${folder}/${imagePath}` );
}
