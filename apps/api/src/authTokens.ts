import { randomBytes } from "node:crypto";
import type { SeedStore } from "./seed.js";

export interface TokenMeta {
  issuedAt: number;
  /** Unix ms; null means the token does not expire. */
  expiresAt: number | null;
}

export interface IssuedToken {
  token: string;
  storeChanged: boolean;
}

function tokenIsValidForUserAt(store: SeedStore, token: string, userId: string, now: number): boolean {
  if (store.tokens[token] !== userId) {
    return false;
  }
  const expiresAt = store.tokenMeta?.[token]?.expiresAt;
  return expiresAt === null || expiresAt === undefined || now <= expiresAt;
}

export function getTokenTtlMs(env: NodeJS.ProcessEnv = process.env): number | null {
  const raw = env.BUILDING_AGENT_TOKEN_TTL_DAYS?.trim();
  if (raw === undefined || raw === "") {
    return 90 * 24 * 60 * 60 * 1000;
  }
  const days = Number(raw);
  if (!Number.isFinite(days) || days < 0) {
    return 90 * 24 * 60 * 60 * 1000;
  }
  if (days === 0) {
    return null;
  }
  return days * 24 * 60 * 60 * 1000;
}

export function findTokenForUser(store: SeedStore, userId: string, now = Date.now()): string | undefined {
  return Object.entries(store.tokens).find(
    ([token, id]) => id === userId && tokenIsValidForUserAt(store, token, userId, now)
  )?.[0];
}

export function issueTokenForUser(store: SeedStore, userId: string): IssuedToken {
  const now = Date.now();
  const sameUserTokens = Object.entries(store.tokens)
    .filter(([, id]) => id === userId)
    .map(([token]) => token);
  const existing = findTokenForUser(store, userId, now);

  const expiredTokens = sameUserTokens.filter((token) => !tokenIsValidForUserAt(store, token, userId, now));
  const previousSessionToken = [...expiredTokens]
    .sort((left, right) => (store.tokenMeta?.[right]?.issuedAt ?? 0) - (store.tokenMeta?.[left]?.issuedAt ?? 0))
    .find((token) => store.sessionsByToken[token] !== undefined);
  const previousSession = previousSessionToken ? store.sessionsByToken[previousSessionToken] : undefined;
  const migratedSession = previousSession
    ? { userId, selectedProjectId: previousSession.selectedProjectId }
    : undefined;

  for (const token of expiredTokens) {
    delete store.tokens[token];
    delete store.tokenMeta?.[token];
    delete store.sessionsByToken[token];
  }

  if (existing) {
    if (!store.sessionsByToken[existing] && migratedSession) {
      store.sessionsByToken[existing] = migratedSession;
    }
    return { token: existing, storeChanged: expiredTokens.length > 0 };
  }

  const token = `ba_${randomBytes(24).toString("hex")}`;
  store.tokens[token] = userId;
  if (migratedSession) {
    store.sessionsByToken[token] = migratedSession;
  }
  return { token, storeChanged: true };
}

export function ensureTokenMeta(store: SeedStore, token: string, ttlMs: number | null): boolean {
  if (!store.tokenMeta) {
    store.tokenMeta = {};
  }
  if (store.tokenMeta[token]) {
    return false;
  }
  const issuedAt = Date.now();
  store.tokenMeta[token] = {
    issuedAt,
    expiresAt: ttlMs === null ? null : issuedAt + ttlMs
  };
  return true;
}

export function tokenExpiresAtIso(store: SeedStore, token: string): string | null {
  const meta = store.tokenMeta?.[token];
  if (!meta || meta.expiresAt === null) {
    return null;
  }
  return new Date(meta.expiresAt).toISOString();
}

export function resolveUserIdForToken(store: SeedStore, token: string): string | null {
  const userId = store.tokens[token];
  if (!userId) {
    return null;
  }
  return tokenIsValidForUserAt(store, token, userId, Date.now()) ? userId : null;
}
