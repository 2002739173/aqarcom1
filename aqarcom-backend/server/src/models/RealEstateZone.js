/** Real-estate zone with an estimated price per square metre, used for the market value estimate. */
const mongoose = require('mongoose');
const { toJSONPlugin } = require('./plugins');

const realEstateZoneSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, trim: true, unique: true, maxlength: 20 },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    city: { type: String, required: true, trim: true, maxlength: 60, index: true },
    pricePerSqm: { type: Number, required: true, min: 0 },
    isActive: { type: Boolean, default: true },
    notes: { type: String, maxlength: 500 },
  },
  { timestamps: true }
);
realEstateZoneSchema.plugin(toJSONPlugin);

module.exports = mongoose.model('RealEstateZone', realEstateZoneSchema);
