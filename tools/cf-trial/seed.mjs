// Made-up data for the LOCAL trial database only: two schools, an admin and a member in each, a printer and eight jobs.
import { execFileSync } from "node:child_process";

const SERVICE = process.env.SERVICE_KEY;
const psql = (sql) =>
  execFileSync("docker", ["exec", "-i", "-e", "PGPASSWORD=localtrialpw", "p1cf-db", "psql", "-q", "-At", "-h", "localhost", "-U", "supabase_admin", "-d", "postgres", "-v", "ON_ERROR_STOP=1"], { input: sql }).toString().trim();

async function user(email) {
  const r = await fetch("http://127.0.0.1:58321/auth/v1/admin/users", {
    method: "POST",
    headers: { apikey: SERVICE, authorization: `Bearer ${SERVICE}`, "content-type": "application/json" },
    body: JSON.stringify({ email, email_confirm: true }),
  });
  const body = await r.json();
  if (!body.id) throw new Error(JSON.stringify(body));
  return body.id;
}

for (const [letter, name, slug] of [["a", "Aspen Test School", "aspen-test"], ["b", "Birch Test School", "birch-test"]]) {
  const L = letter.toUpperCase();
  const org = psql(`insert into organizations(name,slug) values('${name}','${slug}') returning id`);
  psql(`insert into organization_settings(organization_id) values('${org}') on conflict do nothing`);
  const admin = await user(`admin-${letter}@example.test`);
  const member = await user(`member-${letter}@example.test`);
  psql(`insert into profiles(id,email) values('${admin}','admin-${letter}@example.test'),('${member}','member-${letter}@example.test') on conflict do nothing;
    update profiles set display_name = case id when '${admin}' then 'Admin ${L}' else 'Member ${L}' end where id in ('${admin}','${member}');
    insert into organization_members(user_id,organization_id,role,status) values('${admin}','${org}','org_admin','active'),('${member}','${org}','student','active')`);
  const printer = psql(`insert into printers(organization_id,name,location) values('${org}','Copier ${L}','Office ${L}') returning id`);
  const agent = psql(`insert into agents(organization_id,name,status,last_seen_at) values('${org}','Server ${L}','active',now()) returning id`);
  const profile = psql(`insert into printer_profiles(printer_id,agent_id,key,label,windows_queue_name,is_default) values('${printer}','${agent}','standard','Standard ${L}','Q-${letter}',true) returning id`);
  const statuses = ["completed", "completed", "pending_approval", "pending_approval", "cancelled", "failed", "approved", "completed"];
  statuses.forEach((status, i) => {
    const n = i + 1;
    psql(`insert into print_jobs(organization_id,created_by,printer_id,printer_profile_id,status,original_file_path,original_file_name,source_pdf_pages,file_size_bytes,copies,color_mode,duplex,paper_size,estimated_printed_sides,estimated_physical_sheets,policy_action,completed_at)
      values('${org}','${n % 2 ? member : admin}','${printer}','${profile}','${status}','org/${org}/jobs/x${n}/original.pdf','School ${L} worksheet ${n}.pdf',${n},12345,1,'bw',false,'letter',${n},${n},'allow',${status === "completed" ? "now()" : "null"})`);
  });
}
console.log("seeded: admin-a@, member-a@, admin-b@, member-b@ (example.test)");
