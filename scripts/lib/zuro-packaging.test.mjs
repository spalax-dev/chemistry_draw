// Contract tests for the Zuro packaging identity (US-002, ADR 0016).
//
// The product ships as Zuro under `dev.spalax.zuro`: package/binary `zuro`,
// desktop entry `dev.spalax.zuro.desktop`, and `/usr/lib/zuro`. Repository and
// model URLs, licenses and Ketcher/Indigo/model attribution stay unchanged.
// These tests read the real packaging files; they never build a package or
// launch the app.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function read(relativePath) {
  return readFileSync(path.join(ROOT, relativePath), "utf8");
}

const LEGACY_IDENTITY = /chemistry-draw|Chemistry Draw|ChemistryDraw/;

test("PKGBUILD packages Zuro while preserving repository and license attribution", () => {
  const pkgbuild = read("PKGBUILD");

  assert.match(pkgbuild, /^pkgname=zuro$/m, "pkgname must be zuro");
  assert.match(
    pkgbuild,
    /^url="https:\/\/github\.com\/spalax-dev\/chemistry_draw"$/m,
    "the repository URL stays unchanged",
  );
  assert.match(pkgbuild, /^license=\('Apache-2\.0'\)$/m, "the license stays Apache-2.0");
  assert.match(pkgbuild, /cargo build --release -p zuro/, "the Tauri crate to build is zuro");
  assert.match(
    pkgbuild,
    /install -Dm755 "target\/release\/zuro" "\$\{dest\}\/zuro"/,
    "the installed binary is target/release/zuro",
  );
  assert.match(
    pkgbuild,
    /local dest="\$\{pkgdir\}\/usr\/lib\/\$\{pkgname\}"/,
    "the payload lives under /usr/lib/zuro",
  );
  assert.match(
    pkgbuild,
    /\/usr\/share\/applications\/dev\.spalax\.zuro\.desktop/,
    "the desktop entry is dev.spalax.zuro.desktop",
  );
  assert.match(pkgbuild, /^Name=Zuro$/m, "the desktop name is Zuro");
  assert.match(
    pkgbuild,
    /^Exec=\/usr\/lib\/zuro\/zuro$/m,
    "the desktop Exec points at /usr/lib/zuro/zuro",
  );
  assert.match(pkgbuild, /^Icon=zuro$/m, "the desktop icon is zuro");
  assert.doesNotMatch(pkgbuild, LEGACY_IDENTITY, "PKGBUILD must not keep the old identity");
});

test("make-appimage.sh assembles a Zuro AppDir and artifact", () => {
  const script = read("scripts/make-appimage.sh");

  assert.match(script, /target\/release\/zuro/, "the Tauri binary is target/release/zuro");
  assert.match(script, /\/usr\/lib\/zuro\/lib\/linux-x86_64/, "libraries live under /usr/lib/zuro");
  assert.match(script, /\/usr\/share\/applications\/dev\.spalax\.zuro\.desktop/);
  assert.match(script, /^Name=Zuro$/m);
  assert.match(script, /^Exec=zuro$/m);
  assert.match(script, /^Icon=zuro$/m);
  assert.match(script, /zuro_\$\{VERSION\}_amd64\.AppImage/);
  assert.doesNotMatch(script, LEGACY_IDENTITY);
});

test("AppImageBuilder.yml declares the Zuro identity and output name", () => {
  const recipe = read("scripts/appimage/AppImageBuilder.yml");

  assert.match(recipe, /^\s*id: dev\.spalax\.zuro$/m);
  assert.match(recipe, /^\s*name: zuro$/m);
  assert.match(recipe, /^\s*icon: zuro$/m);
  assert.match(recipe, /^\s*exec: usr\/bin\/zuro$/m);
  assert.match(recipe, /dev\.spalax\.zuro\.desktop/);
  assert.match(recipe, /Name=Zuro/);
  assert.match(recipe, /Exec=zuro/);
  assert.match(recipe, /Icon=zuro/);
  assert.match(recipe, /file_name: "build\/packages\/zuro_\{\{ VERSION \}\}_amd64\.AppImage"/);
  assert.match(recipe, /\/usr\/lib\/zuro\/lib\/linux-x86_64/);
  assert.match(recipe, /\/tmp\/zuro-webkit/);
  assert.doesNotMatch(recipe, LEGACY_IDENTITY);
});

test("verify-appimage.sh checks the zuro binary", () => {
  const script = read("scripts/verify-appimage.sh");

  assert.match(script, /"usr\/bin\/zuro"/, "the real Tauri ELF is usr/bin/zuro");
  assert.doesNotMatch(script, LEGACY_IDENTITY);
});

test("packaging scripts use Zuro paths and temporary prefixes", () => {
  for (const file of [
    "scripts/build-appimage.sh",
    "scripts/build-deb.sh",
    "scripts/build-rpm.sh",
    "scripts/build-packages.sh",
  ]) {
    const content = read(file);
    assert.match(content, /\/zuro-packaging\.lock/, `${file} uses the zuro lock prefix`);
    assert.doesNotMatch(content, LEGACY_IDENTITY, `${file} must not keep the old identity`);
  }

  const repack = read("scripts/repack-native-payload.sh");
  assert.match(repack, /name="\$\{name:-zuro\}"/, "the RPM fallback name is zuro");
  assert.match(repack, /dir="\/usr\/lib\/Zuro"/, "the RPM files list prunes /usr/lib/Zuro");
  assert.doesNotMatch(repack, LEGACY_IDENTITY, "repack must not keep the old identity");

  const fetch = read("scripts/fetch-windows-libs.ps1");
  assert.match(fetch, /"zuro-indigo-"/, "the Windows temp prefix is zuro-indigo-");
  assert.doesNotMatch(
    fetch,
    LEGACY_IDENTITY,
    "fetch-windows-libs.ps1 must not keep the old identity",
  );
  assert.match(
    fetch,
    /https:\/\/lifescience\.opensource\.epam\.com\/downloads\/indigo-/,
    "the external Indigo download URL stays unchanged",
  );
});

test("model-parity documentation names the Zuro sidecar", () => {
  const script = read("scripts/model-parity.mjs");
  assert.match(script, /Zuro sidecar/);
  assert.doesNotMatch(script, LEGACY_IDENTITY);
});

test("workflows upload Zuro-named artifacts", () => {
  const ci = parse(read(".github/workflows/ci.yml"));
  const ciUpload = ci.jobs.windows.steps.find(
    (step) => typeof step.uses === "string" && step.uses.startsWith("actions/upload-artifact"),
  );
  assert.equal(ciUpload.with.name, "zuro-windows-nsis");

  const release = parse(read(".github/workflows/release.yml"));
  const linuxUpload = release.jobs["build-and-publish"].steps.find(
    (step) => typeof step.uses === "string" && step.uses.startsWith("actions/upload-artifact"),
  );
  assert.equal(linuxUpload.with.name, "zuro-packages");
  const windowsUpload = release.jobs["windows-packages"].steps.find(
    (step) => typeof step.uses === "string" && step.uses.startsWith("actions/upload-artifact"),
  );
  assert.equal(windowsUpload.with.name, "zuro-windows-nsis");
  assert.ok(
    release.jobs["build-and-publish"].needs.includes("release-please"),
    "release-please behavior stays intact",
  );
});

test("the Tauri bundle config carries the Zuro identity and Ketcher attribution", () => {
  const config = JSON.parse(read("src-tauri/tauri.conf.json"));

  assert.equal(config.productName, "Zuro");
  assert.equal(config.identifier, "dev.spalax.zuro");
  assert.match(config.bundle.longDescription, /Zuro is an unofficial desktop wrapper of Ketcher/);
  assert.match(config.bundle.longDescription, /Apache 2\.0/);
  assert.match(config.bundle.longDescription, /Indigo/);
  assert.equal(config.bundle.licenseFile, "../LICENSE");
});

test("the docblock baseline header is owned by Zuro maintainers", () => {
  const script = read("scripts/check-docblocks.mjs");
  assert.match(script, /Owner: Zuro maintainers/);
  assert.doesNotMatch(script, LEGACY_IDENTITY);
});

test("the manual checklist records the Zuro smoke matrix and breaking-change notes", () => {
  const checklist = read("docs/harness/manual-checklist.md");

  assert.match(checklist, /Zuro packaging smoke-test matrix/);
  assert.match(checklist, /dev\.spalax\.zuro\.desktop/);
  assert.match(checklist, /BREAKING CHANGE:/);
  assert.match(checklist, /feat!/);
  assert.match(checklist, /Windows-only/);
  assert.match(checklist, /Ketcher \(EPAM, Apache-2\.0\)/);
});
