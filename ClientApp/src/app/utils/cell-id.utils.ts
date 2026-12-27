/**
 * Deterministic cell ids: UUIDv5 of `(entryId, columnId)` under a fixed namespace.
 * Implemented with a pure SHA-1 so it stays synchronous and dependency-free (the
 * test environment stubs `crypto.subtle.digest` with zero bytes).
 */

const textEncoder = new TextEncoder();

/** RFC 4122 DNS namespace, used as the fixed namespace for cell ids. */
export const CELL_ID_NAMESPACE = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';

function uuidToBytes(uuid: string): Uint8Array {
    const hex = uuid.replace(/-/g, '');
    const bytes = new Uint8Array(16);
    for (let index = 0; index < 16; index++) {
        bytes[index] = parseInt(hex.slice(index * 2, index * 2 + 2), 16);
    }
    return bytes;
}

function bytesToUuid(bytes: Uint8Array): string {
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function rotateLeft(value: number, bits: number): number {
    return ((value << bits) | (value >>> (32 - bits))) >>> 0;
}

function sha1(message: Uint8Array): Uint8Array {
    const bitLength = message.length * 8;
    const paddedLength = (((message.length + 8) >> 6) + 1) << 6;
    const padded = new Uint8Array(paddedLength);
    padded.set(message);
    padded[message.length] = 0x80;
    const paddedView = new DataView(padded.buffer);
    paddedView.setUint32(paddedLength - 8, Math.floor(bitLength / 0x100000000), false);
    paddedView.setUint32(paddedLength - 4, bitLength >>> 0, false);

    let h0 = 0x67452301;
    let h1 = 0xefcdab89;
    let h2 = 0x98badcfe;
    let h3 = 0x10325476;
    let h4 = 0xc3d2e1f0;
    const words = new Uint32Array(80);

    for (let offset = 0; offset < paddedLength; offset += 64) {
        for (let index = 0; index < 16; index++) {
            words[index] = paddedView.getUint32(offset + index * 4, false);
        }
        for (let index = 16; index < 80; index++) {
            words[index] = rotateLeft(
                words[index - 3] ^ words[index - 8] ^ words[index - 14] ^ words[index - 16],
                1,
            );
        }

        let a = h0;
        let b = h1;
        let c = h2;
        let d = h3;
        let e = h4;

        for (let index = 0; index < 80; index++) {
            let f: number;
            let k: number;
            if (index < 20) {
                f = (b & c) | (~b & d);
                k = 0x5a827999;
            } else if (index < 40) {
                f = b ^ c ^ d;
                k = 0x6ed9eba1;
            } else if (index < 60) {
                f = (b & c) | (b & d) | (c & d);
                k = 0x8f1bbcdc;
            } else {
                f = b ^ c ^ d;
                k = 0xca62c1d6;
            }
            const temp = (rotateLeft(a, 5) + f + e + k + words[index]) >>> 0;
            e = d;
            d = c;
            c = rotateLeft(b, 30);
            b = a;
            a = temp;
        }

        h0 = (h0 + a) >>> 0;
        h1 = (h1 + b) >>> 0;
        h2 = (h2 + c) >>> 0;
        h3 = (h3 + d) >>> 0;
        h4 = (h4 + e) >>> 0;
    }

    const digest = new Uint8Array(20);
    const digestView = new DataView(digest.buffer);
    digestView.setUint32(0, h0, false);
    digestView.setUint32(4, h1, false);
    digestView.setUint32(8, h2, false);
    digestView.setUint32(12, h3, false);
    digestView.setUint32(16, h4, false);
    return digest;
}

/** RFC 4122 UUIDv5: SHA-1 of namespace bytes plus UTF-8 name bytes, version/variant set. */
export function uuidV5(namespace: string, name: string): string {
    const namespaceBytes = uuidToBytes(namespace);
    const nameBytes = textEncoder.encode(name);
    const input = new Uint8Array(namespaceBytes.length + nameBytes.length);
    input.set(namespaceBytes);
    input.set(nameBytes, namespaceBytes.length);

    const bytes = sha1(input).slice(0, 16);
    bytes[6] = (bytes[6] & 0x0f) | 0x50;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    return bytesToUuid(bytes);
}

/** Deterministic cell record id for an entry and column pair. */
export function cellValueId(entryId: string, columnId: string): string {
    return uuidV5(CELL_ID_NAMESPACE, `${entryId}:${columnId}`);
}
