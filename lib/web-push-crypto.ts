import { createECDH, createPrivateKey, hkdfSync, randomBytes, sign, createCipheriv, generateKeyPairSync } from "node:crypto";

function decodePublicPoint(publicKeyBase64Url: string): Buffer {
  const buf = Buffer.from(publicKeyBase64Url, "base64url");
  if (buf.length !== 65 || buf[0] !== 0x04) {
    throw new Error("유효하지 않은 P-256 공개키 형식입니다.");
  }
  return buf;
}

export function generateVapidKeys(): { publicKey: string; privateKey: string } {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = privateKey.export({ format: "jwk" }) as { d: string; x: string; y: string };
  const pubJwk = publicKey.export({ format: "jwk" }) as { x: string; y: string };
  const rawPub = Buffer.concat([
    Buffer.from([0x04]),
    Buffer.from(pubJwk.x, "base64url"),
    Buffer.from(pubJwk.y, "base64url"),
  ]);
  return {
    publicKey: rawPub.toString("base64url"),
    privateKey: jwk.d,
  };
}

export function createVapidAuthHeader(input: {
  endpoint: string;
  subject: string;
  publicKey: string;
  privateKey: string;
  nowSec?: number;
}): { authorization: string; cryptoKey: string } {
  const audience = new URL(input.endpoint).origin;
  const pubBytes = decodePublicPoint(input.publicKey);
  const x = pubBytes.subarray(1, 33).toString("base64url");
  const y = pubBytes.subarray(33, 65).toString("base64url");
  const key = createPrivateKey({
    key: { kty: "EC", crv: "P-256", d: input.privateKey, x, y },
    format: "jwk",
  });

  const nowSec = input.nowSec ?? Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({
    aud: audience,
    exp: nowSec + 12 * 3600,
    sub: input.subject,
  })).toString("base64url");

  const signingInput = `${header}.${payload}`;
  const sig = sign("sha256", Buffer.from(signingInput), { key, dsaEncoding: "ieee-p1363" }).toString("base64url");
  return {
    authorization: `vapid t=${signingInput}.${sig}, k=${input.publicKey}`,
    cryptoKey: `p256ecdsa=${input.publicKey}`,
  };
}

export function encryptWebPushPayload(
  payload: string,
  p256dhBase64Url: string,
  authBase64Url: string,
): Buffer {
  const uaPublic = decodePublicPoint(p256dhBase64Url);
  const authSecret = Buffer.from(authBase64Url, "base64url");
  if (authSecret.length !== 16) {
    throw new Error("유효하지 않은 Web Push auth 키입니다.");
  }

  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const sharedSecret = ecdh.computeSecret(uaPublic);

  const salt = randomBytes(16);
  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]);
  const ikm = Buffer.from(hkdfSync("sha256", sharedSecret, authSecret, keyInfo, 32));
  const cek = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));

  const paddedPlaintext = Buffer.concat([Buffer.from(payload, "utf8"), Buffer.from([0x02])]);
  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  const encrypted = Buffer.concat([cipher.update(paddedPlaintext), cipher.final()]);
  const tag = cipher.getAuthTag();

  const header = Buffer.alloc(16 + 4 + 1 + asPublic.length);
  salt.copy(header, 0);
  header.writeUInt32BE(4096, 16);
  header.writeUInt8(asPublic.length, 20);
  asPublic.copy(header, 21);

  return Buffer.concat([header, encrypted, tag]);
}
