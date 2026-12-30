// Demo data for development and class demos.
// All hospitals, people and medical details are fictional.

const DEMO_PASSWORD = 'MediLink2026!';
const TEMP_PASSWORD = 'TempPass123'; // used by the accounts that must change their password on first login

const hospitals = [
  { code: 'SAMC', name: 'St. Aurelia Medical Center', address: '120 Mabini St., Quezon City, Metro Manila' },
  { code: 'BGH', name: 'Bayview General Hospital', address: '45 Roxas Blvd., Pasay City, Metro Manila' },
  { code: 'NCH', name: 'Northridge Community Hospital', address: '8 Rizal Ave. Ext., Caloocan City, Metro Manila' },
];

// hospital: hospital code, or null for the System Admin
// medical_id: PRC license number (made up here), required for doctors
const users = [
  { key: 'sysadmin', role: 'system_admin', hospital: null, full_name: 'System Administrator', email: 'sysadmin@medilink.test' },

  { key: 'samc_admin', role: 'hospital_admin', hospital: 'SAMC', full_name: 'Carmela Villanueva', email: 'admin.samc@medilink.test' },
  { key: 'dr_santos', role: 'doctor', hospital: 'SAMC', full_name: 'Dr. Roberto Santos', email: 'dr.santos@medilink.test', medical_id: '0098214' },
  { key: 'dr_lim', role: 'doctor', hospital: 'SAMC', full_name: 'Dr. Angela Lim', email: 'dr.lim@medilink.test', medical_id: '0112467' },
  { key: 'samc_staff', role: 'records_staff', hospital: 'SAMC', full_name: 'Jerome Castillo', email: 'staff.samc@medilink.test' },

  { key: 'bgh_admin', role: 'hospital_admin', hospital: 'BGH', full_name: 'Ramon Aquino', email: 'admin.bgh@medilink.test' },
  { key: 'dr_garcia', role: 'doctor', hospital: 'BGH', full_name: 'Dr. Patricia Garcia', email: 'dr.garcia@medilink.test', medical_id: '0087630' },
  { key: 'dr_mendoza', role: 'doctor', hospital: 'BGH', full_name: 'Dr. Luis Mendoza', email: 'dr.mendoza@medilink.test', medical_id: '0125093' },
  { key: 'bgh_staff', role: 'records_staff', hospital: 'BGH', full_name: 'Kristine Bautista', email: 'staff.bgh@medilink.test' },

  { key: 'nch_admin', role: 'hospital_admin', hospital: 'NCH', full_name: 'Teresa Navarro', email: 'admin.nch@medilink.test' },
  { key: 'dr_ramos', role: 'doctor', hospital: 'NCH', full_name: 'Dr. Eduardo Ramos', email: 'dr.ramos@medilink.test', medical_id: '0104358' },
  { key: 'dr_tan', role: 'doctor', hospital: 'NCH', full_name: 'Dr. Michelle Tan', email: 'dr.tan@medilink.test', medical_id: '0131746' },
  // This account still has its temporary password, to demo the forced password change
  { key: 'nch_staff', role: 'records_staff', hospital: 'NCH', full_name: 'Paolo Fernandez', email: 'staff.nch@medilink.test', temp: true },
];

// hospitals: where the patient is registered, and whether that hospital holds consent.
// consent: 'active' | 'revoked' | 'none'
const patients = [
  {
    key: 'juan', first_name: 'Juan', middle_name: 'Reyes', last_name: 'Dela Cruz', sex: 'male', birthdate: '1985-03-14',
    contact_number: '09171234567', email: 'juan.delacruz@example.com', address: 'Quezon City', philhealth: '12-345678901-2',
    registered_by: 'samc_staff',
    hospitals: [{ code: 'SAMC', consent: 'active', by: 'samc_staff' }, { code: 'BGH', consent: 'active', by: 'bgh_staff' }],
  },
  {
    key: 'maria', first_name: 'Maria', middle_name: 'Lopez', last_name: 'Santos', sex: 'female', birthdate: '1992-07-02',
    contact_number: '09181112233', email: 'maria.santos@example.com', address: 'Pasay City', philhealth: '03-210987654-1',
    registered_by: 'samc_staff',
    // Maria revoked BGH's access through the patient portal
    hospitals: [{ code: 'SAMC', consent: 'active', by: 'samc_staff' }, { code: 'BGH', consent: 'revoked', by: 'bgh_staff' }],
  },
  {
    key: 'jose', first_name: 'Jose', middle_name: null, last_name: 'Rizalino', sex: 'male', birthdate: '1958-11-23',
    contact_number: '09223334455', email: null, address: 'Pasay City', philhealth: null,
    registered_by: 'bgh_staff',
    hospitals: [{ code: 'BGH', consent: 'active', by: 'bgh_staff' }],
  },
  {
    key: 'ana', first_name: 'Ana', middle_name: 'Cruz', last_name: 'Gonzales', sex: 'female', birthdate: '2001-01-30',
    contact_number: '09334445566', email: 'ana.gonzales@example.com', address: 'Caloocan City', philhealth: '19-876543210-5',
    registered_by: 'nch_staff',
    // Registered at NCH without consent: NCH sees only its own records of Ana
    hospitals: [{ code: 'NCH', consent: 'none', by: 'nch_staff' }],
  },
  {
    key: 'pedro', first_name: 'Pedro', middle_name: 'Garcia', last_name: 'Manalo', sex: 'male', birthdate: '1970-05-09',
    contact_number: '09445556677', email: null, address: 'Caloocan City', philhealth: '07-111222333-4',
    registered_by: 'nch_staff',
    hospitals: [{ code: 'NCH', consent: 'active', by: 'nch_staff' }, { code: 'SAMC', consent: 'active', by: 'samc_staff' }],
  },
  {
    key: 'liza', first_name: 'Liza', middle_name: 'Torres', last_name: 'Aquino', sex: 'female', birthdate: '1988-09-17',
    contact_number: '09556667788', email: 'liza.aquino@example.com', address: 'Quezon City', philhealth: null,
    registered_by: 'samc_staff',
    hospitals: [{ code: 'SAMC', consent: 'active', by: 'samc_staff' }],
  },
  {
    key: 'carlo', first_name: 'Carlo', middle_name: null, last_name: 'Villareal', sex: 'male', birthdate: '2010-12-05',
    contact_number: '09667778899', email: null, address: 'Pasay City', philhealth: null,
    registered_by: 'bgh_staff',
    hospitals: [{ code: 'BGH', consent: 'active', by: 'bgh_staff' }, { code: 'NCH', consent: 'active', by: 'nch_staff' }],
  },
  {
    key: 'rosa', first_name: 'Rosa', middle_name: 'Diaz', last_name: 'Pascual', sex: 'female', birthdate: '1965-04-21',
    contact_number: '09778889900', email: null, address: 'Caloocan City', philhealth: '11-999888777-6',
    registered_by: 'nch_staff', tempAccount: true, // patient account still on its temporary password
    hospitals: [{ code: 'NCH', consent: 'active', by: 'nch_staff' }],
  },
];

// Visits with typed entries. doctor decides the owning hospital.
const encounters = [
  {
    patient: 'juan', doctor: 'dr_santos', visit_date: '2025-08-12 09:30:00', chief_complaint: 'Persistent headache and dizziness',
    notes: 'BP 150/95. Advised low-salt diet and home BP monitoring.',
    diagnoses: [{ description: 'Essential (primary) hypertension', icd10_code: 'I10' }],
    prescriptions: [{ drug_name: 'Amlodipine', dosage: '5 mg', frequency: 'Once daily', duration: '30 days', instructions: 'Take in the morning' }],
    treatments: [{ description: 'Blood pressure monitoring and lifestyle counseling.' }],
  },
  {
    patient: 'juan', doctor: 'dr_garcia', visit_date: '2026-02-03 14:00:00', chief_complaint: 'Cough and fever for 4 days',
    notes: 'Temp 38.4 C. Crackles on right lower lung. Reviewed SAMC history: on amlodipine.',
    diagnoses: [
      { description: 'Community-acquired pneumonia', icd10_code: 'J18.9' },
      // Entered by mistake and voided, to demo the "crossed out" history
      { description: 'Acute bronchitis', icd10_code: 'J20.9', voided: 'Wrong diagnosis entered; replaced by pneumonia after chest X-ray.' },
    ],
    prescriptions: [
      { drug_name: 'Amoxicillin-Clavulanate', dosage: '625 mg', frequency: 'Every 12 hours', duration: '7 days', instructions: 'Take after meals' },
      { drug_name: 'Paracetamol', dosage: '500 mg', frequency: 'Every 6 hours as needed', duration: '5 days', instructions: 'For fever above 37.8 C' },
    ],
    treatments: [{ description: 'Chest X-ray done. Nebulization once.' }],
  },
  {
    patient: 'maria', doctor: 'dr_lim', visit_date: '2026-01-20 10:15:00', chief_complaint: 'Prenatal check-up (16 weeks)',
    notes: 'Normal fetal heart tones. Continue prenatal vitamins.',
    diagnoses: [{ description: 'Supervision of normal pregnancy', icd10_code: 'Z34.9' }],
    prescriptions: [{ drug_name: 'Ferrous sulfate + Folic acid', dosage: '1 tablet', frequency: 'Once daily', duration: '90 days', instructions: null }],
    treatments: [],
  },
  {
    patient: 'maria', doctor: 'dr_mendoza', visit_date: '2025-11-05 16:40:00', chief_complaint: 'Sprained left ankle',
    notes: 'Twisted ankle while jogging. No fracture on X-ray.',
    diagnoses: [{ description: 'Sprain of left ankle', icd10_code: 'S93.4' }],
    prescriptions: [{ drug_name: 'Ibuprofen', dosage: '400 mg', frequency: 'Every 8 hours', duration: '5 days', instructions: 'Take with food' }],
    treatments: [{ description: 'Elastic bandage applied. RICE advised.' }],
  },
  {
    patient: 'jose', doctor: 'dr_garcia', visit_date: '2026-03-11 08:00:00', chief_complaint: 'Follow-up for diabetes',
    notes: 'FBS 168 mg/dL. HbA1c 7.9%.',
    diagnoses: [{ description: 'Type 2 diabetes mellitus without complications', icd10_code: 'E11.9' }],
    prescriptions: [{ drug_name: 'Metformin', dosage: '500 mg', frequency: 'Twice daily', duration: '90 days', instructions: 'Take with meals' }],
    treatments: [{ description: 'Diabetes education session.' }],
  },
  {
    patient: 'ana', doctor: 'dr_tan', visit_date: '2026-04-02 13:20:00', chief_complaint: 'Itchy rashes on both arms',
    notes: 'Started after using a new detergent.',
    diagnoses: [{ description: 'Allergic contact dermatitis', icd10_code: 'L23.9' }],
    prescriptions: [{ drug_name: 'Cetirizine', dosage: '10 mg', frequency: 'Once daily at night', duration: '7 days', instructions: null }],
    treatments: [],
  },
  {
    patient: 'pedro', doctor: 'dr_ramos', visit_date: '2025-12-15 11:00:00', chief_complaint: 'Chest discomfort on exertion',
    notes: 'ECG: no acute changes. Referred for stress test.',
    diagnoses: [{ description: 'Stable angina', icd10_code: 'I20.8' }],
    prescriptions: [{ drug_name: 'Aspirin', dosage: '80 mg', frequency: 'Once daily', duration: '30 days', instructions: 'Take after breakfast' }],
    treatments: [{ description: '12-lead ECG performed.' }],
  },
  {
    patient: 'pedro', doctor: 'dr_santos', visit_date: '2026-05-08 09:00:00', chief_complaint: 'Cardiology follow-up',
    notes: 'Stress test negative for ischemia. Continue aspirin.',
    diagnoses: [{ description: 'Stable angina, controlled', icd10_code: 'I20.8' }],
    prescriptions: [],
    treatments: [{ description: 'Treadmill stress test reviewed.' }],
  },
  {
    patient: 'liza', doctor: 'dr_lim', visit_date: '2026-06-19 15:30:00', chief_complaint: 'Annual physical exam',
    notes: 'All vitals normal.',
    diagnoses: [{ description: 'General adult medical examination', icd10_code: 'Z00.0' }],
    prescriptions: [],
    treatments: [],
  },
  {
    patient: 'carlo', doctor: 'dr_mendoza', visit_date: '2026-07-01 10:00:00', chief_complaint: 'Asthma attack',
    notes: 'Wheezing, SpO2 93%. Improved after nebulization.',
    diagnoses: [{ description: 'Asthma, unspecified', icd10_code: 'J45.9' }],
    prescriptions: [{ drug_name: 'Salbutamol inhaler', dosage: '100 mcg/puff', frequency: '2 puffs as needed', duration: '30 days', instructions: 'Use a spacer' }],
    treatments: [{ description: 'Salbutamol nebulization x2.' }],
  },
  {
    patient: 'rosa', doctor: 'dr_ramos', visit_date: '2026-08-25 14:45:00', chief_complaint: 'Knee pain when walking',
    notes: 'Bilateral knee crepitus.',
    diagnoses: [{ description: 'Primary osteoarthritis of both knees', icd10_code: 'M17.0' }],
    prescriptions: [{ drug_name: 'Celecoxib', dosage: '200 mg', frequency: 'Once daily', duration: '14 days', instructions: 'Take with food' }],
    treatments: [{ description: 'Referred to physical therapy.' }],
  },
];

module.exports = { DEMO_PASSWORD, TEMP_PASSWORD, hospitals, users, patients, encounters };
