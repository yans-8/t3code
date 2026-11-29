// @effect-diagnostics nodeBuiltinImport:off - synchronous P-256, HKDF and AES-GCM on a few hundred bytes.
import * as NodeCrypto from "node:crypto";

/**
 * Web Push message encryption (RFC 8291, the `aes128gcm` content coding of RFC 8188) and VAPID
 * application server identification (RFC 8292), on node:crypto so the server needs no
 * dependency for a few hundred bytes per notification.
 */

export interface VapidKeys {
  /** Uncompressed P-256 point, base64url: what browsers take as `applicationServerKey`. */
  readonly publicKey: string;
  /** The 32-byte private scalar, base64url. */
  readonly privateKey: string;
}

const RECORD_SIZE = 4096;
const KEY_INFO_PREFIX = Buffer.from("WebPush: info\0", "utf8");
const CEK_INFO = Buffer.from("Content-Encoding: aes128gcm\0", "utf8");
const NONCE_INFO = Buffer.from("Content-Encoding: nonce\0", "utf8");
// The last (and only) record's padding delimiter.
const LAST_RECORD_DELIMITER = Buffer.from([0x02]);
// One record holds the plaintext, its delimiter and the 16-byte tag.
export const MAX_WEB_PUSH_PLAINTEXT_BYTES = RECORD_SIZE - 16 - 1;

export const base64UrlDecode = (value: string): Buffer => Buffer.from(value, "base64url");
const base64UrlEncode = (value: Uint8Array | string): string =>
  Buffer.from(value).toString("base64url");

export function generateVapidKeys(): VapidKeys {
  const ecdh = NodeCrypto.createECDH("prime256v1");
  ecdh.generateKeys();
  return {
    publicKey: base64UrlEncode(ecdh.getPublicKey()),
    privateKey: base64UrlEncode(ecdh.getPrivateKey()),
  };
}

function vapidSigningKey(keys: VapidKeys): NodeCrypto.KeyObject {
  const point = base64UrlDecode(keys.publicKey);
  return NodeCrypto.createPrivateKey({
    format: "jwk",
    key: {
      kty: "EC",
      crv: "P-256",
      d: keys.privateKey,
      x: base64UrlEncode(point.subarray(1, 33)),
      y: base64UrlEncode(point.subarray(33, 65)),
    },
  });
}

/** Whether a stored key pair still signs with its public half, so a damaged file is replaced. */
export function isUsableVapidKeyPair(keys: VapidKeys): boolean {
  try {
    const point = base64UrlDecode(keys.publicKey);
    if (point.length !== 65 || point[0] !== 0x04) return false;
    const ecdh = NodeCrypto.createECDH("prime256v1");
    ecdh.setPrivateKey(base64UrlDecode(keys.privateKey));
    return ecdh.getPublicKey().equals(point);
  } catch {
    return false;
  }
}

/**
 * The `Authorization` header for one push service origin: an ES256 JWT naming the endpoint's
 * origin as audience. Push services accept expiries up to 24 hours out.
 */
export function vapidAuthorization(input: {
  readonly endpoint: string;
  readonly subject: string;
  readonly keys: VapidKeys;
  readonly nowSeconds: number;
  readonly expiresInSeconds?: number;
}): string {
  const header = base64UrlEncode(JSON.stringify({ typ: "JWT", alg: "ES256" }));
  const claims = base64UrlEncode(
    JSON.stringify({
      aud: new URL(input.endpoint).origin,
      exp: Math.floor(input.nowSeconds) + (input.expiresInSeconds ?? 12 * 60 * 60),
      sub: input.subject,
    }),
  );
  const signingInput = `${header}.${claims}`;
  const signature = NodeCrypto.sign("sha256", Buffer.from(signingInput), {
    key: vapidSigningKey(input.keys),
    dsaEncoding: "ieee-p1363",
  });
  return `vapid t=${signingInput}.${base64UrlEncode(signature)}, k=${input.keys.publicKey}`;
}

const hkdf = (salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, length: number) =>
  Buffer.from(NodeCrypto.hkdfSync("sha256", ikm, salt, info, length));

/**
 * Encrypts one push message for a subscription's keys as a single `aes128gcm` record.
 * `salt` and `senderPrivateKey` are random unless given, which only the RFC test vector does.
 */
export function encryptWebPushPayload(input: {
  readonly plaintext: Uint8Array;
  /** The subscription's `keys.p256dh`, base64url. */
  readonly p256dh: string;
  /** The subscription's `keys.auth`, base64url. */
  readonly auth: string;
  readonly salt?: Uint8Array;
  readonly senderPrivateKey?: Uint8Array;
}): Buffer {
  if (input.plaintext.length > MAX_WEB_PUSH_PLAINTEXT_BYTES) {
    throw new RangeError("Push payload is larger than one record.");
  }
  const receiverPublicKey = base64UrlDecode(input.p256dh);
  const authSecret = base64UrlDecode(input.auth);
  const sender = NodeCrypto.createECDH("prime256v1");
  if (input.senderPrivateKey === undefined) {
    sender.generateKeys();
  } else {
    sender.setPrivateKey(Buffer.from(input.senderPrivateKey));
  }
  const senderPublicKey = sender.getPublicKey();
  const ecdhSecret = sender.computeSecret(receiverPublicKey);
  const keyInfo = Buffer.concat([KEY_INFO_PREFIX, receiverPublicKey, senderPublicKey]);
  const ikm = hkdf(authSecret, ecdhSecret, keyInfo, 32);
  const salt = Buffer.from(input.salt ?? NodeCrypto.randomBytes(16));
  const contentEncryptionKey = hkdf(salt, ikm, CEK_INFO, 16);
  const nonce = hkdf(salt, ikm, NONCE_INFO, 12);

  const header = Buffer.alloc(16 + 4 + 1);
  salt.copy(header, 0);
  header.writeUInt32BE(RECORD_SIZE, 16);
  header.writeUInt8(senderPublicKey.length, 20);
  const cipher = NodeCrypto.createCipheriv("aes-128-gcm", contentEncryptionKey, nonce);
  const ciphertext = Buffer.concat([
    cipher.update(Buffer.from(input.plaintext)),
    cipher.update(LAST_RECORD_DELIMITER),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  return Buffer.concat([header, senderPublicKey, ciphertext]);
}

/** A push service `Topic` (at most 32 base64url characters): repeats replace an undelivered one. */
export function webPushTopic(key: string): string {
  return NodeCrypto.createHash("sha256").update(key).digest().subarray(0, 16).toString("base64url");
}
