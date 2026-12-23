/*
===========================================================================

native_definitions.go - the native parameter definition table

The parameter definitions the original game server loads at boot: every
parameter it keeps, laid out as 20-byte records of id, minimum, maximum,
fallback base and ignore sentinel. NativeDefinition answers a single
id's definition; element.go and graph.go evaluate with them.

Maintained by hand (#1701 leftover 2): the generated-file header this
file carried named a generator input that was never checked in, and no
generator exists in the tree, so nothing regenerates it.

===========================================================================
*/

package paramkeeper

const BerserkGain = 184 // hwir

// NativeDefinition reports the definition for one parameter id, and
// whether the id exists.
func NativeDefinition(id uint16) (Definition, bool) {
	switch id {
	case 0:
		return Definition{Minimum: 1, Maximum: 140, Base: 0, Ignore: 0}, true
	case 1:
		return Definition{Minimum: 0, Maximum: 9999999, Base: 0, Ignore: 0}, true
	case 2:
		return Definition{Minimum: 0, Maximum: 9999999, Base: 0, Ignore: 0}, true
	case 3:
		return Definition{Minimum: 0, Maximum: 2100000000, Base: 0, Ignore: 0}, true
	case 4:
		return Definition{Minimum: 0, Maximum: 2100000000, Base: 0, Ignore: 0}, true
	case 5:
		return Definition{Minimum: 0, Maximum: 9999999, Base: 0, Ignore: 0}, true
	case 6:
		return Definition{Minimum: 0, Maximum: 9999999, Base: 0, Ignore: 0}, true
	case 7:
		return Definition{Minimum: 0, Maximum: 10000, Base: 0, Ignore: 0}, true
	case 8:
		return Definition{Minimum: 0, Maximum: 10000, Base: 0, Ignore: 0}, true
	case 9:
		return Definition{Minimum: 0, Maximum: 65535, Base: 0, Ignore: 0}, true
	case 11:
		return Definition{Minimum: 0, Maximum: 65535, Base: 0, Ignore: 0}, true
	case 10:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: 0}, true
	case 12:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: 0}, true
	case 13:
		return Definition{Minimum: 0, Maximum: 9999999, Base: 0, Ignore: 0}, true
	case 14:
		return Definition{Minimum: 0, Maximum: 9999999, Base: 0, Ignore: 0}, true
	case 15:
		return Definition{Minimum: 0, Maximum: 9999999, Base: 0, Ignore: 0}, true
	case 16:
		return Definition{Minimum: 0, Maximum: 9999999, Base: 0, Ignore: 0}, true
	case 17:
		return Definition{Minimum: 0, Maximum: 9999999, Base: 0, Ignore: 0}, true
	case 18:
		return Definition{Minimum: 0, Maximum: 9999999, Base: 0, Ignore: 0}, true
	case 19:
		return Definition{Minimum: 0, Maximum: 9999999, Base: 0, Ignore: 0}, true
	case 20:
		return Definition{Minimum: 0, Maximum: 9999999, Base: 0, Ignore: 0}, true
	case 21:
		return Definition{Minimum: 0, Maximum: 9999999, Base: 0, Ignore: 0}, true
	case 22:
		return Definition{Minimum: 0, Maximum: 9999999, Base: 0, Ignore: 0}, true
	case 23:
		return Definition{Minimum: 0, Maximum: 9999999, Base: 0, Ignore: -1}, true
	case 24:
		return Definition{Minimum: 0, Maximum: 9999999, Base: 0, Ignore: -1}, true
	case 25:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: 0}, true
	case 26:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: 0}, true
	case 27:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: 0}, true
	case 28:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: 0}, true
	case 29:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: 0}, true
	case 30:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: 0}, true
	case 31:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: 0}, true
	case 32:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: 0}, true
	case 33:
		return Definition{Minimum: 0, Maximum: 9999999, Base: 0, Ignore: 0}, true
	case 34:
		return Definition{Minimum: 0, Maximum: 1000, Base: 100, Ignore: 0}, true
	case 35:
		return Definition{Minimum: 0, Maximum: 1000, Base: 100, Ignore: 0}, true
	case 36:
		return Definition{Minimum: 0, Maximum: 1000, Base: 100, Ignore: 0}, true
	case 37:
		return Definition{Minimum: 0, Maximum: 1000, Base: 100, Ignore: 0}, true
	case 38:
		return Definition{Minimum: 0, Maximum: 1000, Base: 0, Ignore: 0}, true
	case 39:
		return Definition{Minimum: 0, Maximum: 1000, Base: 0, Ignore: 0}, true
	case 40:
		return Definition{Minimum: 0, Maximum: 1000, Base: 0, Ignore: 0}, true
	case 41:
		return Definition{Minimum: 0, Maximum: 1000, Base: 0, Ignore: 0}, true
	case 42:
		return Definition{Minimum: 0, Maximum: 1000, Base: 0, Ignore: 0}, true
	case 43:
		return Definition{Minimum: 0, Maximum: 1000, Base: 0, Ignore: 0}, true
	case 44:
		return Definition{Minimum: 0, Maximum: 1000, Base: 0, Ignore: 0}, true
	case 45:
		return Definition{Minimum: 0, Maximum: 1000, Base: 0, Ignore: 0}, true
	case 46:
		return Definition{Minimum: 0, Maximum: 1000, Base: 0, Ignore: 0}, true
	case 47:
		return Definition{Minimum: 0, Maximum: 1000, Base: 0, Ignore: 0}, true
	case 48:
		return Definition{Minimum: 0, Maximum: 1000, Base: 0, Ignore: 0}, true
	case 49:
		return Definition{Minimum: 0, Maximum: 1000, Base: 0, Ignore: 0}, true
	case 58:
		return Definition{Minimum: 0, Maximum: 1000, Base: 0, Ignore: -1}, true
	case 59:
		return Definition{Minimum: 0, Maximum: 1000, Base: 0, Ignore: -1}, true
	case 50:
		return Definition{Minimum: 0, Maximum: 1000, Base: 100, Ignore: -1}, true
	case 51:
		return Definition{Minimum: 0, Maximum: 1000, Base: 100, Ignore: -1}, true
	case 52:
		return Definition{Minimum: 0, Maximum: 9999999, Base: 0, Ignore: 0}, true
	case 53:
		return Definition{Minimum: 0, Maximum: 9999999, Base: 0, Ignore: 0}, true
	case 54:
		return Definition{Minimum: 0, Maximum: 9999999, Base: 0, Ignore: 0}, true
	case 55:
		return Definition{Minimum: 0, Maximum: 9999999, Base: 0, Ignore: 0}, true
	case 56:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: -1}, true
	case 57:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: -1}, true
	case 128:
		return Definition{Minimum: 0, Maximum: 1000, Base: 0, Ignore: 0}, true
	case 129:
		return Definition{Minimum: 0, Maximum: 1000, Base: 0, Ignore: 0}, true
	case 130:
		return Definition{Minimum: 0, Maximum: 1000, Base: 0, Ignore: 0}, true
	case 131:
		return Definition{Minimum: 0, Maximum: 1000, Base: 0, Ignore: 0}, true
	case 132:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: 0}, true
	case 133:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: 0}, true
	case 134:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: 0}, true
	case 135:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: 0}, true
	case 136:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: 0}, true
	case 137:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: 0}, true
	case 138:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: 0}, true
	case 139:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: 0}, true
	case 140:
		return Definition{Minimum: 0, Maximum: 1000, Base: 100, Ignore: 0}, true
	case 141:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: 0}, true
	case 143:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: 0}, true
	case 144:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: 0}, true
	case 170:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: 0}, true
	case 171:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: 0}, true
	case 145:
		return Definition{Minimum: 0, Maximum: 9999999, Base: 0, Ignore: 0}, true
	case 146:
		return Definition{Minimum: 0, Maximum: 9999999, Base: 0, Ignore: 0}, true
	case 147:
		return Definition{Minimum: 0, Maximum: 9999999, Base: 0, Ignore: 0}, true
	case 148:
		return Definition{Minimum: 0, Maximum: 9999999, Base: 0, Ignore: 0}, true
	case 149:
		return Definition{Minimum: 0, Maximum: 9999999, Base: 0, Ignore: 0}, true
	case 150:
		return Definition{Minimum: 0, Maximum: 9999999, Base: 0, Ignore: 0}, true
	case 169:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: -1}, true
	case 256:
		return Definition{Minimum: 0, Maximum: 1000, Base: 0, Ignore: -1}, true
	case 257:
		return Definition{Minimum: 0, Maximum: 1000, Base: 0, Ignore: -1}, true
	case 60:
		return Definition{Minimum: 0, Maximum: 9999999, Base: 0, Ignore: 0}, true
	case 258:
		return Definition{Minimum: 0, Maximum: 1000, Base: 0, Ignore: -1}, true
	case 172:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: 0}, true
	case 173:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: 0}, true
	case 174:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: 0}, true
	case 175:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: 0}, true
	case 176:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: 0}, true
	case 177:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: 0}, true
	case 178:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: 0}, true
	case 179:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: 0}, true
	case 180:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: 0}, true
	case 181:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: 0}, true
	case 182:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: 0}, true
	case 189:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: 0}, true
	case 190:
		return Definition{Minimum: 0, Maximum: 999999, Base: 0, Ignore: 0}, true
	case 191:
		return Definition{Minimum: 0, Maximum: 999999, Base: 0, Ignore: 0}, true
	case 192:
		return Definition{Minimum: 0, Maximum: 999999, Base: 0, Ignore: 0}, true
	case 193:
		return Definition{Minimum: 0, Maximum: 999999, Base: 0, Ignore: 0}, true
	case 183:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: 0}, true
	case BerserkGain:
		return Definition{Minimum: 0, Maximum: 1000, Base: 0, Ignore: 0}, true
	case 185:
		return Definition{Minimum: 0, Maximum: 9999999, Base: 0, Ignore: 0}, true
	case 186:
		return Definition{Minimum: 0, Maximum: 1000, Base: 0, Ignore: 0}, true
	case 202:
		return Definition{Minimum: 0, Maximum: 1000, Base: 0, Ignore: 0}, true
	case 187:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: 0}, true
	case 188:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: 0}, true
	case 259:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: 0}, true
	case 194:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: 0}, true
	case 195:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: 0}, true
	case 196:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: 0}, true
	case 197:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: 0}, true
	case 198:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: 0}, true
	case 199:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: 0}, true
	case 200:
		return Definition{Minimum: 0, Maximum: 100, Base: 0, Ignore: 0}, true
	}
	return Definition{}, false
}
