// Waits up to 60 s for the database in OMNIE_TEST_DATABASE_URL to answer a query, then exits 0, or 1 with
// the last error. Used by CI before the database tests.
import postgres from "postgres";

const url = process.env.OMNIE_TEST_DATABASE_URL;
if (!url) {
  console.error("OMNIE_TEST_DATABASE_URL is not set");
  process.exit(1);
}

let last = "";
for (let attempt = 1; attempt <= 60; attempt++) {
  const sql = postgres(url, { max: 1, connect_timeout: 2, onnotice: () => {} });
  try {
    const [row] = await sql<{ version: string }[]>`select current_setting('server_version') as version`;
    console.log(`PostgreSQL ${row?.version} answered after ${attempt} attempt(s)`);
    await sql.end();
    process.exit(0);
  } catch (err) {
    last = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    await sql.end({ timeout: 1 }).catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}
console.error(`PostgreSQL did not answer within 60 s. Last error: ${last}`);
process.exit(1);
