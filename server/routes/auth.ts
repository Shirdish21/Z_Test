import { Router } from 'express';
import { requireAuth } from '../middleware/auth.ts';

export const authRouter = Router();

authRouter.post('/verify', requireAuth, (req, res) => {
  res.json({
    verified: true,
    user: req.authUser,
    verifiedAt: new Date().toISOString(),
  });
});
