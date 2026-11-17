import { createPublicKey, verify, type KeyObject } from 'node:crypto';

const RAW_KEY_BYTES = 32;
const SIGNATURE_BYTES = 64;

export function ed25519PublicKey(base64: string): KeyObject | null {
  try {
    const bytes = Buffer.from(base64, 'base64');
    if (bytes.length === RAW_KEY_BYTES) {
      return createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: bytes.toString('base64url') }, format: 'jwk' });
    }
    const key = createPublicKey({ key: bytes, format: 'der', type: 'spki' });
    return key.asymmetricKeyType === 'ed25519' ? key : null;
  } catch {
    return null;
  }
}

export function verifyEd25519(publicKeyBase64: string, payload: Buffer, signatureBase64: string): boolean {
  const key = ed25519PublicKey(publicKeyBase64);
  if (!key) return false;
  const signature = Buffer.from(signatureBase64, 'base64');
  if (signature.length !== SIGNATURE_BYTES) return false;
  try {
    return verify(null, payload, key, signature);
  } catch {
    return false;
  }
}
