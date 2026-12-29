# sente

> Working name. *Sente* (先手) is the move in Go and shogi that takes the initiative; read as 千手 it also means "a thousand hands".

A command room for solo developers who run their products with a crew of AI workers.
Every morning it lines up the pull requests, issues and decisions across all your repositories in one order, so you can clear them from the top on your phone. Pull requests come first, one per line, grouped into ready to merge, needs fixes and waiting, each with its review, tests, conflicts and size, and a Merge button where you can write. Two tabs split the cards: Decide (decisions and PRs that can be merged) and Work (everything that needs hands on it). Go through them one by one, most pressing first (urgent, your turn, `P0`–`P3` labels, kind, days open), or see them as a list.

**Status: stage 1, under construction.** Not usable yet.

## How it works

- **One Cloudflare Worker** serves the page, the API, the GitHub webhook and an MCP endpoint for AI agents.
- **D1** keeps a copy of your cards (issue and PR titles, labels, scores). The page reads D1, not GitHub, so it stays fast and within API limits.
- **A GitHub App** with these permissions: Issues and Pull requests (read and write, for labels and comments), Contents (read and write, only to merge a PR when you press its Merge button), Checks and Commit statuses (read, to show test results), Metadata (read). No access to Actions or settings. sente merges only when a person presses Merge, never on its own or from the cron, and only if the PR's head is still the commit you saw and its tests and review, read again at that moment, still put it in the ready group. On a branch with protection rules or rulesets, sente does not merge at all (merge it on GitHub), because the merge runs as the App and the App may be allowed where you are not.
- **Changes show up as they happen.** GitHub tells sente about them by webhook: a new, edited, labelled or closed issue or PR is taken from the event itself, and when checks or a review finish, only that PR is read again. A sync every 10 minutes catches whatever a webhook missed. An open page asks once a minute whether anything changed and offers to show it; it never reorders by itself.
- **Labels are the source of truth.** Putting a card on hold adds `cc-hold`; waiting on someone adds `cc-wait`; moving a card to the other tab adds `cc-judge` or `cc-work`. Any human or AI sees the same state on GitHub.
- **Hide what you are not working on.** On the Repositories page, a repo can be hidden from your own page and shown again. Its urgent cards still come through, nobody else is affected, and GitHub is not touched. To stop sente from reading a repo at all, take it out of the App's repository access on GitHub.
- **No stored tokens.** The App's private key lives in Worker secrets; short-lived installation tokens are created per use and never saved. Login is a signed cookie.

## Let your AI read your cards (MCP)

`/mcp` on your sente is an MCP endpoint (Streamable HTTP) with two read-only tools: `list_cards` (your open PRs and issues in sente's order, filtered by tab, sorting, repo or type) and `get_card` (one card with its review, tests and size). It cannot merge, close, label or reach GitHub; it reads the same rows as the page, through the same repo-access check.

Connecting uses OAuth: sente is its own authorization server (dynamic client registration, PKCE S256, no client secrets). When you add the address to an AI, for example `claude mcp add --transport http sente https://<your sente>/mcp` in Claude Code or a custom connector in claude.ai, it opens sente, you sign in with GitHub and allow it. Account menu → Connect an AI lists the AIs you allowed and ends any of them at once.

Tokens are stored only as SHA-256 hashes. An access token lives one hour; a refresh token turns over at each use, and using an old one again ends the connection. A connection may make 60 calls a minute. Titles, labels and logins are handed over with a note that other people wrote them and they are data, not instructions.

## Develop

```sh
npm install
npm test          # unit tests (Node 22)
npm run typecheck
npm run dev       # wrangler dev
```

Secrets (`wrangler secret put`, never committed): `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_WEBHOOK_SECRET`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `SESSION_SECRET`.

Optional: `URGENT_LABELS`, the label names (commas or spaces between them) that mark a card as urgent; such cards come first, get an Urgent tag, and are listed in a box at the top of the page whichever tab is open. Cards assigned to you, and PRs you are asked to review, come next with a Your turn tag.

Optional: `ALLOWED_LOGINS`, a list of GitHub logins (commas or spaces between them) allowed to sign in. Leave it unset to let anyone in; set it to keep your instance to yourself or a few testers.

Optional: `GITHUB_APP_SLUG`, the name of your GitHub App as it appears in its address (`github.com/apps/<name>`). Someone who signs in before installing the App, or whose installation has no repo they can see, then gets a link to the page on GitHub that installs it and picks the repos. Leave it unset and the page explains the step without a link.

Screenshots: a pull request that touches the page gets before / after pictures in its description, taken by `.github/workflows/screenshots.yml` on the made-up cards of preview mode (`scripts/shots.sh`, no secrets, no real data). The pictures live on the `pr-images` branch, which is never merged into `main`.

### Languages

Every word on a page comes from `src/lib/lang/` (English and Japanese). To add a language, copy `en.ts` to a file named after the language tag, translate it and add it to `DICT` in `src/lib/i18n.ts`; the menu and the choice from the browser follow. The type check says which words are missing, and `test/i18n.test.ts` fails when a page shows words that are not in the dictionaries.

A refused request names its reason in the `x-sente-error` header (`src/lib/refuse.ts`), and the page shows the words for it from `errors`. What an AI reads over MCP stays in English.

### Previews

`wrangler preview` puts a branch on its own address, to try a change before it goes live. A preview shows made-up cards without signing in: it has its own database (`sente-preview`), holds no keys, never talks to GitHub, and its buttons save nothing. Preview addresses are open to anyone, so keep it that way: never add secrets or real data to previews. Sign-in, the sync with GitHub and the cron cannot be tried there.

With Workers Builds connected to the repo, set the build command to `npm test && npm run typecheck`, the deploy command to `npx wrangler deploy` and the preview command to `npx wrangler preview`, and every pull request gets its address in a comment. Migrations are not run by the build: for a pull request that adds one, run `npm run db:migrate:preview` first, and apply it to production before merging.

## Run your own (stage 1)

1. `wrangler d1 create sente`, put the id in `wrangler.jsonc`, then `wrangler d1 migrations apply sente --remote`.
2. Create a GitHub App from `app-manifest.json` (replace `example.invalid` with your Worker's address). Install it on your account and/or organizations and pick the repos to show.
3. GitHub gives a PKCS#1 key; convert it once: `openssl pkcs8 -topk8 -nocrypt -in app.pem -out app-pkcs8.pem`.
4. To use previews, run `wrangler d1 create sente-preview`, put the id in `wrangler.jsonc` (`previews`) and `wrangler.preview-migrations.jsonc`, then `npm run db:migrate:preview`.
5. Set the secrets listed above with `wrangler secret put`, then `wrangler deploy`.

Cards are copied from GitHub in slices: each run stays under 45 outgoing requests (Workers Free allows 50), so a large install fills in over a few runs. D1 queries are counted the same way (40 per run; the Free limit is 50). On a paid plan you can raise these with the `SUBREQUEST_BUDGET` and `D1_BUDGET` variables.

The App's webhook must be active, point at `/webhook` on your Worker, use the same secret as `GITHUB_WEBHOOK_SECRET`, and send these events: Issues, Pull request, Pull request review, Issue comment, Check suite, Status (an App made from an older `app-manifest.json` sends only the first two; add the rest under Permissions & events). Without them sente still works, up to 10 minutes behind.

Install the App on your account and on any organization you work in. At sign-in, sente asks GitHub (with your own token) which repos you can reach through each installation, and shows only those; Hold and Wait work only where you can triage or more; Merge only where you can write or more, and GitHub is asked again when you press it. That check is redone at every sign-in, and sente stops syncing for you if you have not signed in for 7 days.

## Roadmap

1. Sorting and ordering cards across repos (stage 1, this repo now)
2. Products, goals, problems and KPIs, written by your own AI through MCP
3. AI proposes improvement issues from the KPIs

## License

[AGPL-3.0](LICENSE). If you run a modified version for others over a network, you must offer them its source.
