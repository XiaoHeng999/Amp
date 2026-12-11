# Amp

Windows desktop starter: Python 3.12 backend managed by uv, and an Electron + React + TypeScript desktop managed by npm.

## Requirements

- uv
- Node.js 22 and npm

## Windows PowerShell

```powershell
Copy-Item backend\.env.example backend\.env
cd backend
uv sync
uv run python -m app
```

In another terminal:

```powershell
cd desktop
npm ci
npm run electron:dev
```

The backend health endpoint is `http://127.0.0.1:8000/health`. Set a real API key in `backend/.env` when model calls are implemented. The current starter does not include model calls or Windows system automation.
