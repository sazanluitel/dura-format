// Release versions. The git tags vX.Y.Z are the record of what was released; package.json holds the base
// version, which is raised by hand only for a minor or major step.
//
//   node scripts/release/version.mjs next <auto|patch|minor|major>   prints the version to release
//   node scripts/release/version.mjs set <X.Y.Z>                      writes it into the build's files
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;

/** [major, minor, patch], or null for anything that is not a plain X.Y.Z. */
export function parseVersion(v) {
  const m = SEMVER.exec(v);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function compare(a, b) {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

function bumped(v, bump) {
  if (bump === 'major') return [v[0] + 1, 0, 0];
  if (bump === 'minor') return [v[0], v[1] + 1, 0];
  return [v[0], v[1], v[2] + 1];
}

/**
 * The version to release. auto: package.json's version when it is newer than every tag (the first release,
 * or one raised by hand), otherwise the next patch after the latest tag. patch, minor and major step up from
 * the higher of the two.
 */
export function nextVersion(base, tags, bump) {
  const start = parseVersion(base);
  if (!start) throw new Error(`package.json version "${base}" is not X.Y.Z`);
  if (!['auto', 'patch', 'minor', 'major'].includes(bump)) throw new Error(`unknown bump "${bump}"`);
  const released = tags
    .map((t) => (t.startsWith('v') ? parseVersion(t.slice(1)) : null))
    .filter((v) => v !== null)
    .sort(compare)
    .at(-1);
  let next;
  if (bump === 'auto') next = !released || compare(start, released) > 0 ? start : bumped(released, 'patch');
  else next = bumped(released && compare(released, start) > 0 ? released : start, bump);
  return next.join('.');
}

/** Cargo.toml with the [package] version replaced; other tables' version keys are left alone. */
export function setCargoTomlVersion(text, version) {
  const out = text.replace(/(\[package\][^[]*?\nversion\s*=\s*")[^"]*(")/, `$1${version}$2`);
  if (out === text && !text.includes(`version = "${version}"`))
    throw new Error('no [package] version in Cargo.toml');
  return out;
}

/** Cargo.lock with this crate's own entry set to the version. */
export function setCargoLockVersion(text, crate, version) {
  const entry = new RegExp(`(\\[\\[package\\]\\]\\nname = "${crate}"\\nversion = ")[^"]*(")`);
  if (!entry.test(text)) throw new Error(`no ${crate} entry in Cargo.lock`);
  return text.replace(entry, `$1${version}$2`);
}

function setVersion(root, version) {
  if (!parseVersion(version)) throw new Error(`"${version}" is not X.Y.Z`);
  for (const file of ['package.json', 'package-lock.json']) {
    const json = JSON.parse(readFileSync(`${root}/${file}`, 'utf8'));
    json.version = version;
    if (json.packages?.['']) json.packages[''].version = version;
    writeFileSync(`${root}/${file}`, `${JSON.stringify(json, null, 2)}\n`);
  }
  const toml = `${root}/src-tauri/Cargo.toml`;
  const cargo = readFileSync(toml, 'utf8');
  writeFileSync(toml, setCargoTomlVersion(cargo, version));
  const crate = /\[package\][^[]*?\nname\s*=\s*"([^"]+)"/.exec(cargo)?.[1];
  if (!crate) throw new Error('no [package] name in Cargo.toml');
  const lock = `${root}/src-tauri/Cargo.lock`;
  writeFileSync(lock, setCargoLockVersion(readFileSync(lock, 'utf8'), crate, version));
}

function main([cmd, arg]) {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  if (cmd === 'next') {
    const base = JSON.parse(readFileSync(`${root}/package.json`, 'utf8')).version;
    const tags = execFileSync('git', ['tag', '--list', 'v*'], { cwd: root, encoding: 'utf8' })
      .split('\n')
      .map((t) => t.trim())
      .filter(Boolean);
    console.log(nextVersion(base, tags, arg ?? 'auto'));
  } else if (cmd === 'set' && arg) {
    setVersion(root, arg);
    console.log(`version set to ${arg}`);
  } else {
    throw new Error('usage: version.mjs next <auto|patch|minor|major> | set <X.Y.Z>');
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    main(process.argv.slice(2));
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  }
}
