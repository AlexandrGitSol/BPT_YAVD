import { Client } from "pg";

const databaseNames = [process.env.DATABASE_URL, process.env.TEST_DATABASE_URL, process.env.SHADOW_DATABASE_URL]
  .map((value) => new URL(value).pathname.slice(1));

const adminUrl = process.env.POSTGRES_ADMIN_URL ?? (() => {
  const url = new URL(process.env.DATABASE_URL);
  url.pathname = "/postgres";
  return url.toString();
})();

function assertSafeDatabaseName(name) {
  if (!/^[a-z][a-z0-9_]*$/.test(name)) {
    throw new Error(`Unsafe database name: ${name}`);
  }
}

async function main() {
  const client = new Client({ connectionString: adminUrl });
  await client.connect();

  try {
    for (const databaseName of databaseNames) {
      assertSafeDatabaseName(databaseName);

      const existing = await client.query(
        "select 1 from pg_database where datname = $1",
        [databaseName],
      );

      if (existing.rowCount) {
        console.log(`Database already exists: ${databaseName}`);
        continue;
      }

      await client.query(`create database ${databaseName}`);
      console.log(`Created database: ${databaseName}`);
    }
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

