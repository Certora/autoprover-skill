// B4: POST /reports/:id/pay only refuses the approver, not the owner, so a finance
// user can pay out their own report.
import { item, need, runPoc } from './lib.mjs';

await runPoc('B4', async ({ call, login }) => {
  const fiona = await login('fiona@acme.test');
  const alice = await login('alice@acme.test');
  const frank = await login('frank@acme.test');

  const rpt = await call('POST', '/reports', { token: fiona, body: { title: 'Audit conference' } });
  need(rpt.status === 201, 'finance user creates own report', rpt);
  const id = rpt.body.id;
  need((await call('POST', `/reports/${id}/items`, { token: fiona, body: item('travel', 99000) })).status === 201, 'add item');
  need((await call('POST', `/reports/${id}/submit`, { token: fiona })).status === 200, 'submit');
  const approve = await call('POST', `/reports/${id}/approve`, { token: alice });
  need(approve.status === 200 && approve.body.approvedBy === 'usr_acme_alice', 'alice (fiona\'s manager, admin) approves', approve.body);

  const selfPay = await call('POST', `/reports/${id}/pay`, { token: fiona });
  if (selfPay.status >= 200 && selfPay.status < 300) {
    return { bug: true, detail: `fiona paid her own report -> ${selfPay.status} status=${selfPay.body.status} paidBy=${selfPay.body.paidBy}` };
  }
  need(selfPay.status === 403, 'self payment refused with 403', selfPay);
  const otherPay = await call('POST', `/reports/${id}/pay`, { token: frank });
  need(otherPay.status === 200 && otherPay.body.paidBy === 'usr_acme_frank', 'another finance user can pay it', otherPay);
  return { bug: false, detail: 'self payment refused (403); a different finance user paid' };
});
