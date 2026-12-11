/**
 * /api 下的应用路由聚合。具体实现在 routes/app/<domain>.js，
 * 共享逻辑在 services/appServices.js。
 */
import { Router } from 'express';
import bindingsRouter from './app/bindings.js';
import stateRouter from './app/state.js';
import settingsRouter from './app/settings.js';
import periodRouter from './app/period.js';
import focusRouter from './app/focus.js';
import memoriesRouter from './app/memories.js';
import eventsRouter from './app/events.js';
import notificationsRouter from './app/notifications.js';
import diaryRouter from './app/diary.js';
import wishesRouter from './app/wishes.js';
import moodRouter from './app/mood.js';
import thumbkissRouter from './app/thumbkiss.js';
import pushRouter from './app/push.js';
import changesRouter from './app/changes.js';
import capsulesRouter from './app/capsules.js';
import presenceRouter from './app/presence.js';

const router = Router();
router.use(bindingsRouter);
router.use(stateRouter);
router.use(settingsRouter);
router.use(periodRouter);
router.use(focusRouter);
router.use(memoriesRouter);
router.use(eventsRouter);
router.use(notificationsRouter);
router.use(diaryRouter);
router.use(wishesRouter);
router.use(moodRouter);
router.use(thumbkissRouter);
router.use(pushRouter);
router.use(changesRouter);
router.use(capsulesRouter);
router.use(presenceRouter);

export default router;
