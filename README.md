# Kofisi Music Player

Desktop-first DJ and radio automation: local **audio/video** playback, **queue**, **weekly schedule calendar**, **genre time rules**, **saved playlists** (SQLite), **crossfade** between tracks, **remote browser admin**, and **playback history**.

**Repository:** [https://github.com/FRIEZEWANDABWA/musicplayer](https://github.com/FRIEZEWANDABWA/musicplayer)

---

## Requirements (new PC)

| Item | Notes |
|------|--------|
| **OS** | Windows 10/11 (primary target; macOS/Linux need their own `better-sqlite3` rebuild) |
| **Node.js** | **20 LTS** or **22 LTS** ([nodejs.org](https://nodejs.org)) |
| **Git** | [git-scm.com](https://git-scm.com) |
| **Build tools (Windows)** | If `better-sqlite3` fails to compile, install [Visual Studio Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/) with **Desktop development with C++** |

---

## Download and run on a new laptop (from zero)

### 1. Clone the repo

```powershell
git clone https://github.com/FRIEZEWANDABWA/musicplayer.git
cd musicplayer
```

Your folder will be `musicplayer` (GitHub uses the repository name).

### 2. One-time setup (install + native module + build)

This installs dependencies, **recompiles `better-sqlite3` for Electron’s Node version**, and builds the main app plus the remote admin UI:

```powershell
npm run setup
```

**If `npm run setup` fails on `better-sqlite3`**, run:

```powershell
npm install
npm run rebuild:native
npm run build
```

### 3. Start the desktop app (development)

```powershell
npm run dev
```

The Electron window should open. The dev script also ensures `out/admin` exists for the remote panel.

### 4. Production-style run (after a successful build)

```powershell
npm run build
npm start
```

### 5. Windows installer / portable build

```powershell
npm run dist
```

Outputs appear under `release\` (installer + portable, per `electron-builder` config).

---

## Remote admin (phone / another PC on your LAN)

With the **desktop app running**, open a browser to:

- `http://127.0.0.1:3840/` on the same machine, or  
- `http://<this-PC-LAN-IP>:3840/` from another device (firewall must allow the port).

The **API token** is generated in app settings (see in-app **Remote** tab / status). Use it as a **Bearer** token for the HTTP API, or as configured in the admin UI.

---

## Where your data lives

Electron stores the database, settings, schedules, queue snapshot, genre rules, playlists, and logs under **userData** (Windows example):

```text
%APPDATA%\broadcast-automation-platform\
```

The SQLite file is `broadcast.db` in that folder. **Media files** stay wherever you put them (watch folder, imports, genre folders); only paths are stored.

**New laptop:** cloning the repo does **not** copy your old `broadcast.db` or music. Copy that folder (or re-import media and reconfigure) if you want the same library and schedules.

---

## Final audit summary (what is implemented)

| Area | Status |
|------|--------|
| Local playback | HTML5 `<video>` dual-deck engine; **crossfade** (settings, 0–60s); preload / early advance when crossfade is 0 |
| Queue | Add/remove/reorder, play index, persist to SQLite |
| Schedules | Weekly calendar, drag/drop, `node-schedule` firing, duration enrichment via ffprobe |
| Genres | Time windows, folder scan, random pick, played tracking via history |
| Playlists | SQLite `playlists` / `playlist_tracks`; Mixes page — play now / enqueue |
| Media library | `media_items` table; missing/broken marking; error recovery skip |
| Remote | Express API + static admin build; token auth |
| Analysis | Bundled `@ffprobe-installer/ffprobe` + optional `FFPROBE_PATH` |
| Integrations | In-app webview tabs (lazy-loaded) |

**Caveats:** Streaming (Icecast), full auth hardening, and cloud sync are **not** in this repo—treat this as a **local broadcast workstation** MVP+.

---

## Genre time rules (quick reference)

Use the **Genres** tab for clock-based automation. Pick a folder per rule, keep the rule enabled, and use **Play** / schedules to resume if you paused automation.

---

## Scripts reference

| Script | Purpose |
|--------|---------|
| `npm run setup` | `npm install` + `rebuild:native` + `build` |
| `npm run dev` | Dev Electron + Vite |
| `npm run build` | Production bundles (main, preload, renderer, admin) |
| `npm start` | Run packaged `out/` with Electron |
| `npm run dist` | `electron-builder` Windows targets |
| `npm run rebuild:native` | Rebuild `better-sqlite3` for current Electron |

---

## Troubleshooting

| Problem | What to try |
|---------|-------------|
| **Black / blank UI in dev** | Ensure `npm run dev` (runs `ensure-admin`); check terminal for Vite/Electron errors |
| **`better-sqlite3` errors** | `npm run rebuild:native` after every Node or Electron major upgrade |
| **“Probe” / duration errors** | Bundled ffprobe should work; set `FFPROBE_PATH` to your `ffprobe.exe` if needed |
| **Media won’t play** | Confirm `webSecurity: false` for `file://` from dev server (already set in main process) |
| **Remote page 404** | Run `npm run build` once so `out/admin` exists, or use dev script above |

---

## License

[MIT](LICENSE)
