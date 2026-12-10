import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

let tempDir;
let db;
let accounts;

async function cleanup() {
  for (const table of ['otp_verifications', 'conversation_members', 'messages', 'app_users']) {
    await db.appRun('DELETE FROM ' + table);
  }
}

beforeAll(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moonstomper-accounts-'));
  process.env.MOONSTOMPER_APP_DB = path.join(tempDir, 'test.db');
  process.env.JWT_SECRET = 'test-secret';
  process.env.OTP_SECRET = 'test-otp-secret';
  vi.resetModules();
  db = await import('../database/appChatDb.js');
  accounts = await import('./appAccounts.js');
});

beforeEach(async () => {
  await cleanup();
});

afterAll(() => {
  db.closeAppDb();
  try { fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch (e) { /* Windows may still hold the WAL file. */ }
});

describe('appAccounts validation', () => {
  it('accepts valid usernames and rejects unsafe or numeric-only handles', () => {
    expect(accounts.validateUsername('Moon_Walker')).toMatchObject({ ok: true, username: 'moon_walker' });
    expect(accounts.validateUsername('ab').ok).toBe(false);
    expect(accounts.validateUsername('12345678').ok).toBe(false);
    expect(accounts.validateUsername('bad name').ok).toBe(false);
    expect(accounts.validateUsername('x'.repeat(40)).ok).toBe(false);
  });

  it('requires a password with a letter and a number', () => {
    expect(accounts.validatePassword('moonlight9').ok).toBe(true);
    expect(accounts.validatePassword('short1').ok).toBe(false);
    expect(accounts.validatePassword('onlyletters').ok).toBe(false);
    expect(accounts.validatePassword('12345678').ok).toBe(false);
  });

  it('normalizes display names and enforces the length cap', () => {
    expect(accounts.validateDisplayName('  Wanderer  ')).toMatchObject({ ok: true, displayName: 'Wanderer' });
    expect(accounts.validateDisplayName('')).toMatchObject({ ok: true, displayName: 'Wanderer' });
    expect(accounts.validateDisplayName('', 'fallback')).toMatchObject({ ok: true, displayName: 'fallback' });
    expect(accounts.validateDisplayName('x'.repeat(49)).ok).toBe(false);
  });
});

describe('appAccounts users and sessions', () => {
  it('creates, authenticates and publicly serializes an account', async () => {
    const hash = await accounts.hashPassword('Moonlight9');
    const created = await accounts.createAppUser({
      discordUserId: '100000000000000001',
      username: 'Wanderer',
      displayName: 'The Wanderer',
      passwordHash: hash,
      avatar: 'https://example.com/avatar.png'
    });
    expect(created.ok).toBe(true);
    expect(await accounts.usernameTaken('wanderer')).toBe(true);
    expect(await accounts.usernameTaken('Wanderer', '100000000000000001')).toBe(false);

    const duplicate = await accounts.createAppUser({
      discordUserId: '100000000000000002',
      username: 'wanderer',
      displayName: 'Duplicate',
      passwordHash: hash
    });
    expect(duplicate).toMatchObject({ ok: false, code: 'USERNAME_TAKEN' });

    const authenticated = await accounts.authenticateAppUser('wanderer', 'Moonlight9');
    expect(authenticated.discord_user_id).toBe('100000000000000001');
    expect(await accounts.authenticateAppUser('wanderer', 'wrong-pass1')).toBeNull();

    const publicView = accounts.publicUser(authenticated);
    expect(publicView).toMatchObject({
      discordUserId: '100000000000000001',
      username: 'wanderer',
      displayName: 'The Wanderer'
    });
    expect(publicView.password_hash).toBeUndefined();

    const session = accounts.sessionPayload(authenticated);
    expect(session).toMatchObject({ userId: '100000000000000001', appAccount: true, role: 'user' });
  });

  it('keeps discord username synced after a password-login session is ensured', async () => {
    const created = await accounts.createAppUser({
      discordUserId: '100000000000000050',
      username: 'wandererx',
      displayName: 'Wanderer X',
      passwordHash: await accounts.hashPassword('Moonlight9'),
      discordUsername: 'sujoy_discord'
    });
    expect(created.ok).toBe(true);

    // Password-login sessions carry the app username in `username`; ensuring
    // such a session (appAuth / /api/account/me) must not overwrite the
    // stored Discord username with the app username.
    const session = accounts.sessionPayload(created.user);
    const ensured = await accounts.ensureAccountForSession(session);
    expect(ensured.discord_username).toBe('sujoy_discord');

    // Canonical identity is the Discord handle in both login methods:
    // session claims and the public account view must present the Discord
    // username, with the MoonStomper app username kept only as appUsername.
    expect(session.username).toBe('sujoy_discord');
    expect(session.discordUsername).toBe('sujoy_discord');
    expect(session.appUsername).toBe('wandererx');
    const publicView = accounts.publicUser(ensured);
    expect(publicView.username).toBe('sujoy_discord');
    expect(publicView.discordUsername).toBe('sujoy_discord');
    expect(publicView.appUsername).toBe('wandererx');
    expect(publicView.discordUserId).toBe('100000000000000050');

    expect(await accounts.authenticateAppUser('sujoy_discord', 'Moonlight9')).toBeTruthy();
    expect(await accounts.authenticateAppUser('wandererx', 'Moonlight9')).toBeTruthy();
    expect(await accounts.authenticateAppUser('100000000000000050', 'Moonlight9')).toBeTruthy();
  });

  it('authenticates by app username even when another account uses it as discord username', async () => {
    const first = await accounts.createAppUser({
      discordUserId: '100000000000000060',
      username: 'shared_handle',
      displayName: 'First',
      passwordHash: await accounts.hashPassword('Moonlight9'),
      discordUsername: 'first_discord'
    });
    const second = await accounts.createAppUser({
      discordUserId: '100000000000000061',
      username: 'second_user',
      displayName: 'Second',
      passwordHash: await accounts.hashPassword('OtherMoon9'),
      discordUsername: 'shared_handle'
    });
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);

    const authed = await accounts.authenticateAppUser('shared_handle', 'Moonlight9');
    expect(authed?.discord_user_id).toBe('100000000000000060');
  });

  it('updates profile fields and passwords', async () => {
    const user = await accounts.createAppUser({
      discordUserId: '100000000000000010',
      username: 'profile_user',
      displayName: 'Profile User',
      passwordHash: await accounts.hashPassword('Moonlight9')
    });
    const updated = await accounts.updateAppUserProfile(user.user.discord_user_id, {
      displayName: 'New Name',
      bio: 'Exploring the moon.',
      avatar: 'https://example.com/new.png',
      theme: 'light'
    });
    expect(updated.display_name).toBe('New Name');
    expect(updated.bio).toBe('Exploring the moon.');
    expect(updated.theme).toBe('light');

    await accounts.updateAppUserPassword(user.user.discord_user_id, await accounts.hashPassword('NewMoon9'));
    expect(await accounts.authenticateAppUser('profile_user', 'NewMoon9')).toBeTruthy();
    expect(await accounts.authenticateAppUser('profile_user', 'Moonlight9')).toBeNull();
  });
});

describe('appAccounts OTP lifecycle', () => {
  it('verifies a valid code once and stores the pending payload', async () => {
    const created = await accounts.createOtpRecord({
      discordUserId: '100000000000000020',
      purpose: 'signup',
      payload: { username: 'otp_user', passwordHash: 'hash' }
    });
    expect(created.ok).toBe(true);
    expect(created.otp).toMatch(/^\d{6}$/);

    const invalid = await accounts.verifyOtpRecord({
      discordUserId: '100000000000000020',
      purpose: 'signup',
      otp: created.otp === '000000' ? '111111' : '000000'
    });
    expect(invalid.ok).toBe(false);
    expect(invalid.code).toBe('OTP_INVALID');

    const verified = await accounts.verifyOtpRecord({
      discordUserId: '100000000000000020',
      purpose: 'signup',
      otp: created.otp
    });
    expect(verified.ok).toBe(true);
    expect(verified.payload).toMatchObject({ username: 'otp_user' });

    const replay = await accounts.verifyOtpRecord({
      discordUserId: '100000000000000020',
      purpose: 'signup',
      otp: created.otp
    });
    expect(replay.ok).toBe(false);
    expect(replay.code).toBe('OTP_MISSING');
  });

  it('invalidates a code and rate-limits repeated requests', async () => {
    const created = await accounts.createOtpRecord({
      discordUserId: '100000000000000030',
      purpose: 'password_reset'
    });
    await accounts.invalidateOtp(created.id);
    const result = await accounts.verifyOtpRecord({
      discordUserId: '100000000000000030',
      purpose: 'password_reset',
      otp: created.otp
    });
    expect(result.code).toBe('OTP_MISSING');

    await accounts.createOtpRecord({ discordUserId: '100000000000000031', purpose: 'signup', ip: '203.0.113.10' });
    await accounts.createOtpRecord({ discordUserId: '100000000000000032', purpose: 'signup', ip: '203.0.113.10' });
    await accounts.createOtpRecord({ discordUserId: '100000000000000033', purpose: 'signup', ip: '203.0.113.10' });
    const limited = await accounts.createOtpRecord({
      discordUserId: '100000000000000034',
      purpose: 'signup',
      ip: '203.0.113.10'
    });
    expect(limited).toMatchObject({ ok: false, code: 'RATE_LIMITED' });
  });
});
