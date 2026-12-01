
import { createRemoteJWKSet, jwtVerify } from "jose";

export interface Env {
  TEMPO_DB: D1Database;
  ASSETS: Fetcher;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  GOOGLE_REDIRECT_URI: string;
  ALLOWED_EMAILS: string;
}

const GOOGLE_JWKS = createRemoteJWKSet(
  new URL("https://www.googleapis.com/oauth2/v3/certs"),
);

const SESSION_COOKIE = "tempo_session";
const OAUTH_STATE_COOKIE = "tempo_oauth_state";
const OAUTH_NONCE_COOKIE = "tempo_oauth_nonce";
const OAUTH_VERIFIER_COOKIE = "tempo_oauth_verifier";

const SESSION_DURATION = 30 * 24 * 60 * 60;
const OAUTH_DURATION = 10 * 60;

function randomToken(bytes = 32): string {
  const data = crypto.getRandomValues(new Uint8Array(bytes));
  let binary = "";
  for (const byte of data) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );

  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(verifier),
  );

  let binary = "";
  for (const byte of new Uint8Array(digest)) {
    binary += String.fromCharCode(byte);
  }

  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function getCookie(request: Request, name: string): string | null {
  const cookieHeader = request.headers.get("Cookie");
  if (!cookieHeader) return null;

  for (const part of cookieHeader.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0) continue;

    const key = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();

    if (key === name) {
      try {
        return decodeURIComponent(value);
      } catch {
        return null;
      }
    }
  }

  return null;
}

function cookie(
  name: string,
  value: string,
  maxAge: number,
): string {
  return [
    `${name}=${encodeURIComponent(value)}`,
    "Path=/",
    "HttpOnly",
    "Secure",
    "SameSite=Lax",
    `Max-Age=${maxAge}`,
  ].join("; ");
}

function clearCookie(name: string): string {
  return cookie(name, "", 0);
}

function clearOAuthCookies(response: Response): void {
  response.headers.append("Set-Cookie", clearCookie(OAUTH_STATE_COOKIE));
  response.headers.append("Set-Cookie", clearCookie(OAUTH_NONCE_COOKIE));
  response.headers.append("Set-Cookie", clearCookie(OAUTH_VERIFIER_COOKIE));
}

function jsonError(message: string, status: number): Response {
  return Response.json(
    { error: message },
    {
      status,
      headers: { "Cache-Control": "no-store" },
    },
  );
}

function allowedEmail(email: string, env: Env): boolean {
  const allowed = (env.ALLOWED_EMAILS || "")
    .split(",")
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);

  return allowed.includes(email.toLowerCase());
}

async function startGoogleLogin(request: Request, env: Env): Promise<Response> {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_REDIRECT_URI) {
    return jsonError("Google login is not configured.", 500);
  }

  const state = randomToken();
  const nonce = randomToken();
  const verifier = randomToken(48);
  const challenge = await pkceChallenge(verifier);

  const googleUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");

  googleUrl.search = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: env.GOOGLE_REDIRECT_URI,
    response_type: "code",
    scope: "openid email profile",
    state,
    nonce,
    code_challenge: challenge,
    code_challenge_method: "S256",
    prompt: "select_account",
  }).toString();

const response = new Response(null, {
  status: 302,
  headers: {
    Location: googleUrl.toString(),
  },
});


  response.headers.append(
    "Set-Cookie",
    cookie(OAUTH_STATE_COOKIE, state, OAUTH_DURATION),
  );
  response.headers.append(
    "Set-Cookie",
    cookie(OAUTH_NONCE_COOKIE, nonce, OAUTH_DURATION),
  );
  response.headers.append(
    "Set-Cookie",
    cookie(OAUTH_VERIFIER_COOKIE, verifier, OAUTH_DURATION),
  );

  return response;
}

async function googleCallback(
  request: Request,
  env: Env,
): Promise<Response> {
  const url = new URL(request.url);

  const state = url.searchParams.get("state");
  const code = url.searchParams.get("code");
  const googleError = url.searchParams.get("error");

  const expectedState = getCookie(request, OAUTH_STATE_COOKIE);
  const expectedNonce = getCookie(request, OAUTH_NONCE_COOKIE);
  const verifier = getCookie(request, OAUTH_VERIFIER_COOKIE);

  const fail = (message: string, status = 400): Response => {
    const response = jsonError(message, status);
    clearOAuthCookies(response);
    return response;
  };

  if (googleError) {
    return fail("Google sign-in was cancelled or denied.");
  }

  if (
    !state ||
    !expectedState ||
    state !== expectedState ||
    !code ||
    !expectedNonce ||
    !verifier
  ) {
    return fail("Invalid or expired sign-in request.");
  }

  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    return fail("Google login is not configured.", 500);
  }

  try {
    const tokenResponse = await fetch(
      "https://oauth2.googleapis.com/token",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          code,
          client_id: env.GOOGLE_CLIENT_ID,
          client_secret: env.GOOGLE_CLIENT_SECRET,
          redirect_uri: env.GOOGLE_REDIRECT_URI,
          grant_type: "authorization_code",
          code_verifier: verifier,
        }),
      },
    );

    if (!tokenResponse.ok) {
      return fail("Google token exchange failed.");
    }

    const tokenData = (await tokenResponse.json()) as {
      id_token?: string;
    };

    if (!tokenData.id_token) {
      return fail("Google did not return an identity token.");
    }

    const { payload } = await jwtVerify(
      tokenData.id_token,
      GOOGLE_JWKS,
      {
        issuer: [
          "https://accounts.google.com",
          "accounts.google.com",
        ],
        audience: env.GOOGLE_CLIENT_ID,
      },
    );

    if (
      typeof payload.sub !== "string" ||
      typeof payload.email !== "string" ||
      payload.email_verified !== true ||
      payload.nonce !== expectedNonce
    ) {
      return fail("Google identity verification failed.");
    }

    const email = payload.email.toLowerCase();

    if (!allowedEmail(email, env)) {
      return fail("This Google account is not authorized.", 403);
    }

    const now = Date.now();
    const userId = crypto.randomUUID();

    const user = await env.TEMPO_DB
      .prepare(`
        INSERT INTO users (
          id, google_sub, email, name, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(google_sub) DO UPDATE SET
          email = excluded.email,
          name = excluded.name,
          updated_at = excluded.updated_at
        RETURNING id
      `)
      .bind(
        userId,
        payload.sub,
        email,
        typeof payload.name === "string" ? payload.name : null,
        now,
        now,
      )
      .first<{ id: string }>();

    if (!user) {
      return fail("Could not create the user session.", 500);
    }

    const sessionToken = randomToken(32);
    const tokenHash = await sha256(sessionToken);
    const expiresAt = now + SESSION_DURATION * 1000;

    await env.TEMPO_DB
      .prepare(`
        INSERT INTO sessions (
          id, user_id, token_hash, expires_at, created_at
        )
        VALUES (?, ?, ?, ?, ?)
      `)
      .bind(
        crypto.randomUUID(),
        user.id,
        tokenHash,
        expiresAt,
        now,
      )
      .run();

    const response = new Response(null, {
        status: 302,
        headers: {
            Location: url.origin + "/",
        },
    });

    response.headers.append(
      "Set-Cookie",
      cookie(SESSION_COOKIE, sessionToken, SESSION_DURATION),
    );

    clearOAuthCookies(response);

    return response;
  } catch (error) {
    console.error("Google OAuth callback failed:", error);
    return fail("Google sign-in could not be completed.", 500);
  }
}


type SyncEntityType =
  | "entry"
  | "category"
  | "goal"
  | "reflection"
  | "task"
  | "preferences";


interface SyncChange {
  type: SyncEntityType;
  id: string;
  baseVersion: number;
  payload: Record<string, unknown>;
  deleted?: boolean;
}

async function authenticatedUserId(
  request: Request,
  env: Env,
): Promise<string | null> {
  const token = getCookie(request, SESSION_COOKIE);
  if (!token) return null;

  const tokenHash = await sha256(token);

  const session = await env.TEMPO_DB
    .prepare(`
      SELECT user_id
      FROM sessions
      WHERE token_hash = ?
        AND expires_at > ?
      LIMIT 1
    `)
    .bind(tokenHash, Date.now())
    .first<{ user_id: string }>();

  return session?.user_id ?? null;
}

function validSyncChange(value: unknown): value is SyncChange {
  if (!value || typeof value !== "object") return false;

  const item = value as Record<string, unknown>;

  const types: SyncEntityType[] = [
    "entry",
    "category",
    "goal",
    "reflection",
    "task",
    "preferences",
  ];

  return (
    typeof item.type === "string" &&
    types.includes(item.type as SyncEntityType) &&
    typeof item.id === "string" &&
    item.id.length > 0 &&
    item.id.length <= 200 &&
    Number.isSafeInteger(item.baseVersion) &&
    (item.baseVersion as number) >= 0 &&
    !!item.payload &&
    typeof item.payload === "object" &&
    !Array.isArray(item.payload) &&
    (item.deleted === undefined || typeof item.deleted === "boolean")
  );
}

async function pushSync(
  request: Request,
  env: Env,
): Promise<Response> {
  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(request.url).origin) {
    return jsonError("Invalid request origin.", 403);
  }

  const userId = await authenticatedUserId(request, env);
  if (!userId) return jsonError("Not authenticated.", 401);

  const contentLength = Number(request.headers.get("Content-Length") || 0);
  if (contentLength > 1_000_000) {
    return jsonError("Request too large.", 413);
  }

  let body: { changes?: unknown };

  try {
    body = await request.json() as { changes?: unknown };
  } catch {
    return jsonError("Invalid JSON.", 400);
  }

  if (
    !Array.isArray(body.changes) ||
    body.changes.length === 0 ||
    body.changes.length > 100 ||
    !body.changes.every(validSyncChange)
  ) {
    return jsonError("Invalid changes. Send between 1 and 100 valid records.", 400);
  }

  const accepted: Array<{
    type: SyncEntityType;
    id: string;
    version: number;
    updatedAt: number;
  }> = [];

  const conflicts: Array<{
    type: SyncEntityType;
    id: string;
    currentVersion: number;
  }> = [];

  for (const change of body.changes) {
    const now = Date.now();
    const payload = JSON.stringify(change.payload);

    if (payload.length > 100_000) {
      return jsonError(`Payload too large: ${change.id}`, 413);
    }

    const deletedAt = change.deleted ? now : null;
    let result: { version: number } | null = null;

    switch (change.type) {
      case "entry": {
        const start = change.payload.start;
        const startAt =
          typeof start === "number" && Number.isFinite(start) ? start : 0;

        const categoryId =
          typeof change.payload.categoryId === "string"
            ? change.payload.categoryId
            : null;

        result = await env.TEMPO_DB
          .prepare(`
            INSERT INTO entries (
              user_id, id, version, updated_at,
              deleted_at, start_at, category_id, payload
            )
            VALUES (?, ?, 1, ?, ?, ?, ?, ?)
            ON CONFLICT(user_id, id) DO UPDATE SET
              version = entries.version + 1,
              updated_at = excluded.updated_at,
              deleted_at = excluded.deleted_at,
              start_at = excluded.start_at,
              category_id = excluded.category_id,
              payload = excluded.payload
            WHERE entries.version = ?
            RETURNING version
          `)
          .bind(
            userId, change.id, now, deletedAt,
            startAt, categoryId, payload, change.baseVersion,
          )
          .first<{ version: number }>();
        break;
      }

      case "task": {
        const plannedDate =
            typeof change.payload.plannedDate === "string"
            ? change.payload.plannedDate
            : null;

        const dueDate =
            typeof change.payload.dueDate === "string"
            ? change.payload.dueDate
            : null;

        const status = ["inbox", "planned", "done", "cancelled"].includes(
            String(change.payload.status),
        )
            ? String(change.payload.status)
            : "inbox";

        const priority =
            Number.isInteger(change.payload.priority) &&
            Number(change.payload.priority) >= 0 &&
            Number(change.payload.priority) <= 2
            ? Number(change.payload.priority)
            : 0;

        const sortOrder =
            typeof change.payload.sortOrder === "number" &&
            Number.isFinite(change.payload.sortOrder)
            ? change.payload.sortOrder
            : 0;

        result = await env.TEMPO_DB
            .prepare(`
            INSERT INTO tasks (
                user_id, id, version, updated_at, deleted_at,
                planned_date, due_date, status, priority, sort_order, payload
            )
            VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(user_id, id) DO UPDATE SET
                version = tasks.version + 1,
                updated_at = excluded.updated_at,
                deleted_at = excluded.deleted_at,
                planned_date = excluded.planned_date,
                due_date = excluded.due_date,
                status = excluded.status,
                priority = excluded.priority,
                sort_order = excluded.sort_order,
                payload = excluded.payload
            WHERE tasks.version = ?
            RETURNING version
            `)
            .bind(
            userId,
            change.id,
            now,
            deletedAt,
            plannedDate,
            dueDate,
            status,
            priority,
            sortOrder,
            payload,
            change.baseVersion,
            )
            .first<{ version: number }>();

        break;
        }


      case "category":
      case "goal":
      case "reflection": {
        const table =
          change.type === "category" ? "categories" :
          change.type === "goal" ? "goals" : "reflections";

        const keyColumn = change.type === "reflection" ? "week" : "id";

        result = await env.TEMPO_DB
          .prepare(`
            INSERT INTO ${table} (
              user_id, ${keyColumn}, version, updated_at,
              deleted_at, payload
            )
            VALUES (?, ?, 1, ?, ?, ?)
            ON CONFLICT(user_id, ${keyColumn}) DO UPDATE SET
              version = ${table}.version + 1,
              updated_at = excluded.updated_at,
              deleted_at = excluded.deleted_at,
              payload = excluded.payload
            WHERE ${table}.version = ?
            RETURNING version
          `)
          .bind(
            userId, change.id, now, deletedAt,
            payload, change.baseVersion,
          )
          .first<{ version: number }>();
        break;
      }

      case "preferences": {
        if (change.id !== "preferences" || change.deleted) {
          return jsonError("Invalid preferences record.", 400);
        }

        result = await env.TEMPO_DB
          .prepare(`
            INSERT INTO preferences (
              user_id, version, updated_at, payload
            )
            VALUES (?, 1, ?, ?)
            ON CONFLICT(user_id) DO UPDATE SET
              version = preferences.version + 1,
              updated_at = excluded.updated_at,
              payload = excluded.payload
            WHERE preferences.version = ?
            RETURNING version
          `)
          .bind(userId, now, payload, change.baseVersion)
          .first<{ version: number }>();
        break;
      }
    }

    if (result) {
      accepted.push({
        type: change.type,
        id: change.id,
        version: result.version,
        updatedAt: now,
      });
    } else {
      let currentVersion = 0;

      if (change.type === "preferences") {
        const current = await env.TEMPO_DB
          .prepare("SELECT version FROM preferences WHERE user_id = ?")
          .bind(userId)
          .first<{ version: number }>();

        currentVersion = current?.version ?? 0;
      } else {
        const table =
            change.type === "entry" ? "entries" :
            change.type === "category" ? "categories" :
            change.type === "goal" ? "goals" :
            change.type === "task" ? "tasks" :
            "reflections";

        const keyColumn = change.type === "reflection" ? "week" : "id";

        const current = await env.TEMPO_DB
          .prepare(`
            SELECT version FROM ${table}
            WHERE user_id = ? AND ${keyColumn} = ?
          `)
          .bind(userId, change.id)
          .first<{ version: number }>();

        currentVersion = current?.version ?? 0;
      }

      conflicts.push({
        type: change.type,
        id: change.id,
        currentVersion,
      });
    }
  }

  return Response.json(
    { accepted, conflicts },
    { headers: { "Cache-Control": "no-store" } },
  );
}

async function pullSync(
  request: Request,
  env: Env,
): Promise<Response> {
  const userId = await authenticatedUserId(request, env);
  if (!userId) return jsonError("Not authenticated.", 401);

  const url = new URL(request.url);
  const cursor = Number(url.searchParams.get("cursor") ?? "0");

  if (!Number.isSafeInteger(cursor) || cursor < 0) {
    return jsonError("Invalid sync cursor.", 400);
  }

  const limit = 200;

  const rows = await env.TEMPO_DB
    .prepare(`
      SELECT sequence, entity_type, entity_id, version, operation
      FROM sync_changes
      WHERE user_id = ? AND sequence > ?
      ORDER BY sequence ASC
      LIMIT ?
    `)
    .bind(userId, cursor, limit)
    .all<{
      sequence: number;
      entity_type: SyncEntityType;
      entity_id: string;
      version: number;
      operation: string;
    }>();

  const changes = rows.results ?? [];
  const nextCursor = changes.length
    ? changes[changes.length - 1].sequence
    : cursor;

  // Keep only the latest change for each record in this batch.
  const latest = new Map<string, typeof changes[number]>();

  for (const change of changes) {
    latest.set(`${change.entity_type}:${change.entity_id}`, change);
  }

  const records = await Promise.all(
    Array.from(latest.values()).map(async (change) => {
      if (change.entity_type === "preferences") {
        const row = await env.TEMPO_DB
          .prepare(`
            SELECT version, updated_at, payload
            FROM preferences
            WHERE user_id = ?
          `)
          .bind(userId)
          .first<{
            version: number;
            updated_at: number;
            payload: string;
          }>();

        if (!row) return null;

        return {
          type: "preferences",
          id: "preferences",
          version: row.version,
          updatedAt: row.updated_at,
          deleted: false,
          payload: JSON.parse(row.payload),
        };
      }

      const table =
        change.entity_type === "entry" ? "entries" :
        change.entity_type === "category" ? "categories" :
        change.entity_type === "goal" ? "goals" :
        change.entity_type === "task" ? "tasks" :
            "reflections";

      const keyColumn =
        change.entity_type === "reflection" ? "week" : "id";

      const extraColumns =
        change.entity_type === "entry"
          ? ", start_at, category_id"
          : "";

      const row = await env.TEMPO_DB
        .prepare(`
          SELECT version, updated_at, deleted_at, payload ${extraColumns}
          FROM ${table}
          WHERE user_id = ? AND ${keyColumn} = ?
        `)
        .bind(userId, change.entity_id)
        .first<{
          version: number;
          updated_at: number;
          deleted_at: number | null;
          payload: string;
          start_at?: number;
          category_id?: string | null;
        }>();

      if (!row) return null;

      return {
        type: change.entity_type,
        id: change.entity_id,
        version: row.version,
        updatedAt: row.updated_at,
        deleted: row.deleted_at !== null,
        payload: JSON.parse(row.payload),
      };
    }),
  );

  return Response.json(
    {
      changes: records.filter(Boolean),
      cursor: nextCursor,
      hasMore: changes.length === limit,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}


async function getCurrentUser(
  request: Request,
  env: Env,
): Promise<Response> {
  const token = getCookie(request, SESSION_COOKIE);

  if (!token) {
    return jsonError("Not authenticated.", 401);
  }

  const tokenHash = await sha256(token);

  const user = await env.TEMPO_DB
    .prepare(`
      SELECT
        users.id,
        users.email,
        users.name,
        sessions.expires_at
      FROM sessions
      INNER JOIN users ON users.id = sessions.user_id
      WHERE sessions.token_hash = ?
        AND sessions.expires_at > ?
      LIMIT 1
    `)
    .bind(tokenHash, Date.now())
    .first<{
      id: string;
      email: string;
      name: string | null;
      expires_at: number;
    }>();

  if (!user) {
    return jsonError("Session expired or invalid.", 401);
  }

  return Response.json(
    {
      authenticated: true,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
      },
      expiresAt: user.expires_at,
    },
    {
      headers: { "Cache-Control": "no-store" },
    },
  );
}

async function logout(request: Request, env: Env): Promise<Response> {
  const token = getCookie(request, SESSION_COOKIE);

  if (token) {
    const tokenHash = await sha256(token);

    await env.TEMPO_DB
      .prepare("DELETE FROM sessions WHERE token_hash = ?")
      .bind(tokenHash)
      .run();
  }

  const response = Response.json(
    { success: true },
    { headers: { "Cache-Control": "no-store" } },
  );

  response.headers.append("Set-Cookie", clearCookie(SESSION_COOKIE));

  return response;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/api/health" && request.method === "GET") {
      try {
        const result = await env.TEMPO_DB
          .prepare("SELECT 1 AS connected")
          .first<{ connected: number }>();

        return Response.json({
          status: "ok",
          app: "tempo",
          database: result?.connected === 1 ? "connected" : "unavailable",
          timestamp: new Date().toISOString(),
        });
      } catch {
        return jsonError("Database unavailable.", 503);
      }
    }

    if (url.pathname === "/auth/google/start" && request.method === "GET") {
      return startGoogleLogin(request, env);
    }

    if (
      url.pathname === "/auth/google/callback" &&
      request.method === "GET"
    ) {
      return googleCallback(request, env);
    }

    if (url.pathname === "/api/me" && request.method === "GET") {
      return getCurrentUser(request, env);
    }


    if (url.pathname === "/api/sync/push" && request.method === "POST") {
        return pushSync(request, env);
    }

    if (url.pathname === "/api/sync/pull" && request.method === "GET") {
        return pullSync(request, env);
    }



    if (url.pathname === "/api/logout" && request.method === "POST") {
      return logout(request, env);
    }

    if (url.pathname.startsWith("/api/")) {
      return jsonError("Not found.", 404);
    }

    if (url.pathname.startsWith("/auth/")) {
      return jsonError("Not found.", 404);
    }

    return env.ASSETS.fetch(request);
  },
};
