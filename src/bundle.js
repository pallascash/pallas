import fs from 'node:fs';
import path from 'node:path';
import { create } from 'tar';

// Only these paths ever go into the public node bundle. Never .env, keys or database data.
const ALLOW = ['node-config', 'Dockerfile.node', 'NODE.md', 'bin/zebrad'];
const DENY = /(^|\/)(\.env|\.env\..*|.*\.pem|.*key.*\.json|node_modules|\.git)(\/|$)/i;

export function bundleFiles(root) {
  const out = [];
  for (const rel of ALLOW) {
    const abs = path.join(root, rel);
    if (!fs.existsSync(abs)) continue;
    const walk = (r) => {
      const a = path.join(root, r);
      if (DENY.test(r)) return;
      const st = fs.statSync(a);
      if (st.isDirectory()) for (const e of fs.readdirSync(a)) walk(path.join(r, e));
      else out.push(r);
    };
    walk(rel);
  }
  return out;
}

export function sendBundle(res, root, name) {
  const files = bundleFiles(root);
  res.setHeader('content-type', 'application/gzip');
  res.setHeader('content-disposition', `attachment; filename="${name}.tgz"`);
  create({ gzip: true, cwd: root, portable: true, prefix: name }, files).pipe(res);
}
