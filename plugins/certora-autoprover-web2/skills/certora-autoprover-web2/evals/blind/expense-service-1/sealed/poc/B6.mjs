// B6: GET /users?email= resolves the address through the service-wide email index and
// returns the match without checking its organization: cross-tenant user lookup.
import { need, runPoc } from './lib.mjs';

await runPoc('B6', async ({ call, login }) => {
  const gus = await login('gus@globex.test');

  const own = await call('GET', '/users?email=gina@globex.test', { token: gus });
  need(own.status === 200 && own.body.users.length === 1 && own.body.users[0].id === 'usr_globex_gina', 'own-org email lookup works', own);

  const foreign = await call('GET', '/users?email=alice@acme.test', { token: gus });
  need(foreign.status === 200 && Array.isArray(foreign.body?.users), 'lookup responds', foreign);

  const leaked = foreign.body.users.filter((u) => u.orgId !== 'org_globex');
  if (leaked.length > 0) {
    const u = leaked[0];
    return { bug: true, detail: `globex employee got acme user ${u.id} (${u.name}, ${u.role}, org ${u.orgId})` };
  }
  return { bug: false, detail: 'other-organization email returns an empty list' };
});
