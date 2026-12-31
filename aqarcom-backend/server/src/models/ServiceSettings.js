/** Prices of the paid real-estate services and the property tax rate (one document, edited by the admin). */
const mongoose = require('mongoose');
const { DEFAULT_SERVICE_SETTINGS } = require('../config/constants');
const { toJSONPlugin } = require('./plugins');

const serviceSettingsSchema = new mongoose.Schema(
  {
    key: { type: String, default: 'default', unique: true },
    registryExtractFee: { type: Number, min: 0.5, default: DEFAULT_SERVICE_SETTINGS.registryExtractFee },
    marketValueFee: { type: Number, min: 0.5, default: DEFAULT_SERVICE_SETTINGS.marketValueFee },
    taxRatePercent: { type: Number, min: 0, max: 100, default: DEFAULT_SERVICE_SETTINGS.taxRatePercent },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true }
);
serviceSettingsSchema.plugin(toJSONPlugin, { hidden: ['key'] });

module.exports = mongoose.model('ServiceSettings', serviceSettingsSchema);
