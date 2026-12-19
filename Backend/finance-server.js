const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const express = require("express");
const { Pool } = require("pg");
const cors = require("cors");
const nodemailer = require("nodemailer");
const { OAuth2Client } = require("google-auth-library");

const SESSION_COOKIE = "mine_session";
const SESSION_DURATION_MS = 1000 * 60 * 60 * 24 * 7;
const EMAIL_VERIFY_DURATION_MS = 1000 * 60 * 60 * 24;
const PASSWORD_RESET_DURATION_MS = 1000 * 60 * 60;
const DEFAULT_DATA_FILE = path.join(__dirname, "data", "mine-users.json");

function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return { salt, hash };
}

function passwordMatches(password, user) {
  if (!user?.salt || !user?.passwordHash) return false;
  const candidate = Buffer.from(hashPassword(password, user.salt).hash, "hex");
  const stored = Buffer.from(user.passwordHash, "hex");
  return candidate.length === stored.length && crypto.timingSafeEqual(candidate, stored);
}

function hashToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function createSmtpSender(options = {}) {
  if (options.sendEmail) return options.sendEmail;
  const host = options.smtpHost || process.env.SMTP_HOST;
  const from = options.smtpFrom || process.env.SMTP_FROM;
  if (!host || !from) return null;
  const port = Number(options.smtpPort || process.env.SMTP_PORT || 587);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("SMTP_PORT must be a valid port.");
  const user = options.smtpUser || process.env.SMTP_USER;
  const pass = options.smtpPassword || process.env.SMTP_PASSWORD;
  const transporter = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    ...(user && pass ? { auth: { user, pass } } : {}),
  });
  return (message) => transporter.sendMail({ from, ...message });
}

function publicUser(user) {
  return {
    id: user.id,
    email: user.email,
    role: user.role,
    createdAt: user.createdAt,
    active: user.active,
    emailVerified: user.emailVerified === true,
    shareUsage: user.shareUsage === true,
    shareAccountSummaries: user.shareAccountSummaries === true,
  };
}

function publicAdminUser(user) {
  const usage = user.shareUsage ? user.usage : null;
  return {
    ...publicUser(user),
    lastActiveAt: user.shareUsage ? user.lastActiveAt || null : null,
    usage: {
      imports: usage?.imports || 0,
      pageViews: usage?.pageViews || {},
    },
    accountSummaries: user.shareAccountSummaries ? user.accountSummaries || [] : [],
  };
}

function sanitizeAccountSummaries(value) {
  if (!Array.isArray(value) || value.length > 50) return null;
  const summaries = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    const provider = String(item.provider || "").trim().slice(0, 80);
    const label = String(item.label || "").trim().slice(0, 60);
    const lastFour = String(item.lastFour || "").replace(/\D/g, "").slice(-4);
    const balance = item.balance == null ? null : Number(item.balance);
    const balanceDate = String(item.balanceDate || "");
    if (!provider || !label || (balance != null && !Number.isFinite(balance))) return null;
    if (balanceDate && !/^\d{4}-\d{2}-\d{2}$/.test(balanceDate)) return null;
    summaries.push({
      provider,
      label,
      lastFour,
      balance: balance == null ? null : Math.round(balance * 100) / 100,
      balanceDate,
    });
  }
  return summaries;
}

function readCookie(request, name) {
  const cookie = request.headers.cookie || "";
  const pair = cookie.split(";").map((value) => value.trim()).find((value) => value.startsWith(`${name}=`));
  return pair ? decodeURIComponent(pair.slice(name.length + 1)) : "";
}

function cleanReportDetail(value) {
  return value
    .trim()
    .slice(0, 1000)
    .replace(/\+?\d[\d\s().-]{5,}\d/g, "[number removed]")
    .replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, "[email removed]");
}

function createFinanceServer(options = {}) {
  const app = express();
  if (process.env.NODE_ENV === "production") app.set("trust proxy", 1);
  const ownerEmail = String(options.ownerEmail ?? process.env.OWNER_EMAIL ?? "").trim().toLowerCase();
  const ownerPassword = options.ownerPassword ?? process.env.OWNER_PASSWORD ?? "";
  const googleClientId = String(options.googleClientId ?? process.env.GOOGLE_CLIENT_ID ?? "").trim();
  const googleClient = googleClientId ? new OAuth2Client(googleClientId) : null;
  const verifyGoogleToken = options.verifyGoogleToken || (async (credential) => {
    if (!googleClient) throw new Error("Google sign-in is not configured.");
    const ticket = await googleClient.verifyIdToken({ idToken: credential, audience: googleClientId });
    return ticket.getPayload();
  });
  const emailSender = createSmtpSender(options);
  const emailBaseUrl = String(options.appBaseUrl || process.env.APP_BASE_URL || "http://localhost:5173").replace(/\/+$/, "");
  const dataFile = options.dataFile || process.env.MINE_DATA_FILE || DEFAULT_DATA_FILE;
  const allowedOrigins = options.allowedOrigins || (
    process.env.CLIENT_ORIGIN
      ? process.env.CLIENT_ORIGIN.split(",").map((origin) => origin.trim()).filter(Boolean)
      : ["http://localhost:5173", "http://127.0.0.1:5173"]
  );
  const secureCookie = options.secureCookie ?? process.env.NODE_ENV === "production";
  const pool = options.pool || (process.env.DATABASE_URL ? new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.DATABASE_SSL === "disable" ? false : (process.env.DATABASE_SSL === "require" ? { rejectUnauthorized: true } : undefined),
    max: Number(process.env.DB_POOL_MAX || 5),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  }) : null);
  if (process.env.NODE_ENV === "production" && !pool) throw new Error("DATABASE_URL is required in production.");
  let state = { users: [], reports: [], errors: [], sessions: [] };
  const sessions = new Map();
  const loginAttempts = new Map();
  const emailTokenAttempts = new Map();
  let writeQueue = Promise.resolve();
  let mustPersistInitialState = false;
  function normalizeState(value) {
    value ||= {};
    value.users ||= [];
    value.reports ||= [];
    value.errors ||= [];
    value.sessions ||= [];
    value.users.forEach((user) => {
    if (user.role === "owner") user.emailVerified = true;
    else user.emailVerified = user.emailVerified === true;
    user.shareUsage = user.shareUsage === true;
    user.shareAccountSummaries = user.shareAccountSummaries === true;
    user.usage ||= { imports: 0, pageViews: {} };
    user.usage.imports = Number.isInteger(user.usage.imports) ? user.usage.imports : 0;
    user.usage.pageViews ||= {};
    user.accountSummaries = Array.isArray(user.accountSummaries) ? user.accountSummaries : [];
    });
    return value;
  }
  const ready = (async () => {
    if (pool) {
      await pool.query("CREATE TABLE IF NOT EXISTS mine_app_state (id smallint PRIMARY KEY CHECK (id = 1), payload jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())");
      const result = await pool.query("SELECT payload FROM mine_app_state WHERE id = 1");
      if (result.rowCount) state = normalizeState(result.rows[0].payload);
      else {
        mustPersistInitialState = true;
        if (fs.existsSync(dataFile)) state = normalizeState(JSON.parse(fs.readFileSync(dataFile, "utf8")));
      }
    } else {
      fs.mkdirSync(path.dirname(dataFile), { recursive: true });
      if (fs.existsSync(dataFile)) state = normalizeState(JSON.parse(fs.readFileSync(dataFile, "utf8")));
    }
    state = normalizeState(state);
    state.sessions.forEach((session) => sessions.set(session.tokenHash, session));
    if (ownerEmail && ownerPassword) {
    let owner = state.users.find((user) => user.email === ownerEmail);
    if (!owner) {
      owner = {
        id: crypto.randomUUID(),
        email: ownerEmail,
        createdAt: new Date().toISOString(),
      };
      state.users.push(owner);
    }
    const credentials = hashPassword(ownerPassword);
    Object.assign(owner, {
      role: "owner",
      active: true,
      emailVerified: true,
      salt: credentials.salt,
      passwordHash: credentials.hash,
      shareUsage: owner.shareUsage === true,
      shareAccountSummaries: owner.shareAccountSummaries === true,
      usage: owner.usage || { imports: 0, pageViews: {} },
      accountSummaries: owner.accountSummaries || [],
    });
    await writeState();
    } else if (mustPersistInitialState) {
      await writeState();
    }
  })();

  function writeState() {
    if (pool) {
      const payload = JSON.stringify(state);
      writeQueue = writeQueue.catch(() => {}).then(() => pool.query(
        "INSERT INTO mine_app_state (id, payload, updated_at) VALUES (1, $1::jsonb, now()) ON CONFLICT (id) DO UPDATE SET payload = EXCLUDED.payload, updated_at = now()",
        [payload],
      ));
      return writeQueue;
    }
    const temporaryFile = `${dataFile}.${process.pid}.tmp`;
    fs.writeFileSync(temporaryFile, JSON.stringify(state, null, 2), { mode: 0o600 });
    fs.renameSync(temporaryFile, dataFile);
  }

  function findSessionUser(request) {
    const token = readCookie(request, SESSION_COOKIE);
    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    const session = sessions.get(tokenHash);
    if (!session) return null;
    if (session.expiresAt <= Date.now()) {
      sessions.delete(tokenHash);
      state.sessions = state.sessions.filter((item) => item.tokenHash !== tokenHash);
      return null;
    }
    const user = state.users.find((item) => item.id === session.userId && item.active);
    if (!user) {
      sessions.delete(tokenHash);
      state.sessions = state.sessions.filter((item) => item.tokenHash !== tokenHash);
      return null;
    }
    return user;
  }

  function requireUser(request, response, next) {
    request.user = findSessionUser(request);
    if (!request.user) return response.status(401).json({ error: "Please sign in to continue." });
    next();
  }

  function requireOwner(request, response, next) {
    request.user = findSessionUser(request);
    if (!request.user) return response.status(401).json({ error: "Please sign in to continue." });
    if (request.user.role !== "owner") return response.status(403).json({ error: "Owner access is required." });
    next();
  }

  function setSessionCookie(response, token) {
    const secure = secureCookie ? "; Secure" : "";
    const sameSite = secureCookie ? "None" : "Strict";
    response.setHeader("Set-Cookie", `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=${sameSite}; Path=/; Max-Age=${SESSION_DURATION_MS / 1000}${secure}`);
  }

  async function startSession(user, response) {
    const token = crypto.randomBytes(32).toString("hex");
    const session = { tokenHash: crypto.createHash("sha256").update(token).digest("hex"), userId: user.id, expiresAt: Date.now() + SESSION_DURATION_MS };
    sessions.set(session.tokenHash, session);
    state.sessions = state.sessions.filter((item) => item.expiresAt > Date.now());
    state.sessions.push(session);
    await writeState();
    setSessionCookie(response, token);
  }

  function canSendEmailToken(email, kind) {
    const key = `${kind}:${email}`;
    const lastSentAt = emailTokenAttempts.get(key) || 0;
    if (Date.now() - lastSentAt < 60 * 1000) return false;
    emailTokenAttempts.set(key, Date.now());
    if (emailTokenAttempts.size > 1000) {
      for (const [attemptKey, timestamp] of emailTokenAttempts.entries()) {
        if (Date.now() - timestamp > 60 * 60 * 1000) emailTokenAttempts.delete(attemptKey);
      }
    }
    return true;
  }

  async function sendAccountEmail(user, kind, token) {
    const query = kind === "verify" ? "verify" : "reset";
    const link = `${emailBaseUrl}/?${query}=${encodeURIComponent(token)}`;
    const verification = kind === "verify";
    const action = verification ? "verify your email address" : "reset your password";
    const subject = verification ? "Verify your Mine email" : "Reset your Mine password";
    await emailSender({
      to: user.email,
      subject,
      text: `Use this link to ${action}: ${link}\n\nThis link expires in ${verification ? "24 hours" : "1 hour"}. If you did not request this, you can ignore this email.`,
      html: `<p>Use this link to ${action}:</p><p><a href="${link}">${verification ? "Verify email" : "Reset password"}</a></p><p>This link expires in ${verification ? "24 hours" : "1 hour"}. If you did not request this, you can ignore this email.</p>`,
    });
  }

  app.use(cors({
    credentials: true,
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
      return callback(new Error("Origin is not allowed."));
    },
  }));
  app.use((_request, response, next) => {
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("X-Frame-Options", "DENY");
    response.setHeader("Referrer-Policy", "no-referrer");
    if (process.env.NODE_ENV === "production") response.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    next();
  });
  app.use(express.json({ limit: "12kb" }));
  app.use(async (_request, _response, next) => {
    try { await ready; next(); } catch (error) { next(error); }
  });
  app.use("/api", (request, response, next) => {
    const changesState = ["POST", "PATCH", "PUT", "DELETE"].includes(request.method);
    const origin = request.get("origin");
    if (changesState && origin && !allowedOrigins.includes(origin)) {
      return response.status(403).json({ error: "Request origin is not allowed." });
    }
    next();
  });

  app.get("/api/health", async (_request, response) => response.json({ status: "ok", service: "mine-finance-api" }));

  app.post("/api/auth/signup", async (request, response) => {
    if (!emailSender) return response.status(503).json({ error: "Email delivery is not configured. Configure SMTP before creating accounts." });
    const email = String(request.body?.email || "").trim().toLowerCase();
    const password = String(request.body?.password || "");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      return response.status(400).json({ error: "Enter a valid email address." });
    }
    if (password.length < 12 || password.length > 256) {
      return response.status(400).json({ error: "Use a password between 12 and 256 characters." });
    }
    if (state.users.some((user) => user.email === email)) {
      return response.status(409).json({ error: "An account with that email already exists." });
    }
    const credentials = hashPassword(password);
    const user = {
      id: crypto.randomUUID(),
      email,
      role: "user",
      active: true,
      createdAt: new Date().toISOString(),
      emailVerified: false,
      salt: credentials.salt,
      passwordHash: credentials.hash,
      shareUsage: false,
      shareAccountSummaries: false,
      usage: { imports: 0, pageViews: {} },
      accountSummaries: [],
    };
    const token = crypto.randomBytes(32).toString("hex");
    user.emailVerificationTokenHash = hashToken(token);
    user.emailVerificationExpiresAt = Date.now() + EMAIL_VERIFY_DURATION_MS;
    state.users.push(user);
    await writeState();
    try {
      await sendAccountEmail(user, "verify", token);
    } catch (error) {
      state.users = state.users.filter((item) => item.id !== user.id);
      await writeState();
      throw error;
    }
    response.status(201).json({ verificationRequired: true, email: user.email });
  });

  app.post("/api/auth/login", async (request, response) => {
    const email = String(request.body?.email || "").trim().toLowerCase();
    const password = String(request.body?.password || "");
    const key = `${request.ip}|${email}`;
    const attempt = loginAttempts.get(key) || { count: 0, startedAt: Date.now() };
    if (Date.now() - attempt.startedAt > 15 * 60 * 1000) {
      attempt.count = 0;
      attempt.startedAt = Date.now();
    }
    if (attempt.count >= 10) return response.status(429).json({ error: "Too many sign-in attempts. Try again later." });
    const user = state.users.find((item) => item.email === email);
    if (!user || !user.active || !passwordMatches(password, user)) {
      attempt.count += 1;
      loginAttempts.set(key, attempt);
      return response.status(401).json({ error: "Email or password is incorrect." });
    }
    if (!user.emailVerified) {
      return response.status(403).json({ error: "Verify your email before signing in. Check your inbox or request a new verification link." });
    }
    loginAttempts.delete(key);
    await startSession(user, response);
    response.json({ user: publicUser(user) });
  });

  app.post("/api/auth/google", async (request, response) => {
    if (!googleClientId) {
      return response.status(503).json({ error: "Google sign-in is not configured on this server." });
    }
    const credential = String(request.body?.credential || "");
    if (!credential || credential.length > 12000) {
      return response.status(400).json({ error: "A valid Google sign-in credential is required." });
    }
    let claims;
    try {
      claims = await verifyGoogleToken(credential);
    } catch {
      return response.status(401).json({ error: "Google sign-in could not be verified. Try again." });
    }
    const email = String(claims?.email || "").trim().toLowerCase();
    const subject = String(claims?.sub || "");
    const emailVerified = claims?.email_verified === true || claims?.email_verified === "true";
    if (!emailVerified || !subject || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      return response.status(401).json({ error: "Google must confirm a valid email address before signing in." });
    }
    const linkedUser = state.users.find((user) => user.googleSub === subject);
    if (linkedUser && linkedUser.email !== email) {
      return response.status(409).json({ error: "This Google account is already linked to a different email." });
    }
    let user = state.users.find((item) => item.email === email);
    if (user && (!user.active || (user.googleSub && user.googleSub !== subject))) {
      return response.status(403).json({ error: "This Mine account cannot be accessed with that Google account." });
    }
    if (!user) {
      user = {
        id: crypto.randomUUID(),
        email,
        role: "user",
        active: true,
        createdAt: new Date().toISOString(),
        emailVerified: true,
        shareUsage: false,
        shareAccountSummaries: false,
        usage: { imports: 0, pageViews: {} },
        accountSummaries: [],
      };
      state.users.push(user);
    }
    user.googleSub = subject;
    user.emailVerified = true;
    delete user.emailVerificationTokenHash;
    delete user.emailVerificationExpiresAt;
    await writeState();
    await startSession(user, response);
    response.json({ user: publicUser(user) });
  });

  app.post("/api/auth/resend-verification", async (request, response) => {
    if (!emailSender) return response.status(503).json({ error: "Email delivery is not configured. Configure SMTP before requesting verification." });
    const email = String(request.body?.email || "").trim().toLowerCase();
    const user = state.users.find((item) => item.email === email && item.active && !item.emailVerified);
    if (user && canSendEmailToken(email, "verify")) {
      const token = crypto.randomBytes(32).toString("hex");
      user.emailVerificationTokenHash = hashToken(token);
      user.emailVerificationExpiresAt = Date.now() + EMAIL_VERIFY_DURATION_MS;
      await writeState();
      await sendAccountEmail(user, "verify", token);
    }
    response.status(202).json({ message: "If the account needs verification, a link will be sent to that email." });
  });

  app.post("/api/auth/verify-email", async (request, response) => {
    const token = String(request.body?.token || "");
    const hashedToken = hashToken(token);
    const user = state.users.find((item) => item.emailVerificationTokenHash === hashedToken
      && item.emailVerificationExpiresAt > Date.now());
    if (!user || !user.active) return response.status(400).json({ error: "This verification link is invalid or expired." });
    user.emailVerified = true;
    delete user.emailVerificationTokenHash;
    delete user.emailVerificationExpiresAt;
    await writeState();
    await startSession(user, response);
    response.json({ user: publicUser(user) });
  });

  app.post("/api/auth/password-reset/request", async (request, response) => {
    if (!emailSender) return response.status(503).json({ error: "Email delivery is not configured. Configure SMTP before requesting password resets." });
    const email = String(request.body?.email || "").trim().toLowerCase();
    const user = state.users.find((item) => item.email === email && item.active && item.emailVerified);
    if (user && canSendEmailToken(email, "reset")) {
      const token = crypto.randomBytes(32).toString("hex");
      user.passwordResetTokenHash = hashToken(token);
      user.passwordResetExpiresAt = Date.now() + PASSWORD_RESET_DURATION_MS;
      await writeState();
      await sendAccountEmail(user, "reset", token);
    }
    response.status(202).json({ message: "If an active account exists for that email, a password-reset link will be sent." });
  });

  app.post("/api/auth/password-reset/confirm", async (request, response) => {
    const token = String(request.body?.token || "");
    const password = String(request.body?.password || "");
    if (password.length < 12 || password.length > 256) {
      return response.status(400).json({ error: "Use a password between 12 and 256 characters." });
    }
    const hashedToken = hashToken(token);
    const user = state.users.find((item) => item.passwordResetTokenHash === hashedToken
      && item.passwordResetExpiresAt > Date.now());
    if (!user || !user.active || !user.emailVerified) {
      return response.status(400).json({ error: "This password-reset link is invalid or expired." });
    }
    const credentials = hashPassword(password);
    user.salt = credentials.salt;
    user.passwordHash = credentials.hash;
    delete user.passwordResetTokenHash;
    delete user.passwordResetExpiresAt;
    for (const [sessionToken, session] of sessions.entries()) {
      if (session.userId === user.id) sessions.delete(sessionToken);
    }
    state.sessions = state.sessions.filter((session) => session.userId !== user.id);
    await writeState();
    response.json({ message: "Password reset. You can now sign in with your new password." });
  });

  app.post("/api/auth/logout", async (request, response) => {
    const token = readCookie(request, SESSION_COOKIE);
    if (token) {
      const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
      sessions.delete(tokenHash);
      state.sessions = state.sessions.filter((session) => session.tokenHash !== tokenHash);
      await writeState();
    }
    const sameSite = secureCookie ? "None" : "Strict";
    response.setHeader("Set-Cookie", `${SESSION_COOKIE}=; HttpOnly; SameSite=${sameSite}; Path=/; Max-Age=0${secureCookie ? "; Secure" : ""}`);
    response.status(204).end();
  });

  app.get("/api/auth/session", async (request, response) => {
    const user = findSessionUser(request);
    response.json({ user: user ? publicUser(user) : null });
  });

  app.patch("/api/account/privacy", requireUser, async (request, response) => {
    const { shareUsage, shareAccountSummaries } = request.body || {};
    if (typeof shareUsage !== "boolean" || typeof shareAccountSummaries !== "boolean") {
      return response.status(400).json({ error: "Both sharing preferences must be selected." });
    }
    request.user.shareUsage = shareUsage;
    request.user.shareAccountSummaries = shareAccountSummaries;
    if (!shareUsage) {
      request.user.usage = { imports: 0, pageViews: {} };
      request.user.lastActiveAt = null;
    }
    if (!shareAccountSummaries) request.user.accountSummaries = [];
    await writeState();
    response.json({ user: publicUser(request.user) });
  });

  app.put("/api/account/summaries", requireUser, async (request, response) => {
    if (!request.user.shareAccountSummaries) {
      return response.status(403).json({ error: "Enable account-summary sharing in Settings first." });
    }
    const summaries = sanitizeAccountSummaries(request.body?.accounts);
    if (!summaries) return response.status(400).json({ error: "Account summaries are invalid or exceed the 50-account limit." });
    request.user.accountSummaries = summaries;
    await writeState();
    response.status(204).end();
  });

  app.post("/api/usage", requireUser, async (request, response) => {
    if (!request.user.shareUsage) {
      return response.status(403).json({ error: "Enable usage sharing in Settings first." });
    }
    const { event } = request.body || {};
    request.user.usage ||= { imports: 0, pageViews: {} };
    if (event === "page_view") {
      const allowedPages = new Set(["Dashboard", "Transactions", "People", "Calendar", "Analytics", "All accounts", "Settings"]);
      if (!allowedPages.has(request.body.page)) return response.status(400).json({ error: "Usage page is invalid." });
      request.user.usage.pageViews[request.body.page] = (request.user.usage.pageViews[request.body.page] || 0) + 1;
    } else if (event === "sms_import") {
      const count = request.body.count;
      if (!Number.isInteger(count) || count < 1 || count > 1000) {
        return response.status(400).json({ error: "Import count must be between 1 and 1000." });
      }
      request.user.usage.imports = (request.user.usage.imports || 0) + count;
    } else {
      return response.status(400).json({ error: "Usage event is not supported." });
    }
    request.user.lastActiveAt = new Date().toISOString();
    await writeState();
    response.status(204).end();
  });

  app.post("/api/reports", requireUser, async (request, response) => {
    const description = cleanReportDetail(String(request.body?.description || ""));
    const provider = String(request.body?.provider || "Unknown provider").trim().slice(0, 80);
    if (description.length < 8) return response.status(400).json({ error: "Describe the issue in at least 8 characters." });
    const report = {
      id: crypto.randomUUID(),
      userId: request.user.id,
      email: request.user.email,
      provider,
      description,
      status: "open",
      createdAt: new Date().toISOString(),
    };
    state.reports.unshift(report);
    await writeState();
    response.status(201).json({ id: report.id, status: report.status });
  });

  app.get("/api/admin/overview", requireOwner, async (_request, response) => {
    const users = state.users.filter((user) => user.role !== "owner");
    response.json({
      users: users.length,
      activeUsers: users.filter((user) => user.active).length,
      usageSharingUsers: users.filter((user) => user.shareUsage).length,
      accountSummarySharingUsers: users.filter((user) => user.shareAccountSummaries).length,
      totalImports: users.reduce((sum, user) => sum + (user.shareUsage ? user.usage?.imports || 0 : 0), 0),
      totalPageViews: users.reduce((sum, user) => sum + (user.shareUsage
        ? Object.values(user.usage?.pageViews || {}).reduce((count, views) => count + views, 0)
        : 0), 0),
      openReports: state.reports.filter((report) => report.status === "open").length,
      reports: state.reports.slice(0, 30),
      errors: state.errors.slice(-30).reverse(),
      recentUsers: users.slice(-50).reverse().map(publicAdminUser),
      financialDataStored: users.some((user) => user.shareAccountSummaries && user.accountSummaries?.length),
    });
  });

  app.patch("/api/admin/users/:id", requireOwner, async (request, response) => {
    const user = state.users.find((item) => item.id === request.params.id);
    if (!user || user.role === "owner") return response.status(404).json({ error: "User not found." });
    if (typeof request.body?.active !== "boolean") return response.status(400).json({ error: "An active boolean is required." });
    user.active = request.body.active;
    if (!user.active) {
      for (const [token, session] of sessions.entries()) {
        if (session.userId === user.id) sessions.delete(token);
      }
      state.sessions = state.sessions.filter((session) => session.userId !== user.id);
    }
    await writeState();
    response.json({ user: publicUser(user) });
  });

  app.delete("/api/admin/users/:id", requireOwner, async (request, response) => {
    const index = state.users.findIndex((item) => item.id === request.params.id);
    if (index < 0 || state.users[index].role === "owner") return response.status(404).json({ error: "User not found." });
    const [user] = state.users.splice(index, 1);
    state.reports = state.reports.filter((report) => report.userId !== user.id);
    for (const [token, session] of sessions.entries()) {
      if (session.userId === user.id) sessions.delete(token);
    }
    state.sessions = state.sessions.filter((session) => session.userId !== user.id);
    await writeState();
    response.status(204).end();
  });

  app.patch("/api/admin/reports/:id", requireOwner, async (request, response) => {
    const report = state.reports.find((item) => item.id === request.params.id);
    if (!report) return response.status(404).json({ error: "Report not found." });
    if (!["open", "resolved"].includes(request.body?.status)) {
      return response.status(400).json({ error: "Status must be open or resolved." });
    }
    report.status = request.body.status;
    await writeState();
    response.json({ id: report.id, status: report.status });
  });

  app.use(async (error, request, response, _next) => {
    const entry = {
      id: crypto.randomUUID(),
      path: String(request.path || "").slice(0, 120),
      method: request.method,
      time: new Date().toISOString(),
    };
    state.errors.push(entry);
    state.errors = state.errors.slice(-100);
    try {
      await writeState();
    } catch {
      console.error("Mine API could not persist error metadata.");
    }
    response.status(500).json({ error: "The server could not complete this request." });
  });

  app.locals.ready = ready;
  app.locals.pool = pool;
  return app;
}

if (require.main === module) {
  const app = createFinanceServer();
  const port = Number(process.env.PORT || process.env.MINE_API_PORT || 1081);
  app.locals.ready.then(() => app.listen(port, "0.0.0.0", () => {
      console.log(`Mine finance API listening on port ${port}`);
      if (!process.env.OWNER_EMAIL || !process.env.OWNER_PASSWORD) {
        console.warn("Owner access is disabled until OWNER_EMAIL and OWNER_PASSWORD are configured.");
      }
    }))
    .catch((error) => { console.error("Mine finance API failed to initialize.", error); process.exitCode = 1; });
}

module.exports = { createFinanceServer };
