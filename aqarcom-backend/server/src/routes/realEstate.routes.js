const router = require('express').Router();
const c = require('../controllers/realEstate.controller');
const validate = require('../middleware/validate');
const { authenticate, authorize } = require('../middleware/auth');
const { ROLES } = require('../config/constants');
const v = require('../validators');

router.use(authenticate, authorize(...Object.values(ROLES)));

router.get('/settings', c.settings);
router.get('/zones', validate(v.services.zones, 'query'), c.zones);
router.post('/requests', validate(v.services.create), c.create);
router.get('/requests/mine', validate(v.services.mine, 'query'), c.mine);
router.get('/requests/:id', c.get);
router.post('/requests/:id/pay', c.pay);
router.post('/requests/:id/cancel', c.cancel);
router.get('/requests/:id/document', c.document);

module.exports = router;
