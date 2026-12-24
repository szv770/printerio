-- Made-up data only. Run as postgres after the migrations.
create schema if not exists supabase_migrations;
create table supabase_migrations.schema_migrations (version text primary key, name text, statements text[]);
insert into supabase_migrations.schema_migrations (version, name) values ('0001', 'core_tables'), ('0065', 'print_presets');

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', format('00000000-0000-4000-8000-%s', lpad(i::text, 12, '0'))::uuid,
       'authenticated', 'authenticated', 'person' || i || '@example.test',
       '$2a$10$madeUpHashForTests000000000000000000000000000000000' || i, now(),
       jsonb_build_object('full_name', case i when 1 then 'Test Admin' when 2 then E'O''Brien "Q"\nsecond line\ttab \\ slash' else 'תלמיד לדוגמה ' || i end),
       now(), now()
from generate_series(1, 25) i;
insert into auth.identities (provider_id, user_id, identity_data, provider, created_at, updated_at)
select id::text, id, jsonb_build_object('sub', id::text, 'email', email), 'email', now(), now() from auth.users;

insert into public.organizations (id, name, slug) values ('10000000-0000-4000-8000-000000000001', 'Test School', 'test-school');
insert into public.organization_members (user_id, organization_id, role, status)
select id, '10000000-0000-4000-8000-000000000001', case when email = 'person1@example.test' then 'org_admin' else 'student' end, 'active' from public.profiles;
insert into public.printers (id, organization_id, name) values ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'Test printer');
insert into public.print_jobs (organization_id, created_by, printer_id, status, original_file_path, original_file_name,
  source_pdf_pages, file_size_bytes, estimated_printed_sides, estimated_physical_sheets)
select '10000000-0000-4000-8000-000000000001', id, '20000000-0000-4000-8000-000000000001', 'draft', 'org/x/jobs/' || id, 'worksheet ' || email || '.pdf',
  3, 1234, 3, 2 from public.profiles, generate_series(1, 40);
