Meeting Minutes 0.2.0 adds single sign-on and makes the app part of [JSP Business Suite](https://github.com/JSP-IT/jsp-business-suite): one sign-in for the suite's apps and the app's numbers on the suite dashboard.

## Highlights

- **Single sign-on** with any OpenID Connect provider, such as Keycloak or Microsoft Entra ID: authorization code flow with PKCE, a sign-in button and sign-out at the provider. Set `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` and `PUBLIC_URL`.
- **People and roles from the provider**: users are linked by the provider's subject or a verified email address, or created at their first sign-in, and get their role (viewer, editor or administrator) from the provider's client roles at every sign-in.
- **Single sign-on only** with `AUTH_LOCAL_LOGIN=false`: no passwords and no first-run setup in the app, and no first administrator to configure.
- **Suite summary endpoint** `GET /api/suite/summary`: planned meetings in the next 7 days, your own open and overdue action items and all overdue action items.
- **Container images** for `linux/amd64` and `linux/arm64`: `ghcr.io/jsp-it/meeting-minutes:0.2.0`.

## Upgrading

The database is migrated automatically on start. Without the new settings the app works exactly as before.

See the [changelog](https://github.com/JSP-IT/meeting-minutes/blob/main/CHANGELOG.md) for details.

## Assets

- `meeting-minutes-v0.2.0.tar.gz` and `meeting-minutes-v0.2.0.zip`: built server and web client. Run `npm ci --omit=dev --workspace=server` and start `node dist/index.js` in the `server` directory (Node.js 24 or later).
- `SHA256SUMS`: checksums of the archives.
- Container image: `docker pull ghcr.io/jsp-it/meeting-minutes:0.2.0`.
