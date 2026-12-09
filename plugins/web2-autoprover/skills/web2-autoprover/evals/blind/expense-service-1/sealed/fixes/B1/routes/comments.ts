import { Router } from 'express';
import { loadVisibleReport } from '../access.js';
import { currentUser } from '../auth.js';
import { toPublicUser } from '../presenters.js';
import { newId, now, type Comment, type Store } from '../store.js';
import { parseCommentBody } from '../validation.js';

export function commentRoutes(store: Store): Router {
  const router = Router();

  router.get('/reports/:id/comments', (req, res) => {
    const actor = currentUser(req);
    const report = loadVisibleReport(store, actor, req.params.id);
    const comments = store
      .commentsOf(report.id)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((comment) => {
        const author = store.users.get(comment.authorId);
        return { ...comment, author: author ? toPublicUser(author) : null };
      });
    res.json({ comments });
  });

  router.post('/reports/:id/comments', (req, res) => {
    const actor = currentUser(req);
    const report = loadVisibleReport(store, actor, req.params.id);
    const comment: Comment = {
      id: newId('cmt'),
      reportId: report.id,
      authorId: actor.id,
      body: parseCommentBody(req.body),
      createdAt: now(),
    };
    store.comments.set(comment.id, comment);
    res.status(201).json({ ...comment, author: toPublicUser(actor) });
  });

  return router;
}
