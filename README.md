# MediLink

**Centralized Patient Medical Record and Healthcare Information Sharing System**
Software Engineering 1 (CSS151P), Group 1, Section AM6

MediLink lets participating hospitals securely store, manage and share patient medical records from one central system. Patients decide which hospitals may see their records, and every access is logged.

> **Status:** Step 5 of 8. Sign-in, hospitals, staff accounts, patient registration, sharing permission and medical records work. The dashboard and the patient's own screens are placeholders for now.

## Tech stack

| Part | Technology |
| --- | --- |
| Frontend | HTML, CSS, JavaScript (server-rendered with EJS) |
| Backend | Node.js + Express |
| Database | MySQL 8 |
| Tools | Visual Studio Code, Git and GitHub, Windows 10/11 |

## Setting up on Windows (about 15 minutes)

### 1. Install the tools

1. **Node.js LTS**: download the "LTS" installer from <https://nodejs.org> and keep the default options.
2. **MySQL 8 Community Server**: download "MySQL Installer for Windows" from <https://dev.mysql.com/downloads/installer/>.
   - Choose **Server only** (or **Full** if you also want MySQL Workbench to browse the tables).
   - When asked, set a **root password** and write it down. Keep the default port **3306**.
   - Don't use XAMPP for this project: it ships MariaDB, which isn't the same as MySQL 8.
3. **Git**: <https://git-scm.com/download/win>.

Check that everything works by opening a new **Command Prompt** or **PowerShell** window:

```
node -v
npm -v
git --version
```

### 2. Get the code

```
git clone https://github.com/iancortez2005/medilink.git
cd medilink
npm install
```

### 3. Create your `.env` file

Copy the example file (PowerShell: `Copy-Item .env.example .env`, Command Prompt: `copy .env.example .env`). Then open `.env` in VS Code and fill in:

- `DB_ROOT_PASSWORD`: the MySQL root password you set during install.
- `DB_PASSWORD`: make up a password for the app's own MySQL account. The setup script creates that account for you.
- `SESSION_SECRET`: any long random text.
- `DATA_ENCRYPTION_KEY`: generate one with:

  ```
  node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
  ```

`.env` holds passwords and the encryption key, so it is listed in `.gitignore` and must **never** be committed to GitHub. Each teammate has their own.

> **Keep your `DATA_ENCRYPTION_KEY`.** If it changes, PhilHealth numbers that were already saved can't be decrypted anymore. Running `npm run db:reset` again fixes the demo data.

### 4. Build the database

```
npm run db:reset
```

Type `RESET` when asked. The script:

1. Deletes and recreates the `medilink` database from `database/schema.sql`.
2. Creates the app's MySQL account (`medilink_app`) with only the rights it needs. For example, it can't edit or delete activity logs or saved record versions.
3. Loads the demo data from `database/seed-data.js` and prints every demo login.

Run it again any time you want a clean copy of the demo data, and **after pulling an update that changes `database/schema.sql`** (the database safety rules after step 4 did). It erases anything you added yourself, including uploaded documents.

### 5. Start the website

Make sure `SESSION_SECRET` is filled in, then run:

```
npm start
```

Open <http://localhost:3000>. Press `Ctrl+C` to stop the server. Use `npm run dev` to restart automatically while you edit.

### 6. Turn on HTTPS (recommended before a demo)

Install [mkcert](https://github.com/FiloSottile/mkcert#windows), then run these in the project folder:

```
mkcert -install
mkdir certs
mkcert -cert-file certs/localhost.pem -key-file certs/localhost-key.pem localhost
```

Restart with `npm start` and open <https://localhost:3000>. The `certs` folder is never committed.

## Demo data

Everything is fictional. All demo accounts use the password `MediLink2026!`, except two accounts that use `TempPass123` and must change it on first login.

| Hospital | Code | Admin | Doctors | Records staff |
| --- | --- | --- | --- | --- |
| St. Aurelia Medical Center | SAMC | admin.samc@medilink.test | dr.santos, dr.lim | staff.samc |
| Bayview General Hospital | BGH | admin.bgh@medilink.test | dr.garcia, dr.mendoza | staff.bgh |
| Northridge Community Hospital | NCH | admin.nch@medilink.test | dr.ramos, dr.tan | staff.nch (temporary password) |

All staff emails end in `@medilink.test`. The System Admin is `sysadmin@medilink.test`.

Patients log in with their MediLink ID (`ML-2026-000001` to `ML-2026-000008`). A few are set up to demo specific rules:

- **Juan Dela Cruz (ML-2026-000001)** has visits at SAMC and BGH, and both hospitals have consent. Either hospital sees his full history. One of his diagnoses was voided, so it shows crossed out with a reason.
- **Maria Santos (ML-2026-000002)** revoked BGH's access. BGH sees only the visit it recorded itself, not her SAMC records.
- **Ana Gonzales (ML-2026-000004)** was registered at NCH without giving consent.
- **Rosa Pascual (ML-2026-000008)** still has her temporary password.

## How access works (short version)

- The **System Admin** registers hospitals and manages their administrators. A **Hospital Admin** manages only the doctors and records staff of their own hospital. Neither can open medical records.
- Every doctor account has a **Medical ID** (PRC license number), and no two accounts can share one. Doctors still sign in with their work email.
- **Records Staff** register patients, record their sharing permission and give out patient sign-ins. **Hospital Admins** can also register patients and edit their details, but can't change the permission or patient sign-ins.
- Registering a patient starts with a **search across all hospitals**. An existing profile is linked instead of copied, so one person keeps one MediLink ID. The search always needs the date of birth.
- New accounts and password resets give a **temporary password**, shown once. The person must replace it when they first sign in.
- Accounts and hospitals are **disabled, never deleted**. Disabling one, or changing a password, ends the affected sessions right away.
- There is **one shared database**. Every visit belongs to the hospital that recorded it, and only that hospital can edit it.
- A hospital can always see the records it created itself. It can see records **from other hospitals** only while the patient's consent for that hospital is active.
- **Doctors** record visits and add diagnoses, treatments and prescriptions at their own hospital. They can add to a colleague's visit, but change only what they wrote themselves.
- **Records Staff** see only the visits recorded at their own hospital, and can attach documents to them (PDF, JPG or PNG, up to 5 MB). They can't write medical entries.
- Uploaded documents are stored in `storage/attachments`, outside the public folder. Every time one is opened, the same access rules are checked and the view is logged.
- Medical records are **never deleted**. Edits keep the old version in `record_revisions`, and wrong entries are voided with a reason. They stay visible, crossed out.
- Every login, record view and change is written to `activity_logs`, and the app's database account can only add to that table.

## Project structure

```
public/             Stylesheet, small browser script, logo
database/
  schema.sql        All tables, with comments on the important rules
  seed-data.js      Fictional demo hospitals, users, patients and visits
scripts/
  db-reset.js       Rebuilds the database and loads the demo data (npm run db:reset)
src/
  app.js            Web server setup
  routes/auth.js       Sign in, sign out, change password
  routes/hospitals.js  Register, edit and disable hospitals (System Admin)
  routes/accounts.js   Add, edit, reset and disable accounts (both kinds of admin)
  routes/patients.js   Register, link and edit patients, sharing permission, patient sign-ins
  routes/records.js    Visits, diagnoses, treatments, prescriptions and documents
  services/         Database work: sign-in and lockout, hospitals, users, patients, records, uploads, activity log
  middleware/       Login and role gates, form protection
  views/            Page templates (EJS)
  utils/validate.js Form checks
  utils/recordFields.js  The boxes and checks for each kind of medical record
  config/db.js      MySQL connection pool
  utils/crypto.js   Encryption for PhilHealth numbers
  utils/patientIds.js  MediLink ID format and PhilHealth number cleanup
```

## Build plan

1. ✅ Database and demo data
2. ✅ Login and authentication
3. ✅ Hospitals and user accounts
4. ✅ Patient registration and consent
5. ✅ Medical records
6. Record sharing and patient portal
7. Activity logs and dashboard
8. Backups and documentation
