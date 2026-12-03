# CourseUp LMS

CourseUp is the Next.js application for the LMS. It keeps the existing MySQL schema and Laravel bcrypt password hashes; the Next.js server connects to the current cPanel database through `mysql2`.

## Local setup

Use Node.js 20.16+ or 22.3+ (Node 24 is supported), then run these commands from `lms-learning-next`:

```powershell
npm ci
Copy-Item .env.example .env.local
```

Set the database values in `.env.local` to the existing cPanel MySQL host, port, database, username, and the newly rotated password. Set `DB_SSL=true` only if the database host requires TLS. Generate a separate session key with:

```powershell
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

Set that value as `APP_SESSION_SECRET`. Do not commit `.env.local` or expose any `DB_*` value to browser code.

Run `npm run dev` and open `http://localhost:3000`.

## Database and Vercel

- Keep the existing database and tables; this app does not run migrations or modify the Laravel database schema.
- Before deploying quiz grouping changes, apply [`db/migrations/20261110_quiz_material_categories.sql`](./db/migrations/20261110_quiz_material_categories.sql) manually to add quiz material-category and description columns.
- Before deploying synchronized quiz starts, apply [`db/migrations/20261111_quiz_synchronized_start.sql`](./db/migrations/20261111_quiz_synchronized_start.sql) manually after [`db/migrations/20261005_quiz_timers.sql`](./db/migrations/20261005_quiz_timers.sql) to add countdown settings and shared start times.
- Before deploying essay grading, apply [`db/migrations/20261112_essay_grading_nullability.sql`](./db/migrations/20261112_essay_grading_nullability.sql) manually so ungraded essay answers can be stored as pending.
- Before deploying the essay review workflow, apply [`db/migrations/20261112_essay_review_submission.sql`](./db/migrations/20261112_essay_review_submission.sql) manually so essay scores are released only after the teacher submits the final review.
- Before deploying UUID-based account detail pages, apply [`db/migrations/20261112_account_uuid.sql`](./db/migrations/20261112_account_uuid.sql) manually to assign each existing account a stable public UUID.
- Before deploying editor-based Markdown materials, apply [`db/migrations/20261111_material_markdown_content.sql`](./db/migrations/20261111_material_markdown_content.sql) manually to add the `materials.content` column.
- In cPanel, enable Remote MySQL and grant the database user access to the existing database. The host must permit connections from Vercel; confirm any firewall, outbound IP, and TLS requirements with the hosting provider.
- Add `DB_HOST`, `DB_PORT`, `DB_DATABASE`, `DB_USERNAME`, `DB_PASSWORD`, `DB_SSL`, and `APP_SESSION_SECRET` in the Vercel project's Environment Variables for each environment.
- Add `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` in each production environment. Login and registration fail closed when this distributed rate-limit service is missing or unavailable. Local development can run without these values, but authentication rate limiting will be disabled.
- Create a Vercel Blob store and set `BLOB_READ_WRITE_TOKEN` in Vercel. New material PDFs and profile photos are stored in Blob, not on the deployment filesystem.
- Code workspaces use private Vercel Blob storage at `code-workspaces/{userId}/workspace.json`; students must be signed in for cross-device sync. Anonymous workspaces remain in the current browser. The server allows up to 50 files, 1 MB per file, and 20 MB per account. Supported extensions are `.html`, `.htm`, `.css`, `.js`, `.mjs`, `.cjs`, `.jsx`, `.ts`, `.tsx`, `.php`, and `.json`.
- PHP files run locally in the browser with PHP 8.4 WebAssembly inside a dedicated Web Worker; no PHP server, `PHP_RUNNER_URL`, or `PHP_RUNNER_TOKEN` is required. Each run is stopped after 45 seconds, and rendered HTML is shown in a sandboxed iframe. The WASM filesystem is temporary and does not provide MySQL or a persistent server-side database.
- The React Native TSX preview compiles client-side and renders through React Native Web in an isolated iframe. It supports the built-in `react` and `react-native` imports; arbitrary npm packages and network access from student code are intentionally blocked.
- The AI Agent requires a signed-in user and reads up to 48 KB of project context. It offers FX Intelligence Pro, which automatically routes complex requests to internal backup models, and CourseUp AI, a separate learning-focused assistant. Code, Ask, and Plan modes control whether it may propose changes; output size is capped at Low, Medium, or Hard. File and folder proposals require confirmation by default; session-scoped Allow all applies them automatically. The settings panel also accepts a user's OpenAI-compatible model ID, HTTPS endpoint, and API key; the key stays in browser session storage and is sent only with that user's request. File and image attachments are not supported. Server-managed models use `GROQ_API_KEY`.
- The React Native terminal is intentionally simulated, not a shell. It accepts only `npm run dev`, then runs the in-browser TSX transform and React Native Web preview; arbitrary commands and package installation are not executed.
- Existing PDFs under `public/Materi` are static files bundled with the app. Their URLs are served through the authenticated course endpoint, but, like any file in a public directory, the underlying static URL can also be requested directly.
- Laravel bcrypt hashes are checked by `bcryptjs`, so current user accounts remain usable after the password is rotated at the database-credential level.

## API

Each resource has its own Route Handler under `app/api/v1/`, for example `faq/route.ts`, `profile/route.ts`, and `auth/login/route.ts`. IDs use resource-specific dynamic segments. Session cookies are HTTP-only and role checks happen on the server. Authentication inputs use Zod schemas and bounded request bodies; login and registration use Upstash's distributed sliding-window rate limiter.

Course materials support uploaded PDF/Markdown files and rich-text content written in the admin editor. Editor HTML is stored in `materials.content` and filtered through an allowlist when rendered by the authenticated course-content endpoint at `/api/v1/courses/[id]/markdown`.

## Checks

```powershell
npm run lint
npx tsc --noEmit
npm run build
```
