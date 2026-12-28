import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

test("Safari packaging configures both targets and links Sparkle in the app", { skip: process.platform !== "darwin" }, async (t) => {
  // Run the installed Xcode converter without overwriting the checked-in project.
  const cwd = await mkdtemp(join(tmpdir(), "XVDL packaging "));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  for (const name of ["extension", "tools", "package.json"]) {
    await cp(join(root, name), join(cwd, name), { recursive: true });
  }
  execFileSync(process.execPath, ["tools/package-safari.mjs"], { cwd });

  const pkg = JSON.parse(await readFile(join(cwd, "package.json"), "utf8"));
  const project = "Safari/XVDL/XVDL.xcodeproj/project.pbxproj";
  const { objects, rootObject } = JSON.parse(execFileSync("plutil", ["-convert", "json", "-o", "-", project], { cwd }));
  const configurations = (owner) => objects[owner.buildConfigurationList].buildConfigurations.map((id) => objects[id]);
  const defaults = configurations(objects[rootObject]);
  const targets = objects[rootObject].targets.map((id) => objects[id]);
  for (const [name, bundleId] of [["XVDL", "com.realazy.xvdl"], ["XVDL Extension", "com.realazy.xvdl.Extension"]]) {
    const target = targets.find((item) => item.name === name);
    const configs = configurations(target);
    assert.deepEqual(configs.map((config) => config.name).sort(), ["Debug", "Release"]);
    for (const config of configs) {
      const inherited = defaults.find((item) => item.name === config.name).buildSettings;
      const settings = { ...inherited, ...config.buildSettings };
      assert.equal(settings.PRODUCT_BUNDLE_IDENTIFIER, bundleId);
      assert.equal(settings.MARKETING_VERSION, pkg.version);
      assert.equal(settings.CURRENT_PROJECT_VERSION, String(pkg.buildVersion));
      assert.equal(settings.MACOSX_DEPLOYMENT_TARGET, "15.0");
      assert.equal(settings.CODE_SIGN_ENTITLEMENTS, `${name}/${name}.entitlements`);
      assert.equal(settings.CODE_SIGN_INJECT_BASE_ENTITLEMENTS, "NO");
      assert.equal(settings.ENABLE_OUTGOING_NETWORK_CONNECTIONS, "YES");
    }
  }

  const app = targets.find((target) => target.name === "XVDL");
  const sparkle = app.packageProductDependencies?.find((id) => objects[id].productName === "Sparkle");
  assert.ok(sparkle, "XVDL needs the Sparkle package product");
  const frameworks = app.buildPhases.map((id) => objects[id]).find((phase) => phase.isa === "PBXFrameworksBuildPhase");
  assert.ok(frameworks.files.some((id) => objects[id].productRef === sparkle));
  assert.ok(objects[rootObject].packageReferences.some((id) => objects[id].repositoryURL === "https://github.com/sparkle-project/Sparkle"));
});
