import express from 'express';
import cors from 'cors';
import type { PoolClient } from 'pg';
import { pool } from './db';
import { ensurePushSchema, getDisplayName, sendPush } from './push';

const app = express();
const port = process.env.PORT || 3000;

const SHARE_MINUTES = 10;   // hur länge en delad position syns
const REQUEST_MINUTES = 10; // hur länge en förfrågan kan besvaras

app.use(cors());
app.use(express.json({ limit: '5mb' }));

// Normaliserar svenska nummer till E.164, t.ex. "070-999 80 90" -> "+46709998090"
function normalizePhone(raw: string): string {
  let n = String(raw).replace(/[^\d+]/g, '');
  if (n.startsWith('00')) n = '+' + n.slice(2);
  else if (n.startsWith('0')) n = '+46' + n.slice(1);
  else if (!n.startsWith('+')) n = '+' + n;
  return n;
}

interface Coords {
  latitude: number;
  longitude: number;
  accuracy_meters: number | null;
}

function parseCoords(body: any): Coords | null {
  const latitude = Number(body?.latitude);
  const longitude = Number(body?.longitude);
  if (
    body?.latitude == null || body?.longitude == null ||
    !Number.isFinite(latitude) || !Number.isFinite(longitude) ||
    Math.abs(latitude) > 90 || Math.abs(longitude) > 180
  ) {
    return null;
  }
  const accuracy = Number(body?.accuracy_meters);
  return { latitude, longitude, accuracy_meters: Number.isFinite(accuracy) ? accuracy : null };
}

function parseId(value: unknown): number | null {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

const VALID_ICONS = ['🐷', '👽', '🤡', '🍺', '🦉', '🐸', '🐵', '🦀', '🙂', '👻', '💀', '🐍', '🐳', '📷'];

// Sparar en delad position (sender -> receiver) som syns i durationMinutes
async function insertShare(
  client: PoolClient,
  senderId: number,
  receiverId: number,
  coords: Coords,
  requestId: number | null,
  message: string | null = null,
  durationMinutes: number = 30,
  icon: string = '🐷',
  photoThumb: string | null = null,
  photoData: string | null = null,
  isMeetingPoint: boolean = false
) {
  const mins = [5, 15, 30, 60, 120, 240].includes(durationMinutes) ? durationMinutes : 30;
  const safeIcon = isMeetingPoint ? '📍' : (photoThumb ? '📷' : (VALID_ICONS.includes(icon) ? icon : '🐷'));
  const safeThumb = typeof photoThumb === 'string' && photoThumb.startsWith('data:image/') && photoThumb.length <= 150000 ? photoThumb : null;
  const safePhoto = typeof photoData === 'string' && photoData.startsWith('data:image/') && photoData.length <= 2000000 ? photoData : safeThumb;
  await client.query('DELETE FROM public.position_requests WHERE expires_at <= NOW()');
  const result = await client.query(
    `INSERT INTO public.position_requests
       (sender_id, receiver_id, location, accuracy_meters, expires_at, shared_at, status, request_id, message, icon, photo_thumb, photo_data, is_meeting_point)
     VALUES
       ($1, $2, ST_SetSRID(ST_MakePoint($3, $4), 4326), $5, NOW() + make_interval(mins => $6::int), NOW(), 'shared', $7, $8, $9, $10, $11, $12)
     RETURNING id, expires_at, message, icon, is_meeting_point`,
    [senderId, receiverId, coords.longitude, coords.latitude, coords.accuracy_meters, mins, requestId, message, safeIcon, safeThumb, safePhoto, isMeetingPoint]
  );
  return result.rows[0];
}

app.get('/health', async (req, res) => {
  try {
    await ensurePushSchema();
    const result = await pool.query('SELECT NOW()');
    res.json({ status: 'ok', db_time: result.rows[0].now });
  } catch (error: any) {
    console.error('[Health] Database error:', error);
    res.status(500).json({ status: 'error', message: error?.message || 'Database connection failed' });
  }
});

app.get('/privacy', (_req, res) => {
  res.type('html').send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Privacy Policy – Position</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; max-width: 720px; margin: 40px auto; padding: 0 20px; line-height: 1.6; color: #0f172a; }
    h1 { color: #0F4C5C; }
    h2 { margin-top: 24px; font-size: 1.15rem; }
  </style>
</head>
<body>
  <h1>Privacy Policy for Position</h1>
  <p><strong>Last updated:</strong> December 2026</p>
  <p>Position is a temporary location-sharing app designed to help friends meet up without continuous tracking.</p>
  <h2>1. Data We Collect</h2>
  <ul>
    <li><strong>Phone number &amp; display name:</strong> Used to create your account and let friends find you.</li>
    <li><strong>Contacts:</strong> Phone numbers from your address book are matched against registered users to show which friends use Position. Your address book is not stored permanently on our servers.</li>
    <li><strong>Location data:</strong> Collected only when you actively choose to share your location (30 min, 60 min, or 4 hours). Shared locations and meeting points are automatically deleted when they expire.</li>
    <li><strong>Photos &amp; messages:</strong> Photos ("Phing") and short messages ("Flash-mess") are only sent to the friends you select and expire automatically.</li>
    <li><strong>Push notification token:</strong> Used solely to deliver notifications about incoming shares, requests, and messages.</li>
  </ul>
  <h2>2. Data Sharing &amp; Third Parties</h2>
  <p>We do not sell your personal data. Location, photos, and messages are shared only with the specific friends you choose. Push notifications are delivered via Expo / Apple APNs / Google FCM.</p>
  <h2>3. Data Retention &amp; Deletion</h2>
  <p>Shared locations and photos are automatically deleted from our database upon expiration. You can stop sharing at any time inside the app. To request account deletion, contact <a href="mailto:fredrik.o@zohomail.com">fredrik.o@zohomail.com</a>.</p>
</body>
</html>`);
});

app.get('/child-safety', (_req, res) => {
  res.type('html').send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Child Safety Standards – Position</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; max-width: 720px; margin: 40px auto; padding: 0 20px; line-height: 1.6; color: #0f172a; }
    h1 { color: #0F4C5C; }
    h2 { margin-top: 24px; font-size: 1.15rem; }
  </style>
</head>
<body>
  <h1>Child Safety Standards for Position</h1>
  <p><strong>Last updated:</strong> December 2026</p>
  <p>Position has zero tolerance for Child Sexual Abuse and Exploitation (CSAE) and Child Sexual Abuse Material (CSAM).</p>
  <h2>1. Prevention &amp; Safety</h2>
  <ul>
    <li>Position only allows communication between users who already have each other's phone numbers in their contacts. There is no public discovery, public feed, or stranger search.</li>
    <li>All shared locations, photos, and messages expire automatically.</li>
  </ul>
  <h2>2. Reporting &amp; Enforcement</h2>
  <p>Users can report any safety concerns or inappropriate behavior directly to our safety contact at <a href="mailto:fredrik.o@zohomail.com">fredrik.o@zohomail.com</a>. We promptly review all reports, remove offending content or accounts, and report CSAM to relevant national and regional authorities in accordance with applicable laws.</p>
</body>
</html>`);
});

// Skapa en ny användare (eller logga in)
app.post('/users', async (req, res) => {
  const { phone_number, display_name } = req.body;
  if (!phone_number || !display_name) {
    return res.status(400).json({ error: 'phone_number and display_name are required' });
  }

  try {
    const result = await pool.query(
      `INSERT INTO public.users (phone_number, display_name) 
       VALUES ($1, $2) 
       ON CONFLICT (phone_number) DO UPDATE SET display_name = EXCLUDED.display_name 
       RETURNING id, phone_number, display_name, created_at`,
      [normalizePhone(phone_number), display_name]
    );
    res.json(result.rows[0]);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Hämta en användare (används av appen för att verifiera sparad inloggning)
app.get('/users/:id', async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(400).json({ error: 'Invalid user id' });

  try {
    const result = await pool.query(
      'SELECT id, phone_number, display_name, created_at FROM public.users WHERE id = $1',
      [id]
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'User not found' });
    res.json(result.rows[0]);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Spara enhetens Expo push-token för en användare
app.put('/users/:id/push-token', async (req, res) => {
  const id = parseId(req.params.id);
  const token = typeof req.body.token === 'string' ? req.body.token : null;
  if (!id) return res.status(400).json({ error: 'Invalid user id' });

  try {
    const result = await pool.query(
      'UPDATE public.users SET expo_push_token = $2 WHERE id = $1 RETURNING id',
      [id, token]
    );
    if (!result.rows[0]) return res.status(404).json({ error: 'User not found' });
    res.json({ ok: true });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Signaler som bara visas som push-avisering (sparas inte). {name} byts mot avsändarens namn.
const SIGNALS: Record<string, { title: string; body: string }> = {
  where: { title: '📍 {name} undrar: Var är du?', body: 'Var är du?' },
  on_my_way: { title: '🚗 {name} är på väg!', body: 'På väg!' },
  soon: { title: '⏳ {name} kommer snart!', body: 'Kommer snart' },
  here: { title: '📍 {name} är här!', body: 'Jag är här' },
  coffee: { title: '☕ {name} bjuder på kaffe', body: 'Sugen på en fika?' },
  beer: { title: '🍺 {name} bjuder på öl!', body: 'Bjuder på öl!' },
  wave: { title: '👋 {name} vinkar', body: 'Var håller du hus?' },
  hug: { title: '🤗 {name} skickar en kram', body: 'Det behövs ibland.' },
  kiss: { title: '😘 {name} skickar en kyss', body: 'Mwah!' },
  great: { title: '👍 {name} ger tummen upp!', body: 'Great!' },
  angry: { title: '😠 {name} är arg!', body: 'Bäst att se upp!' },
  happy: { title: '😊 {name} är glad!', body: 'Sprider bra energi!' },
};

app.post('/signals', async (req, res) => {
  const senderId = parseId(req.body.sender_id);
  const receiverId = parseId(req.body.receiver_id);
  const type = String(req.body.type);
  const customMessage = req.body.message;
  const signal = SIGNALS[type];

  if (!senderId || !receiverId) {
    return res.status(400).json({ error: 'sender_id and receiver_id are required' });
  }
  if (senderId === receiverId) {
    return res.status(400).json({ error: 'Cannot send a signal to yourself' });
  }
  if (!signal && type !== 'custom') {
    return res.status(400).json({ error: 'Unknown signal type' });
  }

  try {
    /* Cooldown på 5 minuter inaktiverad för Flash-mess:
    const cooldown = await pool.query(
      `SELECT EXTRACT(EPOCH FROM (NOW() - last_sent)) AS seconds_ago
         FROM public.signal_cooldowns
        WHERE sender_id = $1 AND receiver_id = $2`,
      [senderId, receiverId]
    );
    if (cooldown.rows[0]) {
      const secondsAgo = Number(cooldown.rows[0].seconds_ago);
      const PING_COOLDOWN_SECONDS = 300; // 5 minuter
      if (secondsAgo < PING_COOLDOWN_SECONDS) {
        const minutesLeft = Math.max(1, Math.ceil((PING_COOLDOWN_SECONDS - secondsAgo) / 60));
        return res.status(429).json({
          error: `Du har redan phingat denna kontakt. Vänta ${minutesLeft} min innan du phingar igen.`,
          code: 'COOLDOWN',
          minutes_left: minutesLeft,
        });
      }
    }
    */

    const name = await getDisplayName(senderId);
    
    let pushTitle = '';
    let pushBody = '';

    if (type === 'custom') {
      pushTitle = `⚡ ${name} skickade ett flashmess`;
      pushBody = customMessage || 'Ingen text angavs...';
    } else if (signal) {
      pushTitle = `⚡ ${name} skickade ett flashmess`;
      pushBody = customMessage || signal.body;
    }

    await sendPush(
      receiverId,
      pushTitle,
      pushBody,
      {
        type: 'signal',
        signal: type,
        sender_id: senderId,
        sender_name: name,
        title: pushTitle,
        message: pushBody,
      },
      'ping_category'
    );

    // Registrera cooldown för avsändaren
    await pool.query(
      `INSERT INTO public.signal_cooldowns (sender_id, receiver_id, last_sent)
       VALUES ($1, $2, NOW())
       ON CONFLICT (sender_id, receiver_id) DO UPDATE SET last_sent = NOW()`,
      [senderId, receiverId]
    );

    // Återställ mottagarens cooldown mot avsändaren så att mottagaren kan svara direkt
    await pool.query(
      `DELETE FROM public.signal_cooldowns WHERE sender_id = $1 AND receiver_id = $2`,
      [receiverId, senderId]
    );

    res.json({ ok: true });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Hitta vänner från telefonboken
app.post('/contacts/match', async (req, res) => {
  const { phone_numbers } = req.body; // array av strängar
  if (!phone_numbers || !Array.isArray(phone_numbers) || phone_numbers.length === 0) {
    return res.json({ matches: [] });
  }

  try {
    const result = await pool.query(
      `SELECT id, phone_number, display_name FROM public.users WHERE phone_number = ANY($1::varchar[])`,
      [phone_numbers.map(normalizePhone)]
    );
    res.json({ matches: result.rows });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Dela position med en annan användare (löper ut efter 10 minuter).
// Om request_id anges är det frågarens automatiska motdelning efter att mottagaren tackat ja.
app.post('/position/share', async (req, res) => {
  const senderId = parseId(req.body.sender_id);
  const receiverId = parseId(req.body.receiver_id);
  const requestId = req.body.request_id != null ? parseId(req.body.request_id) : null;
  const coords = parseCoords(req.body);

  if (!senderId || !receiverId) {
    return res.status(400).json({ error: 'sender_id and receiver_id are required' });
  }
  if (senderId === receiverId) {
    return res.status(400).json({ error: 'Cannot share position with yourself' });
  }
  if (!coords) {
    return res.status(400).json({ error: 'Valid latitude and longitude are required' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    if (requestId !== null) {
      const updated = await client.query(
        `UPDATE public.location_requests
            SET reciprocated_at = NOW()
          WHERE id = $1 AND requester_id = $2 AND target_id = $3
            AND status = 'accepted' AND reciprocated_at IS NULL
          RETURNING id`,
        [requestId, senderId, receiverId]
      );
      if (updated.rowCount === 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Request not found, not accepted or already reciprocated' });
      }
    }

    const isMeetingPoint = Boolean(req.body.is_meeting_point);
    // Behandla även anrop utan duration_minutes (från äldre app-versioners bakgrundstjänst) som bakgrundsuppdatering
    const isBackground = !isMeetingPoint && (Boolean(req.body.is_background) || (req.body.duration_minutes == null && requestId === null));

    // Kontrollera om det redan finns en aktiv delning (separerat för live-position vs mötesplats)
    const activeShare = await client.query(
      `SELECT id, GREATEST(1, CEIL(EXTRACT(EPOCH FROM (expires_at - NOW())) / 60))::int AS minutes_left
         FROM public.position_requests
        WHERE sender_id = $1 AND receiver_id = $2 AND expires_at > NOW() AND location IS NOT NULL
          AND COALESCE(is_meeting_point, FALSE) = $3
        ORDER BY expires_at DESC LIMIT 1`,
      [senderId, receiverId, isMeetingPoint]
    );

    const hasActiveShare = Boolean(activeShare.rows[0]);

    // Automatisk bakgrundsuppdatering (från background-task eller live-timer):
    if (isBackground) {
      if (!hasActiveShare) {
        // Delningen har redan gått ut: skapa ALDRIG en ny delning eller skicka notiser från bakgrunden!
        await client.query('ROLLBACK');
        return res.status(410).json({ error: 'Share has expired', code: 'EXPIRED' });
      }

      // Uppdatera befintlig aktiv delning tyst utan notis
      const updated = await client.query(
        `UPDATE public.position_requests
            SET location = ST_SetSRID(ST_MakePoint($1, $2), 4326),
                accuracy_meters = $3,
                shared_at = NOW()
          WHERE id = $4
          RETURNING id, expires_at, message`,
        [coords.longitude, coords.latitude, coords.accuracy_meters, activeShare.rows[0].id]
      );
      await client.query('COMMIT');
      return res.json(updated.rows[0]);
    }

    const durationMinutes = Number(req.body.duration_minutes) || 30;
    const customMsg = typeof req.body.message === 'string' && req.body.message.trim().length > 0 
      ? req.body.message.trim().slice(0, 100) 
      : null;
    const icon = typeof req.body.icon === 'string' ? req.body.icon : '🐷';
    const photoThumb = typeof req.body.photo_thumb === 'string' ? req.body.photo_thumb : null;
    const photoData = typeof req.body.photo_data === 'string' ? req.body.photo_data : null;

    // Manuell delning: neka om användaren redan delar med personen (om det inte är ett nytt Phing med foto eller ny mötesplats som ersätter gamla)
    if (hasActiveShare && requestId === null) {
      if (photoThumb || isMeetingPoint) {
        await client.query(
          `DELETE FROM public.position_requests
            WHERE sender_id = $1 AND receiver_id = $2 AND COALESCE(is_meeting_point, FALSE) = $3`,
          [senderId, receiverId, isMeetingPoint]
        );
      } else {
        await client.query('ROLLBACK');
        const name = await getDisplayName(receiverId);
        return res.status(409).json({
          error: `Du delar redan din position med ${name} (${activeShare.rows[0].minutes_left} min kvar).`,
          code: 'ALREADY_SHARING',
          minutes_left: activeShare.rows[0].minutes_left,
        });
      }
    }

    const share = await insertShare(client, senderId, receiverId, coords, requestId, customMsg, durationMinutes, icon, photoThumb, photoData, isMeetingPoint);

    await client.query('COMMIT');
    res.json(share);
    
    // Skicka bara notis vid ny manuell delning (inte motdelning efter svar)
    if (requestId === null) {
      getDisplayName(senderId).then(name => {
        const titleText = isMeetingPoint
          ? `📍 ${name}: Vi träffas här!`
          : photoThumb
            ? `📷 ${name} delade en bild och position`
            : `${name} delade sin position`;
        const bodyText = customMsg
          ? `Meddelande: ${customMsg}`
          : isMeetingPoint
            ? `Tryck för att se mötesplatsen på kartan (${durationMinutes} min).`
            : photoThumb
              ? `Tryck för att se bilden och positionen (${durationMinutes} min).`
              : `Delar sin position i ${durationMinutes} minuter.`;
        sendPush(receiverId, titleText, bodyText, { type: 'share', sender_id: senderId, is_meeting_point: isMeetingPoint });
      });
    }
  } catch (error: any) {
    await client.query('ROLLBACK').catch(() => {});
    if (error?.code === '23503') return res.status(404).json({ error: 'User not found' });
    console.error(error);
    res.status(500).json({ error: 'Internal server error' });
  } finally {
    client.release();
  }
});

// Begär någons position
app.post('/requests', async (req, res) => {
  const requesterId = parseId(req.body.requester_id);
  const targetId = parseId(req.body.target_id);

  if (!requesterId || !targetId) {
    return res.status(400).json({ error: 'requester_id and target_id are required' });
  }
  if (requesterId === targetId) {
    return res.status(400).json({ error: 'Cannot request your own position' });
  }

  try {
    // 1. Target delar redan sin position med mig: ingen idé att fråga igen
    const active = await pool.query(
      `SELECT GREATEST(1, CEIL(EXTRACT(EPOCH FROM (expires_at - NOW())) / 60))::int AS minutes_left
         FROM public.position_requests
        WHERE sender_id = $1 AND receiver_id = $2 AND location IS NOT NULL AND expires_at > NOW()
        ORDER BY expires_at DESC LIMIT 1`,
      [targetId, requesterId]
    );
    if (active.rows[0]) {
      const name = await getDisplayName(targetId);
      return res.status(409).json({
        error: `${name} delar redan sin position med dig (${active.rows[0].minutes_left} min kvar).`,
        code: 'ALREADY_SHARING',
        minutes_left: active.rows[0].minutes_left,
      });
    }

    // 2. Redan en väntande förfrågan till target:
    const existing = await pool.query(
      `SELECT id, status, GREATEST(1, CEIL(EXTRACT(EPOCH FROM (expires_at - NOW())) / 60))::int AS minutes_left
         FROM public.location_requests
        WHERE requester_id = $1 AND target_id = $2 AND status = 'pending' AND expires_at > NOW()
        ORDER BY created_at DESC LIMIT 1`,
      [requesterId, targetId]
    );
    if (existing.rows[0]) {
      const name = await getDisplayName(targetId);
      return res.status(409).json({
        error: `Du har redan frågat ${name} (${existing.rows[0].minutes_left} min kvar att svara).`,
        code: 'ALREADY_REQUESTED',
        minutes_left: existing.rows[0].minutes_left,
      });
    }

    const result = await pool.query(
      `INSERT INTO public.location_requests (requester_id, target_id, expires_at)
       VALUES ($1, $2, NOW() + make_interval(mins => $3::int))
       RETURNING id, status, expires_at`,
      [requesterId, targetId, REQUEST_MINUTES]
    );
    res.json(result.rows[0]);
    getDisplayName(requesterId).then(name =>
      sendPush(targetId, `${name} vill se din position`, 'Öppna appen för att svara.', { type: 'request' })
    );
  } catch (error: any) {
    if (error?.code === '23503') return res.status(404).json({ error: 'User not found' });
    console.error(error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Svara på en förfrågan. Vid ja delas mottagarens position direkt med frågaren;
// frågarens app delar sedan automatiskt tillbaka (se /position/share med request_id).
app.post('/requests/:id/respond', async (req, res) => {
  const requestId = parseId(req.params.id);
  const userId = parseId(req.body.user_id);
  const accept = req.body.accept === true;
  const coords = accept ? parseCoords(req.body) : null;

  if (!requestId || !userId) {
    return res.status(400).json({ error: 'Valid request id and user_id are required' });
  }
  if (accept && !coords) {
    return res.status(400).json({ error: 'Valid latitude and longitude are required to accept' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const updated = await client.query(
      `UPDATE public.location_requests
          SET status = $3, responded_at = NOW()
        WHERE id = $1 AND target_id = $2 AND status = 'pending' AND expires_at > NOW()
        RETURNING requester_id`,
      [requestId, userId, accept ? 'accepted' : 'declined']
    );
    if (updated.rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Request not found, already answered or expired' });
    }

    const durationMinutes = Number(req.body.duration_minutes) || 30;
    const customMsg = typeof req.body.message === 'string' && req.body.message.trim().length > 0 
      ? req.body.message.trim().slice(0, 100) 
      : null;

    let share = null;
    if (accept) {
      const icon = typeof req.body.icon === 'string' ? req.body.icon : '🐷';
      share = await insertShare(client, userId, updated.rows[0].requester_id, coords!, requestId, customMsg, durationMinutes, icon);
    }
    await client.query('COMMIT');
    res.json({ status: accept ? 'accepted' : 'declined', share });
    const requesterId: number = updated.rows[0].requester_id;
    getDisplayName(userId).then(name =>
      accept
        ? sendPush(
            requesterId,
            `${name} delade sin position`,
            customMsg ? `Meddelande: ${customMsg}` : `Delar sin position i ${durationMinutes} minuter.`,
            { type: 'share', sender_id: userId }
          )
        : sendPush(requesterId, 'Nekad', `${name} valde att inte dela sin position.`, { type: 'declined' })
    );
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    console.error(error);
    res.status(500).json({ error: 'Internal server error' });
  } finally {
    client.release();
  }
});

// Allt appen behöver veta vid varje uppdatering:
// - positions: aktiva positioner som delats med mig (senaste per avsändare)
// - requests:  väntande förfrågningar till mig
// - outgoing:  mina senaste förfrågningar och deras status
app.get('/users/:id/inbox', async (req, res) => {
  const userId = parseId(req.params.id);
  if (!userId) return res.status(400).json({ error: 'Invalid user id' });

  try {
    const [positions, requests, outgoing, sharing] = await Promise.all([
      pool.query(
        `SELECT DISTINCT ON (p.sender_id, COALESCE(p.is_meeting_point, FALSE))
                p.id, p.sender_id, u.display_name AS sender_name,
                ST_Y(p.location) AS latitude, ST_X(p.location) AS longitude,
                p.accuracy_meters, p.shared_at, p.expires_at, p.message,
                COALESCE(p.icon, '🐷') AS icon,
                p.photo_thumb,
                (p.photo_data IS NOT NULL OR p.photo_thumb IS NOT NULL) AS has_photo,
                COALESCE(p.is_meeting_point, FALSE) AS is_meeting_point
           FROM public.position_requests p
           JOIN public.users u ON u.id = p.sender_id
          WHERE p.receiver_id = $1 AND p.expires_at > NOW() AND p.location IS NOT NULL
          ORDER BY p.sender_id, COALESCE(p.is_meeting_point, FALSE), p.shared_at DESC`,
        [userId]
      ),
      pool.query(
        `SELECT r.id, r.requester_id, u.display_name AS requester_name, r.created_at, r.expires_at
           FROM public.location_requests r
           JOIN public.users u ON u.id = r.requester_id
          WHERE r.target_id = $1 AND r.status = 'pending' AND r.expires_at > NOW()
          ORDER BY r.created_at`,
        [userId]
      ),
      pool.query(
        `SELECT r.id, r.target_id, u.display_name AS target_name, r.status,
                r.created_at, r.expires_at, r.responded_at, r.reciprocated_at
           FROM public.location_requests r
           JOIN public.users u ON u.id = r.target_id
          WHERE r.requester_id = $1 AND r.created_at > NOW() - INTERVAL '15 minutes'
          ORDER BY r.created_at DESC`,
        [userId]
      ),
      pool.query(
        `SELECT DISTINCT ON (p.receiver_id, COALESCE(p.is_meeting_point, FALSE))
                p.id, p.receiver_id, u.display_name AS receiver_name,
                ST_Y(p.location) AS latitude, ST_X(p.location) AS longitude,
                p.expires_at, p.message,
                COALESCE(p.icon, '🐷') AS icon,
                p.photo_thumb,
                (p.photo_data IS NOT NULL OR p.photo_thumb IS NOT NULL) AS has_photo,
                COALESCE(p.is_meeting_point, FALSE) AS is_meeting_point
           FROM public.position_requests p
           JOIN public.users u ON u.id = p.receiver_id
          WHERE p.sender_id = $1 AND p.expires_at > NOW() AND p.location IS NOT NULL
          ORDER BY p.receiver_id, COALESCE(p.is_meeting_point, FALSE), p.expires_at DESC`,
        [userId]
      ),
    ]);

    const sortedPositions = [...positions.rows].sort((a, b) => b.id - a.id);
    const sortedSharing = [...sharing.rows].sort((a, b) => b.id - a.id);

    res.json({
      positions: sortedPositions,
      requests: requests.rows,
      outgoing: outgoing.rows,
      sharing: sortedSharing.filter(r => !r.is_meeting_point).map(r => r.receiver_id),
      active_shares: sortedSharing,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Hämta högupplöst foto för en aktiv delning
app.get('/position/photo/:id', async (req, res) => {
  const shareId = parseId(req.params.id);
  if (!shareId) return res.status(400).json({ error: 'Invalid share id' });

  try {
    const result = await pool.query(
      `SELECT p.id, p.sender_id, u.display_name AS sender_name,
              p.message, p.shared_at, p.expires_at,
              COALESCE(p.photo_data, p.photo_thumb) AS photo_data
         FROM public.position_requests p
         JOIN public.users u ON u.id = p.sender_id
        WHERE p.id = $1 AND p.expires_at > NOW()
        LIMIT 1`,
      [shareId]
    );
    if (!result.rows[0] || !result.rows[0].photo_data) {
      return res.status(404).json({ error: 'Photo not found or expired' });
    }
    res.json(result.rows[0]);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Avsluta delning i förtid (med specifik mottagare, eller med alla om receiver_id utelämnas)
app.post('/position/stop', async (req, res) => {
  const senderId = parseId(req.body.sender_id);
  const receiverId = req.body.receiver_id != null ? parseId(req.body.receiver_id) : null;
  const hasMeetingPointFlag = typeof req.body.is_meeting_point === 'boolean';
  if (!senderId) {
    return res.status(400).json({ error: 'sender_id is required' });
  }

  try {
    if (receiverId && hasMeetingPointFlag) {
      await pool.query(
        `DELETE FROM public.position_requests
          WHERE sender_id = $1 AND receiver_id = $2 AND COALESCE(is_meeting_point, FALSE) = $3`,
        [senderId, receiverId, Boolean(req.body.is_meeting_point)]
      );
    } else if (receiverId) {
      await pool.query(
        `DELETE FROM public.position_requests
          WHERE sender_id = $1 AND receiver_id = $2`,
        [senderId, receiverId]
      );
    } else {
      await pool.query(
        `DELETE FROM public.position_requests
          WHERE sender_id = $1`,
        [senderId]
      );
    }
    res.json({ ok: true });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Automatisk städning av utgångna positioner (och bilder) samt gamla förfrågningar
async function cleanupExpiredData() {
  try {
    // 1. Rensa utgångna positionsdelningar och bilder direkt när de löpt ut (max 60 min)
    const posRes = await pool.query(
      `DELETE FROM public.position_requests WHERE expires_at <= NOW()`
    );
    if (posRes.rowCount && posRes.rowCount > 0) {
      console.log(`[Cleanup] Rensade ${posRes.rowCount} utgångna positionsdelningar/bilder.`);
    }

    // 2. Rensa gamla förfrågningar (äldre än 1 dygn)
    await pool.query(
      `DELETE FROM public.location_requests WHERE expires_at < NOW() - INTERVAL '1 day'`
    );

    // 3. Rensa gamla ping-cooldowns (äldre än 1 timme)
    await pool.query(
      `DELETE FROM public.signal_cooldowns WHERE last_sent < NOW() - INTERVAL '1 hour'`
    );
  } catch (error) {
    console.warn('[Cleanup] Fel vid rensning av utgången data:', error);
  }
}

app.listen(port, () => {
  console.log(`API running on http://localhost:${port}`);
  ensurePushSchema()
    .then(() => cleanupExpiredData())
    .catch(error => console.error('Kunde inte uppdatera schema:', error));
  setInterval(cleanupExpiredData, 1000 * 60 * 15); // Kör automatisk städning var 15:e minut
});

