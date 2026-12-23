-- An administrator may hold one office role as well (the owner's decision of 2026-12-23: in a small firm the owner is both).
-- `role` stays 'organization-admin', so every rule about administrators, the last-administrator rule included, is as it was;
-- `office_role` adds what that office role may do. It counts only beside 'organization-admin' (src/admission.ts), and is empty
-- for everyone when this runs: no one gains anything by it.
--
-- A column added, no table made again: a Worker from before it runs on unchanged, with every administrator still one.
ALTER TABLE memberships ADD COLUMN office_role TEXT CHECK (office_role IN ('management', 'finance', 'project-manager', 'sales'));
