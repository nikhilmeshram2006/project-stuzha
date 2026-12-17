import { createHash, randomBytes } from "node:crypto";
import { Router } from "express";
import type { CookieOptions, NextFunction, Request, Response } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";

import { prisma } from "../lib/prisma.js";
import { ensureWorkspaceRoot } from "../lib/workspace.js";

export const SESSION_COOKIE = "stuzha_session";

const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const BCRYPT_ROUNDS = 12;

export type PublicUser = {
  id: string;
  name: string;
  email: string;
};

declare global {
  namespace Express {
    interface Request {
      user?: PublicUser;
    }
  }
}

// --------------------------------------------------
// SESSION HELPERS
// --------------------------------------------------

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function cookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_TTL_MS,
  };
}

function normalizeEmail(email: string) {
  return email.trim().toLowerCase();
}

/**
 * Issues a new session. Only the SHA-256 hash of the token is stored, so a
 * database dump cannot be replayed as a valid cookie.
 */
async function createSession(userId: string): Promise<string> {
  const token = randomBytes(32).toString("base64url");

  await prisma.session.deleteMany({
    where: { userId, expiresAt: { lt: new Date() } },
  });

  await prisma.session.create({
    data: {
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + SESSION_TTL_MS),
      userId,
    },
  });

  return token;
}

/** Resolves a raw session token to its user, dropping expired sessions. */
export async function resolveSession(
  token: string | undefined
): Promise<PublicUser | null> {
  if (!token) return null;

  const session = await prisma.session.findUnique({
    where: { tokenHash: hashToken(token) },
    select: {
      id: true,
      expiresAt: true,
      user: { select: { id: true, name: true, email: true } },
    },
  });

  if (!session) return null;

  if (session.expiresAt.getTime() <= Date.now()) {
    await prisma.session
      .delete({ where: { id: session.id } })
      .catch(() => undefined);

    return null;
  }

  return session.user;
}

/**
 * Reads a cookie straight from a Cookie header. Socket.IO handshakes never pass
 * through Express, so the cookie parser middleware is not available there.
 */
export function readSessionCookie(
  cookieHeader: string | undefined
): string | undefined {
  if (!cookieHeader) return undefined;

  for (const part of cookieHeader.split(";")) {
    const separator = part.indexOf("=");

    if (separator === -1) continue;
    if (part.slice(0, separator).trim() !== SESSION_COOKIE) continue;

    const value = part.slice(separator + 1).trim();

    try {
      return decodeURIComponent(value);
    } catch {
      return undefined;
    }
  }

  return undefined;
}

/** Rejects unauthenticated API requests. Mounted for everything but health and auth. */
export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const user = await resolveSession(req.cookies?.[SESSION_COOKIE]);

    if (!user) {
      res.status(401).json({ error: "Authentication required." });
      return;
    }

    req.user = user;
    next();
  } catch (error) {
    next(error);
  }
}

// --------------------------------------------------
// VALIDATION
// --------------------------------------------------

const registerSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Enter your name.")
    .max(80, "Name is too long."),
  email: z.string().trim().pipe(z.email("Enter a valid email address.")),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters.")
    .max(72, "Password must be 72 characters or fewer."),
});

const loginSchema = z.object({
  email: z.string().trim().min(1, "Enter your email."),
  password: z.string().min(1, "Enter your password."),
});

function firstIssue(error: z.ZodError): string {
  return error.issues[0]?.message ?? "Invalid request.";
}

/** Prisma reports a duplicate unique field as P2002 (a taken email here). */
function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "P2002"
  );
}

// --------------------------------------------------
// ROUTES
// --------------------------------------------------

export const authRouter = Router();

authRouter.post("/register", async (req, res) => {
  const parsed = registerSchema.safeParse(req.body ?? {});

  if (!parsed.success) {
    res.status(400).json({ error: firstIssue(parsed.error) });
    return;
  }

  const email = normalizeEmail(parsed.data.email);
  const passwordHash = await bcrypt.hash(parsed.data.password, BCRYPT_ROUNDS);

  try {
    const user = await prisma.user.create({
      data: { name: parsed.data.name, email, passwordHash },
      select: { id: true, name: true, email: true },
    });

    // Every account gets its own workspace directory, so this is the moment it
    // starts existing. Nothing is shared with another account.
    await ensureWorkspaceRoot(user.id);

    const token = await createSession(user.id);

    res.cookie(SESSION_COOKIE, token, cookieOptions());
    res.status(201).json({ user });
  } catch (error) {
    if (isUniqueViolation(error)) {
      res
        .status(409)
        .json({ error: "An account with that email already exists." });
      return;
    }

    throw error;
  }
});

authRouter.post("/login", async (req, res) => {
  const parsed = loginSchema.safeParse(req.body ?? {});

  if (!parsed.success) {
    res.status(400).json({ error: firstIssue(parsed.error) });
    return;
  }

  const email = normalizeEmail(parsed.data.email);

  const user = await prisma.user.findUnique({
    where: { email },
    select: { id: true, name: true, email: true, passwordHash: true },
  });

  const passwordMatches = user
    ? await bcrypt.compare(parsed.data.password, user.passwordHash)
    : false;

  if (!user || !passwordMatches) {
    res.status(401).json({ error: "Invalid email or password." });
    return;
  }

  const token = await createSession(user.id);

  res.cookie(SESSION_COOKIE, token, cookieOptions());
  res.json({ user: { id: user.id, name: user.name, email: user.email } });
});

authRouter.post("/logout", async (req, res) => {
  const token = req.cookies?.[SESSION_COOKIE];

  if (token) {
    await prisma.session.deleteMany({ where: { tokenHash: hashToken(token) } });
  }

  const { maxAge: _maxAge, ...clearOptions } = cookieOptions();

  res.clearCookie(SESSION_COOKIE, clearOptions);
  res.json({ ok: true });
});

authRouter.get("/session", async (req, res) => {
  const user = await resolveSession(req.cookies?.[SESSION_COOKIE]);

  if (!user) {
    res.status(401).json({ error: "Not authenticated." });
    return;
  }

  res.json({ user });
});
