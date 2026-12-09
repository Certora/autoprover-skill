// B3: PATCH /reports/:id/items/:itemId does not require the report to be a draft,
// so the owner can change amounts after approval and get paid the new total.
import { item, need, runPoc } from './lib.mjs';

await runPoc('B3', async ({ call, login }) => {
  const erin = await login('erin@acme.test');
  const mark = await login('mark@acme.test');
  const fiona = await login('fiona@acme.test');

  const rpt = await call('POST', '/reports', { token: erin, body: { title: 'Team lunch' } });
  need(rpt.status === 201, 'create report', rpt);
  const id = rpt.body.id;
  const it = await call('POST', `/reports/${id}/items`, { token: erin, body: item('meals', 5000, 'Team lunch') });
  need(it.status === 201, 'add item', it);
  need((await call('POST', `/reports/${id}/submit`, { token: erin })).status === 200, 'submit');
  const approved = await call('POST', `/reports/${id}/approve`, { token: mark });
  need(approved.status === 200 && approved.body.totalCents === 5000, 'manager approves 5000', approved.body);

  const edit = await call('PATCH', `/reports/${id}/items/${it.body.id}`, { token: erin, body: { amountCents: 7400 } });
  const after = await call('GET', `/reports/${id}`, { token: erin });
  need(after.status === 200, 'read report back', after);

  if (edit.status >= 200 && edit.status < 300 && after.body.totalCents !== 5000) {
    const pay = await call('POST', `/reports/${id}/pay`, { token: fiona });
    return {
      bug: true,
      detail: `item edited on ${approved.body.status} report -> ${edit.status}; approved 5000, paid ${pay.body?.paidAmountCents}`,
    };
  }
  need(edit.status === 409, 'edit of approved report refused with 409', edit);
  need(after.body.totalCents === 5000, 'total unchanged', after.body);
  return { bug: false, detail: 'item edit after submission refused (409)' };
});
