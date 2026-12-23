// The update manifest (latest.json) the desktop app reads from the newest GitHub release. It names the
// version and, per platform, the installer's URL and its signature (the .sig file written next to it by
// `tauri build` when createUpdaterArtifacts is on).
//
//   node scripts/release/manifest.mjs <X.Y.Z> <owner/repo> <dir>   writes <dir>/latest.json
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseVersion } from './version.mjs';

/** Updater platform keys ({os}-{arch}-{installer}) and the release file each one installs. */
export function releaseFiles(version) {
  return {
    'windows-x86_64-nsis': `DuraFormat_${version}_x64-setup.exe`,
    'linux-x86_64-deb': `dura-format_${version}_amd64.deb`,
  };
}

/** The manifest object. `signatureOf(file)` returns the contents of that file's .sig. */
export function buildManifest({ version, repo, pubDate, signatureOf }) {
  if (!parseVersion(version)) throw new Error(`"${version}" is not X.Y.Z`);
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error(`"${repo}" is not owner/repo`);
  const platforms = {};
  for (const [key, file] of Object.entries(releaseFiles(version))) {
    const signature = signatureOf(file).trim();
    if (!signature) throw new Error(`empty signature for ${file}`);
    platforms[key] = {
      signature,
      url: `https://github.com/${repo}/releases/download/v${version}/${encodeURIComponent(file)}`,
    };
  }
  return { version, notes: `Dura Format ${version}`, pub_date: pubDate, platforms };
}

function main([version, repo, dir]) {
  if (!version || !repo || !dir) throw new Error('usage: manifest.mjs <X.Y.Z> <owner/repo> <dir>');
  const manifest = buildManifest({
    version,
    repo,
    pubDate: new Date().toISOString(),
    signatureOf: (file) => readFileSync(`${dir}/${file}.sig`, 'utf8'),
  });
  writeFileSync(`${dir}/latest.json`, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`latest.json for ${version}: ${Object.keys(manifest.platforms).join(', ')}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    main(process.argv.slice(2));
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  }
}
