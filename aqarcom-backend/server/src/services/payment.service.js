/**
 * Payments module — FR-29 (featured listings through Stripe).
 * The app only shows Stripe's PaymentSheet; prices come from FEATURE_PLANS, the card never reaches
 * this server, and a listing is featured only after the PaymentIntent is confirmed by Stripe itself
 * (through POST /payments/:id/sync or the signed webhook).
 */
const env = require('../config/env');
const ApiError = require('../utils/ApiError');
const logger = require('../utils/logger');
const notifications = require('./notification.service');
const { Payment, Property } = require('../models');
const { ROLES, CONTENT_STATUS, PAYMENT_STATUS, FEATURE_PLANS, NOTIFICATION_TYPES } = require('../config/constants');

const DAY_MS = 86400000;
let client = null;

function stripe() {
  if (client) return client;
  if (!env.stripe.secretKey) return null;
  // eslint-disable-next-line global-require
  const Stripe = require('stripe');
  client = new Stripe(env.stripe.secretKey);
  return client;
}

/** Tests inject a fake Stripe client here. */
function setClient(c) {
  client = c;
}

const isEnabled = () => !!stripe();

function plans() {
  if (!isEnabled()) return [];
  return FEATURE_PLANS.map((p) => ({ ...p, currency: env.stripe.currency }));
}

const presentStatus = (p) => ({
  id: String(p._id),
  status: p.status,
  purpose: p.purpose || 'featured_listing',
  propertyId: p.property ? String(p.property) : null,
  serviceRequestId: p.serviceRequest ? String(p.serviceRequest) : null,
  planId: p.planId,
  days: p.days,
  amount: p.amount,
  currency: p.currency,
  paidAt: p.paidAt || null,
  featuredUntil: p.featuredUntil || null,
});

async function createFeaturedIntent(user, { propertyId, planId }) {
  const s = stripe();
  if (!s) throw new ApiError(503, 'PAYMENTS_DISABLED', 'الدفع الإلكتروني غير مفعّل حالياً على الخادم');
  const plan = FEATURE_PLANS.find((p) => p.id === planId);
  if (!plan) throw ApiError.badRequest('PLAN_NOT_FOUND', 'باقة التمييز غير موجودة', { fields: [{ field: 'planId' }] });

  const property = await Property.findById(propertyId);
  if (!property || property.status === CONTENT_STATUS.DELETED) throw ApiError.notFound('PROPERTY_NOT_FOUND', 'الإعلان غير موجود');
  if (String(property.owner) !== String(user._id) && user.role !== ROLES.ADMIN) {
    throw ApiError.forbidden('NOT_PROPERTY_OWNER', 'يمكن لمالك الإعلان فقط تمييزه');
  }
  if (property.status !== CONTENT_STATUS.ACTIVE) {
    throw ApiError.conflict('PROPERTY_NOT_ACTIVE', 'لا يمكن تمييز إعلان مخفي');
  }

  const payment = await Payment.create({
    user: user._id,
    property: property._id,
    planId: plan.id,
    days: plan.days,
    amount: plan.amount,
    amountCents: Math.round(plan.amount * 100),
    currency: env.stripe.currency,
  });

  let intent;
  try {
    intent = await s.paymentIntents.create(
      {
        amount: payment.amountCents,
        currency: payment.currency,
        automatic_payment_methods: { enabled: true },
        description: `AqarCom featured listing (${plan.days} days)`,
        metadata: { paymentId: String(payment._id), propertyId: String(property._id), userId: String(user._id), planId: plan.id },
      },
      { idempotencyKey: `featured-${payment._id}` }
    );
  } catch (e) {
    payment.status = PAYMENT_STATUS.FAILED;
    payment.failureReason = e.message;
    await payment.save();
    logger.error('stripe paymentIntents.create failed', e);
    throw new ApiError(502, 'PAYMENT_PROVIDER_ERROR', 'تعذّر الاتصال بمزوّد الدفع، حاول لاحقاً');
  }

  payment.stripePaymentIntentId = intent.id;
  await payment.save();
  return { paymentId: String(payment._id), clientSecret: intent.client_secret, amount: payment.amount, currency: payment.currency, days: payment.days };
}

const SERVICE_LABELS = {
  registry_extract: 'إخراج قيد عقاري',
  market_value: 'تقدير القيمة الرائجة',
  property_tax: 'ضريبة عقارية',
};

/** Starts a Stripe payment for a paid real-estate service. The amount comes from the request stored on the server. */
async function createServiceIntent(user, request) {
  const s = stripe();
  if (!s) throw new ApiError(503, 'PAYMENTS_DISABLED', 'الدفع الإلكتروني غير مفعّل حالياً على الخادم');
  const amountCents = Math.round(request.fee * 100);
  if (amountCents < 50) throw ApiError.badRequest('AMOUNT_TOO_SMALL', 'المبلغ أقل من الحد الأدنى للدفع الإلكتروني (0.5$)');
  if (amountCents > 99999999) throw ApiError.badRequest('AMOUNT_TOO_LARGE', 'المبلغ يتجاوز الحد الأعلى للدفع الإلكتروني');

  const payment = await Payment.create({
    user: user._id,
    serviceRequest: request._id,
    purpose: request.type,
    amount: request.fee,
    amountCents,
    currency: request.currency,
  });

  let intent;
  try {
    intent = await s.paymentIntents.create(
      {
        amount: amountCents,
        currency: payment.currency,
        automatic_payment_methods: { enabled: true },
        description: `AqarCom ${request.type}`,
        metadata: { paymentId: String(payment._id), serviceRequestId: String(request._id), userId: String(user._id), purpose: request.type },
      },
      { idempotencyKey: `service-${payment._id}` }
    );
  } catch (e) {
    payment.status = PAYMENT_STATUS.FAILED;
    payment.failureReason = e.message;
    await payment.save();
    logger.error('stripe paymentIntents.create failed', e);
    throw new ApiError(502, 'PAYMENT_PROVIDER_ERROR', 'تعذّر الاتصال بمزوّد الدفع، حاول لاحقاً');
  }

  payment.stripePaymentIntentId = intent.id;
  await payment.save();
  return { paymentId: String(payment._id), clientSecret: intent.client_secret, amount: payment.amount, currency: payment.currency };
}

/** Marks a payment paid exactly once and delivers what was bought — safe when sync and webhook race. */
async function markPaid(payment, intent) {
  if (intent.amount !== payment.amountCents || String(intent.currency).toLowerCase() !== payment.currency) {
    logger.error(`payment ${payment._id}: Stripe amount/currency mismatch`);
    throw ApiError.conflict('PAYMENT_MISMATCH', 'بيانات الدفع لا تطابق الطلب');
  }
  const claimed = await Payment.findOneAndUpdate(
    { _id: payment._id, status: { $ne: PAYMENT_STATUS.PAID } },
    { $set: { status: PAYMENT_STATUS.PAID, paidAt: new Date() }, $unset: { failureReason: 1 } },
    { new: true }
  );
  if (!claimed) return Payment.findById(payment._id);

  if (claimed.purpose && claimed.purpose !== 'featured_listing') {
    // eslint-disable-next-line global-require
    await require('./realEstate.service').onPaid(claimed);
    return claimed;
  }

  const property = await Property.findById(claimed.property);
  const now = Date.now();
  const base = property && property.featuredUntil && property.featuredUntil.getTime() > now ? property.featuredUntil.getTime() : now;
  const featuredUntil = new Date(base + claimed.days * DAY_MS);
  if (property) await Property.updateOne({ _id: property._id }, { $set: { featuredUntil } });
  claimed.featuredUntil = featuredUntil;
  await claimed.save();

  await notifications.notify(claimed.user, {
    type: NOTIFICATION_TYPES.PAYMENT_SUCCEEDED,
    title: 'تم تمييز إعلانك',
    body: `تم الدفع بنجاح وأصبح إعلان «${property ? property.title : ''}» مميزاً لمدة ${claimed.days} يوماً.`,
    data: { propertyId: String(claimed.property), paymentId: String(claimed._id) },
  });
  return claimed;
}

async function markFailed(payment, reason) {
  const updated = await Payment.findOneAndUpdate(
    { _id: payment._id, status: PAYMENT_STATUS.PENDING },
    { $set: { status: PAYMENT_STATUS.FAILED, failureReason: reason || 'payment_failed' } },
    { new: true }
  );
  if (updated) {
    const service = updated.purpose && updated.purpose !== 'featured_listing';
    await notifications.notify(updated.user, {
      type: NOTIFICATION_TYPES.PAYMENT_FAILED,
      title: 'لم تتم عملية الدفع',
      body: service
        ? `لم تنجح عملية الدفع لخدمة «${SERVICE_LABELS[updated.purpose]}»، يمكنك المحاولة مرة أخرى.`
        : 'لم تنجح عملية الدفع لتمييز الإعلان، يمكنك المحاولة مرة أخرى.',
      data: service
        ? { serviceRequestId: String(updated.serviceRequest), paymentId: String(updated._id) }
        : { propertyId: String(updated.property), paymentId: String(updated._id) },
    });
  }
  return updated || Payment.findById(payment._id);
}

/** Asks Stripe for the real PaymentIntent state — the app's own "completed" result is never trusted. */
async function sync(user, paymentId) {
  const payment = await Payment.findById(paymentId);
  if (!payment || (String(payment.user) !== String(user._id) && user.role !== ROLES.ADMIN)) {
    throw ApiError.notFound('PAYMENT_NOT_FOUND', 'عملية الدفع غير موجودة');
  }
  if (payment.status === PAYMENT_STATUS.PAID || !payment.stripePaymentIntentId) return presentStatus(payment);
  const s = stripe();
  if (!s) throw new ApiError(503, 'PAYMENTS_DISABLED', 'الدفع الإلكتروني غير مفعّل حالياً على الخادم');

  let intent;
  try {
    intent = await s.paymentIntents.retrieve(payment.stripePaymentIntentId);
  } catch (e) {
    logger.error('stripe paymentIntents.retrieve failed', e);
    throw new ApiError(502, 'PAYMENT_PROVIDER_ERROR', 'تعذّر الاتصال بمزوّد الدفع، حاول لاحقاً');
  }
  if (intent.status === 'succeeded') return presentStatus(await markPaid(payment, intent));
  if (intent.status === 'canceled') {
    await Payment.updateOne({ _id: payment._id, status: PAYMENT_STATUS.PENDING }, { $set: { status: PAYMENT_STATUS.CANCELED } });
    return presentStatus(await Payment.findById(payment._id));
  }
  return presentStatus(payment);
}

/** Signed Stripe webhook — keeps payments correct even if the app is closed right after paying. */
async function handleWebhook(rawBody, signature) {
  const s = stripe();
  if (!s || !env.stripe.webhookSecret) throw new ApiError(503, 'PAYMENTS_DISABLED', 'الدفع الإلكتروني غير مفعّل حالياً على الخادم');
  let event;
  try {
    event = s.webhooks.constructEvent(rawBody, signature, env.stripe.webhookSecret);
  } catch (e) {
    throw ApiError.badRequest('INVALID_SIGNATURE', 'توقيع Stripe غير صالح');
  }
  const intent = event.data && event.data.object;
  if (!intent || !intent.id || !String(event.type).startsWith('payment_intent.')) return { received: true };
  const payment = await Payment.findOne({ stripePaymentIntentId: intent.id });
  if (!payment) return { received: true };
  if (event.type === 'payment_intent.succeeded') await markPaid(payment, intent);
  else if (event.type === 'payment_intent.payment_failed') {
    await markFailed(payment, intent.last_payment_error && intent.last_payment_error.message);
  }
  return { received: true };
}

/** Called by the scheduler: expired listings lose the flag so they stop sorting first. */
async function expireFeatured() {
  const r = await Property.updateMany({ featuredUntil: { $lte: new Date() } }, { $unset: { featuredUntil: 1 } });
  return r.modifiedCount || 0;
}

async function listMine(user, { skip, limit }) {
  const [items, total] = await Promise.all([
    Payment.find({ user: user._id }).sort({ createdAt: -1 }).skip(skip).limit(limit),
    Payment.countDocuments({ user: user._id }),
  ]);
  return { items: items.map(presentStatus), total };
}

module.exports = { plans, isEnabled, createFeaturedIntent, createServiceIntent, SERVICE_LABELS, sync, handleWebhook, expireFeatured, listMine, setClient };
