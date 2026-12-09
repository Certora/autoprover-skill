// B1: GET /reports/:id/comments embeds the full stored user record as `author`,
// leaking passwordHash and passwordSalt to anyone who can see the report.
import { need, runPoc } from './lib.mjs';

await runPoc('B1', async ({ call, login }) => {
  const erin = await login('erin@acme.test');
  const mark = await login('mark@acme.test');

  const posted = await call('POST', '/reports/rpt_acme_denver/comments', { token: erin, body: { body: 'Adding the hotel folio later.' } });
  need(posted.status === 201, 'erin comments on her own report', posted);

  // Mark is erin's manager, so he may read the thread; he must only ever see public users.
  const list = await call('GET', '/reports/rpt_acme_denver/comments', { token: mark });
  need(list.status === 200 && Array.isArray(list.body?.comments) && list.body.comments.length >= 1, 'manager lists comments', list);
  const erinComment = list.body.comments.find((c) => c.id === posted.body.id);
  need(erinComment && erinComment.author && erinComment.author.id === 'usr_acme_erin', 'comment carries its author', erinComment);

  const raw = JSON.stringify(list.body);
  const leaked = /"password(Hash|Salt)"\s*:/.test(raw);
  return leaked
    ? { bug: true, detail: `mark received erin's passwordHash=${String(erinComment.author.passwordHash).slice(0, 16)}... and passwordSalt` }
    : { bug: false, detail: 'comment authors are public users only' };
});
