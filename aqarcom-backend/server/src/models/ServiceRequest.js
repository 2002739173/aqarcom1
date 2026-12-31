/** A paid real-estate service ordered by a user: registry extract, market value estimate or property tax. */
const mongoose = require('mongoose');
const { SERVICE_TYPES, SERVICE_STATUS } = require('../config/constants');
const { toJSONPlugin } = require('./plugins');

const fileSchema = new mongoose.Schema(
  {
    originalName: String,
    mimeType: String,
    sizeBytes: Number,
    storageKey: { type: String, required: true },
    sha256: String,
    uploadedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);
fileSchema.plugin(toJSONPlugin, { hidden: ['storageKey', 'sha256'] });

const serviceRequestSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    type: { type: String, enum: Object.values(SERVICE_TYPES), required: true, index: true },
    status: { type: String, enum: Object.values(SERVICE_STATUS), default: SERVICE_STATUS.PENDING_PAYMENT, index: true },
    fee: { type: Number, required: true, min: 0 },
    currency: { type: String, required: true, lowercase: true },
    payment: { type: mongoose.Schema.Types.ObjectId, ref: 'Payment' },
    paidAt: Date,
    details: {
      city: { type: String, maxlength: 60 },
      zoneCode: { type: String, maxlength: 20 },
      zoneName: { type: String, maxlength: 120 },
      propertyNumber: { type: String, maxlength: 40 },
      area: { type: Number, min: 0 },
      ownerName: { type: String, maxlength: 120 },
      notes: { type: String, maxlength: 1000 },
    },
    zone: { type: mongoose.Schema.Types.ObjectId, ref: 'RealEstateZone' },
    result: {
      marketValue: Number,
      pricePerSqm: Number,
      estimated: Boolean,
      note: { type: String, maxlength: 1000 },
      adjustedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
      adjustedAt: Date,
    },
    document: fileSchema,
    tax: {
      marketValueRequest: { type: mongoose.Schema.Types.ObjectId, ref: 'ServiceRequest' },
      marketValue: Number,
      ratePercent: Number,
    },
    handledBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    completedAt: Date,
    rejectionReason: { type: String, maxlength: 1000 },
  },
  { timestamps: true }
);
serviceRequestSchema.index({ type: 1, status: 1, createdAt: -1 });
serviceRequestSchema.plugin(toJSONPlugin);

module.exports = mongoose.model('ServiceRequest', serviceRequestSchema);
