# Security

Simple Voice Diary holds people's private recordings, so a security problem is taken seriously.

## Reporting a vulnerability

Please **do not open a public issue**. Report it privately through GitHub: the repository's **Security** tab → **Report a vulnerability**. Say what you found, how to reproduce it, and what it lets an attacker do. You will get an answer within a few days; a fix is released as soon as it is ready, and you are credited in the release notes unless you prefer otherwise.

## What is in scope

- The server (`apps/server`, the Docker image): authentication, one user reaching another's data, uploads, the API.
- The apps (`apps/mobile`, `apps/desktop`): how they store the session and the diary on the device, and what they send.

## Supported versions

Only the latest release gets fixes. The server and the apps share one version; update both.

## What the server relies on

The operator provides HTTPS (a reverse proxy or `tailscale serve`) and keeps the host and `/data` safe. The person who runs the server can read the files on its disk: entries are private from other users, not from the operator. See [docs/self-hosting.md](docs/self-hosting.md#security).
