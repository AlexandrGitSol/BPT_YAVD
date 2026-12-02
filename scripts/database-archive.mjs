import { spawn } from "node:child_process";
import { createReadStream, createWriteStream } from "node:fs";
import { link, mkdtemp, rm, rmdir } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import pg from "pg";

const [action, file, target] = process.argv.slice(2);
if (!["backup", "restore"].includes(action) || !file) throw new Error("Укажите backup <файл> или restore <файл> <имя новой базы>.");
const url = new URL(process.env.DATABASE_URL);
const database = decodeURIComponent(url.pathname.slice(1));
const user = decodeURIComponent(url.username);
const env = { ...process.env, PGPASSWORD: decodeURIComponent(url.password) };
const native = process.env.PG_BIN;
const archive = resolve(file);
function postgresTool(tool, args) {
  const cmd = native ? join(native, process.platform === "win32" ? tool + ".exe" : tool) : "docker";
  const connection = ["-h", native ? url.hostname : "127.0.0.1", "-p", native ? url.port || "5432" : "5432", "-U", user];
  if (!native && !["localhost","127.0.0.1"].includes(url.hostname)) throw new Error("Для удалённой базы укажите PG_BIN.");
  const params = native ? [...connection, ...args] : ["exec","-i","--env","PGPASSWORD",process.env.BPT_PG_CONTAINER || "skyline-pg",tool,...connection,...args];
  const child = spawn(cmd, params, { env, windowsHide: true, stdio: ["pipe","pipe","inherit"] });
  const done = new Promise((ok, fail) => {
    child.once("error", fail);
    child.once("close", code => code === 0 ? ok() : fail(new Error(tool + " завершился с кодом " + code)));
  });
  return { child, done };
}
if (action === "backup") {
  const temp = await mkdtemp(join(dirname(archive), ".bpt-backup-"));
  const partial = join(temp, "archive");
  try {
    const { child, done } = postgresTool("pg_dump", ["--format=custom", "--no-owner", "--no-acl", "-d", database]);
    child.stdin.end();
    await Promise.all([done, pipeline(child.stdout, createWriteStream(partial, { flags: "wx", mode: 0o600 }))]);
    await link(partial, archive);
    console.log("Создана копия " + basename(archive));
  } finally { await rm(partial, { force: true }); await rmdir(temp); }
} else {
  if (!target || !/^[a-z][a-z0-9_]{0,62}$/.test(target) || target === database) throw new Error("Укажите новое имя базы для восстановления.");
  const input = createReadStream(archive);
  await new Promise((ok, fail) => { input.once("open", ok); input.once("error", fail); });
  const adminUrl = new URL(url); adminUrl.pathname = "/postgres";
  const client = new pg.Client({ connectionString: adminUrl.href });
  try {
    await client.connect();
    await client.query('CREATE DATABASE "' + target + '" TEMPLATE template0');
    const { child, done } = postgresTool("pg_restore", ["--single-transaction","--exit-on-error","--no-owner","--no-acl","-d",target]);
    child.stdout.resume();
    await Promise.all([done, pipeline(input, child.stdin)]);
    console.log("Копия восстановлена в " + target);
  } finally { input.destroy(); await client.end(); }
}
