/*
===========================================================================

chat-blocks.ts - the local chat block list and its validation

===========================================================================
*/

// The channels a blocked name is hidden on. 752800 filters 1 to 5 (all,
// whisper, GM, party, guild) and 11 (union). Port-only: 6 as well, because the
// closed beta's server sends ordinary chat there (chat.go ClosedBetaGlobalChat).
const BLOCKED_CHANNELS = [ 1, 2, 3, 4, 5, 6, 11 ] as const;

/*
================
chatBlockError

Local CIFChattingBlocking: 61C100 exact-case lookup, 61C770 validation.
================
*/
export function chatBlockError( name: string, names: readonly string[] ): string | null {
	if ( name.includes( "[" ) || name.includes( "]" ) || name.includes( "\0" ) ) {
		return "UIO_MSG_ERROR_CHARACTER_WRONGSTRING";
	}
	return names.includes( name ) ? "UIIT_MSG_COSPETERR_PETNAME_SUMENESS" : null;
}

/*
================
chatBlocks
================
*/
export function chatBlocks( value: unknown ): readonly string[] {
	if (
		!Array.isArray( value ) || value.some( n => typeof n !== "string" || !n || n.length > 13 ) ||
		value.some( ( n, i ) => chatBlockError( n, value.slice( 0, i ) ) )
	) throw Error( "Invalid local chatting block list" );
	return [ ...value ];
}

/*
================
chatIsBlocked
================
*/
export function chatIsBlocked( names: readonly string[], channel: number, name: string ): boolean {
	return BLOCKED_CHANNELS.some( c => c === channel ) && names.includes( name );
}
