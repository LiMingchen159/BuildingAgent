import { describe, expect, it, vi } from "vitest";
import { createSeedStore } from "./seed.js";
import {
  ensureTokenMeta,
  getTokenTtlMs,
  issueTokenForUser,
  resolveUserIdForToken,
  tokenExpiresAtIso
} from "./authTokens.js";

describe("authTokens", () => {
  it("reuses the same seed token for a user", () => {
    const store = createSeedStore();
    const first = issueTokenForUser(store, "user_ada");
    const second = issueTokenForUser(store, "user_ada");
    expect(first).toEqual({ token: "seed-token-ada", storeChanged: false });
    expect(second).toEqual(first);
  });

  it("treats seed tokens without metadata as non-expiring", () => {
    const store = createSeedStore();
    expect(resolveUserIdForToken(store, "seed-token-ada")).toBe("user_ada");
    expect(tokenExpiresAtIso(store, "seed-token-ada")).toBeNull();
  });

  it("rejects expired API tokens", () => {
    const store = createSeedStore();
    store.tokens["ba_expired"] = "user_ada";
    store.tokenMeta = {
      ba_expired: { issuedAt: 0, expiresAt: 1 }
    };
    expect(resolveUserIdForToken(store, "ba_expired")).toBeNull();
  });

  it("rotates expired API tokens, removes stale auth state, and preserves the latest session", () => {
    const store = createSeedStore();
    delete store.tokens["seed-token-ada"];
    store.tokens.ba_expired_older = "user_ada";
    store.tokens.ba_expired_newer = "user_ada";
    store.tokens.ba_other_user = "user_grace";
    store.tokenMeta = {
      ba_expired_older: { issuedAt: 10, expiresAt: 20 },
      ba_expired_newer: { issuedAt: 30, expiresAt: 40 },
      ba_other_user: { issuedAt: 10, expiresAt: 20 }
    };
    store.sessionsByToken.ba_expired_older = { userId: "user_ada", selectedProjectId: "project_alpha" };
    store.sessionsByToken.ba_expired_newer = { userId: "user_grace", selectedProjectId: "project_element" };
    store.sessionsByToken.ba_other_user = { userId: "user_grace", selectedProjectId: "project_gamma" };

    const result = issueTokenForUser(store, "user_ada");

    expect(result.token).toMatch(/^ba_[a-f0-9]{48}$/);
    expect(result.storeChanged).toBe(true);
    expect(store.tokens[result.token]).toBe("user_ada");
    expect(store.sessionsByToken[result.token]).toEqual({
      userId: "user_ada",
      selectedProjectId: "project_element"
    });
    expect(store.tokens.ba_expired_older).toBeUndefined();
    expect(store.tokens.ba_expired_newer).toBeUndefined();
    expect(store.tokenMeta?.ba_expired_older).toBeUndefined();
    expect(store.tokenMeta?.ba_expired_newer).toBeUndefined();
    expect(store.sessionsByToken.ba_expired_older).toBeUndefined();
    expect(store.sessionsByToken.ba_expired_newer).toBeUndefined();
    expect(store.tokens.ba_other_user).toBe("user_grace");
    expect(store.tokenMeta?.ba_other_user).toEqual({ issuedAt: 10, expiresAt: 20 });
    expect(store.sessionsByToken.ba_other_user).toEqual({
      userId: "user_grace",
      selectedProjectId: "project_gamma"
    });
  });

  it("reuses an active API token while cleaning stale tokens without replacing active state", () => {
    const store = createSeedStore();
    delete store.tokens["seed-token-ada"];
    const activeMeta = { issuedAt: Date.now(), expiresAt: Date.now() + 60_000 };
    const activeSession = { userId: "user_ada", selectedProjectId: "project_alpha" };
    store.tokens.ba_active = "user_ada";
    store.tokens.ba_stale = "user_ada";
    store.tokenMeta = {
      ba_active: activeMeta,
      ba_stale: { issuedAt: 10, expiresAt: 20 }
    };
    store.sessionsByToken.ba_active = activeSession;
    store.sessionsByToken.ba_stale = { userId: "user_ada", selectedProjectId: "project_element" };

    const result = issueTokenForUser(store, "user_ada");

    expect(result).toEqual({ token: "ba_active", storeChanged: true });
    expect(store.tokenMeta?.ba_active).toBe(activeMeta);
    expect(store.sessionsByToken.ba_active).toBe(activeSession);
    expect(store.tokens.ba_stale).toBeUndefined();
    expect(store.tokenMeta?.ba_stale).toBeUndefined();
    expect(store.sessionsByToken.ba_stale).toBeUndefined();
  });

  it("classifies reusable and expired tokens from one time snapshot", () => {
    const store = createSeedStore();
    delete store.tokens["seed-token-ada"];
    store.tokens.ba_boundary = "user_ada";
    store.tokenMeta = {
      ba_boundary: { issuedAt: 10, expiresAt: 100 }
    };
    const now = vi.spyOn(Date, "now").mockReturnValueOnce(100).mockReturnValue(101);

    try {
      const result = issueTokenForUser(store, "user_ada");

      expect(result).toEqual({ token: "ba_boundary", storeChanged: false });
      expect(store.tokens.ba_boundary).toBe("user_ada");
      expect(store.tokenMeta.ba_boundary).toEqual({ issuedAt: 10, expiresAt: 100 });
    } finally {
      now.mockRestore();
    }
  });

  it("honors BUILDING_AGENT_TOKEN_TTL_DAYS=0 as non-expiring API tokens", () => {
    expect(getTokenTtlMs({ BUILDING_AGENT_TOKEN_TTL_DAYS: "0" })).toBeNull();
    const store = createSeedStore();
    ensureTokenMeta(store, "ba_live", null);
    store.tokens["ba_live"] = "user_ada";
    expect(resolveUserIdForToken(store, "ba_live")).toBe("user_ada");
  });
});
