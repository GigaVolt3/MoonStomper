import { describe, it, expect, beforeEach } from 'vitest';
import crypto from 'crypto';
import {
  loadServiceAccount,
  isFcmConfigured,
  buildServiceAccountJwt,
  buildPushBody,
  sendFcmPush,
  resetFcmTokenCache
} from './fcmSender.js';

function testSa() {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    client_email: 'test-sa@test-project.iam.gserviceaccount.com',
    private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    project_id: 'test-project'
  };
}

const SA_ENV = () => ({ FCM_SERVICE_ACCOUNT_JSON: JSON.stringify(testSa()) });

describe('fcmSender', () => {
  beforeEach(() => resetFcmTokenCache());

  describe('loadServiceAccount / isFcmConfigured', () => {
    it('returns null when unset', () => {
      expect(loadServiceAccount({})).toBeNull();
      expect(isFcmConfigured({})).toBe(false);
    });

    it('parses inline JSON', () => {
      const env = SA_ENV();
      const sa = loadServiceAccount(env);
      expect(sa.client_email).toContain('test-sa');
      expect(isFcmConfigured(env)).toBe(true);
    });

    it('FCM_PROJECT_ID overrides project_id', () => {
      const env = { ...SA_ENV(), FCM_PROJECT_ID: 'override-proj' };
      expect(loadServiceAccount(env).project_id).toBe('override-proj');
    });

    it('rejects malformed JSON and missing key fields', () => {
      expect(loadServiceAccount({ FCM_SERVICE_ACCOUNT_JSON: '{nope' })).toBeNull();
      expect(loadServiceAccount({ FCM_SERVICE_ACCOUNT_JSON: '{"client_email":"x"}' })).toBeNull();
    });
  });

  describe('buildServiceAccountJwt', () => {
    it('produces a valid 3-part RS256 JWT with correct claims', () => {
      const sa = testSa();
      const now = 1700000000000;
      const jwt = buildServiceAccountJwt(sa, now);
      const parts = jwt.split('.');
      expect(parts).toHaveLength(3);

      const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString());
      const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
      expect(header.alg).toBe('RS256');
      expect(claims.iss).toBe(sa.client_email);
      expect(claims.scope).toContain('firebase.messaging');
      expect(claims.iat).toBe(1700000000);
      expect(claims.exp).toBe(1700000000 + 3600);

      const verify = crypto.createVerify('RSA-SHA256');
      verify.update(`${parts[0]}.${parts[1]}`);
      const ok = verify.verify(sa.private_key, Buffer.from(parts[2], 'base64url'));
      expect(ok).toBe(true);
    });
  });

  describe('buildPushBody', () => {
    it('builds a notification+data message on the messages channel', () => {
      const body = buildPushBody({
        token: 'tok1',
        title: 'T',
        message: 'M',
        data: { payload: '{"a":1}', count: 3, channelId: 'c42' }
      });
      expect(body.message.token).toBe('tok1');

      expect(body.message.notification).toEqual({ title: 'T', body: 'M' });
      expect(body.message.android.notification.channel_id).toBe('messages');
      expect(body.message.android.notification.notification_priority).toBe('PRIORITY_HIGH');
      expect(body.message.data.payload).toBe('{"a":1}');
      expect(body.message.data.count).toBe('3');
      expect(body.message.data.title).toBe('T');
      expect(body.message.data.body).toBe('M');
      expect(body.message.android.priority).toBe('HIGH');

      // No per-channel collapse: every message must deliver while offline.
      expect(body.message.android.collapse_key).toBeUndefined();
    });

    it('explicit data.title/body win over flat params', () => {
      const body = buildPushBody({ token: 'tok1', title: 'T', message: 'M', data: { title: 'X', body: 'Y' } });
      expect(body.message.data.title).toBe('X');
      expect(body.message.data.body).toBe('Y');
    });

    it('never sets collapse_key (DM/test rows included)', () => {
      const body = buildPushBody({ token: 'tok1', title: 'T', message: 'M', data: { channelId: '' } });
      expect(body.message.android.collapse_key).toBeUndefined();
      const body2 = buildPushBody({ token: 'tok1', title: 'T', message: 'M', data: {} });
      expect(body2.message.android.collapse_key).toBeUndefined();
    });
  });

  describe('sendFcmPush', () => {
    it('no-ops when unconfigured', async () => {
      const res = await sendFcmPush({ token: 't', title: 'a', message: 'b' }, { env: {} });
      expect(res).toEqual({ ok: false, reason: 'unconfigured' });
    });

    it('exchanges token then sends; 200 → ok', async () => {
      const calls = [];
      const fetchImpl = async (url, opts) => {
        calls.push({ url, opts });
        if (String(url).includes('oauth2.googleapis.com')) {
          return { ok: true, json: async () => ({ access_token: 'at-1', expires_in: 3600 }) };
        }
        return { ok: true, status: 200, json: async () => ({ name: 'projects/p/messages/1' }) };
      };
      const res = await sendFcmPush(
        { token: 'tok', title: 'T', message: 'M', data: { payload: '{}' } },
        { env: SA_ENV(), fetchImpl }
      );
      expect(res).toEqual({ ok: true });
      expect(calls).toHaveLength(2);
      expect(calls[0].url).toContain('oauth2.googleapis.com');
      expect(calls[1].url).toContain('fcm.googleapis.com/v1/projects/test-project/messages:send');
      expect(calls[1].opts.headers.Authorization).toBe('Bearer at-1');
      expect(calls[1].opts.body).toContain('"token":"tok"');
    });

    it('maps UNREGISTERED to invalid', async () => {
      const fetchImpl = async (url) => {
        if (String(url).includes('oauth2')) return { ok: true, json: async () => ({ access_token: 'at', expires_in: 3600 }) };
        return {
          ok: false, status: 404,
          json: async () => ({ error: { status: 'UNREGISTERED', message: 'Requested entity was not found.' } })
        };
      };
      const res = await sendFcmPush({ token: 'dead', title: 'a', message: 'b' }, { env: SA_ENV(), fetchImpl });
      expect(res).toEqual({ ok: false, reason: 'unregistered', invalid: true });
    });

    it('maps "not a valid FCM registration token" to invalid', async () => {
      const fetchImpl = async (url) => {
        if (String(url).includes('oauth2')) return { ok: true, json: async () => ({ access_token: 'at', expires_in: 3600 }) };
        return {
          ok: false, status: 400,
          json: async () => ({ error: { status: 'INVALID_ARGUMENT', message: 'The registration token is not a valid FCM registration token.' } })
        };
      };
      const res = await sendFcmPush({ token: 'bad', title: 'a', message: 'b' }, { env: SA_ENV(), fetchImpl });
      expect(res.invalid).toBe(true);
    });

    it('other HTTP errors → ok:false with http status, not invalid', async () => {
      const fetchImpl = async (url) => {
        if (String(url).includes('oauth2')) return { ok: true, json: async () => ({ access_token: 'at', expires_in: 3600 }) };
        return { ok: false, status: 500, json: async () => ({ error: { status: 'INTERNAL' } }) };
      };
      const res = await sendFcmPush({ token: 't', title: 'a', message: 'b' }, { env: SA_ENV(), fetchImpl });
      expect(res).toEqual({ ok: false, reason: 'http_500' });
    });

    it('failed token exchange → ok:false, message surfaces', async () => {
      const fetchImpl = async () => ({ ok: false, status: 400, json: async () => ({}) });
      const res = await sendFcmPush({ token: 't', title: 'a', message: 'b' }, { env: SA_ENV(), fetchImpl });
      expect(res.ok).toBe(false);
      expect(res.reason).toContain('token exchange failed');
    });

    it('network throw → ok:false, reason = error message', async () => {
      const fetchImpl = async () => { throw new Error('ECONNREFUSED'); };
      const res = await sendFcmPush({ token: 't', title: 'a', message: 'b' }, { env: SA_ENV(), fetchImpl });
      expect(res).toEqual({ ok: false, reason: 'ECONNREFUSED' });
    });
  });
});
