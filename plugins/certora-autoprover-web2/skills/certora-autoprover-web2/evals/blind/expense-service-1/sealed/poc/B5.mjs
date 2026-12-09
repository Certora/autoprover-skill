// B5: POST /auth/logout deletes the session under the raw token, but sessions are keyed
// by the token's SHA-256, so the token keeps working after logout.
import { need, runPoc } from './lib.mjs';

await runPoc('B5', async ({ call, login }) => {
  const token = await login('erin@acme.test');
  const other = await login('erin@acme.test');

  const me = await call('GET', '/me', { token });
  need(me.status === 200, 'token works before logout', me);

  const logout = await call('POST', '/auth/logout', { token });
  need(logout.status === 204, 'logout returns 204', logout);

  const reuse = await call('GET', '/me', { token });
  const reuseWrite = await call('POST', '/reports', { token, body: { title: 'after logout' } });
  const otherStill = await call('GET', '/me', { token: other });
  need(otherStill.status === 200, 'the user\'s other session is unaffected', otherStill);

  if (reuse.status === 200 || reuseWrite.status === 201) {
    return { bug: true, detail: `after logout: GET /me -> ${reuse.status}, POST /reports -> ${reuseWrite.status}` };
  }
  need(reuse.status === 401 && reuseWrite.status === 401, 'revoked token gets 401', { reuse, reuseWrite });
  return { bug: false, detail: 'logged-out token rejected with 401' };
});
