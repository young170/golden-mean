# The Golden Mean

A small, static daily poll: everyone sees the same numeric question, can submit or revise one answer from their browser, and sees the crowd's mean, median, and response count.

The frontend is plain HTML, CSS, and JavaScript—there is no build step. GitHub Pages hosts the page; Supabase stores and aggregates votes. GitHub Pages alone cannot persist shared responses.

## Before publishing

You need a Supabase project and a GitHub repository. The public page uses only a Supabase **publishable** key; never put a secret or service-role key in `config.js`.

### 1. Create the database objects

Open `supabase/migrations/202612010001_golden_mean.sql` in this repository and copy its full contents. In Supabase, open **SQL Editor → New query**, paste the SQL, and run it.

The migration creates the question bank, private vote table, two public RPCs, and an ungranted internal hash helper. It enables row-level security, removes direct table access, and grants the anonymous role access only to the RPCs needed by the page.

You can smoke-test the read function in the SQL Editor after the migration:

```sql
select public.gm_get_daily_state(repeat('a', 64));
```

It should return today's question and empty or populated aggregate results. This test does not add a vote.

### 2. Configure the static page

In `config.js`, replace the two placeholders:

```js
window.GOLDEN_MEAN_CONFIG = {
  supabaseUrl: "https://YOUR_PROJECT_REF.supabase.co",
  supabasePublishableKey: "sb_publishable_...",
};
```

Find the project URL in your Supabase project's API settings and copy a **publishable key** from **Project Settings → API Keys**. The app deliberately rejects secret keys and expects a key beginning with `sb_publishable_`.

### 3. Push this folder as its own GitHub repository

This directory is a standalone project; it should not be mixed into the existing Family Hub site. From this directory, initialize Git if it has not already been initialized, then connect your own empty GitHub repository:

```sh
git init -b main
git add .
git commit -m "Build the Golden Mean daily poll"
git remote add origin YOUR_GITHUB_REPOSITORY
git push -u origin main
```

Replace `YOUR_GITHUB_REPOSITORY` with the HTTPS or SSH address of the repository you created. If `git init` reports that this is already a repository, skip that command.

### 4. Turn on GitHub Pages

In the new GitHub repository, open **Settings → Pages**. Under **Build and deployment**, choose **Deploy from a branch**, select `main` and `/(root)`, then save. No build command or output folder is needed. GitHub Pages will publish the static files after its deployment finishes.

The included relative file paths work both at a `username.github.io` root and under a project path such as `username.github.io/repository-name/`.

## Preview locally

After configuring `config.js`, run a simple static server from this directory:

```sh
python3 -m http.server 8000
```

Then open `http://localhost:8000`. Opening `index.html` directly as a `file://` URL is not supported because the browser needs to call Supabase over HTTP.

## How the daily poll works

- The database selects one shared question by KST calendar date. It switches at midnight in `Asia/Seoul`, not 24 hours after each visitor arrives.
- A fixed rotation in the SQL migration chooses from the question bank. Edit `public.gm_questions` to change prompts and numeric ranges. Adding, removing, or reordering active questions changes the rotation. Once live, give a changed prompt a new question ID so older responses keep their original meaning.
- The database checks the active question, date, allowed range, and numeric step when a vote is submitted. A submission made against an expired question is rejected.
- A browser may revise its answer until the day ends. The response count is always visible, but mean and median stay hidden until at least three answers have arrived. After that, the page shows the mean and conventional median (averaging the two middle values when the count is even).
- Past vote rows remain in Supabase until the project owner deletes them, but the public page exposes no historical archive—only today's aggregate. This preserves the recorded responses for possible future aggregate analysis.

## Privacy and limitations

- The app does not ask for an account, name, or email. It creates a random browser token and stores it in that browser's local storage. The browser sends the token to Supabase over HTTPS; the database stores only a SHA-256 hash scoped to that question and KST date, not the raw token. The app stores the KST voting date, answer, and scoped hash—not an exact submission time.
- Other visitors receive only aggregate results and their own answer. Supabase project owners can access retained vote rows and hashes, and Supabase/GitHub may process connection metadata as part of operating their services.
- “One answer” means one per browser token per question and day—not one per person. Clearing browser storage, changing devices, or automating requests can create extra votes. This prototype is not abuse-proof or suitable for scientific, medical, or safety-critical decisions.
- Results are self-selected crowd opinions, not expert guidance. The coffee and outdoor-walking questions are intentionally framed as personal preferences; do not use their averages as health or heat-safety recommendations.
- The question bank is bundled as subjective prompts. Review wording and numeric ranges before launching the public page.

## Files

```text
index.html                         Static page
styles.css                         Responsive styling
script.js                          Browser UI and Supabase RPC calls
config.js                          Public Supabase URL and publishable key
supabase/migrations/202612010001_golden_mean.sql
.nojekyll                          GitHub Pages static-site marker
```
