import bcrypt from "bcryptjs";
import crypto from "node:crypto";
import { resolvePersistentSecret } from "./server-secret.ts";

const JWT_SECRET = resolvePersistentSecret(false);

export interface JwtPayload {
  sub: string;
  email: string;
  type: "access" | "refresh";
  iat: number;
  exp: number;
  jti: string;
}

export function hashPassword(password: string): string {
  return bcrypt.hashSync(password, 10);
}

export function verifyPassword(password: string, hash: string): boolean {
  return bcrypt.compareSync(password, hash);
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function base64UrlDecode(input: string): string {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + "=".repeat(padLen), "base64").toString("utf8");
}

export function signToken(
  payload: Omit<JwtPayload, "iat" | "exp" | "jti">,
  expiresInSeconds: number
): string {
  const now = Math.floor(Date.now() / 1000);
  const fullPayload: JwtPayload = {
    ...payload,
    iat: now,
    exp: now + expiresInSeconds,
    jti: crypto.randomUUID(),
  };

  const header = base64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = base64UrlEncode(JSON.stringify(fullPayload));
  const signature = base64UrlEncode(
    crypto
      .createHmac("sha256", JWT_SECRET)
      .update(`${header}.${body}`)
      .digest()
  );

  return `${header}.${body}.${signature}`;
}

export function verifyToken(token: string): JwtPayload | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [header, body, sig] = parts;
    const expectedSig = base64UrlEncode(
      crypto
        .createHmac("sha256", JWT_SECRET)
        .update(`${header}.${body}`)
        .digest()
    );

    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    if (
      sigBuf.length !== expBuf.length ||
      !crypto.timingSafeEqual(sigBuf, expBuf)
    ) {
      return null;
    }

    const decoded = JSON.parse(base64UrlDecode(body)) as JwtPayload;
    const now = Math.floor(Date.now() / 1000);
    if (typeof decoded.exp !== "number" || decoded.exp < now) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

export function createAuthTokens(tenantId: string, email: string) {
  const access_token = signToken(
    { sub: tenantId, email, type: "access" },
    60 * 60 * 24 // 24 hours
  );
  const refresh_token = signToken(
    { sub: tenantId, email, type: "refresh" },
    60 * 60 * 24 * 7 // 7 days
  );
  return {
    access_token,
    refresh_token,
    token_type: "bearer",
  };
}
