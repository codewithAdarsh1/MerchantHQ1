import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

let cachedLocalSecret: string | null = null;

/**
 * Resolves a stable secret key for JWT signing and stored credential encryption.
 * Prefers explicit environment secrets (`TOKEN_ENCRYPTION_KEY` / `JWT_SECRET`),
 * and persists a locally generated 256-bit secret to `data/.server-secret` so
 * saved Meta/Social tokens remain decryptable across server restarts.
 */
export function resolvePersistentSecret(preferTokenKey = false): string {
  const tokenKey = process.env.TOKEN_ENCRYPTION_KEY?.trim();
  const jwtKey = process.env.JWT_SECRET?.trim();

  if (preferTokenKey && tokenKey) return tokenKey;
  if (jwtKey) return jwtKey;
  if (tokenKey) return tokenKey;

  if (cachedLocalSecret) return cachedLocalSecret;

  const isTestEnv =
    Boolean(process.env.NODE_TEST_CONTEXT) ||
    process.env.MERCHANTHQ_DISABLE_PERSISTENCE === "1";

  if (!isTestEnv) {
    const secretFile = path.resolve(process.cwd(), "data", ".server-secret");
    try {
      if (fs.existsSync(secretFile)) {
        const existing = fs.readFileSync(secretFile, "utf8").trim();
        if (existing.length >= 32) {
          cachedLocalSecret = existing;
          return cachedLocalSecret;
        }
      }
      fs.mkdirSync(path.dirname(secretFile), { recursive: true });
      const generated = crypto.randomBytes(32).toString("hex");
      fs.writeFileSync(secretFile, generated, { encoding: "utf8", mode: 0o600 });
      cachedLocalSecret = generated;
      return cachedLocalSecret;
    } catch {
      // Fallback to in-process random secret if filesystem is read-only
    }
  }

  cachedLocalSecret = crypto.randomBytes(32).toString("hex");
  return cachedLocalSecret;
}
