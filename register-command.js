'use strict';

const API = 'https://discord.com/api/v10';

const appId = process.env.DISCORD_CLIENT_ID;
const token = process.env.DISCORD_BOT_TOKEN;

if (!appId || !token) {
  console.error('Set DISCORD_CLIENT_ID and DISCORD_BOT_TOKEN as environment variables.');
  process.exit(1);
}

const commands = [
  {
    name: 'setup',
    description: 'Post the Fatal Accounts shop embed in this channel (admin only)'
  }
];

async function request(method, endpoint, body) {
  const response = await fetch(`${API}${endpoint}`, {
    method,
    headers: { Authorization: `Bot ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await response.text();
  let parsed = text;
  try { parsed = JSON.parse(text); } catch { /* plain text */ }
  return { ok: response.ok, status: response.status, data: parsed };
}

async function main() {
  const registered = await request('PUT', `/applications/${appId}/commands`, commands);
  if (!registered.ok) {
    console.error(`Failed (${registered.status}):`, registered.data);
    process.exitCode = 1;
    return;
  }
  console.log('Registered /setup.');

  const endpoint = process.argv[2];
  if (!endpoint) return;

  const updated = await request('PATCH', `/applications/${appId}`, { interactions_endpoint_url: endpoint });
  if (!updated.ok) {
    console.error(`Could not set endpoint (${updated.status}):`, updated.data);
    process.exitCode = 1;
    return;
  }
  console.log(`Interactions endpoint set to ${endpoint}`);
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
