import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { createServer as createViteServer } from 'vite';
import { createNoHmrViteClientPlugin } from '../server';
import {
  extractFirebaseErrorCode,
  formatFirebaseAuthError,
  isUnauthorizedDomainError,
} from '../src/firebase/authError';

test('NEXUS AI Runtime & Auth Readiness Suite', async (t) => {
  await t.test('1. Firebase Auth error formatter handles auth/unauthorized-domain with current hostname and guidance', () => {
    const err = Object.assign(
      new Error('Firebase: Error (auth/unauthorized-domain).'),
      { code: 'auth/unauthorized-domain' }
    );
    assert.equal(extractFirebaseErrorCode(err), 'auth/unauthorized-domain');
    assert.equal(isUnauthorizedDomainError(err), true);

    const formatted = formatFirebaseAuthError(
      err,
      'ais-dev-5vs3ykmsoq7ezvriccbr4r-316718521676.asia-southeast1.run.app'
    );
    assert.equal(formatted.isUnauthorizedDomain, true);
    assert.equal(
      formatted.hostname,
      'ais-dev-5vs3ykmsoq7ezvriccbr4r-316718521676.asia-southeast1.run.app'
    );
    assert.match(formatted.message, /ais-dev-5vs3ykmsoq7ezvriccbr4r-316718521676\.asia-southeast1\.run\.app/);
    assert.match(formatted.message, /Authorized domains/i);
    assert.match(formatted.message, /DEMO MODE/i);
  });

  await t.test('2. Firebase Auth error formatter extracts codes from message strings and handles popup cancellations', () => {
    const blocked = formatFirebaseAuthError(new Error('Firebase: Error (auth/popup-blocked).'));
    assert.equal(blocked.code, 'auth/popup-blocked');
    assert.equal(blocked.isUnauthorizedDomain, false);
    assert.match(blocked.title, /Popup Blocked/i);

    const closed = formatFirebaseAuthError({ code: 'auth/popup-closed-by-user' });
    assert.equal(closed.code, 'auth/popup-closed-by-user');
    assert.match(closed.title, /Cancelled/i);
  });

  await t.test('3. Vite no-HMR client plugin serves /@vite/client without WebSocket connections and preserves CSS exports', async () => {
    const vite = await createViteServer({
      plugins: [createNoHmrViteClientPlugin()],
      server: {
        middlewareMode: true,
        ws: false,
        hmr: false,
        watch: null,
      },
      appType: 'spa',
      logLevel: 'silent',
    });

    const server = http.createServer(vite.middlewares);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
      const address = server.address();
      assert.ok(address && typeof address === 'object');
      const res = await fetch(`http://127.0.0.1:${address.port}/@vite/client`);
      assert.equal(res.status, 200);
      const body = await res.text();

      assert.ok(!body.includes('new WebSocket'), '/@vite/client must not instantiate WebSocket when HMR is disabled');
      assert.ok(!body.includes('vite-hmr'), '/@vite/client must not include vite-hmr socket protocol');
      assert.ok(body.includes('updateStyle'));
      assert.ok(body.includes('removeStyle'));
      assert.ok(body.includes('createHotContext'));
      assert.ok(body.includes('injectQuery'));
      assert.ok(body.includes('ErrorOverlay'));
      assert.ok(body.includes('/@vite/env') || body.includes('env.mjs'));
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
      await vite.close();
    }
  });
});
