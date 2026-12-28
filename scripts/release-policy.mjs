// Report counts only. Never include matching text, paths or decoded JWTs in errors.
export function restrictedPath(file, published) {
  if (!published && file === '.env.example') return false;
  return /(?:^|\/)(?:\.env(?:\..*)?|\.credentials(?:\.json)?|backup-key\.json|ari-recovery\.html|(?:snapshot|inventory|encrypted-drafts|draft-backup)\.json|\.git|\.e2e|test-results|playwright-report)(?:\/|$)|\.(?:pgp|asc|pem|key|pfx|p12|bak|dump|sqlite3?|db)$/i.test(file)
    || (published && /\.(?:map|sql|zip|tar|gz|log)$/i.test(file));
}

export function restrictedContent(text) {
  if (/sb_secret_[-\w]{16,}|sbp_[\w-]{16,}|AIza[\w-]{35}|-----BEGIN (?:PGP PRIVATE KEY BLOCK|(?:[A-Z0-9]+ )*PRIVATE KEY)-----\s+(?:[a-z]+:[^\r\n]*\s+)*[a-z0-9+/]{20,}/i.test(text)
      || /"(?:encrypted_backup|private_key|privateKeyArmored)"\s*:\s*"[^"]{32}/.test(text)) return true;
  for (const [,payload] of text.matchAll(/eyJ[\w-]+\.(eyJ[\w-]+)\.[\w-]+/g)) {
    try {
      if (JSON.parse(Buffer.from(payload,'base64url').toString())?.role === 'service_role') return true;
    } catch { /* not a JWT */ }
  }
  return false;
}
