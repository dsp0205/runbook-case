# Walmart → SHV Load Builder

Fetch open Walmart freight tenders, sanitize them for SHV TMS, and push via API.

**Identity (hardcoded per assignment):** `deep.jobapplication@gmail.com`

## Local

```bash
npm install
npm run dev
```

Open http://localhost:3000

| Command | Purpose |
|---------|---------|
| `npm run dev` | Dev server |
| `npm run build` | Production build |
| `npm run start` | Serve production build |
| `npm run verify` | Sanitize unit checks |

## Deploy

Vercel: set **Root Directory** to `web`. No env vars required.
