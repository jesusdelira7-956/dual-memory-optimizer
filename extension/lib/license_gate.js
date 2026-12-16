/**
 * license_gate.js
 * ===============
 * Zero-telemetry offline Ed25519 license verifier for JesseInTheLab Sovereign Pro.
 * Uses native Web Crypto (globalThis.crypto.subtle) with zero network calls.
 */

export const PUBLIC_KEY_SPKI_B64 = 'MCowBQYDK2VwAyEA8hJ/y6EHm53lL1nvpY3CTRwZ3L2wVAqyRoazrLppf/Q=';
const LICENSE_STORAGE_KEY = 'jitlLicenseKey';

function base64ToBytes(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function base64UrlToBytes(b64url) {
  const padded = b64url.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64url.length + 3) % 4);
  return base64ToBytes(padded);
}

export class LicenseGate {
  static async verifyKey(rawKey, expectedProduct, publicKeySpkiB64 = PUBLIC_KEY_SPKI_B64) {
    try {
      const trimmed = String(rawKey || '').trim();
      if (!trimmed.startsWith('JITL-PRO-')) {
        return { valid: false, tier: 'free', reason: 'invalid_prefix' };
      }

      const body = trimmed.slice('JITL-PRO-'.length);
      const dotIdx = body.indexOf('.');
      if (dotIdx <= 0 || dotIdx === body.length - 1) {
        return { valid: false, tier: 'free', reason: 'malformed_token' };
      }

      const payloadB64Url = body.slice(0, dotIdx);
      const sigB64Url = body.slice(dotIdx + 1);

      const pubKey = await globalThis.crypto.subtle.importKey(
        'spki',
        base64ToBytes(publicKeySpkiB64),
        { name: 'Ed25519' },
        false,
        ['verify']
      );

      const msgBytes = new TextEncoder().encode(payloadB64Url);
      const sigBytes = base64UrlToBytes(sigB64Url);
      const ok = await globalThis.crypto.subtle.verify('Ed25519', pubKey, sigBytes, msgBytes);
      if (!ok) {
        return { valid: false, tier: 'free', reason: 'invalid_signature' };
      }

      const payloadJson = new TextDecoder().decode(base64UrlToBytes(payloadB64Url));
      const payload = JSON.parse(payloadJson);

      if (expectedProduct && payload.p !== 'all' && payload.p !== expectedProduct) {
        return { valid: false, tier: 'free', reason: 'product_mismatch' };
      }

      if (payload.x && String(payload.x) < new Date().toISOString().slice(0, 10)) {
        return { valid: false, tier: 'free', reason: 'expired' };
      }

      return {
        valid: true,
        tier: payload.t || 'pro',
        product: payload.p,
        email: payload.e || '',
        issuedAt: payload.i || '',
        expiresAt: payload.x || null,
        reason: 'ok',
      };
    } catch (_) {
      return { valid: false, tier: 'free', reason: 'verification_error' };
    }
  }

  static async getStatus(expectedProduct) {
    try {
      if (typeof chrome === 'undefined' || !chrome.storage?.local) {
        return { valid: false, tier: 'free', reason: 'no_storage' };
      }
      const data = await chrome.storage.local.get([LICENSE_STORAGE_KEY]);
      const rawKey = data?.[LICENSE_STORAGE_KEY];
      if (!rawKey) {
        return { valid: false, tier: 'free', reason: 'not_activated' };
      }
      return await this.verifyKey(rawKey, expectedProduct);
    } catch (_) {
      return { valid: false, tier: 'free', reason: 'storage_error' };
    }
  }

  static async activate(rawKey, expectedProduct) {
    const res = await this.verifyKey(rawKey, expectedProduct);
    if (res.valid && typeof chrome !== 'undefined' && chrome.storage?.local) {
      await chrome.storage.local.set({ [LICENSE_STORAGE_KEY]: String(rawKey).trim() });
    }
    return res;
  }

  static async deactivate() {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      await chrome.storage.local.remove([LICENSE_STORAGE_KEY]);
    }
  }
}
