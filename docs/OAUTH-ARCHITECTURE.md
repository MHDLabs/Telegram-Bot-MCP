# OAuth architecture

## Role

The Worker hosts both the OAuth authorization server and the protected MCP resource server. OAuth client authorization is independent from owner-panel authentication. Each client receives its own grant and can be revoked without affecting other clients.

Follow the current MCP authorization specification and applicable OAuth security best practices. Do not implement a home-grown token protocol.

## Supported flow

- Authorization Code grant with PKCE using **S256**.
- Public clients are supported; do not rely on a client secret as proof for a public native or desktop client.
- Exact redirect URI matching. No wildcard hosts, open redirects, URI prefix matching or unvalidated custom schemes.
- State is required and bound to the initiating authorization transaction.
- Authorization responses include the issuer identifier (`iss`) on success and redirectable errors; metadata advertises RFC 9207 issuer identification.
- Authorization code is short-lived, single-use and bound to client, redirect URI, PKCE challenge, resource and approved scopes.
- Access tokens are short-lived bearer tokens.
- Refresh tokens rotate on every use. Reuse of an already rotated refresh token revokes the token family and raises an audit event.
- Token revocation is supported.
- TLS is required outside local development.

## Client registration

Support Client ID Metadata Documents as the preferred registration mechanism when the authorization-server metadata advertises it, with Dynamic Client Registration retained as a fallback. CIMD fetches require a public HTTPS document URL with a non-root document path, no query/fragment/userinfo/dot segments, reject redirects, enforce a streaming 64 KiB limit and require a matching client_id, client_name and strict redirect URIs. For client authentication, negotiate the intersection of token_endpoint_auth_methods_supported and the methods actually implemented by this server. The singular token_endpoint_auth_method is a legacy preference and must be present in the advertised list when both fields exist; it must not cause rejection when another advertised method is mutually supported. This Worker currently selects public-client authentication (none) for CIMD and does not claim private_key_jwt support. Public clients authenticated with none must not send a client secret or client assertion. ChatGPT's documented first-party CIMD URL shapes are pinned locally to their documented exact redirect URI mappings because Cloudflare Workers may receive an outbound 403 challenge when fetching chatgpt.com metadata; this exception is limited to the exact stable URL and callback-ID URL pattern and must never be generalized to arbitrary hosts. Other first-use CIMD fetches require an authenticated owner session and are rate-limited per source IP. DCR remains available as a compatibility fallback.

The owner panel lists registered clients, redirect URIs, creation time, last use, grants and revocation controls. A client cannot grant itself additional scopes or modify its redirect URIs without owner approval.

## Resource and metadata

- Publish authorization-server metadata at `/.well-known/oauth-authorization-server`.
- Publish protected-resource metadata at `/.well-known/oauth-protected-resource`.
- Advertise the actual issuer, authorization endpoint, token endpoint, revocation endpoint, supported response type, grant type, PKCE method and scopes.
- Bind every access token to the exact MCP resource audience for this installation.
- Validate issuer, audience, expiry, token status, client identity and scopes on every MCP request.
- Return protocol-compliant authorization errors and the appropriate resource metadata challenge when authentication is missing or invalid.

The exact issuer and resource identifiers must be derived from the canonical HTTPS origin, with strict host/origin validation. Do not trust arbitrary forwarded host headers.

## Scope model

Start with the smallest practical scope set:

| Scope | Intended permission |
| --- | --- |
| `telegram:read` | Read bot identity, health, observed chats and permitted event summaries |
| `telegram:send` | Send messages and supported media to explicit destinations |
| `telegram:manage` | Edit/delete/pin messages and perform other non-broadcast management operations |
| `telegram:admin` | Change bot/webhook settings and perform high-impact administrative actions |

A tool must declare the scope it requires. A token must contain the required scope and the corresponding grant must still be active. `telegram:admin` must not implicitly bypass validation or confirmation requirements. Do not issue broad default scopes.

## Token handling

- Generate opaque tokens with a cryptographically secure random source.
- Store only token hashes and metadata in D1.
- Never log tokens, authorization headers, authorization codes, PKCE verifiers or consent payloads.
- Use constant-time comparison where comparing secret-derived values.
- Revoke grants and related refresh tokens on owner credential recovery.
- Do not store access tokens in browser localStorage or expose them to the owner panel.
- Do not place tokens in query strings.

## Consent

Show the client identity, redirect target, requested scopes and human-readable consequences. Default to deny. Require an explicit owner action to approve. Persist the grant before issuing tokens. A client must not be able to silently expand an existing grant.

## Required tests

Cover metadata correctness, PKCE S256, state mismatch, invalid or reused authorization code, redirect URI mismatch, client mismatch, wrong audience, wrong issuer, expired and revoked access tokens, insufficient scopes, refresh rotation, refresh-token replay, revocation and consent denial.

## Compatibility gate

Before implementation, compare this design with the current MCP authorization specification and the client interoperability targets. Record any deliberate deviation and its compatibility impact. Do not claim conformance solely because the endpoints exist.


Browser CSRF validation always requires a session-bound token. When present, Origin must exactly match the Worker origin. Sec-Fetch-Site rejects "cross-site" and unknown values; "same-origin", "same-site" and "none" are accepted only with the valid session-bound token. Origin may be absent for embedded or privacy-focused user agents. SameSite=Lax remains defense in depth, not a substitute for token validation.
