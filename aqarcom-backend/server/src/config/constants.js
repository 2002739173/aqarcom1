/** Enumerations shared across the codebase (SRS 6-2). */

const ROLES = Object.freeze({
  USER: 'user', // مستخدم فردي / باحث عن عقار
  PROPERTY_OWNER: 'property_owner', // مالك عقار
  PROJECT_OWNER: 'project_owner', // صاحب مشروع
  CONTRACTOR: 'contractor', // متعهد / شركة هندسية
  ADMIN: 'admin', // مدير النظام (لا يُنشأ عبر التسجيل)
});

/** Roles a visitor may pick when registering (FR-01). */
const REGISTRABLE_ROLES = [ROLES.USER, ROLES.PROPERTY_OWNER, ROLES.PROJECT_OWNER, ROLES.CONTRACTOR];

/** Roles that may publish both property listings and tenders (admin aside). */
const PUBLISHER_ROLES = [ROLES.PROPERTY_OWNER, ROLES.PROJECT_OWNER];

/** Roles allowed into the B2B tenders section (NFR-04 — hidden from individual users). */
const B2B_ROLES = [ROLES.PROJECT_OWNER, ROLES.CONTRACTOR, ROLES.ADMIN];

const VERIFICATION_STATUS = Object.freeze({
  NONE: 'none',
  PENDING: 'pending',
  VERIFIED: 'verified',
  REJECTED: 'rejected',
});

/**
 * Account lifecycle. New accounts with a privileged role start as PENDING and get no privileges
 * until an administrator approves them from the admin dashboard — the only place this can happen.
 */
const ACCOUNT_STATUS = Object.freeze({
  PENDING: 'pending', // بانتظار موافقة الإدارة
  ACTIVE: 'active', // مفعّل
  REJECTED: 'rejected', // مرفوض
  SUSPENDED: 'suspended', // موقوف
});

const PROPERTY_TYPES = ['apartment', 'house', 'villa', 'land', 'shop', 'office', 'building', 'farm', 'warehouse'];
const LISTING_PURPOSES = ['sale', 'rent', 'investment'];

/** Content status — shared by properties and tenders moderation (BR-06, BR-20). */
const CONTENT_STATUS = Object.freeze({ ACTIVE: 'active', HIDDEN: 'hidden', DELETED: 'deleted' });

const TENDER_TYPES = ['construction', 'finishing', 'partnership']; // عمار / إكساء / مشاركة

/** Tender lifecycle — the seven states of the state diagram (Figure 4). */
const TENDER_STATUS = Object.freeze({
  DRAFT: 'draft', // مسودة
  OPEN: 'open', // مفتوحة
  EVALUATING: 'evaluating', // قيد الفرز
  SHORTLIST_READY: 'shortlist_ready', // قائمة الترشيح جاهزة
  AWARDED: 'awarded', // مُرسّاة
  CLOSED_NO_BIDS: 'closed_no_bids', // منتهية دون عروض
  CANCELLED: 'cancelled', // ملغاة
});

const EVALUATION_ENGINE = Object.freeze({ WSM: 'wsm', FALLBACK: 'fallback' });

const NOTIFICATION_TYPES = Object.freeze({
  NEW_BID: 'new_bid', // FR-26
  BID_WON: 'bid_won', // FR-21
  BID_LOST: 'bid_lost', // FR-21
  TENDER_CLOSED_NO_BIDS: 'tender_closed_no_bids', // TC-06
  SHORTLIST_READY: 'shortlist_ready', // FR-18
  TENDER_DOCUMENT_UPDATED: 'tender_document_updated', // FR-15
  TENDER_EXTENDED: 'tender_extended', // FR-14
  TENDER_CANCELLED: 'tender_cancelled',
  VERIFICATION_APPROVED: 'verification_approved', // FR-24
  VERIFICATION_REJECTED: 'verification_rejected', // FR-24
  CONTENT_HIDDEN: 'content_hidden', // FR-27
  CONTENT_DELETED: 'content_deleted', // FR-27
  CONTENT_RESTORED: 'content_restored',
  ACCOUNT_LOCKED: 'account_locked', // FR-04
  ACCOUNT_APPROVED: 'account_approved',
  ACCOUNT_REJECTED: 'account_rejected',
  ACCOUNT_SUSPENDED: 'account_suspended',
  ACCOUNT_REACTIVATED: 'account_reactivated',
  ROLE_CHANGED: 'role_changed',
  PAYMENT_SUCCEEDED: 'payment_succeeded', // FR-29
  PAYMENT_FAILED: 'payment_failed', // FR-29
  SERVICE_REQUEST_RECEIVED: 'service_request_received',
  SERVICE_COMPLETED: 'service_completed',
  SERVICE_REJECTED: 'service_rejected',
  SERVICE_UPDATED: 'service_updated',
});

/** FR-29 — payment lifecycle mirrored from the Stripe PaymentIntent. */
const PAYMENT_STATUS = Object.freeze({
  PENDING: 'pending',
  PAID: 'paid',
  FAILED: 'failed',
  CANCELED: 'canceled',
});

/** FR-29 — featured-listing plans. Prices are decided here on the server, never by the app. */
const FEATURE_PLANS = Object.freeze([
  { id: 'week', days: 7, amount: 5, label: 'تمييز لمدة أسبوع' },
  { id: 'half_month', days: 15, amount: 9, label: 'تمييز لمدة 15 يوماً' },
  { id: 'month', days: 30, amount: 15, label: 'تمييز لمدة شهر' },
]);

/** Paid real-estate services: registry extract, market value estimate and property tax. */
const SERVICE_TYPES = Object.freeze({
  REGISTRY_EXTRACT: 'registry_extract',
  MARKET_VALUE: 'market_value',
  PROPERTY_TAX: 'property_tax',
});

const SERVICE_STATUS = Object.freeze({
  PENDING_PAYMENT: 'pending_payment',
  PROCESSING: 'processing',
  COMPLETED: 'completed',
  REJECTED: 'rejected',
  CANCELED: 'canceled',
});

/** Who may order each service. */
const SERVICE_ROLES = Object.freeze({
  registry_extract: [ROLES.USER, ROLES.PROPERTY_OWNER, ROLES.PROJECT_OWNER, ROLES.CONTRACTOR, ROLES.ADMIN],
  market_value: [ROLES.USER, ROLES.PROPERTY_OWNER, ROLES.PROJECT_OWNER, ROLES.CONTRACTOR, ROLES.ADMIN],
  property_tax: [ROLES.USER, ROLES.PROPERTY_OWNER],
});

/** Starting values; the admin changes them from the dashboard. */
const DEFAULT_SERVICE_SETTINGS = Object.freeze({ registryExtractFee: 5, marketValueFee: 10, taxRatePercent: 1 });

/** Estimated price per square metre (USD) by real-estate zone; the admin edits them. */
const DEFAULT_ZONES = Object.freeze([
  { code: '101', name: 'المالكي', city: 'دمشق', pricePerSqm: 2500 },
  { code: '102', name: 'أبو رمانة', city: 'دمشق', pricePerSqm: 2200 },
  { code: '103', name: 'المزة', city: 'دمشق', pricePerSqm: 1400 },
  { code: '104', name: 'كفرسوسة', city: 'دمشق', pricePerSqm: 1200 },
  { code: '105', name: 'باب توما', city: 'دمشق', pricePerSqm: 900 },
  { code: '201', name: 'الشهباء', city: 'حلب', pricePerSqm: 700 },
  { code: '202', name: 'الموكامبو', city: 'حلب', pricePerSqm: 650 },
  { code: '203', name: 'العزيزية', city: 'حلب', pricePerSqm: 600 },
  { code: '301', name: 'الإنشاءات', city: 'حمص', pricePerSqm: 500 },
  { code: '302', name: 'الوعر', city: 'حمص', pricePerSqm: 400 },
  { code: '401', name: 'الزراعة', city: 'اللاذقية', pricePerSqm: 800 },
  { code: '402', name: 'مشروع الصليبة', city: 'اللاذقية', pricePerSqm: 450 },
  { code: '501', name: 'مركز المدينة', city: 'طرطوس', pricePerSqm: 600 },
]);

const ALLOWED_DOC_MIME = {
  'application/pdf': 'pdf',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
};
const ALLOWED_IMAGE_MIME = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

module.exports = {
  ROLES,
  REGISTRABLE_ROLES,
  PUBLISHER_ROLES,
  B2B_ROLES,
  VERIFICATION_STATUS,
  ACCOUNT_STATUS,
  PROPERTY_TYPES,
  LISTING_PURPOSES,
  CONTENT_STATUS,
  TENDER_TYPES,
  TENDER_STATUS,
  EVALUATION_ENGINE,
  NOTIFICATION_TYPES,
  PAYMENT_STATUS,
  FEATURE_PLANS,
  SERVICE_TYPES,
  SERVICE_STATUS,
  SERVICE_ROLES,
  DEFAULT_SERVICE_SETTINGS,
  DEFAULT_ZONES,
  ALLOWED_DOC_MIME,
  ALLOWED_IMAGE_MIME,
};
