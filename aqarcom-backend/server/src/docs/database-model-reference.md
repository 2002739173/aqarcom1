# MongoDB data model reference

This reference describes the existing Mongoose schemas in `../models/`. It documents the implemented backend, not proposed future features.

## Entities and relationships

| Model | Purpose and references |
| --- | --- |
| User | Account, role, approval and verification status; embeds device tokens and latest administrative review. |
| Property | References its owner (User); embeds location, media and moderation metadata. |
| Favorite | Links User and Property. |
| Tender | References owner (User), optionally Property and awarded Bid; embeds evaluation metadata and weight snapshot. |
| Bid | Links Tender and contractor (User); stores price, duration, withdrawal status and revision history. |
| TenderDocument | References Tender and uploading User; stores version and file metadata. |
| TenderView | Links Tender and User; records view times and downloaded versions. |
| EvaluationResult | References Tender, Bid and contractor (User); stores rank, score, weights and engine. |
| VerificationRequest | References contractor and reviewing User; embeds submitted document metadata. |
| Notification | References recipient User; stores message, payload, read time and push status. |
| ModerationLog | References admin User; targetType and targetId identify the moderated property, tender or user. |
| UploadSession | References User; tracks chunks, status and expiration of a tender-document upload. |
| LoginAttempt | Optionally references User; records login outcome and request metadata. |
| PasswordReset | References User; stores hashed code, expiry, usage and attempts. |
| RefreshToken | References User; stores hashed token, expiry and revocation. |

A user may own multiple properties and tenders. Favorites and tender views represent many-to-many associations through separate documents. A tender may have multiple bids, document versions and evaluation rows. ObjectId references are not relational foreign-key constraints; application logic must enforce existence and authorization.

## Constraints and indexes

- User email is unique, lowercased and trimmed. Refresh token hashes are unique.
- Favorite `(user, property)`, TenderView `(tender, user)`, TenderDocument `(tender, version)` and EvaluationResult `(tender, rank)` have unique compound indexes.
- Bid has non-unique indexes on tender, contractor and withdrawal status; do not describe these as a database-enforced one-active-bid constraint.
- Property uses a `2dsphere` location index and compound search indexes. Its GeoJSON coordinates are `[longitude, latitude]`, validated against geographic bounds. Price is nonnegative and area is at least one square meter.
- Tender indexes support lifecycle/deadline queries and visibility filtering. Each weight is bounded from 0 to 100 in the schema; the sum and integer requirements are business rules, not cross-field schema constraints here.
- Bid price is at least 0.01 and duration is a positive integer. Evaluation rank is bounded from 1 to 5. Tender document version is at least 1 and sizeMb is at most 20.
- Expiration fields in the authentication and upload schemas are not declared TTL indexes; their presence alone does not guarantee automatic deletion.

## Persistence and API representation

Property deletion is represented by status and deletion metadata. Tender visibility is independent of lifecycle status. Withdrawn bids remain stored. Document versions have separate records. The shared serialization plugin converts `_id` to `id`, removes `__v` and configured hidden fields. User password hashes, lock metadata and device tokens are hidden; password-reset and refresh-token hashes are excluded by their plugins. TenderDocument hides its storage key, and VerificationRequest removes nested document storage keys in its JSON transform. These transforms do not replace authorization or protect arbitrary raw database queries.

## Review checklist

When comparing the ER diagram to the implementation, distinguish embedded subdocuments from standalone models, optional references from required references, and unique indexes from ordinary indexes. Verify index creation and service-level constraints in an isolated database before claiming runtime enforcement. This guide is based on source inspection; no database migration or new tests were performed.
