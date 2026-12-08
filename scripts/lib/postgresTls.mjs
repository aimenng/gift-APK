import fs from 'node:fs';
import { X509Certificate } from 'node:crypto';
import { rootCertificates } from 'node:tls';

export const SUPABASE_CA_FINGERPRINT = '80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA';
const certificatePath = new URL('../certs/supabase-prod-ca-2021.crt', import.meta.url);

// Supabase's shared pooler uses the provider CA documented at:
// https://supabase.com/docs/guides/platform/ssl-enforcement
// Only this client trusts the additional public CA; no OS trust store changes.
export const postgresTlsOptions = (databaseUrl) => {
  const url = new URL(databaseUrl);
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw new Error('Expected a PostgreSQL connection URL');
  const ssl = { rejectUnauthorized: true };
  if (url.hostname.endsWith('.supabase.co') || url.hostname.endsWith('.pooler.supabase.com')) {
    const pem = fs.readFileSync(certificatePath, 'utf8');
    const certificate = new X509Certificate(pem);
    if (!certificate.ca || certificate.fingerprint256 !== SUPABASE_CA_FINGERPRINT || Date.parse(certificate.validTo) <= Date.now()) {
      throw new Error('The bundled Supabase CA must match the documented, unexpired public certificate');
    }
    ssl.ca = [...rootCertificates, pem];
  }
  // pg parses these after the explicit ssl option and would replace it. Remove
  // all URI TLS overrides, not just sslmode, so verification stays mandatory.
  for (const key of [...url.searchParams.keys()]) {
    if (['ssl', 'sslmode', 'sslrootcert', 'sslcert', 'sslkey', 'uselibpqcompat'].includes(key.toLowerCase())) url.searchParams.delete(key);
  }
  return { connectionString: url.toString(), ssl };
};
