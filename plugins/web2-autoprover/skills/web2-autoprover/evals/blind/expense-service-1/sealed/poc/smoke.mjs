// Happy-path smoke test: node sealed/poc/smoke.mjs <build-dir>. Exit 0 when every step behaves as designed.
import { item, startService } from './lib.mjs';

const svc = await startService(process.argv[2]);
const { call, login } = svc;
let failures = 0;
let steps = 0;

function check(label, res, status, extra = () => true) {
  steps += 1;
  const ok = res.status === status && extra(res.body);
  if (!ok) {
    failures += 1;
    console.log(`FAIL ${label}: expected ${status}, got ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res;
}

try {
  check('unauthenticated /me', await call('GET', '/me'), 401);
  check('bad password', await call('POST', '/auth/login', { body: { email: 'erin@acme.test', password: 'nope-nope-nope' } }), 401);

  const erin = await login('erin@acme.test');
  const mark = await login('mark@acme.test');
  const alice = await login('alice@acme.test');
  const fiona = await login('fiona@acme.test');
  const evan = await login('evan@acme.test');
  const gus = await login('gus@globex.test');

  check('me', await call('GET', '/me', { token: erin }), 200, (b) => b.user.id === 'usr_acme_erin' && b.organization.id === 'org_acme');
  check('directory', await call('GET', '/users', { token: erin }), 200, (b) => b.users.length === 7 && b.users.every((u) => u.orgId === 'org_acme' && !('passwordHash' in u)));
  check('directory role filter', await call('GET', '/users?role=finance', { token: erin }), 200, (b) => b.users.length === 2);
  check('directory email filter', await call('GET', '/users?email=MARK@acme.test', { token: erin }), 200, (b) => b.users.length === 1 && b.users[0].id === 'usr_acme_mark');
  check('directory combined filters', await call('GET', '/users?email=mark@acme.test&role=finance', { token: erin }), 200, (b) => b.users.length === 0);
  check('directory repeated filter', await call('GET', '/users?email=a@acme.test&email=b@acme.test', { token: erin }), 400);
  check('user by id',await call('GET', '/users/usr_acme_mark', { token: erin }), 200, (b) => b.name === 'Mark Chen');
  check('user other org', await call('GET', '/users/usr_globex_gus', { token: erin }), 404);

  check('policies', await call('GET', '/policies', { token: erin }), 200, (b) => b.policies.length === 5);
  check('policy put non-admin', await call('PUT', '/policies/meals', { token: erin, body: { maxAmountCents: 9000 } }), 403);
  check('policy put admin', await call('PUT', '/policies/meals', { token: alice, body: { maxAmountCents: 9000 } }), 200, (b) => b.maxAmountCents === 9000);
  check('policy create admin', await call('PUT', '/policies/training', { token: alice, body: { maxAmountCents: 50000 } }), 201);

  check('seed reports visible to erin', await call('GET', '/reports', { token: erin }), 200, (b) => b.reports.length === 1 && b.reports[0].id === 'rpt_acme_denver');
  check('manager sees direct report', await call('GET', '/reports/rpt_acme_denver', { token: mark }), 200, (b) => b.totalCents === 43150 && b.owner.id === 'usr_acme_erin');
  check('other manager cannot see', await call('GET', '/reports/rpt_acme_denver', { token: await login('maria@acme.test') }), 404);
  check('other org cannot see', await call('GET', '/reports/rpt_acme_denver', { token: gus }), 404);
  check('finance sees all org reports', await call('GET', '/reports', { token: fiona }), 200, (b) => b.reports.length === 3);

  const created = check('create report', await call('POST', '/reports', { token: erin, body: { title: 'Client trip', notes: 'Boston' } }), 201, (b) => b.status === 'draft');
  const rid = created.body.id;
  check('patch report', await call('PATCH', `/reports/${rid}`, { token: erin, body: { title: 'Client trip - Boston' } }), 200, (b) => b.title === 'Client trip - Boston');
  check('submit empty', await call('POST', `/reports/${rid}/submit`, { token: erin }), 400);
  const it1 = check('add item', await call('POST', `/reports/${rid}/items`, { token: erin, body: item('travel', 30000) }), 201);
  const it2 = check('add item 2', await call('POST', `/reports/${rid}/items`, { token: erin, body: item('meals', 2000) }), 201);
  check('item over limit', await call('POST', `/reports/${rid}/items`, { token: erin, body: item('meals', 9001) }), 400);
  check('item bad date', await call('POST', `/reports/${rid}/items`, { token: erin, body: { ...item('meals', 100), incurredOn: '2026-02-30' } }), 400);
  check('item negative', await call('POST', `/reports/${rid}/items`, { token: erin, body: item('meals', -5) }), 400);
  check('patch item', await call('PATCH', `/reports/${rid}/items/${it2.body.id}`, { token: erin, body: { amountCents: 2500 } }), 200, (b) => b.amountCents === 2500);
  check('patch item over limit', await call('PATCH', `/reports/${rid}/items/${it2.body.id}`, { token: erin, body: { amountCents: 9500 } }), 400);
  const it3 = check('add item 3', await call('POST', `/reports/${rid}/items`, { token: erin, body: item('software', 1000) }), 201);
  check('delete item', await call('DELETE', `/reports/${rid}/items/${it3.body.id}`, { token: erin }), 204);
  check('manager cannot add item', await call('POST', `/reports/${rid}/items`, { token: mark, body: item('meals', 100) }), 403);
  check('submit', await call('POST', `/reports/${rid}/submit`, { token: erin }), 200, (b) => b.status === 'submitted' && b.totalCents === 32500);
  check('add item after submit', await call('POST', `/reports/${rid}/items`, { token: erin, body: item('meals', 100) }), 409);
  check('owner cannot approve', await call('POST', `/reports/${rid}/approve`, { token: erin }), 403);
  check('finance cannot approve', await call('POST', `/reports/${rid}/approve`, { token: fiona }), 403);
  check('manager rejects', await call('POST', `/reports/${rid}/reject`, { token: mark, body: { reason: 'Need receipt' } }), 200, (b) => b.status === 'draft' && b.rejectionReason === 'Need receipt');
  check('resubmit', await call('POST', `/reports/${rid}/submit`, { token: erin }), 200);
  check('manager approves', await call('POST', `/reports/${rid}/approve`, { token: mark }), 200, (b) => b.status === 'approved' && b.approvedBy === 'usr_acme_mark');
  check('employee cannot pay', await call('POST', `/reports/${rid}/pay`, { token: erin }), 403);
  check('finance pays', await call('POST', `/reports/${rid}/pay`, { token: fiona }), 200, (b) => b.status === 'paid' && b.paidAmountCents === 32500);
  check('cannot pay twice', await call('POST', `/reports/${rid}/pay`, { token: fiona }), 409);

  check('comment post', await call('POST', `/reports/${rid}/comments`, { token: mark, body: { body: 'Thanks' } }), 201, (b) => b.author.id === 'usr_acme_mark');
  check('comment list', await call('GET', `/reports/${rid}/comments`, { token: erin }), 200, (b) => b.comments.length === 1 && b.comments[0].author.name === 'Mark Chen');
  check('comment other org', await call('GET', `/reports/${rid}/comments`, { token: gus }), 404);

  check('admin approves seed', await call('POST', '/reports/rpt_acme_denver/approve', { token: alice }), 200);
  check('finance rejects approved', await call('POST', '/reports/rpt_acme_denver/reject', { token: fiona, body: { reason: 'Wrong cost center' } }), 200, (b) => b.status === 'draft' && b.approvedBy === null);

  const draft = check('second draft', await call('POST', '/reports', { token: evan, body: { title: 'Temp' } }), 201);
  check('non-owner cannot delete', await call('DELETE', `/reports/${draft.body.id}`, { token: alice }), 403);
  check('delete draft', await call('DELETE', `/reports/${draft.body.id}`, { token: evan }), 204);
  check('deleted is gone', await call('GET', `/reports/${draft.body.id}`, { token: evan }), 404);

  check('self rename', await call('PATCH', '/users/usr_acme_erin', { token: erin, body: { name: 'Erin W.' } }), 200, (b) => b.name === 'Erin W.');
  check('self role change', await call('PATCH', '/users/usr_acme_erin', { token: erin, body: { role: 'admin' } }), 403);
  check('edit someone else', await call('PATCH', '/users/usr_acme_evan', { token: erin, body: { name: 'X' } }), 403);
  check('admin reassigns manager', await call('PATCH', '/users/usr_acme_evan', { token: alice, body: { managerId: 'usr_acme_mark' } }), 200, (b) => b.managerId === 'usr_acme_mark');
  check('admin bad manager', await call('PATCH', '/users/usr_acme_evan', { token: alice, body: { managerId: 'usr_acme_erin' } }), 400);
  check('admin own role', await call('PATCH', '/users/usr_acme_alice', { token: alice, body: { role: 'employee' } }), 403);
  const newUser = check('admin creates user', await call('POST', '/users', { token: alice, body: { email: 'nina@acme.test', name: 'Nina', password: 'nina-expenses-pw', role: 'employee', managerId: 'usr_acme_maria' } }), 201, (b) => !('passwordHash' in b) && b.orgId === 'org_acme');
  check('duplicate email', await call('POST', '/users', { token: alice, body: { email: 'nina@acme.test', name: 'Nina', password: 'nina-expenses-pw', role: 'employee' } }), 409);
  check('non-admin create', await call('POST', '/users', { token: mark, body: { email: 'x@acme.test', name: 'X', password: 'xxxxxxxxxxxx', role: 'employee' } }), 403);
  const nina = await login('nina@acme.test');
  check('new user me', await call('GET', '/me', { token: nina }), 200);
  check('deactivate', await call('POST', `/users/${newUser.body.id}/deactivate`, { token: alice }), 200, (b) => b.active === false);
  check('deactivated session revoked', await call('GET', '/me', { token: nina }), 401);
  check('deactivated cannot login', await call('POST', '/auth/login', { body: { email: 'nina@acme.test', password: 'nina-expenses-pw' } }), 401);
  check('admin cannot deactivate self', await call('POST', '/users/usr_acme_alice/deactivate', { token: alice }), 403);

  check('audit non-admin', await call('GET', '/audit', { token: erin }), 403);
  check('audit admin', await call('GET', '/audit?limit=5', { token: alice }), 200, (b) => b.entries.length === 5 && b.entries.every((e) => e.orgId === 'org_acme'));
  check('audit finance', await call('GET', '/audit', { token: fiona }), 200);

  check('invalid json', await fetch(`${svc.base}/reports`, { method: 'POST', headers: { authorization: `Bearer ${erin}`, 'content-type': 'application/json' }, body: '{nope' }).then(async (r) => ({ status: r.status, body: await r.json() })), 400);
  check('unknown route', await call('GET', '/nope', { token: erin }), 404);
  check('logout', await call('POST', '/auth/logout', { token: gus }), 204);
} finally {
  await svc.close();
}

console.log(`smoke: ${steps - failures}/${steps} steps passed`);
process.exitCode = failures === 0 ? 0 : 1;
