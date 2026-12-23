const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, test } = require("node:test");
const { createFinanceServer } = require("./finance-server");

const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "mine-finance-test-"));
const dataFile = path.join(temporaryDirectory, "users.json");
const sentEmails = [];
const googleCredentials = new Map([
  ["google-new-user", { email: "google@example.test", email_verified: true, sub: "google-sub-1" }],
  ["google-link-existing", { email: "link@example.test", email_verified: true, sub: "google-sub-2" }],
  ["google-unverified", { email: "unverified@example.test", email_verified: false, sub: "google-sub-3" }],
  ["google-link-takeover", { email: "takeover@example.test", email_verified: true, sub: "google-sub-4" }],
]);
const app = createFinanceServer({
  dataFile,
  ownerEmail: "owner@example.test",
  ownerPassword: "A-long-owner-password-1!",
  allowedOrigins: ["http://localhost:5173"],
  appBaseUrl: "http://mine.example.test",
  sendEmail: async (message) => sentEmails.push(message),
  googleClientId: "test-google-client-id",
  verifyGoogleToken: async (credential) => {
    const claims = googleCredentials.get(credential);
    if (!claims) throw new Error("Invalid test credential.");
    return claims;
  },
});
const server = app.listen(0);
const baseUrl = new Promise((resolve) => server.once("listening", () => {
  resolve(`http://127.0.0.1:${server.address().port}`);
}));

after(() => {
  server.close();
  fs.rmSync(temporaryDirectory, { recursive: true, force: true });
});

async function request(pathname, { method = "GET", body, rawBody, cookie, headers = {} } = {}) {
  const url = await baseUrl;
  const response = await fetch(`${url}${pathname}`, {
    method,
    headers: {
      ...(body || rawBody ? { "Content-Type": "application/json" } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...headers,
    },
    body: rawBody ?? (body ? JSON.stringify(body) : undefined),
  });
  const payload = response.status === 204 ? null : await response.json();
  const setCookie = response.headers.get("set-cookie");
  return {
    response,
    payload,
    cookie: setCookie ? setCookie.split(";")[0] : cookie,
  };
}

test("email accounts, owner controls, and private error reports", async () => {
  const ownerLogin = await request("/api/auth/login", {
    method: "POST",
    body: { email: "owner@example.test", password: "A-long-owner-password-1!" },
  });
  assert.equal(ownerLogin.response.status, 200);
  assert.equal(ownerLogin.payload.user.role, "owner");

  const invalidSignup = await request("/api/auth/signup", {
    method: "POST",
    body: { email: "person@example.test", password: "short" },
  });
  assert.equal(invalidSignup.response.status, 400);

  const signup = await request("/api/auth/signup", {
    method: "POST",
    body: { email: "person@example.test", password: "A-long-user-password-2!" },
  });
  assert.equal(signup.response.status, 202);
  assert.equal(signup.payload.verificationRequired, true);
  assert.equal(signup.payload.message, "If this address can be registered, verification instructions have been sent.");
  assert.equal(signup.response.headers.get("set-cookie"), null);
  const unverifiedLogin = await request("/api/auth/login", {
    method: "POST",
    body: { email: "person@example.test", password: "A-long-user-password-2!" },
  });
  assert.equal(unverifiedLogin.response.status, 403);
  assert.equal(unverifiedLogin.payload.code, "EMAIL_VERIFICATION_REQUIRED");
  assert.match(sentEmails[0].text, /http:\/\/mine\.example\.test\/\?verify=/);
  const verificationToken = new URL(sentEmails[0].text.match(/http:\/\/\S+/)[0]).searchParams.get("verify");
  const verification = await request("/api/auth/verify-email", {
    method: "POST",
    body: { token: verificationToken },
  });
  assert.equal(verification.response.status, 200);
  assert.equal(verification.payload.user.role, "user");
  assert.equal(verification.payload.user.emailVerified, true);
  assert.equal(verification.payload.user.shareUsage, false);
  assert.equal(verification.payload.user.shareAccountSummaries, false);
  assert.match(verification.response.headers.get("set-cookie"), /HttpOnly/);
  signup.cookie = verification.cookie;

  const resetRequest = await request("/api/auth/password-reset/request", {
    method: "POST",
    body: { email: "person@example.test" },
  });
  assert.equal(resetRequest.response.status, 202);
  const resetToken = new URL(sentEmails[1].text.match(/http:\/\/\S+/)[0]).searchParams.get("reset");
  const reset = await request("/api/auth/password-reset/confirm", {
    method: "POST",
    body: { token: resetToken, password: "A-new-user-password-3!" },
  });
  assert.equal(reset.response.status, 200);
  const oldPasswordLogin = await request("/api/auth/login", {
    method: "POST",
    body: { email: "person@example.test", password: "A-long-user-password-2!" },
  });
  assert.equal(oldPasswordLogin.response.status, 401);
  const newPasswordLogin = await request("/api/auth/login", {
    method: "POST",
    body: { email: "person@example.test", password: "A-new-user-password-3!" },
  });
  assert.equal(newPasswordLogin.response.status, 200);
  signup.cookie = newPasswordLogin.cookie;

  const forbidden = await request("/api/admin/overview", { cookie: signup.cookie });
  assert.equal(forbidden.response.status, 403);
  const usageWithoutConsent = await request("/api/usage", {
    method: "POST",
    cookie: signup.cookie,
    body: { event: "page_view", page: "Transactions" },
  });
  assert.equal(usageWithoutConsent.response.status, 403);

  const sharingEnabled = await request("/api/account/privacy", {
    method: "PATCH",
    cookie: signup.cookie,
    body: { shareUsage: true, shareAccountSummaries: true },
  });
  assert.equal(sharingEnabled.response.status, 200);
  assert.equal(sharingEnabled.payload.user.shareUsage, true);

  const pageView = await request("/api/usage", {
    method: "POST",
    cookie: signup.cookie,
    body: { event: "page_view", page: "Transactions" },
  });
  assert.equal(pageView.response.status, 204);
  const planningPageView = await request("/api/usage", {
    method: "POST",
    cookie: signup.cookie,
    body: { event: "page_view", page: "Debts & limits" },
  });
  assert.equal(planningPageView.response.status, 204);
  const usageImport = await request("/api/usage", {
    method: "POST",
    cookie: signup.cookie,
    body: { event: "sms_import", count: 2 },
  });
  assert.equal(usageImport.response.status, 204);

  const sharedAccounts = await request("/api/account/summaries", {
    method: "PUT",
    cookie: signup.cookie,
    body: {
      accounts: [{
        provider: "Telebirr",
        label: "Main wallet",
        lastFour: "1234567890",
        balance: 2500.75,
        balanceDate: "2026-12-17",
        accountNumber: "1234567890",
        smsText: "must never be stored",
      }],
    },
  });
  assert.equal(sharedAccounts.response.status, 204);

  const report = await request("/api/reports", {
    method: "POST",
    cookie: signup.cookie,
    body: { provider: "Telebirr", description: "Parser issue near 09112223344 reference" },
  });
  assert.equal(report.response.status, 201);

  const overview = await request("/api/admin/overview", { cookie: ownerLogin.cookie });
  assert.equal(overview.response.status, 200);
  assert.equal(overview.payload.users, 1);
  assert.equal(overview.payload.totalImports, 2);
  assert.equal(overview.payload.totalPageViews, 2);
  assert.equal(overview.payload.accountSummarySharingUsers, 1);
  assert.equal(overview.payload.financialDataStored, true);
  assert.deepEqual(overview.payload.recentUsers[0].accountSummaries, [{
    provider: "Telebirr",
    label: "Main wallet",
    lastFour: "7890",
    balance: 2500.75,
    balanceDate: "2026-12-17",
  }]);
  assert.doesNotMatch(overview.payload.reports[0].description, /09112223344/);
  const persistedState = fs.readFileSync(dataFile, "utf8");
  assert.doesNotMatch(persistedState, /must never be stored|1234567890/);

  const sharingDisabled = await request("/api/account/privacy", {
    method: "PATCH",
    cookie: signup.cookie,
    body: { shareUsage: false, shareAccountSummaries: false },
  });
  assert.equal(sharingDisabled.response.status, 200);
  const privateOverview = await request("/api/admin/overview", { cookie: ownerLogin.cookie });
  assert.equal(privateOverview.payload.totalImports, 0);
  assert.equal(privateOverview.payload.totalPageViews, 0);
  assert.equal(privateOverview.payload.accountSummarySharingUsers, 0);
  assert.equal(privateOverview.payload.recentUsers[0].accountSummaries.length, 0);

  const userId = verification.payload.user.id;
  const deactivated = await request(`/api/admin/users/${userId}`, {
    method: "PATCH",
    cookie: ownerLogin.cookie,
    body: { active: false },
  });
  assert.equal(deactivated.response.status, 200);
  const suspendedSession = await request("/api/auth/session", { cookie: signup.cookie });
  assert.equal(suspendedSession.response.status, 200);
  assert.equal(suspendedSession.payload.user, null);

  const deleted = await request(`/api/admin/users/${userId}`, {
    method: "DELETE",
    cookie: ownerLogin.cookie,
  });
  assert.equal(deleted.response.status, 204);
  const storedState = fs.readFileSync(dataFile, "utf8");
  assert.doesNotMatch(storedState, /A-long-user-password-2!/);
  assert.doesNotMatch(storedState, /09112223344/);
});

test("Google sign-in verifies claims, creates accounts, and links verified email accounts", async () => {
  const googleSignup = await request("/api/auth/google", {
    method: "POST",
    body: { credential: "google-new-user" },
  });
  assert.equal(googleSignup.response.status, 200);
  assert.equal(googleSignup.payload.user.email, "google@example.test");
  assert.equal(googleSignup.payload.user.emailVerified, true);
  assert.match(googleSignup.response.headers.get("set-cookie"), /HttpOnly/);
  const alreadyRegisteredSignup = await request("/api/auth/signup", {
    method: "POST",
    body: { email: "google@example.test", password: "A-long-another-password!" },
  });
  assert.equal(alreadyRegisteredSignup.response.status, 202);
  assert.equal(alreadyRegisteredSignup.payload.message, "If this address can be registered, verification instructions have been sent.");

  const googleOnlyPasswordLogin = await request("/api/auth/login", {
    method: "POST",
    body: { email: "google@example.test", password: "A-long-password-that-is-irrelevant" },
  });
  assert.equal(googleOnlyPasswordLogin.response.status, 401);

  const existingSignup = await request("/api/auth/signup", {
    method: "POST",
    body: { email: "link@example.test", password: "A-long-link-password-4!" },
  });
  assert.equal(existingSignup.response.status, 202);
  const verificationUrl = sentEmails[sentEmails.length - 1].text.match(/http:\/\/\S+/)[0];
  const existingVerification = await request("/api/auth/verify-email", {
    method: "POST",
    body: { token: new URL(verificationUrl).searchParams.get("verify") },
  });
  assert.equal(existingVerification.response.status, 200);
  const linkedLogin = await request("/api/auth/google", {
    method: "POST",
    body: { credential: "google-link-existing" },
  });
  assert.equal(linkedLogin.response.status, 200);
  assert.equal(linkedLogin.payload.user.id, existingVerification.payload.user.id);

  const unverified = await request("/api/auth/google", {
    method: "POST",
    body: { credential: "google-unverified" },
  });
  assert.equal(unverified.response.status, 401);

  const attackerSignup = await request("/api/auth/signup", {
    method: "POST",
    body: { email: "takeover@example.test", password: "Attacker-password-that-is-long!" },
  });
  const victimSignup = await request("/api/auth/signup", {
    method: "POST",
    body: { email: "takeover@example.test", password: "Victim-password-that-is-long!" },
  });
  assert.equal(attackerSignup.response.status, 202);
  assert.deepEqual(victimSignup.payload, attackerSignup.payload);
  const takeoverGoogle = await request("/api/auth/google", {
    method: "POST",
    body: { credential: "google-link-takeover" },
  });
  assert.equal(takeoverGoogle.response.status, 200);
  const attackerLogin = await request("/api/auth/login", {
    method: "POST",
    body: { email: "takeover@example.test", password: "Attacker-password-that-is-long!" },
  });
  assert.equal(attackerLogin.response.status, 401);
  const linkedAccount = JSON.parse(fs.readFileSync(dataFile, "utf8")).users.find((user) => user.email === "takeover@example.test");
  assert.equal(linkedAccount.emailVerified, true);
  assert.equal(linkedAccount.salt, undefined);
  assert.equal(linkedAccount.passwordHash, undefined);

  const stateBeforeClientErrors = JSON.parse(fs.readFileSync(dataFile, "utf8"));
  const malformedCookie = await request("/api/auth/session", { cookie: "mine_session=%" });
  assert.equal(malformedCookie.response.status, 200);
  assert.equal(malformedCookie.payload.user, null);
  const blockedOrigin = await request("/api/auth/session", { headers: { Origin: "https://not-allowed.example.test" } });
  assert.equal(blockedOrigin.response.status, 403);
  const oversizedBody = await request("/api/auth/login", {
    method: "POST",
    rawBody: `{"password":"${"x".repeat(13_000)}"}`,
  });
  assert.equal(oversizedBody.response.status, 413);
  assert.equal(oversizedBody.payload.code, "REQUEST_BODY_TOO_LARGE");
  const overlongPassword = await request("/api/auth/login", {
    method: "POST",
    body: { email: "user@example.test", password: "x".repeat(257) },
  });
  assert.equal(overlongPassword.response.status, 400);
  assert.equal(overlongPassword.payload.code, "INVALID_CREDENTIALS");
  const stateAfterClientErrors = JSON.parse(fs.readFileSync(dataFile, "utf8"));
  assert.equal(stateAfterClientErrors.errors.length, stateBeforeClientErrors.errors.length);

  const invalid = await request("/api/auth/google", {
    method: "POST",
    body: { credential: "invalid-token" },
  });
  assert.equal(invalid.response.status, 401);
  const missing = await request("/api/auth/google", { method: "POST", body: {} });
  assert.equal(missing.response.status, 400);
});

test("accepts multiple web and Android origins from CLIENT_ORIGIN", async () => {
  const previousOrigin = process.env.CLIENT_ORIGIN;
  let mobileApp;
  try {
    process.env.CLIENT_ORIGIN = "https://mine.example.test, https://localhost";
    mobileApp = createFinanceServer({
      dataFile: path.join(temporaryDirectory, "mobile-users.json"),
      ownerEmail: "",
      ownerPassword: "",
    });
  } finally {
    if (previousOrigin === undefined) delete process.env.CLIENT_ORIGIN;
    else process.env.CLIENT_ORIGIN = previousOrigin;
  }

  const mobileServer = mobileApp.listen(0);
  await new Promise((resolve) => mobileServer.once("listening", resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${mobileServer.address().port}/api/health`, {
      headers: { Origin: "https://localhost" },
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("access-control-allow-origin"), "https://localhost");
    assert.equal(response.headers.get("access-control-allow-credentials"), "true");
  } finally {
    await new Promise((resolve) => mobileServer.close(resolve));
  }
});

test("removes expired unverified accounts and limits sign-up requests by IP", async () => {
  const expiredDataFile = path.join(temporaryDirectory, "expired-users.json");
  fs.writeFileSync(expiredDataFile, JSON.stringify({
    users: [
      { id: "expired", email: "expired@example.test", active: true, emailVerified: false, createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString() },
      { id: "verified", email: "verified@example.test", active: true, emailVerified: true, createdAt: new Date().toISOString() },
    ],
    reports: [], errors: [], sessions: [],
  }));
  const limitedApp = createFinanceServer({
    dataFile: expiredDataFile,
    ownerEmail: "",
    ownerPassword: "",
    sendEmail: async () => {},
  });
  const limitedServer = limitedApp.listen(0);
  await new Promise((resolve) => limitedServer.once("listening", resolve));
  const limitedUrl = `http://127.0.0.1:${limitedServer.address().port}`;
  try {
    const health = await fetch(`${limitedUrl}/api/health`);
    await health.json();
    const cleanupState = JSON.parse(fs.readFileSync(expiredDataFile, "utf8"));
    assert.deepEqual(cleanupState.users.map((user) => user.email), ["verified@example.test"]);

    const signups = await Promise.all(Array.from({ length: 9 }, async (_, index) => {
      const response = await fetch(`${limitedUrl}/api/auth/signup`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: `limited-${index}@example.test`, password: "A-long-limited-password!" }),
      });
      return { status: response.status, payload: await response.json() };
    }));
    assert.equal(signups.filter((result) => result.status === 202).length, 8);
    const rateLimitedResponse = signups.find((result) => result.status === 429);
    assert.ok(rateLimitedResponse);
    assert.equal(rateLimitedResponse.payload.code, "RATE_LIMITED");
  } finally {
    await new Promise((resolve) => limitedServer.close(resolve));
    await limitedApp.locals.close();
  }
});

test("does not overwrite an unverified account password during signup cooldown", async () => {
  const cooldownDataFile = path.join(temporaryDirectory, "cooldown-users.json");
  const emails = [];
  const cooldownApp = createFinanceServer({
    dataFile: cooldownDataFile,
    ownerEmail: "",
    ownerPassword: "",
    sendEmail: async (message) => emails.push(message),
  });
  const cooldownServer = cooldownApp.listen(0);
  await new Promise((resolve) => cooldownServer.once("listening", resolve));
  const cooldownUrl = `http://127.0.0.1:${cooldownServer.address().port}`;
  try {
    const first = await fetch(`${cooldownUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "pending@example.test", password: "Victim-original-password-1!" }),
    });
    assert.equal(first.status, 202);
    const second = await fetch(`${cooldownUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "pending@example.test", password: "Attacker-overwrite-password-2!" }),
    });
    assert.equal(second.status, 202);
    assert.equal(emails.length, 1);

    const token = new URL(emails[0].text.match(/http:\/\/\S+/)[0]).searchParams.get("verify");
    const verify = await fetch(`${cooldownUrl}/api/auth/verify-email`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    });
    assert.equal(verify.status, 200);

    const attackerLogin = await fetch(`${cooldownUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "pending@example.test", password: "Attacker-overwrite-password-2!" }),
    });
    assert.equal(attackerLogin.status, 401);

    const victimLogin = await fetch(`${cooldownUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "pending@example.test", password: "Victim-original-password-1!" }),
    });
    assert.equal(victimLogin.status, 200);
  } finally {
    await new Promise((resolve) => cooldownServer.close(resolve));
    await cooldownApp.locals.close();
  }
});
