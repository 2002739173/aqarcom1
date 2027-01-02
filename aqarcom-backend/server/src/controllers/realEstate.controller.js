const { asyncHandler, ok, created, pagination, pageMeta } = require('../utils/http');
const svc = require('../services/realEstate.service');

const listed = (fn) =>
  asyncHandler(async (req, res) => {
    const pg = pagination(req.validatedQuery);
    const { items, total } = await fn(req, pg);
    ok(res, items, pageMeta(pg, total));
  });

const sendFile = (res, doc, buffer) => {
  res.setHeader('Content-Type', doc.mimeType || 'application/octet-stream');
  res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(doc.originalName || 'document')}`);
  res.end(buffer);
};

module.exports = {
  settings: asyncHandler(async (req, res) => ok(res, await svc.publicSettings())),
  zones: asyncHandler(async (req, res) => ok(res, await svc.listZonesPublic(req.validatedQuery || {}))),
  create: asyncHandler(async (req, res) => created(res, await svc.create(req.user, req.body))),
  mine: listed((req, pg) => svc.mine(req.user, req.validatedQuery, pg)),
  get: asyncHandler(async (req, res) => ok(res, await svc.getOne(req.user, req.params.id))),
  pay: asyncHandler(async (req, res) => created(res, await svc.pay(req.user, req.params.id))),
  cancel: asyncHandler(async (req, res) => ok(res, await svc.cancel(req.user, req.params.id))),
  document: asyncHandler(async (req, res) => {
    const { doc, buffer } = await svc.download(req.user, req.params.id);
    sendFile(res, doc, buffer);
  }),

  adminSettings: asyncHandler(async (req, res) => ok(res, await svc.getSettings())),
  adminUpdateSettings: asyncHandler(async (req, res) => ok(res, await svc.updateSettings(req.user, req.body))),
  adminZones: listed((req, pg) => svc.listZonesAdmin(req.validatedQuery, pg)),
  adminCreateZone: asyncHandler(async (req, res) => created(res, await svc.createZone(req.body))),
  adminUpdateZone: asyncHandler(async (req, res) => ok(res, await svc.updateZone(req.params.id, req.body))),
  adminDeleteZone: asyncHandler(async (req, res) => ok(res, await svc.deleteZone(req.params.id))),
  adminRequests: listed((req, pg) => svc.adminList(req.validatedQuery, pg)),
  adminRequest: asyncHandler(async (req, res) => ok(res, await svc.getOne(req.user, req.params.id))),
  adminUpload: asyncHandler(async (req, res) => ok(res, await svc.uploadExtract(req.user, req.params.id, req.file, req.body.note))),
  adminReject: asyncHandler(async (req, res) => ok(res, await svc.reject(req.user, req.params.id, req.body.reason))),
  adminMarketValue: asyncHandler(async (req, res) => ok(res, await svc.adjustMarketValue(req.user, req.params.id, req.body))),
};
