/** FR-29 — one Stripe PaymentIntent (featured listing or a paid real-estate service). The server is the only one that marks it paid. */
const mongoose = require('mongoose');
const { PAYMENT_STATUS, SERVICE_TYPES } = require('../config/constants');
const { toJSONPlugin } = require('./plugins');

function isFeatured() {
  return !this.purpose || this.purpose === 'featured_listing';
}

const paymentSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    property: { type: mongoose.Schema.Types.ObjectId, ref: 'Property', index: true, required: isFeatured },
    serviceRequest: { type: mongoose.Schema.Types.ObjectId, ref: 'ServiceRequest', index: true },
    purpose: { type: String, enum: ['featured_listing', ...Object.values(SERVICE_TYPES)], default: 'featured_listing' },
    planId: { type: String, required: isFeatured },
    days: { type: Number, min: 1, required: isFeatured },
    amount: { type: Number, required: true, min: 0 },
    amountCents: { type: Number, required: true, min: 1 },
    currency: { type: String, required: true, lowercase: true },
    stripePaymentIntentId: { type: String, index: { unique: true, sparse: true } },
    status: { type: String, enum: Object.values(PAYMENT_STATUS), default: PAYMENT_STATUS.PENDING, index: true },
    failureReason: String,
    paidAt: Date,
    featuredUntil: Date,
  },
  { timestamps: true }
);
paymentSchema.plugin(toJSONPlugin);

module.exports = mongoose.model('Payment', paymentSchema);
