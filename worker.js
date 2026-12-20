
const API = 'https://discord.com/api/v10';
const GREEN = 0x39FF14;

const config = (env) => ({
  token: env.DISCORD_BOT_TOKEN,
  publicKey: env.DISCORD_PUBLIC_KEY,
  appId: env.DISCORD_CLIENT_ID,
  guildId: env.DISCORD_GUILD_ID,
  staffRole: env.STAFF_ROLE_ID,
  ticketCategory: env.TICKET_CATEGORY_ID
});

function response(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

function ephemeral(content) {
  return response({
    type: 4,
    data: {
      content,
      flags: 64,
      allowed_mentions: { parse: [] }
    }
  });
}

function hexToBytes(hex) {
  const clean = String(hex || '').replace(/^0x/i, '');
  if (!clean || clean.length % 2) throw new Error('Invalid hex');

  return new Uint8Array(
    clean.match(/.{2}/g).map(x => parseInt(x, 16))
  );
}

async function verifySignature(request, body, publicKey) {
  try {
    const signature = request.headers.get('x-signature-ed25519');
    const timestamp = request.headers.get('x-signature-timestamp');

    if (!signature || !timestamp) return false;

    const key = await crypto.subtle.importKey(
      'raw',
      hexToBytes(publicKey),
      { name: 'Ed25519' },
      false,
      ['verify']
    );

    return await crypto.subtle.verify(
      'Ed25519',
      key,
      hexToBytes(signature),
      new TextEncoder().encode(timestamp + body)
    );
  } catch {
    return false;
  }
}

async function discord(path, cfg, method = 'GET', body = null) {
  const res = await fetch(API + path, {
    method,
    headers: {
      Authorization: `Bot ${cfg.token}`,
      ...(body ? { 'Content-Type': 'application/json' } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });

  let data = {};
  try {
    data = await res.json();
  } catch {}

  return { ok: res.ok, data };
}

async function followup(interaction, cfg, content) {
  return fetch(
    `${API}/webhooks/${cfg.appId}/${interaction.token}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content,
        flags: 64,
        allowed_mentions: { parse: [] }
      })
    }
  );
}

// CREATE TICKET

async function createTicket(interaction, cfg) {
  const user = interaction.member?.user || interaction.user;
  const userId = user.id;
  const username = (user.username || 'user')
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .slice(0, 40);

  const channel = await discord(
    `/guilds/${cfg.guildId}/channels`,
    cfg,
    'POST',
    {
      name: `ticket-${username}`,
      type: 0,
      topic: `ketamine-ticket:${userId}`,
      permission_overwrites: [
        {
          id: cfg.guildId,
          type: 0,
          deny: '1024'
        },
        {
          id: userId,
          type: 1,
          allow: '68608'
        },
        {
          id: cfg.staffRole,
          type: 0,
          allow: '68608'
        }
      ],
      ...(cfg.ticketCategory
        ? { parent_id: cfg.ticketCategory }
        : {})
    }
  );

  if (!channel.ok) {
    await followup(
      interaction,
      cfg,
      '❌ Could not create your ticket. Please contact staff.'
    );
    return;
  }

  const channelId = channel.data.id;

  await discord(
    `/channels/${channelId}/messages`,
    cfg,
    'POST',
    {
      content: `<@${userId}> <@&${cfg.staffRole}>`,
      embeds: [{
        title: '🎫 Ketamine Tickets',
        description:
          'Welcome to your support ticket!\n\n' +
          'Please describe what you need help with. ' +
          'A staff member will assist you shortly.',
        color: GREEN,
        fields: [
          {
            name: '👤 Customer',
            value: `<@${userId}>`,
            inline: true
          },
          {
            name: '📌 Status',
            value: '🟢 Open',
            inline: true
          }
        ],
        footer: {
          text: 'Ketamine Tickets • Support System'
        },
        timestamp: new Date().toISOString()
      }],
      components: [{
        type: 1,
        components: [{
          type: 2,
          style: 4,
          label: 'Close Ticket',
          emoji: { name: '🔒' },
          custom_id: 'close_ticket'
        }]
      }],
      allowed_mentions: {
        users: [userId],
        roles: [cfg.staffRole]
      }
    }
  );

  await followup(
    interaction,
    cfg,
    `✅ Your ticket has been created: <#${channelId}>`
  );
}

// CLOSE TICKET

async function closeTicket(interaction, cfg, ctx) {
  const channelId = interaction.channel_id;
  const user = interaction.member?.user || interaction.user;
  const isStaff = interaction.member?.roles?.includes(cfg.staffRole);

  const channel = await discord(`/channels/${channelId}`, cfg);

  if (!channel.ok ||
      !channel.data.topic?.startsWith('ketamine-ticket:')) {
    return ephemeral('❌ This is not a Ketamine ticket.');
  }

  const ownerId = channel.data.topic.split(':')[1];

  if (user.id !== ownerId && !isStaff) {
    return ephemeral('❌ You cannot close this ticket.');
  }

  ctx.waitUntil((async () => {
    await discord(`/channels/${channelId}/messages`, cfg, 'POST', {
      content: `🔒 Ticket closed by <@${user.id}>. Deleting in 5 seconds...`
    });

    await new Promise(resolve => setTimeout(resolve, 5000));

    await discord(`/channels/${channelId}`, cfg, 'DELETE');
  })());

  return ephemeral('🔒 Ticket closed successfully.');
}

// SLASH COMMANDS

async function handleCommand(interaction, cfg, ctx) {
  const command = interaction.data?.name;

  if (command === 'ticket') {
    ctx.waitUntil(createTicket(interaction, cfg));

    return response({
      type: 5,
      data: { flags: 64 }
    });
  }

  if (command === 'close') {
    return closeTicket(interaction, cfg, ctx);
  }

  return ephemeral('Unknown command.');
}

// MAIN WORKER

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (request.method === 'GET' && url.pathname === '/') {
      return response({
        ok: true,
        service: 'Ketamine Tickets'
      });
    }

    if (request.method !== 'POST' ||
        url.pathname !== '/interactions') {
      return new Response('Not found', { status: 404 });
    }

    const rawBody = await request.text();

    if (!await verifySignature(
      request,
      rawBody,
      env.DISCORD_PUBLIC_KEY
    )) {
      return new Response('Invalid signature', { status: 401 });
    }

    let interaction;

    try {
      interaction = JSON.parse(rawBody);
    } catch {
      return new Response('Invalid JSON', { status: 400 });
    }

    if (interaction.type === 1) {
      return response({ type: 1 });
    }

    const cfg = config(env);

    if (!cfg.token || !cfg.appId || !cfg.guildId ||
        !cfg.staffRole) {
      return ephemeral('❌ Missing bot configuration.');
    }

    try {
      if (interaction.type === 2) {
        return await handleCommand(interaction, cfg, ctx);
      }

      if (interaction.type === 3) {
        if (interaction.data?.custom_id === 'close_ticket') {
          return await closeTicket(interaction, cfg, ctx);
        }
      }

      return ephemeral('Unknown interaction.');
    } catch (error) {
      console.error('Ketamine Tickets error:', error);
      return ephemeral('❌ Something went wrong.');
    }
  }
};
