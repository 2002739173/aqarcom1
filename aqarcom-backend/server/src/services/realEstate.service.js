/**
 * Paid real-estate services, each paid through Stripe:
 * - registry extract: the user fills the property details, pays, and the admin uploads the extract file;
 * - market value: the user picks a real-estate zone and the area, pays, and gets an estimate
 *   (zone price per m² × area) that the admin may correct later;
 * - property tax: a percentage (set by the admin) of a market value the user already obtained.
 */
const env = require('../config/env');
const ApiError = require('../utils/ApiError');
const fileStore = require('../utils/fileStore');
const notifications = require('./notification.service');
const payments = require('./payment.service');
const { User, ServiceSettings, RealEstateZone, ServiceRequest, ModerationLog } = require('../models');
const {
  ROLES,
  SERVICE_TYPES,
  SERVICE_STATUS,
  SERVICE_ROLES,
  DEFAULT_ZONES,
  NOTIFICATION_TYPES,
} = require('../config/constants');

const LABELS = payments.SERVICE_LABELS;
const ACCEPTED_DOC = { 'application/pdf': true, 'image/jpeg': true, 'image/png': true, 'image/webp': true };
const round2 = (n) => Math.round(n * 100) / 100;
const escapeRx = (q) => new RegExp(String(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
const isAdmin = (u) => u && u.role === ROLES.ADMIN;

async function getSettings() {
  return ServiceSettings.findOneAndUpdate({ key: 'default' }, { $setOnInsert: { key: 'default' } }, { new: true, upsert: true, setDefaultsOnInsert: true });
}

async function publicSettings() {
  const s = await getSettings();
  return {
    paymentsEnabled: payments.isEnabled(),
    currency: env.stripe.currency,
    registryExtractFee: s.registryExtractFee,
    marketValueFee: s.marketValueFee,
    taxRatePercent: s.taxRatePercent,
  };
}

async function updateSettings(admin, patch) {
  const s = await getSettings();
  const before = `extract=${s.registryExtractFee} value=${s.marketValueFee} tax=${s.taxRatePercent}%`;
  Object.assign(s, patch, { updatedBy: admin._id });
  await s.save();
  await ModerationLog.create({
    admin: admin._id,
    targetType: 'settings',
    targetId: s._id,
    action: 'update',
    reason: `${before} → extract=${s.registryExtractFee} value=${s.marketValueFee} tax=${s.taxRatePercent}%`,
  });
  return s;
}

/** Inserts the starting zones the first time only; never touches zones the admin already has. */
async function ensureDefaultZones() {
  if ((await RealEstateZone.estimatedDocumentCount()) > 0) return 0;
  await RealEstateZone.insertMany(DEFAULT_ZONES.map((z) => ({ ...z })), { ordered: false }).catch(() => null);
  return DEFAULT_ZONES.length;
}

function zoneFilter({ q, city }) {
  const f = {};
  if (city) f.city = city;
  if (q) f.$or = [{ code: escapeRx(q) }, { name: escapeRx(q) }, { city: escapeRx(q) }];
  return f;
}

/** For the user's picker: no prices, so the estimate itself stays the paid part. */
async function listZonesPublic(query) {
  await ensureDefaultZones();
  const zones = await RealEstateZone.find({ ...zoneFilter(query), isActive: true }).sort({ city: 1, code: 1 }).limit(500);
  return zones.map((z) => ({ id: String(z._id), code: z.code, name: z.name, city: z.city }));
}

async function listZonesAdmin(query, { skip, limit }) {
  await ensureDefaultZones();
  const f = zoneFilter(query);
  const [items, total] = await Promise.all([
    RealEstateZone.find(f).sort({ city: 1, code: 1 }).skip(skip).limit(limit),
    RealEstateZone.countDocuments(f),
  ]);
  return { items, total };
}

async function createZone(data) {
  if (await RealEstateZone.exists({ code: data.code.trim() })) {
    throw ApiError.conflict('ZONE_CODE_TAKEN', 'رقم المنطقة العقارية مستخدم مسبقاً', { field: 'code' });
  }
  return RealEstateZone.create(data);
}

async function updateZone(id, patch) {
  const z = await RealEstateZone.findById(id);
  if (!z) throw ApiError.notFound('ZONE_NOT_FOUND', 'المنطقة العقارية غير موجودة');
  if (patch.code && patch.code.trim() !== z.code && (await RealEstateZone.exists({ code: patch.code.trim() }))) {
    throw ApiError.conflict('ZONE_CODE_TAKEN', 'رقم المنطقة العقارية مستخدم مسبقاً', { field: 'code' });
  }
  Object.assign(z, patch);
  await z.save();
  return z;
}

async function deleteZone(id) {
  const z = await RealEstateZone.findByIdAndDelete(id);
  if (!z) throw ApiError.notFound('ZONE_NOT_FOUND', 'المنطقة العقارية غير موجودة');
  return { deleted: true };
}

function assertRole(user, type) {
  if (!SERVICE_ROLES[type].includes(user.role)) {
    throw ApiError.forbidden('SERVICE_NOT_ALLOWED', 'هذه الخدمة غير متاحة لنوع حسابك');
  }
}

async function create(user, body) {
  const { type } = body;
  assertRole(user, type);
  const settings = await getSettings();
  const base = { user: user._id, type, currency: env.stripe.currency };

  if (type === SERVICE_TYPES.REGISTRY_EXTRACT) {
    return ServiceRequest.create({
      ...base,
      fee: settings.registryExtractFee,
      details: {
        city: body.city,
        zoneCode: body.zoneCode,
        zoneName: body.zoneName,
        propertyNumber: body.propertyNumber,
        ownerName: body.ownerName,
        notes: body.notes,
      },
    });
  }

  if (type === SERVICE_TYPES.MARKET_VALUE) {
    const zone = await RealEstateZone.findOne({ _id: body.zoneId, isActive: true });
    if (!zone) throw ApiError.badRequest('ZONE_NOT_FOUND', 'المنطقة العقارية غير موجودة', { field: 'zoneId' });
    return ServiceRequest.create({
      ...base,
      fee: settings.marketValueFee,
      zone: zone._id,
      details: { city: zone.city, zoneCode: zone.code, zoneName: zone.name, propertyNumber: body.propertyNumber, area: body.area, notes: body.notes },
    });
  }

  const mv = await ServiceRequest.findOne({ _id: body.marketValueRequestId, user: user._id, type: SERVICE_TYPES.MARKET_VALUE });
  if (!mv || mv.status !== SERVICE_STATUS.COMPLETED || !(mv.result && mv.result.marketValue > 0)) {
    throw ApiError.badRequest('MARKET_VALUE_REQUIRED', 'يجب الحصول على القيمة الرائجة للعقار أولاً', { field: 'marketValueRequestId' });
  }
  const existing = await ServiceRequest.findOne({
    type: SERVICE_TYPES.PROPERTY_TAX,
    'tax.marketValueRequest': mv._id,
    status: { $in: [SERVICE_STATUS.PENDING_PAYMENT, SERVICE_STATUS.COMPLETED] },
  });
  if (existing && existing.status === SERVICE_STATUS.COMPLETED) {
    throw ApiError.conflict('TAX_ALREADY_PAID', 'تم دفع ضريبة هذا العقار مسبقاً');
  }
  const amount = round2((mv.result.marketValue * settings.taxRatePercent) / 100);
  if (amount < 0.5) throw ApiError.badRequest('AMOUNT_TOO_SMALL', 'قيمة الضريبة أقل من الحد الأدنى للدفع الإلكتروني (0.5$)');
  if (existing) {
    existing.fee = amount;
    existing.tax = { marketValueRequest: mv._id, marketValue: mv.result.marketValue, ratePercent: settings.taxRatePercent };
    await existing.save();
    return existing;
  }
  return ServiceRequest.create({
    ...base,
    fee: amount,
    details: { ...(mv.toObject().details || {}), notes: body.notes },
    zone: mv.zone,
    tax: { marketValueRequest: mv._id, marketValue: mv.result.marketValue, ratePercent: settings.taxRatePercent },
  });
}

async function loadOwn(user, id) {
  const r = await ServiceRequest.findById(id);
  if (!r || (String(r.user) !== String(user._id) && !isAdmin(user))) throw ApiError.notFound('SERVICE_REQUEST_NOT_FOUND', 'الطلب غير موجود');
  return r;
}

async function pay(user, id) {
  const r = await loadOwn(user, id);
  if (String(r.user) !== String(user._id)) throw ApiError.forbidden('NOT_REQUEST_OWNER', 'يدفع صاحب الطلب فقط');
  if (r.status !== SERVICE_STATUS.PENDING_PAYMENT) throw ApiError.conflict('ALREADY_PAID', 'تم دفع هذا الطلب مسبقاً أو أنه ملغى');
  return payments.createServiceIntent(user, r);
}

async function cancel(user, id) {
  const r = await loadOwn(user, id);
  const updated = await ServiceRequest.findOneAndUpdate(
    { _id: r._id, status: SERVICE_STATUS.PENDING_PAYMENT },
    { $set: { status: SERVICE_STATUS.CANCELED } },
    { new: true }
  );
  if (!updated) throw ApiError.conflict('CANNOT_CANCEL', 'لا يمكن إلغاء طلب مدفوع');
  return updated;
}

async function mine(user, { type, status }, { skip, limit }) {
  const f = { user: user._id };
  if (type) f.type = type;
  if (status) f.status = status;
  const [items, total] = await Promise.all([
    ServiceRequest.find(f).sort({ createdAt: -1 }).skip(skip).limit(limit),
    ServiceRequest.countDocuments(f),
  ]);
  return { items, total };
}

async function getOne(user, id) {
  const r = await loadOwn(user, id);
  if (isAdmin(user)) await r.populate('user', 'fullName email phone role');
  return r;
}

async function download(user, id) {
  const r = await loadOwn(user, id);
  if (!r.document || !r.document.storageKey) throw ApiError.notFound('DOCUMENT_NOT_FOUND', 'لم يُرفع ملف لهذا الطلب بعد');
  return { doc: r.document, buffer: await fileStore.readDecrypted(r.document.storageKey) };
}

/** Called by the payment module once Stripe has confirmed the payment. */
async function onPaid(payment) {
  const r = await ServiceRequest.findOneAndUpdate(
    { _id: payment.serviceRequest, status: SERVICE_STATUS.PENDING_PAYMENT },
    { $set: { payment: payment._id, paidAt: new Date(), status: SERVICE_STATUS.PROCESSING } },
    { new: true }
  );
  if (!r) return null;
  const data = { serviceRequestId: String(r._id), serviceType: r.type, paymentId: String(payment._id) };

  if (r.type === SERVICE_TYPES.MARKET_VALUE) {
    const zone = await RealEstateZone.findById(r.zone);
    const pricePerSqm = zone ? zone.pricePerSqm : 0;
    r.result = { marketValue: round2(pricePerSqm * (r.details.area || 0)), pricePerSqm, estimated: true };
    r.status = SERVICE_STATUS.COMPLETED;
    r.completedAt = new Date();
    await r.save();
    await notifications.notify(r.user, {
      type: NOTIFICATION_TYPES.SERVICE_COMPLETED,
      title: 'القيمة الرائجة لعقارك جاهزة',
      body: `القيمة التقديرية: ${r.result.marketValue.toLocaleString('en-US')} $ (المنطقة ${r.details.zoneCode} — ${r.details.zoneName}).`,
      data,
    });
    return r;
  }

  if (r.type === SERVICE_TYPES.PROPERTY_TAX) {
    r.status = SERVICE_STATUS.COMPLETED;
    r.completedAt = new Date();
    await r.save();
    await notifications.notify(r.user, {
      type: NOTIFICATION_TYPES.SERVICE_COMPLETED,
      title: 'تم دفع الضريبة العقارية',
      body: `تم دفع ${r.fee.toLocaleString('en-US')} $ (${r.tax.ratePercent}% من القيمة الرائجة). يمكنك عرض الإيصال من طلباتي.`,
      data,
    });
    return r;
  }

  await notifications.notify(r.user, {
    type: NOTIFICATION_TYPES.SERVICE_REQUEST_RECEIVED,
    title: 'تم استلام طلب إخراج القيد',
    body: 'تم الدفع بنجاح، وسيصلك إشعار عند جاهزية إخراج القيد.',
    data,
  });
  const admins = await User.find({ role: ROLES.ADMIN }).select('_id');
  await notifications.notifyMany(admins.map((a) => a._id), {
    type: NOTIFICATION_TYPES.SERVICE_REQUEST_RECEIVED,
    title: 'طلب إخراج قيد جديد',
    body: `المنطقة ${r.details.zoneCode || r.details.zoneName || ''} — العقار رقم ${r.details.propertyNumber || ''}`,
    data,
  });
  return r;
}

async function adminList({ type, status, user, q }, { skip, limit }) {
  const f = {};
  if (type) f.type = type;
  if (status) f.status = status;
  if (user) f.user = user;
  if (q) f.$or = [{ 'details.zoneCode': escapeRx(q) }, { 'details.zoneName': escapeRx(q) }, { 'details.propertyNumber': escapeRx(q) }, { 'details.city': escapeRx(q) }];
  const [items, total] = await Promise.all([
    ServiceRequest.find(f).sort({ createdAt: -1 }).skip(skip).limit(limit).populate('user', 'fullName email phone role'),
    ServiceRequest.countDocuments(f),
  ]);
  return { items, total };
}

async function uploadExtract(admin, id, file, note) {
  if (!file) throw ApiError.badRequest('NO_FILE', 'يجب إرفاق ملف إخراج القيد', { field: 'file' });
  const r = await ServiceRequest.findById(id);
  if (!r || r.type !== SERVICE_TYPES.REGISTRY_EXTRACT) throw ApiError.notFound('SERVICE_REQUEST_NOT_FOUND', 'الطلب غير موجود');
  if (![SERVICE_STATUS.PROCESSING, SERVICE_STATUS.COMPLETED].includes(r.status)) {
    throw ApiError.conflict('NOT_PAID', 'لا يمكن رفع الملف قبل دفع الطلب');
  }
  const real = fileStore.sniffType(file.buffer);
  if (!ACCEPTED_DOC[real]) throw ApiError.unsupported('UNSUPPORTED_FILE_TYPE', 'الملف يجب أن يكون PDF أو صورة', { field: 'file' });
  const old = r.document && r.document.storageKey;
  const { storageKey, sha256 } = await fileStore.saveEncrypted(fileStore.SUBDIRS.serviceDocs, file.buffer);
  const replaced = r.status === SERVICE_STATUS.COMPLETED;
  r.document = { originalName: file.originalname, mimeType: real, sizeBytes: file.size, storageKey, sha256 };
  r.status = SERVICE_STATUS.COMPLETED;
  r.completedAt = new Date();
  r.handledBy = admin._id;
  if (note !== undefined) r.result = { ...(r.toObject().result || {}), note };
  await r.save();
  if (old && fileStore.remove) await fileStore.remove(old).catch(() => null);
  await ModerationLog.create({ admin: admin._id, targetType: 'service_request', targetId: r._id, action: 'update', reason: replaced ? 'استبدال ملف إخراج القيد' : 'رفع ملف إخراج القيد' });
  await notifications.notify(r.user, {
    type: NOTIFICATION_TYPES.SERVICE_COMPLETED,
    title: replaced ? 'تم تحديث ملف إخراج القيد' : 'إخراج القيد جاهز',
    body: 'يمكنك تنزيل الملف من «طلباتي» في الخدمات العقارية.',
    data: { serviceRequestId: String(r._id), serviceType: r.type },
  });
  return r;
}

async function reject(admin, id, reason) {
  const r = await ServiceRequest.findOneAndUpdate(
    { _id: id, status: SERVICE_STATUS.PROCESSING },
    { $set: { status: SERVICE_STATUS.REJECTED, rejectionReason: reason.trim(), handledBy: admin._id, completedAt: new Date() } },
    { new: true }
  );
  if (!r) throw ApiError.conflict('CANNOT_REJECT', 'يمكن رفض الطلبات قيد المعالجة فقط');
  await ModerationLog.create({ admin: admin._id, targetType: 'service_request', targetId: r._id, action: 'reject', reason: reason.trim() });
  await notifications.notify(r.user, {
    type: NOTIFICATION_TYPES.SERVICE_REJECTED,
    title: `تعذّر تنفيذ طلب ${LABELS[r.type]}`,
    body: `السبب: ${reason.trim()}. سيتواصل معك فريق عقاركم بخصوص المبلغ المدفوع.`,
    data: { serviceRequestId: String(r._id), serviceType: r.type, reason: reason.trim() },
  });
  return r;
}

async function adjustMarketValue(admin, id, { marketValue, note }) {
  const r = await ServiceRequest.findById(id);
  if (!r || r.type !== SERVICE_TYPES.MARKET_VALUE) throw ApiError.notFound('SERVICE_REQUEST_NOT_FOUND', 'الطلب غير موجود');
  if (r.status !== SERVICE_STATUS.COMPLETED) throw ApiError.conflict('NOT_COMPLETED', 'يمكن تعديل القيمة بعد إصدارها فقط');
  const before = r.result && r.result.marketValue;
  r.result = {
    ...(r.toObject().result || {}),
    marketValue: round2(marketValue),
    estimated: false,
    note: note || (r.result && r.result.note),
    adjustedBy: admin._id,
    adjustedAt: new Date(),
  };
  await r.save();
  await ServiceRequest.updateMany(
    { type: SERVICE_TYPES.PROPERTY_TAX, 'tax.marketValueRequest': r._id, status: SERVICE_STATUS.PENDING_PAYMENT },
    { $set: { status: SERVICE_STATUS.CANCELED } }
  );
  await ModerationLog.create({ admin: admin._id, targetType: 'service_request', targetId: r._id, action: 'update', reason: `القيمة الرائجة ${before} → ${r.result.marketValue}${note ? `: ${note}` : ''}` });
  await notifications.notify(r.user, {
    type: NOTIFICATION_TYPES.SERVICE_UPDATED,
    title: 'تم تعديل القيمة الرائجة لعقارك',
    body: `القيمة المعتمدة: ${r.result.marketValue.toLocaleString('en-US')} $${note ? ` — ${note}` : ''}`,
    data: { serviceRequestId: String(r._id), serviceType: r.type },
  });
  return r;
}

async function pendingCounts() {
  const [extracts] = await Promise.all([
    ServiceRequest.countDocuments({ type: SERVICE_TYPES.REGISTRY_EXTRACT, status: SERVICE_STATUS.PROCESSING }),
  ]);
  return { pendingExtracts: extracts };
}

module.exports = {
  getSettings,
  publicSettings,
  updateSettings,
  ensureDefaultZones,
  listZonesPublic,
  listZonesAdmin,
  createZone,
  updateZone,
  deleteZone,
  create,
  pay,
  cancel,
  mine,
  getOne,
  download,
  onPaid,
  adminList,
  uploadExtract,
  reject,
  adjustMarketValue,
  pendingCounts,
};
