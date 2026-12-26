import test from "node:test";
import assert from "node:assert/strict";
import {
  LocalConfigService,
  isPathBlockedByState,
  parseXpkmConfigYaml,
  privacyStatus,
  resolveVaultConfigs,
  YamlConfigSyntaxError,
} from "../src/services/local-config.ts";

test("privacy indicators distinguish the current vault, loading and failed policy", () => {
  const open = resolveVaultConfigs({localExists: true, localYaml: "vault:\n  blocked_paths: []"});
  const restricted = resolveVaultConfigs({localExists: true, localYaml: "vault:\n  blocked_paths: [life, study/a]"});
  const broken = resolveVaultConfigs({localExists: true, localReadError: "unavailable"});
  assert.equal(privacyStatus(open, false), "核对阻断中");
  assert.equal(privacyStatus(open, true), "全域");
  assert.equal(privacyStatus(restricted, true), "已阻断 2 项");
  assert.equal(privacyStatus(broken, true), "配置异常，已阻断");
});

test("parseXpkmConfigYaml supports inline arrays with quotes, slashes, and comments", () => {
  const yaml = `
schema_version: 1
vault:
  root: ""
  blocked_paths: ["life", 'infra/home-lab/', "work\\\\secret"] # private on company PC
  exclude_dirs: [".obsidian", "@local"]
`;
  const parsed = parseXpkmConfigYaml(yaml);
  assert.equal(parsed.hasExplicitBlockedPaths, true);
  assert.deepEqual(parsed.blockedPaths, ["life", "infra/home-lab", "work/secret"]);
  assert.deepEqual(parsed.excludeDirs, [".obsidian", "@local"]);
});

test("parseXpkmConfigYaml supports multi-line - item lists and flow objects", () => {
  const multiLine = `
vault:
  layout_mode: "strict"
  blocked_paths:
    - life # personal life
    - "infra/home-lab"
    - 'work/project-x/'
home:
  exclude_brains:
    - life
`;
  const parsed = parseXpkmConfigYaml(multiLine);
  assert.equal(parsed.layoutMode, "strict");
  assert.deepEqual(parsed.blockedPaths, ["life", "infra/home-lab", "work/project-x"]);
  assert.deepEqual(parsed.homeExcludeBrains, ["life"]);

  const flow = `vault: { blocked_paths: ["life", "work"] } # inline flow`;
  const parsedFlow = parseXpkmConfigYaml(flow);
  assert.deepEqual(parsedFlow.blockedPaths, ["life", "work"]);

  // Empty `{}` or comment-only `@local/config.yaml` (as scaffolded by `xpkm init`) must NOT trigger Fail-Closed or erase shared blocked_paths
  const emptyFlowLocal = resolveVaultConfigs({
    sharedExists: true,
    sharedYaml: `vault:\n  blocked_paths: ["life"]`,
    localExists: true,
    localYaml: `# Local machine overrides\n# vault:\n#   blocked_paths: ["life"]\n{}\n`,
  });
  assert.equal(emptyFlowLocal.failClosed, false);
  assert.equal(emptyFlowLocal.errorMessage, null);
  assert.deepEqual(emptyFlowLocal.blockedPaths, ["life"]);

  const commentOnlyLocal = resolveVaultConfigs({
    sharedExists: true,
    sharedYaml: `vault:\n  blocked_paths: ["life"]`,
    localExists: true,
    localYaml: `# Local machine overrides\n`,
  });
  assert.equal(commentOnlyLocal.failClosed, false);
  assert.deepEqual(commentOnlyLocal.blockedPaths, ["life"]);

  // Round-5 #139: top-level and nested home_brains + _local/config.yaml override
  const resolved = resolveVaultConfigs({
    sharedExists: true,
    sharedYaml: `home_brains: [infra, study, work, shared, life, inbox]\nhome_exclude_brains: [meta]`,
    localExists: true,
    localYaml: `home:\n  brains:\n    - work\n    - study\n    - infra`,
  });
  assert.equal(resolved.failClosed, false);
  assert.deepEqual(resolved.homeBrains, ["work", "study", "infra"]);
  assert.deepEqual(resolved.homeExcludeBrains, ["meta"]);
});

test("parseXpkmConfigYaml throws YamlConfigSyntaxError on corrupt syntax or traversal", () => {
  assert.throws(() => parseXpkmConfigYaml(`vault:\n  blocked_paths: ["life"`), YamlConfigSyntaxError);
  assert.throws(() => parseXpkmConfigYaml(`vault:\n  blocked_paths: "life"`), YamlConfigSyntaxError);
  assert.throws(() => parseXpkmConfigYaml(`vault:\n\tblocked_paths: []`), YamlConfigSyntaxError);
  assert.throws(() => parseXpkmConfigYaml(`vault:\n  blocked_paths: ["../escape"]`), YamlConfigSyntaxError);
  assert.throws(() => parseXpkmConfigYaml(`vault:\n  blocked_paths:\n    - "unclosed`), YamlConfigSyntaxError);
});

test("sync history and staging copies stay out of vault content even without exclusions", () => {
  const open = { blockedPaths: [], failClosed: false };
  for (const path of [".stversions/work/old.md", "work/.STFOLDER/id", "img.png.~#0", "work/.syncthing.file.tmp", "~syncthing~file.tmp"]) {
    assert.equal(isPathBlockedByState(path, open), true, path);
  }
  assert.equal(isPathBlockedByState("work/.stversions-old.md", open), false);
  const restricted = { ...open, blockedPaths: ["work/private"] };
  assert.equal(isPathBlockedByState("@local/backups/navigation/old.md", restricted), true);
  assert.equal(isPathBlockedByState("@local/config.yaml", restricted), false);
});

test("resolveVaultConfigs enforces Fail-Closed when @local/config.yaml has corrupt syntax or read error", () => {
  const corrupt = resolveVaultConfigs({
    sharedYaml: `vault:\n  blocked_paths: []`,
    localExists: true,
    localYaml: `vault:\n  blocked_paths: [corrupt`,
  });
  assert.equal(corrupt.failClosed, true);
  assert.ok(corrupt.errorMessage?.includes("@local/config.yaml syntax error"));

  // Under Fail-Closed, ALL content paths are conservatively blocked, except config files to allow repair
  assert.equal(isPathBlockedByState("work/diary/2026-12/2026-12-23.md", corrupt), true);
  assert.equal(isPathBlockedByState("life/diary.md", corrupt), true);
  assert.equal(isPathBlockedByState("infra/nas.md", corrupt), true);
  assert.equal(isPathBlockedByState("@local/config.yaml", corrupt), false);
  assert.equal(isPathBlockedByState("@config/config.yaml", corrupt), false);

  const ioErr = resolveVaultConfigs({
    sharedYaml: null,
    localExists: true,
    localReadError: "EACCES permission denied",
  });
  assert.equal(ioErr.failClosed, true);
  assert.equal(isPathBlockedByState("study/ai/llm.md", ioErr), true);
});

test("isPathBlockedByState enforces case-insensitive segment boundary & @raw/<blocked> matching", () => {
  const state = resolveVaultConfigs({
    sharedYaml: `vault:\n  blocked_paths: []`,
    localExists: true,
    localYaml: `vault:\n  blocked_paths:\n    - "life"\n    - "infra/home-lab"`,
  });
  assert.equal(state.failClosed, false);

  assert.equal(isPathBlockedByState("life", state), true);
  assert.equal(isPathBlockedByState("Life/diary/2026-12/2026-12-23.md", state), true);
  assert.equal(isPathBlockedByState("LIFE\\health\\2026.md", state), true);
  assert.equal(isPathBlockedByState("@raw/life/clip-1.md", state), true);
  assert.equal(isPathBlockedByState("_raw/life/clip-1.md", state), true);
  assert.equal(isPathBlockedByState("Infra/Home-Lab/nas.md", state), true);

  // Segment boundary: "life" must NOT block "lifestyle", "infra/home-lab" must NOT block "infra/ai-services"
  assert.equal(isPathBlockedByState("lifestyle/notes.md", state), false);
  assert.equal(isPathBlockedByState("infra/ai-services/d3-nano.md", state), false);
  assert.equal(isPathBlockedByState("work/diary/2026-12/2026-12-23.md", state), false);

  // Traversal segments always blocked
  assert.equal(isPathBlockedByState("work/../life/secret.md", state), true);
  // Canonical dot-segment normalization inside @raw/ mirrors (`@raw/clips/./life/...`)
  assert.equal(isPathBlockedByState("@raw/clips/./life/secret.md", state), true);
  assert.equal(isPathBlockedByState("./Life/./diary.md", state), true);
});

test("parseXpkmConfigYaml handles quoted keys, Unicode escapes, and fails closed on subtle YAML bypasses", () => {
  const quotedAndUnicode = parseXpkmConfigYaml(
    `vault: { "blocked_paths": ["\\u006cife", "infra/home-lab"] }`,
  );
  assert.deepEqual(quotedAndUnicode.blockedPaths, ["life", "infra/home-lab"]);

  // Empty/null blocked_paths without [] must Fail-Closed rather than silently clearing
  assert.throws(() => parseXpkmConfigYaml(`vault:\n  blocked_paths:\nhome:\n  exclude_brains: []`), YamlConfigSyntaxError);
  // Duplicate blocked_paths key must Fail-Closed
  assert.throws(
    () => parseXpkmConfigYaml(`vault:\n  blocked_paths: ["life"]\n  blocked_paths: []`),
    YamlConfigSyntaxError,
  );
  // Mapping inside list item (`- foo: bar`) or null/boolean scalar must Fail-Closed
  assert.throws(() => parseXpkmConfigYaml(`vault:\n  blocked_paths:\n    - foo: bar`), YamlConfigSyntaxError);
  assert.throws(() => parseXpkmConfigYaml(`vault:\n  blocked_paths:\n    - null`), YamlConfigSyntaxError);
  // Multi-document YAML must Fail-Closed
  assert.throws(() => parseXpkmConfigYaml(`vault:\n  blocked_paths: ["life"]\n---\nvault:\n  blocked_paths: []`), YamlConfigSyntaxError);

  // Shared config read error also fails closed and errorMessage never leaks raw path tokens
  const sharedErr = resolveVaultConfigs({
    sharedExists: true,
    sharedReadError: "EIO",
    localExists: false,
  });
  assert.equal(sharedErr.failClosed, true);

  const secretErr = resolveVaultConfigs({
    localExists: true,
    localYaml: `vault:\n  blocked_paths: ["super-secret-codename"`,
  });
  assert.equal(secretErr.failClosed, true);
  assert.equal(secretErr.errorMessage?.includes("super-secret-codename"), false);

  // Structural section validation: vault: [] / vault: "str" / vault list / empty vault: must Fail-Closed
  assert.throws(() => parseXpkmConfigYaml(`vault: []`), YamlConfigSyntaxError);
  assert.throws(() => parseXpkmConfigYaml(`vault: "wrong"`), YamlConfigSyntaxError);
  assert.throws(() => parseXpkmConfigYaml(`vault:\n  - item`), YamlConfigSyntaxError);
  assert.throws(() => parseXpkmConfigYaml(`vault:\nother: 1`), YamlConfigSyntaxError);
  assert.throws(() => parseXpkmConfigYaml(`home: []`), YamlConfigSyntaxError);
  assert.throws(
    () => parseXpkmConfigYaml(`home: { exclude_brains: ["life" }`),
    YamlConfigSyntaxError,
    "Malformed inner flow bracket under home: must Fail-Closed",
  );
});

test("containsBlockedReference catches Markdown links with trailing ) or #anchor without false-positiving prose", async () => {
  const fakeApp = {
    vault: {
      adapter: {
        async exists(p: string) {
          return p === "@local/config.yaml";
        },
        async read() {
          return `vault:\n  blocked_paths: ["life", "work/secret-plan.md"]\n`;
        },
      },
    },
  } as unknown as ConstructorParameters<typeof LocalConfigService>[0];
  const svc = new LocalConfigService(fakeApp);
  await svc.reload(false);

  assert.equal(svc.containsBlockedReference("[机密方案](work/secret-plan.md)"), true);
  assert.equal(svc.containsBlockedReference("[机密章节](./work/secret-plan.md#phase-2)"), true);
  assert.equal(svc.containsBlockedReference("[私人域](life)"), true);
  assert.equal(svc.containsBlockedReference("## life"), true);
  assert.equal(svc.containsBlockedReference("Battery life optimization in rendering"), false);
});

test("mirror protected folders and individual notes to M9 attachments on policy changes", async () => {
  let yaml = "vault:\n  blocked_paths: []";
  const svc = new LocalConfigService({
    vault: { adapter: {
      async exists(p: string) { return p === "@local/config.yaml"; },
      async read() { return yaml; },
    } },
  } as unknown as ConstructorParameters<typeof LocalConfigService>[0]);
  const image = "@attachments/work/client/plan/图.drawio.svg";
  const other = "@attachments/work/client-public/plan/图.drawio.svg";
  await svc.reload();
  assert.equal(svc.isPathBlocked(image), false);
  yaml = "vault:\n  blocked_paths: [work/client, study/demo/article.md]";
  const reload = svc.reload();
  assert.equal(svc.isPathBlocked(other), true, "deny while the policy is changing");
  await reload;
  assert.equal(svc.isPathBlocked(image), true);
  assert.equal(svc.isPathBlocked("@attachments\\Work\\Client\\plan\\a.png"), true);
  assert.equal(svc.isPathBlocked("@raw/files/work/client/source.html"), true);
  assert.equal(svc.isPathBlocked("@attachments/study/demo/article"), true);
  assert.equal(svc.isPathBlocked("@attachments/study/demo/article/a.png"), true);
  assert.equal(svc.isPathBlocked("@attachments/study/demo/article-2/a.png"), false);
  assert.equal(svc.isPathBlocked("@attachments/shared/a.png"), false);
  assert.equal(svc.isPathBlocked(other), false);
  assert.equal(svc.containsBlockedReference("50% ![图](%40attachments/work%2Fclient/plan/a.png)"), true);
  assert.equal(svc.containsBlockedReference("app://local/vault/%40attachments/study/demo/article/a.png?123"), true);
  assert.equal(svc.containsBlockedReference(other), false);
  yaml = "vault:\n  blocked_paths: []";
  await svc.reload();
  assert.equal(svc.isPathBlocked(image), false);
});

test("LocalConfigService synchronously blocks access during in-flight reload window", async () => {
  let releaseRead!: () => void;
  const readGate = new Promise<void>((r) => {
    releaseRead = r;
  });
  let currentLocalYaml = `vault:\n  blocked_paths: []\n`;
  let gateNextRead = false;

  const fakeApp = {
    vault: {
      adapter: {
        async exists(p: string) {
          return p === "@local/config.yaml";
        },
        async read(_p: string) {
          if (gateNextRead) await readGate;
          return currentLocalYaml;
        },
      },
    },
  } as unknown as ConstructorParameters<typeof LocalConfigService>[0];

  const svc = new LocalConfigService(fakeApp);
  await svc.reload(false);
  assert.equal(svc.isPathBlocked("secret/note.md"), false);

  currentLocalYaml = `vault:\n  blocked_paths: ["secret"]\n`;
  gateNextRead = true;
  const reloadPromise = svc.reload(false);
  assert.equal(svc.isReloading(), true);
  assert.equal(svc.isReady(), false);
  assert.equal(svc.isPathBlocked("secret/note.md"), true, "Blocked synchronously while reload is in-flight!");

  releaseRead();
  await reloadPromise;
  assert.equal(svc.isReady(), true);
  assert.equal(svc.isPathBlocked("secret/note.md"), true);
  assert.equal(svc.isPathBlocked("work/note.md"), false);

  // Overlapping reloads: onChange fires synchronously on start (isReady=false) and only settles once BOTH reloads finish!
  let releaseSecond!: () => void;
  const secondGate = new Promise<void>((r) => {
    releaseSecond = r;
  });
  let readCallCount = 0;
  const overlapApp = {
    vault: {
      adapter: {
        async exists(p: string) {
          return p === "@local/config.yaml";
        },
        async read(_p: string) {
          readCallCount++;
          if (readCallCount === 3) await secondGate;
          return `vault:\n  blocked_paths: ["secret"]\n`;
        },
      },
    },
  } as unknown as ConstructorParameters<typeof LocalConfigService>[0];

  const svc2 = new LocalConfigService(overlapApp);
  await svc2.reload(false);
  const readySnapshots: boolean[] = [];
  svc2.onChange(() => {
    readySnapshots.push(svc2.isReady());
  });

  const r1 = svc2.reload(false);
  const r2 = svc2.reload(false);
  assert.deepEqual(readySnapshots, [false], "Synchronous start event fired once with isReady=false");
  await r1;
  assert.equal(svc2.isReady(), false, "Still reloading while r2 is in-flight");
  assert.deepEqual(readySnapshots, [false], "Settled event not prematurely emitted while r2 is still pending");
  releaseSecond();
  await r2;
  assert.equal(svc2.isReady(), true);
  assert.deepEqual(readySnapshots, [false, true], "Settled event emitted with isReady=true after final reload");
});
