import type { AuthPort, SessionUser } from "./authPort.js";
import { getDocumentStore } from "../db/documentStore.js";
import { profilePath, userPath } from "@engineering-notebook/shared";

const SESSION_CACHE_TTL_MS = 30_000;
const SESSION_CACHE_MAX_SIZE = 1000;

/**
 * BetterAuthAdapter validates opaque Better Auth session tokens stored in Firestore.
 * Uses a short in-memory TTL cache to avoid redundant Firestore reads per request.
 */
export class BetterAuthAdapter implements AuthPort {
  private cache = new Map<string, { user: SessionUser; expiresAt: number }>();

  async verifySession(token: string): Promise<SessionUser> {
    const trimmed = token.trim();
    if (!trimmed) throw new Error("Unauthorized: missing session token");

    const now = Date.now();
    const cached = this.cache.get(trimmed);
    if (cached && cached.expiresAt > now) {
      return cached.user;
    }
    if (cached) {
      this.cache.delete(trimmed);
    }

    let uid: string | undefined;
    let email: string | undefined;
    let displayName: string | undefined;
    let emailVerified = false;
    let sessionExpiryMs = now + SESSION_CACHE_TTL_MS;

    const allowDevFallback =
      process.env.NODE_ENV !== "production" && process.env.AUTH_FALLBACK === "true";

    if (allowDevFallback && (trimmed === "service-admin" || trimmed.includes("|"))) {
      // Local dev / test fallback: bearer token is "service-admin" or "uid|email"
      const parts = trimmed.split("|");
      uid = parts[0];
      email = parts[1];
      emailVerified = true;
    } else {
      // Opaque Better Auth session token: resolve session and user via DocumentStore
      const sessions = await getDocumentStore().query("session", {
        where: [{ field: "token", op: "==", value: trimmed }],
        limit: 1,
      });

      const session = sessions[0];
      if (!session || !session.userId) {
        throw new Error("Unauthorized: invalid session token");
      }

      const expiresAt = session.expiresAt;
      const expiryDate =
        expiresAt instanceof Date ? expiresAt : new Date(expiresAt as string | number);
      if (Number.isNaN(expiryDate.getTime()) || expiryDate.getTime() <= now) {
        throw new Error("Unauthorized: session expired");
      }

      sessionExpiryMs = Math.min(expiryDate.getTime(), now + SESSION_CACHE_TTL_MS);
      uid = String(session.userId);

      const userDoc = await getDocumentStore().get(userPath(uid));
      if (userDoc) {
        email = userDoc.email as string | undefined;
        displayName =
          (userDoc.displayName as string | undefined) ||
          (userDoc.name as string | undefined);
        emailVerified = Boolean(userDoc.emailVerified);
      }
    }

    const profile = await this.loadProfile(uid);
    const serviceAdminUid = process.env.SERVICE_ADMIN_UID;
    const platformRole =
      profile?.platformRole ??
      (serviceAdminUid && uid === serviceAdminUid ? "service_admin" : undefined) ??
      (allowDevFallback && uid === "service-admin" ? "service_admin" : undefined);

    const sessionUser: SessionUser = {
      uid,
      email: email ?? profile?.email,
      displayName: displayName ?? profile?.displayName,
      platformRole,
      grants: profile?.grants ?? {},
      emailVerified,
    };

    if (this.cache.size >= SESSION_CACHE_MAX_SIZE) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey !== undefined) this.cache.delete(oldestKey);
    }
    this.cache.set(trimmed, { user: sessionUser, expiresAt: sessionExpiryMs });

    return sessionUser;
  }

  private async loadProfile(uid: string) {
    try {
      const profile = await Promise.race([
        getDocumentStore().get(profilePath(uid)),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 2000)),
      ]);
      if (!profile) return null;
      return profile as {
        email?: string;
        displayName?: string;
        platformRole?: "service_admin";
        grants?: { platformAi?: boolean };
      };
    } catch {
      return null;
    }
  }
}
