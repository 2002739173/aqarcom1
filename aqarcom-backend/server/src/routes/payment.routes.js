const router = require('express').Router();
const c = require('../controllers/payment.controller');
const validate = require('../middleware/validate');
const { authenticate, authorize } = require('../middleware/auth');
const { ROLES, PUBLISHER_ROLES } = require('../config/constants');
const v = require('../validators');

// FR-29 — featured listings (the webhook itself is mounted in app.js, before the JSON parser)
router.get('/plans', c.plans);
router.get('/mine', authenticate, validate(v.common.pageOnly, 'query'), c.mine);
router.post('/featured', authenticate, authorize(...PUBLISHER_ROLES, ROLES.ADMIN), validate(v.payment.featured), c.createFeatured);
router.post('/:id/sync', authenticate, c.sync);

module.exports = router;
