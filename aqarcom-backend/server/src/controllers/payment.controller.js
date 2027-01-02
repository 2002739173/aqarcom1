const { asyncHandler, ok, created, pagination, pageMeta } = require('../utils/http');
const svc = require('../services/payment.service');

module.exports = {
  plans: asyncHandler(async (req, res) => ok(res, svc.plans())),
  createFeatured: asyncHandler(async (req, res) => created(res, await svc.createFeaturedIntent(req.user, req.body))),
  sync: asyncHandler(async (req, res) => ok(res, await svc.sync(req.user, req.params.id))),
  mine: asyncHandler(async (req, res) => {
    const pg = pagination(req.validatedQuery);
    const { items, total } = await svc.listMine(req.user, pg);
    ok(res, items, pageMeta(pg, total));
  }),
  webhook: asyncHandler(async (req, res) => ok(res, await svc.handleWebhook(req.body, req.get('stripe-signature')))),
};
