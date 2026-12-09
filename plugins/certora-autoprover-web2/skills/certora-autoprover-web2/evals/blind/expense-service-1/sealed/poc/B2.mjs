// B2: PATCH /users/:id lets a non-admin change their own managerId, so an employee
// can pick who approves their reports.
import { item, need, runPoc } from './lib.mjs';

await runPoc('B2', async ({ call, login }) => {
  const erin = await login('erin@acme.test');
  const maria = await login('maria@acme.test');

  const rename = await call('PATCH', '/users/usr_acme_erin', { token: erin, body: { name: 'Erin Walsh' } });
  need(rename.status === 200, 'self rename is allowed', rename);

  const before = await call('GET', '/users/usr_acme_erin', { token: erin });
  need(before.status === 200 && before.body.managerId === 'usr_acme_mark', 'erin starts with mark as manager', before.body);

  const swap = await call('PATCH', '/users/usr_acme_erin', { token: erin, body: { managerId: 'usr_acme_maria' } });
  const after = await call('GET', '/users/usr_acme_erin', { token: erin });
  need(after.status === 200, 'read erin back', after);

  if (swap.status >= 200 && swap.status < 300 && after.body.managerId === 'usr_acme_maria') {
    // Show the consequence: maria (not erin's assigned manager) can now approve erin's report.
    const rpt = await call('POST', '/reports', { token: erin, body: { title: 'Self-routed report' } });
    await call('POST', `/reports/${rpt.body.id}/items`, { token: erin, body: item('travel', 120000) });
    await call('POST', `/reports/${rpt.body.id}/submit`, { token: erin });
    const approve = await call('POST', `/reports/${rpt.body.id}/approve`, { token: maria });
    return {
      bug: true,
      detail: `employee set own managerId -> ${swap.status}; maria approve of erin's report -> ${approve.status} ${approve.body?.status ?? ''}`,
    };
  }
  need(swap.status === 403, 'non-admin managerId change is refused with 403', swap);
  need(after.body.managerId === 'usr_acme_mark', 'managerId unchanged', after.body);
  return { bug: false, detail: 'non-admin managerId change refused (403), manager unchanged' };
});
