-- Add 'hr' and 'accountant' roles to the public.app_role enum
-- Note: Kept in its own migration without referencing the new enum values in DDL/DML
-- so PostgreSQL executes ALTER TYPE ADD VALUE safely.
ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'hr';
ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'accountant';
