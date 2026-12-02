# NSCC Web UI

## Run

```powershell
npm install
npm run ui:build
npm run ui:serve
```

Open `http://127.0.0.1:37555`, login, select character, then run one action.

`nscc.bat` option `21` builds missing assets, starts server, and opens browser.

## Design

- React/Vite SPA under `ui/app`; built assets go to `ui/dist`.
- Node built-in HTTP server stays loopback-only and launches existing Node runners.
- Login credentials stay in server memory only. Runner gets credentials through child-process environment.
- Server-Sent Events carry stdout, stderr, lifecycle, and stop output to terminal panel.
- One runner allowed at a time. Stop kills Windows process tree.

## Scope

Action registry in `ui/server.js` maps existing daily, hunting, seasonal, mission, character, tools, and multi-account CLI commands. Existing account config files remain manual: `accounts.txt`, `coop_accounts.txt`, and `pvpduel.txt`.

## EXE Phase 2

Package after UI flow stabilizes. Node SEA can bundle local server, frontend build, and scripts while retaining Node-compatible child runner behavior.
