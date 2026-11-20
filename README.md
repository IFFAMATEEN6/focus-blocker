# Focus Blocker

A standalone Electron app that temporarily blocks distracting applications. It discovers installed apps, lets you select blocking durations, persists active sessions, closes matching processes, and displays an on-screen overlay.

Local blocking works offline. Groq/OpenAI-compatible AI features are optional.

> Prototype version: `0.1.0`. This is not a security boundary or tamper-proof blocker.

## Features

- Discover and search installed applications
- Add an executable manually
- Block multiple apps for 1–720 minutes each
- Gracefully close a blocked app, then force-close it if it remains open
- Show an always-on-top countdown overlay
- Persist blocks across app restarts
- Continue enforcing while the main window is minimized
- Protect system, Electron, and common operating-system processes
- Use AI to suggest apps or personalize overlay messages
- Fall back to local operation if AI is unavailable

## Requirements

- Windows 10/11 recommended
- Node.js 22.12 or newer
- npm
- PowerShell on Windows
- Internet access only for optional AI features

macOS and Linux have basic support using `ps` and `pkill`.

## Install and run

```powershell
npm ci
npm start
```

The app starts Electron using `src/main.js`.

To test offline:

1. Start the app.
2. Leave Smart mode off or disconnect the network.
3. Select an app and set at least 1 minute.
4. Start blocking and open the app.

## Usage

1. Enter an optional goal.
2. Search or select installed apps.
3. Set each app's duration.
4. Select **Start blocking**.

Use **Refresh** to rescan installed apps or **Add app manually** to select an executable.

Selecting **End session** removes all active blocks. Closing the main window while blocks are active minimizes it so enforcement continues.

## AI features

Smart mode is optional and never controls process termination.

Supported actions:

- review and start the selected block session;
- suggest apps based on a focus goal;
- replace the fixed overlay message with AI-generated text.

Configure environment variables before starting Electron:

```dotenv
GROQ_API_KEY=gsk_your_key
AGENT_BASE_URL=https://api.groq.com/openai/v1
AGENT_MODEL=openai/gpt-oss-120b
```

PowerShell example:

```powershell
$env:GROQ_API_KEY="gsk_your_key"
$env:AGENT_BASE_URL="https://api.groq.com/openai/v1"
$env:AGENT_MODEL="openai/gpt-oss-120b"
npm start
```

Defaults:

| Variable | Default |
|---|---|
| `GROQ_API_KEY` | Empty |
| `AGENT_BASE_URL` | `https://api.groq.com/openai/v1` |
| `AGENT_MODEL` | `llama-3.3-70b-versatile` |

The repository includes `.env.example`, but dotenv is not loaded by this implementation. Set variables in the terminal or add dotenv loading before startup.

If AI calls fail, the app starts or continues locally. API requests:

- use OpenAI-compatible `POST /chat/completions`;
- timeout after 10 seconds;
- use 500 maximum output tokens;
- use temperature `0.2`.

For production, put the provider key in a backend and set `AGENT_BASE_URL` to that backend. Never expose a real API key inside an Electron client.

## How it works

```text
Electron UI
    |
    | allowlisted IPC
    v
src/main.js
    |
    +--> src/core/session.js
    +--> src/core/installed.js
    +--> src/agent/agent.js (optional)
    |
    v
src/core/enforcer.js
    |
    v
src/core/processes.js
    |
    +--> tasklist/taskkill or ps/pkill
```

The enforcer runs every 1.5 seconds:

1. Load active blocks.
2. List running process names.
3. Match executable names associated with each app.
4. Close matching processes normally on the first detection.
5. Force-close them on later detections.
6. Remove the block when its end time expires.

## Project structure

```text
src/
├── main.js            Electron lifecycle and IPC
├── preload.js         Whitelisted renderer bridge
├── core/
│   ├── processes.js   Process discovery and termination
│   ├── session.js     Persistent session state
│   ├── enforcer.js    1.5-second blocking loop
│   └── installed.js   App discovery and cache
├── agent/
│   └── agent.js       Optional Groq/OpenAI integration
└── ui/
    ├── index.html
    ├── renderer.js
    ├── overlay.html
    └── overlay.js
```

## Persistent data

Electron stores data in `app.getPath('userData')`, commonly `%APPDATA%\focus-blocker` on Windows.

### `session.json`

Contains:

- active app blocks and executable names;
- block end timestamps;
- active goal;
- Smart mode state;
- detection attempt counts.

Expired blocks are removed automatically.

### `apps-cache-v2.json`

Contains discovered app names, executable names, icons, and scan timestamps. It is refreshed every 24 hours or when the user selects **Refresh**.

## Platform support

| Platform | App discovery | Process control |
|---|---|---|
| Windows | Start Menu, Store apps, running windows | `tasklist`, `taskkill` |
| macOS | `/Applications` and `$HOME/Applications` | `ps`, `pkill` |
| Linux | `/usr/share/applications/*.desktop` | `ps`, `pkill` |

Windows is the most complete implementation.

## Limitations

- Store apps and elevated processes may not close reliably.
- Unsaved data may be lost after force-close.
- Blocking is by process name, not window title or website.
- Blocks require the Electron app to keep running.
- There is no tray, start-at-login, watchdog, or Windows service.
- macOS/Linux discovery is basic.
- The app can be bypassed by closing it or renaming processes.
- There is no automated test suite or production installer.
- This is a prototype, not a tamper-proof security feature.

## Troubleshooting

### An app is not found

- Wait for the initial scan to finish.
- Select **Refresh**.
- Add the executable manually.

### An app is not closed

- Use `tasklist` on Windows or `ps -ax` on macOS/Linux to find the exact process name.
- Check whether the app runs with elevated permissions.
- Add or discover the exact executable name.

### AI mode falls back to local mode

- Check `GROQ_API_KEY`, `AGENT_BASE_URL`, and `AGENT_MODEL`.
- Restart the app after changing terminal environment variables.
- Confirm that the configured API is reachable.
- Remember that `.env` is not loaded automatically.

### Session data does not persist

Verify that Electron can write to `app.getPath('userData')`. Expired sessions are intentionally pruned.
