import crypto from 'node:crypto';

interface ServiceAccountCreds {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

let cachedCreds: ServiceAccountCreds | null | undefined;
let cachedAccessToken: { token: string; expiresAtMs: number } | null = null;

function parseServiceAccount(): ServiceAccountCreds | null {
  if (cachedCreds !== undefined) return cachedCreds;

  const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (rawJson) {
    try {
      const jsonText = rawJson.startsWith('{')
        ? rawJson
        : Buffer.from(rawJson, 'base64').toString('utf8');
      const parsed = JSON.parse(jsonText) as Record<string, unknown>;
      const projectId = String(parsed.project_id ?? '').trim();
      const clientEmail = String(parsed.client_email ?? '').trim();
      const privateKey = String(parsed.private_key ?? '').replace(/\\n/g, '\n').trim();
      if (projectId && clientEmail && privateKey) {
        cachedCreds = { projectId, clientEmail, privateKey };
        return cachedCreds;
      }
    } catch (err) {
      console.warn('[Dawrak FCM] Invalid FIREBASE_SERVICE_ACCOUNT_JSON:', (err as Error).message);
    }
  }

  const projectId = process.env.FIREBASE_PROJECT_ID?.trim() ?? '';
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim() ?? '';
  const privateKey = (process.env.FIREBASE_PRIVATE_KEY ?? '').replace(/\\n/g, '\n').trim();

  if (projectId && clientEmail && privateKey) {
    cachedCreds = { projectId, clientEmail, privateKey };
    return cachedCreds;
  }

  cachedCreds = null;
  return null;
}

export function isFcmConfigured(): boolean {
  return parseServiceAccount() !== null;
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

async function getAccessToken(creds: ServiceAccountCreds): Promise<string | null> {
  if (cachedAccessToken && cachedAccessToken.expiresAtMs > Date.now() + 60_000) {
    return cachedAccessToken.token;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64UrlEncode(
    JSON.stringify({
      iss: creds.clientEmail,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: 'https://oauth2.googleapis.com/token',
      exp: nowSec + 3600,
      iat: nowSec,
    })
  );

  const signingInput = `${header}.${claim}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = base64UrlEncode(signer.sign(creds.privateKey));
  const assertion = `${signingInput}.${signature}`;

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }).toString(),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    console.warn(`[Dawrak FCM] OAuth token exchange failed (${res.status}): ${errText}`);
    return null;
  }

  const data = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!data.access_token) return null;

  cachedAccessToken = {
    token: data.access_token,
    expiresAtMs: Date.now() + ((data.expires_in ?? 3600) - 120) * 1000,
  };
  return cachedAccessToken.token;
}

export async function sendFcmToTokens(params: {
  tokens: string[];
  title: string;
  body: string;
  data?: Record<string, string>;
  onDeadToken?: (token: string) => Promise<void>;
}): Promise<void> {
  if (params.tokens.length === 0) return;
  const creds = parseServiceAccount();
  if (!creds) return;

  try {
    const accessToken = await getAccessToken(creds);
    if (!accessToken) return;

    const endpoint = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(creds.projectId)}/messages:send`;

    await Promise.all(
      params.tokens.map(async (deviceToken) => {
        try {
          const response = await fetch(endpoint, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              message: {
                token: deviceToken,
                notification: {
                  title: params.title,
                  body: params.body,
                },
                data: params.data ?? {},
                android: {
                  priority: 'HIGH',
                  notification: {
                    channel_id: 'dawrak_alerts',
                    sound: 'default',
                  },
                },
                apns: {
                  payload: {
                    aps: {
                      sound: 'default',
                    },
                  },
                },
              },
            }),
          });

          if (!response.ok) {
            const txt = await response.text().catch(() => '');
            if (txt.includes('UNREGISTERED') || txt.includes('Requested entity was not found')) {
              await params.onDeadToken?.(deviceToken).catch(() => {});
            } else {
              console.warn(`[Dawrak FCM] Send failed (${response.status}): ${txt}`);
            }
          }
        } catch (err) {
          console.warn('[Dawrak FCM] Dispatch error:', (err as Error).message);
        }
      })
    );
  } catch (err) {
    console.warn('[Dawrak FCM] Token fetch error:', (err as Error).message);
  }
}
