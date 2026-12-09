// B7: enforceCategoryLimit fails open: a category with no policy in the organization
// is accepted with no limit at all, bypassing every per-category cap.
import { item, need, runPoc } from './lib.mjs';

await runPoc('B7', async ({ call, login }) => {
  const erin = await login('erin@acme.test');

  const policies = await call('GET', '/policies', { token: erin });
  need(policies.status === 200 && !policies.body.policies.some((p) => p.category === 'yacht-charter'), 'category is not configured', policies.body);

  const rpt = await call('POST', '/reports', { token: erin, body: { title: 'Client entertainment' } });
  need(rpt.status === 201, 'create report', rpt);
  const ok = await call('POST', `/reports/${rpt.body.id}/items`, { token: erin, body: item('meals', 3000) });
  need(ok.status === 201, 'a configured category is accepted', ok);
  const capped = await call('POST', `/reports/${rpt.body.id}/items`, { token: erin, body: item('meals', 9000) });
  need(capped.status === 400, 'configured limits are enforced', capped);

  const unknown = await call('POST', `/reports/${rpt.body.id}/items`, { token: erin, body: item('yacht-charter', 50_000_000) });
  if (unknown.status === 201) {
    const rep = await call('GET', `/reports/${rpt.body.id}`, { token: erin });
    return { bug: true, detail: `unconfigured category accepted -> 201, report total now ${rep.body.totalCents} cents` };
  }
  need(unknown.status === 400, 'unknown category rejected with 400', unknown);
  return { bug: false, detail: 'unknown category rejected (400)' };
});
