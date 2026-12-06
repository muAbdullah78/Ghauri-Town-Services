# Manual steps (the parts that need your hands)

Do the steps in order. Each step says where to click and what to type. After a **REPORT BACK** line, send
me what it asks for, if anything.

> **Never send me (or paste anywhere public):** the Supabase `secret` / `service_role` key, the database
> password, the Google OAuth **client secret**, the Firebase service-account JSON file, the push secret
> from B5, your keystore or its passwords. They go only into the dashboards named below or stay on your laptop. If one ever leaks,
> tell me and we rotate it.

Words used below:

- **`<ref>`**: your Supabase project ref, the `abcdefghijkl` part of `https://abcdefghijkl.supabase.co`.
- **`<site>`**: your Firebase Hosting address, for example `https://ghauri-town.web.app`.
- **Terminal**: in VS Code, **Terminal → New Terminal**. Commands are typed there, one block at a time.

---

## Part A — accounts and decisions (done)

- A1. Supabase project created (region Mumbai, free plan). Keep the database password in your password manager.
- A2. 12+ closed-test testers ready.
- A3. Operating defaults: 10–20 tanker trips a day, 40–60 minutes per delivery, start time and cutoff set by
  the admin in **Settings** (the app ships with safe defaults you can change at any time).
- A4. Android app ID: **`com.ghauritown.services`** (permanent).

---

## Part B — set up the backend, sign-in, push and the admin console

### B0. Install the tools on your laptop (once)

1. **Git**: <https://git-scm.com/downloads> (accept the defaults).
2. **Node.js 22 LTS**: <https://nodejs.org> (accept the defaults).
3. **Flutter 3.47** (stable): follow <https://docs.flutter.dev/get-started/install> for your OS and choose
   **Android** as the target. This installs **Android Studio**. Open Android Studio once and let it
   download the Android SDK.
4. In VS Code install the extensions **Flutter** and **Dart**.
5. Close and reopen VS Code, then check everything in the terminal:

```bash
git --version
```

```bash
node --version
```

```bash
flutter doctor --android-licenses
```

```bash
flutter doctor
```

`flutter doctor` must show a green tick for **Flutter** and **Android toolchain**. (Chrome, Visual Studio or
Xcode warnings don't matter.)

6. Get the code:

```bash
git clone https://github.com/muAbdullah78/Ghauri-Town-Services.git
```

```bash
cd Ghauri-Town-Services
```

Open this folder in VS Code (**File → Open Folder**). All later commands run from this folder unless a
step says `cd` somewhere else. To get later code updates, run `git pull` in this folder.

### B1. Put the database into Supabase

1. In the terminal, log in to Supabase. A browser opens; approve it:

```bash
npx supabase login
```

2. Link this folder to your project (replace `<ref>`). When asked, paste the **database password** from
   your password manager. It stays on your laptop.

```bash
npx supabase link --project-ref <ref>
```

3. Create all tables, rules, functions and scheduled jobs:

```bash
npx supabase db push
```

   It lists 11 migrations and asks to confirm. Type `Y`. It should end with `Finished supabase db push`.
   (If you pushed earlier, it lists only the new ones. Run it again after every code update; see C6.)

4. Check: Supabase dashboard → **Table Editor** shows tables such as `households`, `bookings` and
   `ledger_entries`. **Database → Extensions** shows **pg_cron** and **pg_net** enabled.

> If `db push` stops with an error, copy the **whole error text** (it never contains your password) and
> send it to me. Don't edit the SQL files yourself.

### B2. Create the Firebase project (push notifications and website hosting)

1. Open <https://console.firebase.google.com> with the Google account that will own the app.
2. **Create a project** → name `Ghauri Town Services` → Google Analytics **off** → **Create**.
   It stays on the free **Spark** plan; don't upgrade.
3. Note the **Project ID** shown under the name, for example `ghauri-town-services`.
4. **Add the Android app.** On the project home click the **Android** icon:
   - Package name: `com.ghauritown.services`
   - App nickname: `Ghauri Town`
   - Leave SHA-1 empty for now. Click **Register app**.
   - **Download `google-services.json`** and put it in `mobile/android/app/` (next to `build.gradle.kts`).
     Git ignores it on purpose.
   - Click **Next** through the remaining screens. The Gradle setup is already done.
5. **Service account for push.** ⚙ **Project settings → Service accounts → Generate new private key →
   Generate key**. A `.json` file downloads. Treat it like a password: don't email or upload it. You'll
   paste its contents in B5.

### B3. Google sign-in (Google Cloud OAuth clients)

Firebase created a Google Cloud project with the same name. Use it.

1. Open <https://console.cloud.google.com>, pick the project **Ghauri Town Services** at the top.
2. **APIs & Services → OAuth consent screen** (may be called **Google Auth Platform → Branding**):
   - User type **External**. App name `Ghauri Town Services`. Support email and developer email:
     `mandankhan0098@gmail.com`.
   - Authorised domains: `<ref>.supabase.co` and `<firebase-project-id>.web.app` (Google does not accept
     the bare `supabase.co` / `web.app`).
   - **Do not upload a logo.** A logo makes Google require brand verification (days, and a domain you own).
     The sign-in screen works without one.
   - App home page / privacy policy links: fill them in after B6, when the site is live:
     `<site>` and `<site>/privacy-policy`. Leave Terms of Service empty.
   - Click **Save**. **Publish app** stays greyed out until the home page and privacy policy links are
     filled in, which needs the site from B6. Until then: **Audience → Test users → + Add users** and add
     the Gmail accounts you test with (up to 100), and carry on. Right after B6, fill in the two links, add
     `<firebase-project-id>.web.app` to Authorised domains, **Save**, then **Audience → Publish app**.
     This must be done before Part C, or testers and the Play reviewer cannot sign in.
   - Scopes: only the default `openid`, `email` and `profile`. Add no others; then Google needs no review.
   - **Audience / Publishing status → Publish app** (to **In production**). While it is in "Testing", only
     listed test users can sign in.
3. **Credentials → Create credentials → OAuth client ID → Web application**:
   - First check the project name at the top left is your Firebase project (**Ghauri Town Services**), not
     another project. Clients made in a different project make Google sign-in fail later.
   - Name `Supabase (web)`. Leave **Authorised JavaScript origins** empty.
   - **Authorised redirect URIs** → **Add URI** → type the address below, but replace `<ref>` (including
     the `<` `>`) with your own project code: Supabase → **Project Settings → Data API → Project URL**, the
     part between `https://` and `.supabase.co`. Nothing before `https` (no bullet, no space). If Google
     says "The attempted action failed" right after creating the consent screen, wait 2 minutes, reload
     and try again.

```
https://<ref>.supabase.co/auth/v1/callback
```

   - **Create**. Copy the **Client ID** (ends with `.apps.googleusercontent.com`) and the **Client secret**.
     The client secret goes only into Supabase in B4.
4. **Create credentials → OAuth client ID → Android**, for your laptop's debug build:
   - Package name `com.ghauritown.services`.
   - SHA-1: the fingerprint of your laptop's **debug key** (the key every development build is signed
     with). Print it with Java's `keytool`, which comes with Android Studio. In the VS Code terminal
     (PowerShell), run:

```powershell
& "C:\Program Files\Android\Android Studio\jbr\bin\keytool.exe" -list -v -alias androiddebugkey -keystore "$env:USERPROFILE\.android\debug.keystore" -storepass android
```

   Copy the value after **SHA1:** (20 pairs like `AB:CD:...`). The password `android` is the standard,
   public debug password, not a secret. The SHA-1 is not secret either.

   If it says the keystore file **does not exist** (you have never built an Android app on this laptop),
   create the standard debug key once, then run the command above again:

```powershell
mkdir "$env:USERPROFILE\.android" -Force
```

```powershell
& "C:\Program Files\Android\Android Studio\jbr\bin\keytool.exe" -genkeypair -v -keystore "$env:USERPROFILE\.android\debug.keystore" -alias androiddebugkey -storepass android -keypass android -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Android Debug,O=Android,C=US"
```

   On a Mac, use `keytool` and `~/.android/debug.keystore` instead of the Windows paths.

   You'll add **two more** Android clients in Part C (upload key and Play signing key). Without them,
   sign-in fails on builds installed from the Play Store.

### B4. Connect Google sign-in to Supabase

1. Supabase dashboard → **Authentication → Sign In / Providers → Google** → enable.
   - **Client IDs**: the **Web** client ID from B3.3.
   - **Client Secret**: the web client secret from B3.3.
   - Leave **Skip nonce checks** off. (Turn it on only if app sign-in later fails with an error mentioning
     "nonce".)
   - **Save**.
2. **Authentication → URL Configuration**:
   - **Site URL**: `<site>` (from B2.3 the address is `https://<firebase-project-id>.web.app`).
   - **Redirect URLs**: add `<site>/**` and `http://localhost:5173/**`.
3. **Authentication → Sign In / Providers**: turn **off** email sign-up and every provider except Google.

### B5. Push notifications: secrets and server functions

1. Make a random push secret on your laptop. This prints a 64-character string:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

2. Supabase dashboard → **Edge Functions → Secrets** (or **Project Settings → Edge Functions**) → add:
   - `PUSH_WEBHOOK_SECRET` = the 64-character string.
   - `FIREBASE_SERVICE_ACCOUNT_KEY` = open the service-account `.json` from B2.5 in VS Code, select all and
     copy, then paste the **whole** content as the value.
   After saving, delete the `.json` file from Downloads (Firebase can make a new one any time).
   - On the same page, check that the list also shows **`SUPABASE_SECRET_KEYS`** (Supabase adds it by
     itself; the functions use it). If it is missing: **Project Settings → API Keys → Publishable and secret
     API keys** tab → **Create new API keys**, then come back and reload. (The older `service_role` key
     stops working at the end of 2026; the functions only fall back to it until then.)
3. Supabase dashboard → **SQL Editor → New query**. Paste this, replacing `<ref>` and `PASTE-THE-SAME-64-CHARS`
   with the same string from step 1, then **Run**:

```sql
select vault.create_secret('https://<ref>.supabase.co/functions/v1', 'gts_functions_url');
select vault.create_secret('PASTE-THE-SAME-64-CHARS', 'gts_push_secret');
```

   It shows two rows with long IDs. Then remove the secret from the editor: select all the text and delete
   it. If the query also appears in the list of saved queries on the left, open its **⋯** menu → **Delete**.

4. Deploy the three server functions (`--use-api` builds them on Supabase's side, so Docker is not needed):

```bash
npx supabase functions deploy push --use-api
```

```bash
npx supabase functions deploy delete-account --use-api
```

```bash
npx supabase functions deploy maintenance --use-api
```

   Each one ends with `Deployed Functions on project <ref>: ...`.

   `maintenance` runs by itself every night (about 3:15 AM Pakistan time). It deletes payment screenshots 90
   days after you have reviewed them, uploads that were never sent, and the screenshots of deleted
   households, so the free 1 GB storage does not fill up. This matches what the privacy policy promises, so
   do not skip it.

5. Check that everything is wired up. Supabase → **SQL Editor → New query**, paste and **Run** each one:

```sql
select name from vault.decrypted_secrets where name like 'gts_%' order by name;
```

   Two rows: `gts_functions_url` and `gts_push_secret`.

```sql
select jobname, schedule from cron.job order by jobname;
```

   Six rows: `gts-ensure-day-plans`, `gts-erase-settled`, `gts-maintenance`, `gts-monthly-invoices`,
   `gts-old-notifications`, `gts-push-sweep`.

```sql
select private.kick_function('maintenance');
```

   This wakes the `maintenance` function once. Wait 10 seconds, then run:

```sql
select status_code, content from net._http_response order by created desc limit 1;
```

   It must show `200` and `{"removed":0}` (or a higher number). That proves the address, the push secret and
   the server key all work. If you see `403`, the push secret in Vault (step 3) is not the same as
   `PUSH_WEBHOOK_SECRET` (step 2). If you see `500` or nothing, open **Edge Functions → maintenance → Logs**
   and send me the error lines (they never contain your secrets).

### B6. Build and publish the admin console and public pages

1. Create `admin-web/.env.local` (in VS Code: right-click `admin-web` → **New File**) with these two lines.
   The values come from Supabase → **Project Settings → API Keys** (URL and **publishable** key only):

```text
VITE_SUPABASE_URL=https://<ref>.supabase.co
VITE_SUPABASE_ANON_KEY=sb_publishable_...
```

2. Build it:

```bash
cd admin-web
```

```bash
npm ci
```

```bash
npm run build
```

3. Publish to Firebase Hosting (replace `<firebase-project-id>`):

```bash
npx firebase-tools login
```

```bash
npx firebase-tools use --add <firebase-project-id>
```

   (When asked for an alias, type `default`.)

```bash
npx firebase-tools deploy --only hosting
```

   It prints **Hosting URL: https://<firebase-project-id>.web.app**. That is `<site>`. Then `cd ..`.
4. Open `<site>/privacy-policy` and `<site>/delete-account` in a browser. Both must load. Play Console needs
   both links.
5. **Now publish Google sign-in** (B3 left it in Testing): Google Cloud → **Google Auth Platform →
   Branding** → Application home page `<site>`, privacy policy link `<site>/privacy-policy`, **+ Add
   domain** `<firebase-project-id>.web.app` → **Save**. Then **Audience → Publish app → Confirm**. It must
   say **In production**.

### B7. Make yourself the super admin

1. Open `<site>` and click **Sign in with Google** with **mandankhan0098@gmail.com**. You'll see a
   "not an administrator" message. That's expected: the account now exists.
2. Supabase → **SQL Editor → New query** → paste and **Run**:

```sql
insert into public.admins (user_id, email)
select id, email from auth.users where email = 'mandankhan0098@gmail.com'
on conflict do nothing;
```

3. Reload `<site>`. You now see the admin console.
4. In **Settings** fill in: **Plant name**, **Plant phone** (residents call and WhatsApp it), each phase with
   its **full** and **half** tanker price, **Tankers per day**, **Tankers on the road**, **Minutes per
   delivery** (pre-set to 45; change it to what you see on real days), **Deliveries start**, **Booking cutoff**, and **Max bookings per household
   per day** (2). A different cutoff or price for one particular day is set in the **Day planner**.

**REPORT BACK:** "admin console works" plus the `<site>` address. The address is public; sending it is safe.

### B8. Run the app on your phone

1. Copy `mobile/app_config.example.json` to `mobile/app_config.json` and fill in:
   - `SUPABASE_URL` and `SUPABASE_ANON_KEY`: the same two values as in B6.1.
   - `GOOGLE_WEB_CLIENT_ID`: the **Web** client ID from B3.3 (not the Android one).
   - `WEB_BASE_URL`: `<site>` (no slash at the end).
2. On your Android phone: **Settings → About phone →** tap **Build number** 7 times, then **Developer
   options → USB debugging → on**. Connect it by USB and allow the prompt.
3. Run:

```bash
cd mobile
```

```bash
flutter run --dart-define-from-file=app_config.json
```

4. Test the full loop: sign in → register a household → approve it in the admin console → book a tanker →
   confirm, dispatch and deliver it in **Dispatch** → check the khata → report a payment with a screenshot →
   approve it in **Claims**. You should get a push notification at each step. If you don't, check
   Supabase → **Edge Functions → push → Logs** and send me the error lines.

---

## Part C — Google Play

### C1. Create your upload key (once; back it up)

The upload key proves future updates come from you. **If you lose it you have to ask Google to reset it,
which takes days.** Back up the `.jks` file and its password in two places (for example a password manager
and a USB drive).

1. In the VS Code terminal (PowerShell; one line). It uses the `keytool` that comes with Android Studio. It
   asks for a password (choose a strong one and save it) and your name. Use the same password when it asks
   for the key password.

   Windows:

```bash
& "C:\Program Files\Android\Android Studio\jbr\bin\keytool.exe" -genkeypair -v -keystore "$env:USERPROFILE\gts-upload.jks" -keyalg RSA -keysize 2048 -validity 10000 -alias upload
```

   macOS / Linux:

```bash
keytool -genkeypair -v -keystore ~/gts-upload.jks -keyalg RSA -keysize 2048 -validity 10000 -alias upload
```

   It ends with `Storing C:\Users\<you>\gts-upload.jks`. That is the file to back up.

2. Create `mobile/android/key.properties` (git ignores it) with four lines. Use your own password and path.
   On Windows write the path with forward slashes, like `C:/Users/you/gts-upload.jks`.

```text
storePassword=YOUR_PASSWORD
keyPassword=YOUR_PASSWORD
keyAlias=upload
storeFile=C:/Users/you/gts-upload.jks
```

3. Print the upload key's SHA-1 (copy the `SHA1:` line):

```bash
& "C:\Program Files\Android\Android Studio\jbr\bin\keytool.exe" -list -v -keystore "$env:USERPROFILE\gts-upload.jks" -alias upload
```

   (macOS / Linux: `keytool -list -v -keystore ~/gts-upload.jks -alias upload`.)

4. Google Cloud → **Credentials → Create credentials → OAuth client ID → Android**: package
   `com.ghauritown.services`, this SHA-1. Name it `Android upload`.
5. Firebase → ⚙ Project settings → your Android app → **Add fingerprint** → paste the same SHA-1.

### C2. Build the release bundle

Before **every** upload, raise the number after `+` in `mobile/pubspec.yaml` (`version: 1.0.0+1` →
`1.0.0+2` → …). Play rejects a number it has seen before.

```bash
cd mobile
```

```bash
flutter build appbundle --release --dart-define-from-file=app_config.json
```

The file is `mobile/build/app/outputs/bundle/release/app-release.aab`. If the build log warns "signed with
the DEBUG key", `key.properties` wasn't found: fix C1.2 first.

### C3. Create the app in Play Console

1. <https://play.google.com/console> → **Create app**: name `Ghauri Town Services`, language English,
   **App**, **Free**. Tick the declarations → **Create app**.
2. **Dashboard → Set up your app**. Complete every item:
   - **Privacy policy**: `<site>/privacy-policy`
   - **App access**: *All or some functionality is restricted*. Google reviewers need a way in, so create a
     separate Gmail for them (for example `gts.playreview@gmail.com`), sign in with it in the app, register
     a test household (Phase: any, Street `1`, House `1`, name `Play Review`), and **approve it** in the
     admin console. In Play Console give the instructions: "Tap Sign in with Google and use the account below.
     The account is already approved." Add that Gmail and its password there. (Play Console keeps these
     private.)
     - Turn **off 2-Step Verification** on that Gmail and sign in with it once on your own phone, so Google
       does not ask the reviewer for a code they cannot get. A reviewer who cannot sign in rejects the app.
     - Give the reviewer something to see: book one tanker for it and record a small payment in its khata.
     - Never suspend or delete this household, and keep a price set for its phase.
     - Mention in the instructions that bookings are real orders for a local water plant, so reviewers know
       not to expect a delivery.
   - **Ads**: No ads.
   - **Content rating**: questionnaire → category *Utility / Productivity*, answer **No** to everything.
   - **Target audience**: **18 and over** only.
   - **News app**: No. **Government app**: No. **Financial features**: *My app doesn't provide any financial
     features* (it records khata balances, but payments happen outside the app).
   - **Health**: none.
   - **Data safety**, answer exactly:
     - Collects data: **Yes**. Encrypted in transit: **Yes**. Users can request deletion: **Yes**.
     - **Personal info**: *Name*, *Email address*, *User IDs* (the Google account ID used to sign in),
       *Phone number*, *Address*: collected, not shared, required. Purpose: **App functionality**,
       **Account management**.
     - **Photos**: payment screenshots, collected, not shared, optional. Purpose: **App functionality**.
       (The app uses Android's photo picker, so it never asks for permission to read your photos.)
     - **Financial info → Purchase history** (bookings and khata): collected, not shared, required. Purpose:
       **App functionality**.
     - **Financial info → Other financial info** (transaction IDs typed with a payment): collected, not
       shared, optional. Purpose: **App functionality**.
     - Collection is **not** processed ephemerally. Data is not used for advertising.
     - **Advertising ID** question (App content → Advertising ID): **No**. The app removes that permission.
     - **Device or other IDs** (push token): collected, not shared, required. Purpose: **App functionality**.
     - Nothing else (no location, contacts, analytics or ads).
   - **Account deletion**: deletion URL `<site>/delete-account`. Deletion is also possible in the app:
     **More → Delete my account**.
3. **Store listing** (Grow → Store presence → Main store listing):
   - Short description: `Book water tankers in Ghauri Town and track your khata.`
   - Full description: what the app does (booking, delivery times, khata, monthly invoices, payments with
     screenshot), who it is for (Ghauri Town residents), and that the plant approves each household.
   - App icon: `mobile/assets/branding/play_icon_512.png`.
   - Feature graphic: `mobile/assets/branding/feature_graphic_1024x500.png`.
   - Phone screenshots: 2–8 from your phone (Book, My bookings, Khata, invoice). Press **Power + Volume down**.
   - Category **House & Home**. Contact email `mandankhan0098@gmail.com`.

### C4. Closed test (12 testers × 14 days)

1. **Test and release → Testing → Closed testing → Create track** (or use **Alpha**). **Testers → Create
   email list** → paste your testers' Gmail addresses (the ones on their phones) → save and tick the list.
2. **Create new release** → Play App Signing → **Continue** (Google keeps the app signing key; you keep the
   upload key) → upload `app-release.aab` → release name `1.0.0 (1)` → notes "First test" → **Review** →
   **Start rollout to Closed testing**.
3. **Important for sign-in (do it the same day, before Google's review finishes):** **Test and release →
   Setup → App signing** → copy the **App signing key
   certificate SHA-1**. Add it as a third **Android** OAuth client in Google Cloud (name `Android Play
   signing`), and as a fingerprint in Firebase. Without this, Google sign-in fails for everyone who installs
   from Play, even though your USB build works.
4. Copy the **opt-in link** from the Testers tab and send it to the testers. Each tester must: open the link
   on their phone → **Become a tester** → install from Play → open the app at least once. They must stay
   opted in for **14 days in a row**. Ask them to actually use it (book, check the khata), because Google
   asks about it.
5. Fix anything they report with a new build (raise the version number, C2) and upload it to the same track.

### C5. Production

1. After 14 days, the dashboard shows **Apply for production**. Answer the questions about the test: what
   testers did, what you changed, why the app is ready.
2. When approved (usually a few days): **Production → Create new release** → add the latest bundle (or
   **promote** the closed-test release) → roll out at **100%**.
3. Google's review usually takes 1–7 days. When it says **Published**, share the Play link with residents.

### C6. Every update after that

1. Raise `version:` in `mobile/pubspec.yaml` (for example `1.0.1+5`).
2. `flutter build appbundle --release --dart-define-from-file=app_config.json`
3. Play Console → **Production → Create new release** → upload → roll out.
4. First `git pull` in the project folder. Database changes: `npx supabase db push`. Server function changes:
   `npx supabase functions deploy <name> --use-api` (for example `push`). Admin console and public page
   changes: `npm run build` then `npx firebase-tools deploy --only hosting` in `admin-web`.
