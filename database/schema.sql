-- MediLink database schema (MySQL 8)
-- One shared database for every participating hospital.
-- Records are "shared" by access rules (consents), never copied between hospitals.

SET NAMES utf8mb4;

-- ---------------------------------------------------------------
-- Hospitals and staff accounts
-- ---------------------------------------------------------------

CREATE TABLE hospitals (
  id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  code        VARCHAR(10)  NOT NULL UNIQUE,
  name        VARCHAR(150) NOT NULL,
  address     VARCHAR(255) NOT NULL,
  is_active   BOOLEAN      NOT NULL DEFAULT TRUE,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

-- Everyone except patients. Every account except the System Admin belongs to exactly one hospital.
CREATE TABLE users (
  id                    INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  hospital_id           INT UNSIGNED NULL,
  role                  ENUM('system_admin','hospital_admin','doctor','records_staff') NOT NULL,
  full_name             VARCHAR(150) NOT NULL,
  email                 VARCHAR(150) NOT NULL UNIQUE,
  medical_id            CHAR(7)      NULL UNIQUE,   -- PRC license number, doctors only
  password_hash         VARCHAR(100) NOT NULL,
  must_change_password  BOOLEAN      NOT NULL DEFAULT TRUE,
  is_active             BOOLEAN      NOT NULL DEFAULT TRUE,
  failed_login_count    TINYINT UNSIGNED NOT NULL DEFAULT 0,
  locked_until          DATETIME     NULL,
  last_login_at         DATETIME     NULL,
  created_by            INT UNSIGNED NULL,
  created_at            DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at            DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_users_hospital   FOREIGN KEY (hospital_id) REFERENCES hospitals(id),
  CONSTRAINT fk_users_created_by FOREIGN KEY (created_by)  REFERENCES users(id),
  -- Lets encounters check that the doctor belongs to the hospital that owns the visit
  CONSTRAINT uq_users_id_hospital UNIQUE (id, hospital_id),
  -- Only the System Admin may exist without a hospital
  CONSTRAINT chk_users_hospital CHECK (role = 'system_admin' OR hospital_id IS NOT NULL),
  -- Every doctor has a Medical ID, and nobody else does
  CONSTRAINT chk_users_medical_id CHECK ((role = 'doctor') = (medical_id IS NOT NULL))
) ENGINE=InnoDB;

-- ---------------------------------------------------------------
-- Patients (one global profile shared by all hospitals)
-- ---------------------------------------------------------------

CREATE TABLE patients (
  id                  INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  medilink_id         VARCHAR(20)  NULL UNIQUE,   -- e.g. ML-2026-000123, set right after insert
  first_name          VARCHAR(80)  NOT NULL,
  middle_name         VARCHAR(80)  NULL,
  last_name           VARCHAR(80)  NOT NULL,
  sex                 ENUM('male','female') NOT NULL,
  birthdate           DATE         NOT NULL,
  contact_number      VARCHAR(20)  NULL,
  email               VARCHAR(150) NULL,
  address             VARCHAR(255) NULL,
  -- PhilHealth number is optional and stored encrypted (AES-256-GCM).
  -- philhealth_lookup is a keyed hash so staff can still search by the number without decrypting every row.
  philhealth_no_enc   VARCHAR(255) NULL,
  philhealth_lookup   CHAR(64)     NULL UNIQUE,
  created_by          INT UNSIGNED NULL,
  created_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_patients_created_by FOREIGN KEY (created_by) REFERENCES users(id),
  -- Used by the duplicate check at registration (name + birthdate)
  INDEX idx_patients_name_birth (last_name, first_name, birthdate)
) ENGINE=InnoDB;

-- Patient portal login (patients log in with their MediLink ID)
CREATE TABLE patient_accounts (
  patient_id            INT UNSIGNED PRIMARY KEY,
  password_hash         VARCHAR(100) NOT NULL,
  must_change_password  BOOLEAN      NOT NULL DEFAULT TRUE,
  is_active             BOOLEAN      NOT NULL DEFAULT TRUE,
  failed_login_count    TINYINT UNSIGNED NOT NULL DEFAULT 0,
  locked_until          DATETIME     NULL,
  last_login_at         DATETIME     NULL,
  created_by            INT UNSIGNED NULL,
  created_at            DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_patient_accounts_patient    FOREIGN KEY (patient_id) REFERENCES patients(id),
  CONSTRAINT fk_patient_accounts_created_by FOREIGN KEY (created_by) REFERENCES users(id)
) ENGINE=InnoDB;

-- Which hospitals a patient has been registered at
CREATE TABLE patient_hospitals (
  patient_id     INT UNSIGNED NOT NULL,
  hospital_id    INT UNSIGNED NOT NULL,
  registered_by  INT UNSIGNED NULL,
  registered_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (patient_id, hospital_id),
  CONSTRAINT fk_ph_patient  FOREIGN KEY (patient_id)    REFERENCES patients(id),
  CONSTRAINT fk_ph_hospital FOREIGN KEY (hospital_id)   REFERENCES hospitals(id),
  CONSTRAINT fk_ph_user     FOREIGN KEY (registered_by) REFERENCES users(id)
) ENGINE=InnoDB;

-- Consent history. A hospital may read a patient's records (from every hospital)
-- only while it has a row here with revoked_at IS NULL.
-- Rows are never deleted, so the full grant/revoke history stays auditable.
CREATE TABLE consents (
  id               INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  patient_id       INT UNSIGNED NOT NULL,
  hospital_id      INT UNSIGNED NOT NULL,
  granted_by       INT UNSIGNED NOT NULL,          -- staff user who recorded the consent
  granted_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  revoked_at       DATETIME     NULL,
  revoked_by_type  ENUM('patient','user') NULL,
  revoked_by_id    INT UNSIGNED NULL,
  -- 1 while active, NULL once revoked. NULLs don't clash in a unique key, so a patient can have
  -- many old permissions for a hospital but only one active one.
  active_flag      TINYINT GENERATED ALWAYS AS (IF(revoked_at IS NULL, 1, NULL)) STORED,
  CONSTRAINT fk_consents_patient  FOREIGN KEY (patient_id)  REFERENCES patients(id),
  CONSTRAINT fk_consents_hospital FOREIGN KEY (hospital_id) REFERENCES hospitals(id),
  CONSTRAINT fk_consents_user     FOREIGN KEY (granted_by)  REFERENCES users(id),
  -- Only a hospital where the patient is registered can hold their permission
  CONSTRAINT fk_consents_registration FOREIGN KEY (patient_id, hospital_id)
    REFERENCES patient_hospitals(patient_id, hospital_id),
  CONSTRAINT uq_consents_active UNIQUE (patient_id, hospital_id, active_flag),
  INDEX idx_consents_active (patient_id, hospital_id, revoked_at)
) ENGINE=InnoDB;

-- ---------------------------------------------------------------
-- Medical records: one encounter (visit) with typed entries under it.
-- Nothing is ever deleted: wrong entries are voided with a reason,
-- and edits save the previous version to record_revisions first.
-- ---------------------------------------------------------------

CREATE TABLE encounters (
  id               INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  patient_id       INT UNSIGNED NOT NULL,
  hospital_id      INT UNSIGNED NOT NULL,          -- owning hospital: only it can edit
  doctor_id        INT UNSIGNED NOT NULL,          -- attending doctor
  visit_date       DATETIME     NOT NULL,
  chief_complaint  VARCHAR(255) NOT NULL,
  notes            TEXT         NULL,
  is_voided        BOOLEAN      NOT NULL DEFAULT FALSE,
  void_reason      VARCHAR(255) NULL,
  voided_by        INT UNSIGNED NULL,
  voided_at        DATETIME     NULL,
  created_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_enc_patient  FOREIGN KEY (patient_id)  REFERENCES patients(id),
  CONSTRAINT fk_enc_hospital FOREIGN KEY (hospital_id) REFERENCES hospitals(id),
  CONSTRAINT fk_enc_doctor   FOREIGN KEY (doctor_id)   REFERENCES users(id),
  CONSTRAINT fk_enc_voided   FOREIGN KEY (voided_by)   REFERENCES users(id),
  -- The patient must be registered at the owning hospital, and the doctor must work there
  CONSTRAINT fk_enc_registration FOREIGN KEY (patient_id, hospital_id)
    REFERENCES patient_hospitals(patient_id, hospital_id),
  CONSTRAINT fk_enc_doctor_hospital FOREIGN KEY (doctor_id, hospital_id)
    REFERENCES users(id, hospital_id),
  -- A voided entry always says why, who and when (same rule on every record table below)
  CONSTRAINT chk_enc_void CHECK (NOT is_voided OR
    (void_reason IS NOT NULL AND voided_by IS NOT NULL AND voided_at IS NOT NULL)),
  INDEX idx_enc_patient_date (patient_id, visit_date)
) ENGINE=InnoDB;

CREATE TABLE diagnoses (
  id             INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  encounter_id   INT UNSIGNED NOT NULL,
  description    VARCHAR(255) NOT NULL,
  icd10_code     VARCHAR(10)  NULL,
  created_by     INT UNSIGNED NOT NULL,
  is_voided      BOOLEAN      NOT NULL DEFAULT FALSE,
  void_reason    VARCHAR(255) NULL,
  voided_by      INT UNSIGNED NULL,
  voided_at      DATETIME     NULL,
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_dx_encounter FOREIGN KEY (encounter_id) REFERENCES encounters(id),
  CONSTRAINT fk_dx_created   FOREIGN KEY (created_by)   REFERENCES users(id),
  CONSTRAINT fk_dx_voided    FOREIGN KEY (voided_by)    REFERENCES users(id),
  CONSTRAINT chk_dx_void CHECK (NOT is_voided OR
    (void_reason IS NOT NULL AND voided_by IS NOT NULL AND voided_at IS NOT NULL))
) ENGINE=InnoDB;

CREATE TABLE prescriptions (
  id             INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  encounter_id   INT UNSIGNED NOT NULL,
  drug_name      VARCHAR(150) NOT NULL,
  dosage         VARCHAR(50)  NOT NULL,   -- e.g. 500 mg
  frequency      VARCHAR(50)  NOT NULL,   -- e.g. every 8 hours
  duration       VARCHAR(50)  NOT NULL,   -- e.g. 7 days
  instructions   VARCHAR(255) NULL,
  created_by     INT UNSIGNED NOT NULL,
  is_voided      BOOLEAN      NOT NULL DEFAULT FALSE,
  void_reason    VARCHAR(255) NULL,
  voided_by      INT UNSIGNED NULL,
  voided_at      DATETIME     NULL,
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_rx_encounter FOREIGN KEY (encounter_id) REFERENCES encounters(id),
  CONSTRAINT fk_rx_created   FOREIGN KEY (created_by)   REFERENCES users(id),
  CONSTRAINT fk_rx_voided    FOREIGN KEY (voided_by)    REFERENCES users(id),
  CONSTRAINT chk_rx_void CHECK (NOT is_voided OR
    (void_reason IS NOT NULL AND voided_by IS NOT NULL AND voided_at IS NOT NULL))
) ENGINE=InnoDB;

CREATE TABLE treatments (
  id             INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  encounter_id   INT UNSIGNED NOT NULL,
  description    TEXT         NOT NULL,
  created_by     INT UNSIGNED NOT NULL,
  is_voided      BOOLEAN      NOT NULL DEFAULT FALSE,
  void_reason    VARCHAR(255) NULL,
  voided_by      INT UNSIGNED NULL,
  voided_at      DATETIME     NULL,
  created_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_tx_encounter FOREIGN KEY (encounter_id) REFERENCES encounters(id),
  CONSTRAINT fk_tx_created   FOREIGN KEY (created_by)   REFERENCES users(id),
  CONSTRAINT fk_tx_voided    FOREIGN KEY (voided_by)    REFERENCES users(id),
  CONSTRAINT chk_tx_void CHECK (NOT is_voided OR
    (void_reason IS NOT NULL AND voided_by IS NOT NULL AND voided_at IS NOT NULL))
) ENGINE=InnoDB;

-- Files live on disk outside the public web folder (storage/attachments); only metadata is stored here.
CREATE TABLE attachments (
  id              INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  encounter_id    INT UNSIGNED NOT NULL,
  uploaded_by     INT UNSIGNED NOT NULL,
  original_name   VARCHAR(255) NOT NULL,
  stored_name     VARCHAR(100) NOT NULL UNIQUE,  -- random name on disk, never the user's file name
  mime_type       ENUM('application/pdf','image/jpeg','image/png') NOT NULL,
  size_bytes      INT UNSIGNED NOT NULL,
  description     VARCHAR(255) NULL,
  is_voided       BOOLEAN      NOT NULL DEFAULT FALSE,
  void_reason     VARCHAR(255) NULL,
  voided_by       INT UNSIGNED NULL,
  voided_at       DATETIME     NULL,
  uploaded_at     DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_att_encounter FOREIGN KEY (encounter_id) REFERENCES encounters(id),
  CONSTRAINT fk_att_uploader  FOREIGN KEY (uploaded_by)  REFERENCES users(id),
  CONSTRAINT fk_att_voided    FOREIGN KEY (voided_by)    REFERENCES users(id),
  CONSTRAINT chk_att_void CHECK (NOT is_voided OR
    (void_reason IS NOT NULL AND voided_by IS NOT NULL AND voided_at IS NOT NULL)),
  CONSTRAINT chk_att_size CHECK (size_bytes <= 5242880)   -- 5 MB limit
) ENGINE=InnoDB;

-- Snapshot of an entry taken just before it was edited or voided.
-- Append-only, like activity_logs: the app's MySQL account can't change a saved version.
CREATE TABLE record_revisions (
  id           INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  entity_type  ENUM('encounter','diagnosis','prescription','treatment','attachment') NOT NULL,
  entity_id    INT UNSIGNED NOT NULL,
  change_type  ENUM('edit','void') NOT NULL,
  snapshot     JSON         NOT NULL,
  changed_by   INT UNSIGNED NOT NULL,
  changed_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_rev_user FOREIGN KEY (changed_by) REFERENCES users(id),
  INDEX idx_rev_entity (entity_type, entity_id)
) ENGINE=InnoDB;

-- ---------------------------------------------------------------
-- Activity monitoring (append-only)
-- The app's MySQL account only gets SELECT + INSERT on this table (see db-reset.js),
-- so even a bug in the app cannot edit or delete log entries.
-- ---------------------------------------------------------------

CREATE TABLE activity_logs (
  id           BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  actor_type   ENUM('user','patient','anonymous') NOT NULL,
  actor_id     INT UNSIGNED NULL,
  actor_role   VARCHAR(20)  NULL,
  hospital_id  INT UNSIGNED NULL,          -- actor's hospital at the time
  action       VARCHAR(50)  NOT NULL,      -- e.g. login_success, record_view, consent_revoke
  target_type  VARCHAR(30)  NULL,          -- e.g. patient, encounter, user
  target_id    INT UNSIGNED NULL,
  patient_id   INT UNSIGNED NULL,          -- patient involved, for "who viewed my records"
  ip_address   VARCHAR(45)  NULL,
  details      JSON         NULL,
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_logs_created  (created_at),
  INDEX idx_logs_patient  (patient_id, created_at),
  INDEX idx_logs_hospital (hospital_id, created_at),
  INDEX idx_logs_actor    (actor_type, actor_id, created_at)
) ENGINE=InnoDB;

-- ---------------------------------------------------------------
-- Login sessions (used by express-session's MySQL store in the login step)
-- ---------------------------------------------------------------

CREATE TABLE sessions (
  session_id  VARCHAR(128) COLLATE utf8mb4_bin NOT NULL PRIMARY KEY,
  expires     INT UNSIGNED NOT NULL,
  data        MEDIUMTEXT COLLATE utf8mb4_bin
) ENGINE=InnoDB;
