# JOURNEY AI ENGINE — SECURITY REVIEW

## 1. Threat Model & Mitigations
- **Zero Fabricated Inventory:** Prevents financial deceit and phantom bookings. The Booking Agent fails closed with `NOT_CONFIGURED` when genuine Amadeus GDS credentials are not supplied.
- **OWASP HTTP Security Headers:** Powered by `@fastify/helmet` (disabling unsafe inline framing and restricting MIME sniffing).
- **Abuse & Rate Limiting:** Enforced via `@fastify/rate-limit` (sliding window of 150 requests per minute per IP address, with localhost whitelisted).
- **Sensitive Credential Redaction:** Automatic URI password masking and header redacting in structured Pino logs (`authorization`, `api_key`, `jwt_secret`).
- **User Data Isolation:** Enforced cross-checks guaranteeing `authenticatedUserContext.userId` matches `request.userId`.
- **GDPR Article 17 Sovereignty:** Ingests traveler DNA with complete instant user data export and irrevocable purge capabilities.

