export function releaseFiles(version: string): Record<string, string>;
export function buildManifest(args: {
  version: string;
  repo: string;
  pubDate: string;
  signatureOf: (file: string) => string;
}): {
  version: string;
  notes: string;
  pub_date: string;
  platforms: Record<string, { signature: string; url: string }>;
};
