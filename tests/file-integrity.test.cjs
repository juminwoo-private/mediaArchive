const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const test = require("node:test");
const { modules } = require("./helpers.cjs");

test("integrity retains the first digest, finds equal content, and detects same-size changes", async t => {
  const temp = await fs.realpath(os.tmpdir());
  const folder = await fs.mkdtemp(path.join(temp, "archive-integrity-"));
  t.after(() => fs.rm(folder, { recursive: true, force: true }));
  const rows = [
    { id: "a", title: "First", filePath: path.join(folder, "one.mp4") },
    { id: "b", title: "Second", filePath: path.join(folder, "two.mp4") },
    { id: "c", title: "Private", filePath: path.join(folder, "private.mp4"), isHidden: true },
    { id: "d", title: "Web", filePath: "https://example.com/media.mp4" },
    { id: "e", title: "Outside", filePath: path.join(temp, "outside.mp4") },
  ];
  await fs.writeFile(rows[0].filePath, "abc");
  await fs.writeFile(rows[1].filePath, "abc");
  await fs.writeFile(rows[2].filePath, "abc");
  const baseline = new Map();
  const find = ({ where }) => rows.filter(row => {
    if (typeof where.id === "string" && row.id !== where.id) return false;
    if (where.filePath && row.filePath !== where.filePath) return false;
    return where.AND.every(filter => {
      if (filter.isHidden === false) return !row.isHidden;
      if (filter.id?.gt) return row.id > filter.id.gt;
      if (filter.id?.in) return filter.id.in.includes(row.id);
      return true;
    });
  });
  const prisma = {
    media: { findMany: async args => find(args), findFirst: async args => find(args)[0], count: async () => 4 },
    settings: {
      findUnique: async ({ where }) => where.key === "DOWNLOAD_PATH" ? { value: folder } : baseline.get(where.key),
      create: async ({ data }) => baseline.set(data.key, data),
    },
    $transaction: async action => action(prisma),
  };
  const load = modules({
    "@/lib/prisma": { prisma },
    "@/lib/media-files": { PUBLIC_MEDIA_DIR: folder, resolveMediaPath: file => file },
    "@/lib/media-visibility": { visibleMediaWhere: user => user.secretMode ? {} : { isHidden: false } },
  });
  const { scanFileIntegrity } = load("lib/file-integrity.ts");
  const scan = (signal, report) => scanFileIntegrity({ id: "admin", role: "ADMIN" }, signal ?? new AbortController().signal, report);
  const progress = [];
  const initial = await scan(undefined, value => progress.push(value));
  assert.equal(initial.scanned, 3);
  assert.equal(initial.baselines, 2);
  assert.deepEqual(initial.counts, { missing: 0, unreadable: 1, changed: 0, duplicate: 2 });
  assert.equal(baseline.has("INTEGRITY:c"), false);
  assert.ok(!JSON.stringify(initial).includes(folder));
  assert.deepEqual(progress, [25, 50, 75, 100]);

  await fs.writeFile(rows[0].filePath, "xyz");
  await fs.unlink(rows[1].filePath);
  const changed = await scan();
  assert.equal(changed.baselines, 0);
  assert.deepEqual(changed.counts, { missing: 1, unreadable: 1, changed: 1, duplicate: 0 });
  assert.equal(baseline.get("INTEGRITY:a").value, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  assert.deepEqual(changed.findings.find(finding => finding.id === "a"), { id: "a", title: "First", problems: ["changed"] });

  const stop = new AbortController();
  stop.abort();
  assert.equal((await scan(stop.signal)).canceled, true);
});

test("only a matching administrator and privacy context can stop an active scan", async () => {
  let user = { id: "owner", role: "ADMIN", secretMode: true };
  let signal;
  let started;
  const ready = new Promise(resolve => { started = resolve; });
  const load = modules({
    "@/lib/api-auth": { getSessionUser: async () => user, forbidden: () => new Response(null, { status: 403 }) },
    "@/lib/background-work": { observeWork: (_, __, action) => action() },
    "@/lib/file-integrity": {
      scanFileIntegrity: (_, abort) => new Promise(resolve => {
        signal = abort;
        signal.addEventListener("abort", () => resolve({ canceled: true }), { once: true });
        started();
      }),
    },
  });
  const route = load("app/api/library/integrity/route.ts");
  const id = "a".repeat(32);
  const start = () => route.POST(new Request("http://local/integrity", { method: "POST", body: JSON.stringify({ id }) }));
  const pending = start();
  await ready;
  assert.equal((await start()).status, 409);
  const stop = () => route.DELETE(new Request(`http://local/integrity?id=${id}`, { method: "DELETE" }));
  user = { ...user, secretMode: false };
  assert.equal((await stop()).status, 204);
  assert.equal(signal.aborted, false);
  user = { ...user, secretMode: true, id: "other" };
  await stop();
  assert.equal(signal.aborted, false);
  user = { ...user, id: "owner" };
  const stopped = await stop();
  assert.equal(stopped.status, 204);
  assert.deepEqual(await (await pending).json(), { canceled: true });
});
