// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";

import { assert, describe, it } from "@effect/vitest";

import {
  base64UrlDecode,
  encryptWebPushPayload,
  generateVapidKeys,
  isUsableVapidKeyPair,
  vapidAuthorization,
  webPushTopic,
} from "./WebPushCrypto.ts";

// RFC 8291 Section 5 and Appendix A.
const RFC = {
  plaintext: "When I grow up, I want to be a watermelon",
  asPrivate: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  uaPublic:
    "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  uaPrivate: "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94",
  salt: "DGv6ra1nlYgDCS1FRnbzlw",
  authSecret: "BTBZMqHH6r4Tts7J_aSIgg",
  message:
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};

/** The receiving browser's side of RFC 8291, to read back what a random sender produced. */
function decrypt(body: Buffer, uaPrivate: string, uaPublic: string, auth: string): string {
  const salt = body.subarray(0, 16);
  const idLength = body.readUInt8(20);
  const senderPublicKey = body.subarray(21, 21 + idLength);
  const ecdh = NodeCrypto.createECDH("prime256v1");
  ecdh.setPrivateKey(base64UrlDecode(uaPrivate));
  const secret = ecdh.computeSecret(senderPublicKey);
  const keyInfo = Buffer.concat([
    Buffer.from("WebPush: info\0"),
    base64UrlDecode(uaPublic),
    senderPublicKey,
  ]);
  const hkdf = (s: Uint8Array, ikm: Uint8Array, info: string | Buffer, length: number) =>
    Buffer.from(NodeCrypto.hkdfSync("sha256", ikm, s, info, length));
  const ikm = hkdf(base64UrlDecode(auth), secret, keyInfo, 32);
  const decipher = NodeCrypto.createDecipheriv(
    "aes-128-gcm",
    hkdf(salt, ikm, "Content-Encoding: aes128gcm\0", 16),
    hkdf(salt, ikm, "Content-Encoding: nonce\0", 12),
  );
  const record = body.subarray(21 + idLength);
  decipher.setAuthTag(record.subarray(record.length - 16));
  const padded = Buffer.concat([
    decipher.update(record.subarray(0, record.length - 16)),
    decipher.final(),
  ]);
  assert.strictEqual(padded.at(-1), 0x02);
  return padded.subarray(0, padded.length - 1).toString("utf8");
}

describe("encryptWebPushPayload", () => {
  it("produces the RFC 8291 example message", () => {
    const body = encryptWebPushPayload({
      plaintext: Buffer.from(RFC.plaintext),
      p256dh: RFC.uaPublic,
      auth: RFC.authSecret,
      salt: base64UrlDecode(RFC.salt),
      senderPrivateKey: base64UrlDecode(RFC.asPrivate),
    });
    assert.strictEqual(body.toString("base64url"), RFC.message);
  });

  it("uses a fresh salt and sender key that the browser can still decrypt", () => {
    const first = encryptWebPushPayload({
      plaintext: Buffer.from("Approve a command"),
      p256dh: RFC.uaPublic,
      auth: RFC.authSecret,
    });
    const second = encryptWebPushPayload({
      plaintext: Buffer.from("Approve a command"),
      p256dh: RFC.uaPublic,
      auth: RFC.authSecret,
    });
    assert.notStrictEqual(first.toString("base64url"), second.toString("base64url"));
    assert.strictEqual(
      decrypt(first, RFC.uaPrivate, RFC.uaPublic, RFC.authSecret),
      "Approve a command",
    );
  });

  it("refuses a payload larger than one record", () => {
    assert.throws(() =>
      encryptWebPushPayload({
        plaintext: Buffer.alloc(4096),
        p256dh: RFC.uaPublic,
        auth: RFC.authSecret,
      }),
    );
  });
});

describe("vapidAuthorization", () => {
  it("signs an ES256 JWT for the endpoint's origin that the public key verifies", () => {
    const keys = generateVapidKeys();
    assert.isTrue(isUsableVapidKeyPair(keys));
    const header = vapidAuthorization({
      endpoint: "https://web.push.apple.com/QGuQyavXutnMH6?x=1",
      subject: "https://github.com/pingdotgg/t3code",
      keys,
      nowSeconds: 1_000_000,
    });
    const match = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/u.exec(header);
    assert.isNotNull(match);
    const [, encodedHeader, encodedClaims, signature, publicKey] = match ?? [];
    assert.strictEqual(publicKey, keys.publicKey);
    assert.deepStrictEqual(JSON.parse(base64UrlDecode(encodedHeader ?? "").toString()), {
      typ: "JWT",
      alg: "ES256",
    });
    assert.deepStrictEqual(JSON.parse(base64UrlDecode(encodedClaims ?? "").toString()), {
      aud: "https://web.push.apple.com",
      exp: 1_000_000 + 12 * 60 * 60,
      sub: "https://github.com/pingdotgg/t3code",
    });
    const point = base64UrlDecode(keys.publicKey);
    const verifier = NodeCrypto.createPublicKey({
      format: "jwk",
      key: {
        kty: "EC",
        crv: "P-256",
        x: point.subarray(1, 33).toString("base64url"),
        y: point.subarray(33, 65).toString("base64url"),
      },
    });
    assert.isTrue(
      NodeCrypto.verify(
        "sha256",
        Buffer.from(`${encodedHeader}.${encodedClaims}`),
        { key: verifier, dsaEncoding: "ieee-p1363" },
        base64UrlDecode(signature ?? ""),
      ),
    );
  });

  it("rejects a key pair whose halves do not match", () => {
    const keys = generateVapidKeys();
    assert.isFalse(
      isUsableVapidKeyPair({
        publicKey: keys.publicKey,
        privateKey: generateVapidKeys().privateKey,
      }),
    );
    assert.isFalse(isUsableVapidKeyPair({ publicKey: "AAAA", privateKey: keys.privateKey }));
  });
});

describe("webPushTopic", () => {
  it("is a stable 22-character base64url value", () => {
    const topic = webPushTopic("env:thread");
    assert.strictEqual(topic, webPushTopic("env:thread"));
    assert.notStrictEqual(topic, webPushTopic("env:other"));
    assert.match(topic, /^[A-Za-z0-9_-]{22}$/u);
  });
});
