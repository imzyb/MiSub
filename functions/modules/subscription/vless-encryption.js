const PREFIX = 'mlkem768x25519plus';
const MODES = new Set(['native', 'xorpub', 'random']);
const RTT_MODES = new Set(['0rtt', '1rtt']);
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;
const DEFAULT_PADDING = '100-111-1111.75-0-111.50-0-3333';
const PUBLIC_KEY_LENGTHS = new Set([32, 1184]);

function isPaddingBlock(value) {
    const match = /^(\d+(?:\.\d+)?)-(\d+)-(\d+)$/.exec(value);
    if (!match) return false;

    const probability = Number(match[1]);
    const minimum = Number(match[2]);
    const maximum = Number(match[3]);
    return probability >= 0 && probability <= 100 && minimum <= maximum;
}

function isVlessEncryptionPublicKey(value) {
    if (!BASE64URL_PATTERN.test(value) || value.length % 4 === 1) return false;

    try {
        const padded = value
            .replace(/-/g, '+')
            .replace(/_/g, '/')
            .padEnd(value.length + ((4 - (value.length % 4)) % 4), '=');
        return PUBLIC_KEY_LENGTHS.has(atob(padded).length);
    } catch {
        return false;
    }
}

/**
 * Convert a documented Xray VLESS Encryption client string to Loon's split fields.
 * Unknown key formats are intentionally rejected rather than guessed.
 */
export function getLoonVlessEncryptionParams(encryption) {
    if (typeof encryption !== 'string' || encryption === '' || encryption === 'none') return [];

    const [prefix, mode, rtt, ...payload] = encryption.split('.');
    if (prefix !== PREFIX || !MODES.has(mode) || !RTT_MODES.has(rtt) || payload.length === 0) {
        return [];
    }

    const padding = [];
    let index = 0;
    while (index < payload.length && payload[index].length < 20 && isPaddingBlock(payload[index])) {
        padding.push(payload[index]);
        index += 1;
    }

    if (padding.length > 0 && padding.length % 2 === 0) return [];

    const publicKeys = payload.slice(index);
    if (publicKeys.length === 0 || !publicKeys.every(isVlessEncryptionPublicKey)) return [];

    const params = [`encryption-mode=${mode}`, `encryption-rtt=${rtt}`];
    const paddingValue = padding.join('.');
    if (paddingValue && paddingValue !== DEFAULT_PADDING) {
        params.push(`encryption-padding=${paddingValue}`);
    }
    params.push(`encryption-public-keys=${publicKeys.join('.')}`);
    return params;
}
