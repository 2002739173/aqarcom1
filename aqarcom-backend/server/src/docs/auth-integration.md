# Authentication API integration

All paths below are relative to `/api/v1/auth`. Send JSON request bodies. Protected routes require `Authorization: Bearer <accessToken>`.

| Method and path | Access token required | Request fields | Success data |
| --- | --- | --- | --- |
| POST /register | No | fullName, email, phone, password, role; optional whatsapp, companyName, city | user and tokens (201) |
| POST /login | No | email, password | user and tokens |
| POST /refresh | No | refreshToken | user and tokens |
| POST /logout | No | optional refreshToken | loggedOut |
| POST /forgot-password | No | email | message |
| POST /reset-password | No | email, code, newPassword | message |
| GET /me | Yes | None | current user |
| PATCH /me | Yes | at least one of fullName, phone, whatsapp, companyName, city | updated user |
| POST /change-password | Yes | currentPassword, newPassword | message |
| POST /device-token | Yes | token; optional platform (android) | registered |
| DELETE /device-token | Yes | token; optional platform (android) | removed |

Successful responses use `{ success: true, data: ... }` and HTTP 200 unless noted. Errors use `{ success: false, error: { code, message, details? } }`.

## Client integration notes

- Registration and new passwords require 8–128 characters, including an ASCII letter and a digit. Reset codes are six digits. Phone numbers contain 7–15 digits with an optional leading plus.
- Registration roles must match the server's registrable roles, available from `GET /api/v1/meta`.
- The forgot-password endpoint deliberately returns the same success message whether or not an email exists.
- On protected routes, `TOKEN_MISSING`, `TOKEN_INVALID` and `TOKEN_EXPIRED` are HTTP 401. Suspended and rejected accounts receive HTTP 403. A valid access token alone does not grant permissions on other role-restricted routes.
- Register, login, refresh, forgot-password and reset-password share a rate limiter of 100 requests per 15 minutes outside test mode.
- Do not log passwords, reset codes, access tokens or refresh tokens in client diagnostics.

## Source references

- `../routes/auth.routes.js`: methods, middleware and rate limits.
- `../controllers/auth.controller.js`: response payloads.
- `../validators/index.js`: authentication request schemas.
- `../middleware/auth.js`: access-token checks.
- `../utils/http.js`: response envelope.

This guide describes the existing implementation; it does not introduce new endpoints.
