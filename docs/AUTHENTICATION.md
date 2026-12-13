# Owner authentication

## Purpose and trust boundary

Owner authentication protects the single owner of one Worker installation. It is separate from OAuth client authorization: a logged-in owner can manage the installation, while an MCP client receives only its own approved grant.

There is no public registration, multi-user account system or external identity-provider dependency.

## Initial setup

- Setup is available only while the installation has no owner record.
- Require a high-entropy, one-time bootstrap secret configured as a Worker secret.
- Compare the submitted secret without leaking timing-sensitive detail where practical; never log it.
- Require the owner to create a strong password during setup.
- Store only a PBKDF2-HMAC-SHA256 verifier with a random 32-byte salt and a 256-bit derived key. Cloudflare Workers Web Crypto rejects iteration counts above 100,000, so production uses 100,000 iterations (the platform maximum). Keep the encoded algorithm/iteration count in each stored verifier; reject unsupported higher counts rather than causing a Worker exception. Revisit the KDF parameters if the runtime limit changes.
- Atomically create the owner and mark setup complete. A second setup attempt must fail.
- Remove or rotate the bootstrap secret after setup. If automatic secret deletion is not available, document the required operator action and ensure the setup endpoint remains closed by persisted state.

Do not use a default password, a hard-coded bootstrap credential, a public first-visit setup form without a secret, or an unauthenticated reset endpoint.

## Login and sessions

- Use opaque, cryptographically random session tokens.
- Store only a cryptographic hash of each session token in D1.
- Deliver the token only in a cookie with `HttpOnly`, `Secure`, `SameSite=Lax` or stricter, `Path=/`, and no broad Domain attribute.
- Rotate the session identifier after login and privilege changes.
- Enforce idle and absolute expiration; make the durations configurable only if a real requirement exists.
- Revoke the current session on logout and support revoking all sessions during credential recovery.
- Validate the session server-side on every owner-only request.
- Apply CSRF tokens and Origin validation to state-changing browser requests. SameSite cookies are defense in depth, not the only CSRF control.
- Do not put session identifiers in URLs, localStorage, JavaScript-readable cookies or logs.

## Password and abuse controls

- Enforce a sensible minimum password length and permit password managers and passphrases.
- Do not impose arbitrary composition rules or silently truncate passwords.
- Rate-limit login and setup attempts using a design that remains effective across Worker isolates.
- Avoid account enumeration in login responses.
- Add bounded delay or progressive throttling; do not permanently lock out the only owner through an unauthenticated denial-of-service vector.
- Never send passwords or recovery secrets to telemetry.

## Recovery

Recovery must require an operator-controlled proof outside the unauthenticated public HTTP surface, such as a documented Cloudflare secret rotation and explicit maintenance procedure. Recovery must revoke all sessions and OAuth grants/tokens and create an audit event. Do not implement email reset unless an email delivery and verification system is deliberately selected and secured.

## Required tests

Test setup success, setup replay rejection, missing/invalid bootstrap secret, password verification, login failures, session rotation, cookie flags, CSRF rejection, Origin rejection, idle/absolute expiry, logout, revocation, recovery and rate limiting.

## Out of scope

Public registration, multiple owners, organization roles, social login and passkey-only authentication are not part of the initial single-owner release. A later passkey option requires a separate product and recovery design.
