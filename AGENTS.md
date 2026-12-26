# AGENTS.md

Read [README.md](README.md) first for what this is and how to run it.

## Before calling a change done

- `go test ./...`, `go vet ./...`, `npm run build`
- Check UI changes at phone width.

## Gotchas

- Develop against the mock server (`make mock`); you won't have the real API key.
- Run the mock from its own directory, as `make mock` does: it loads files by relative path.
- Edit the frontend in `app/`; `public/app.js` is built output.
- Don't log request URLs or errors that contain the API key (see `stripURL` in `main.go`).
- Merging to `main` deploys the live site.

## Principles

- Riders use this on phones and bad connections: keep it fast and accessible.
- Never fake realtime data or hide that it's stale.
