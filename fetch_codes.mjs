/**
 * ============================================================================
 * NUSUK KEY HUB — GITHUB ACTIONS CODE FETCHER (ZERO DEPENDENCIES)
 * ============================================================================
 * Designed to run on Node.js 20+ inside GitHub Actions (no `npm install`).
 * Fetches recent public posts mentioning Nusuk "NG-" invite codes from:
 *   1. Reddit Public Search API (automatic, no key needed)
 *   2. Bluesky Public AppView API (automatic, no key needed)
 *   3. X (Twitter) API v2 Recent Search (optional: X_BEARER_TOKEN secret)
 *   4. Custom RSS / Atom Feeds (optional: RSS_FEEDS secret)
 *
 * Merges newly discovered codes with existing `codes.json`, keeps the
 * newest 500 unique codes, and saves the updated `codes.json` to disk.
 * ============================================================================
 */

import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const OUTPUT_FILE = resolve(process.cwd(), 'codes.json');
const CODE_REGEX = /\bNG-[A-Za-z0-9]{6,12}\b/g;
const MAX_STORED_CODES = 500;

/**
 * Extracts all unique valid NG- codes from raw text.
 */
function extractCodes(text) {
  if (!text || typeof text !== 'string') return [];
  const matches = text.match(CODE_REGEX) || [];
  const unique = new Map();
  for (const code of matches) {
    const key = code.toUpperCase();
    if (!unique.has(key)) {
      unique.set(key, code);
    }
  }
  return Array.from(unique.values());
}

/**
 * Loads previously saved codes from `codes.json` so the chart builds up over time.
 */
async function loadExistingCodes() {
  try {
    const raw = await readFile(OUTPUT_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed?.codes) ? parsed.codes : [];
  } catch {
    return [];
  }
}

/**
 * 1. Fetch from Reddit Public Search API (No API key needed)
 */
async function fetchFromReddit() {
  const results = [];
  const queries = ['"NG-" nusuk', '"NG-" umrah'];

  for (const q of queries) {
    try {
      const url = `https://www.reddit.com/search.json?q=${encodeURIComponent(q)}&sort=new&limit=50`;
      const res = await fetch(url, {
        headers: { 'User-Agent': 'NusukKeyHubGitHubAction/1.0' },
      });
      if (!res.ok) continue;

      const json = await res.json();
      const posts = json?.data?.children || [];

      for (const post of posts) {
        const d = post?.data;
        if (!d) continue;
        const text = `${d.title || ''} ${d.selftext || ''}`;
        for (const code of extractCodes(text)) {
          results.push({
            code,
            platform: 'Reddit',
            author: d.author ? `u/${d.author}` : 'Reddit User',
            timestamp: d.created_utc ? d.created_utc * 1000 : Date.now(),
            upvotes: Math.max(0, Number(d.ups || 0)),
          });
        }
      }
    } catch (err) {
      console.error('Reddit fetch error:', err.message);
    }
  }
  return results;
}

/**
 * 2. Fetch from Bluesky Public AppView API (No API key needed)
 */
async function fetchFromBluesky() {
  const results = [];
  const queries = ['NG- nusuk', 'NG- umrah'];

  for (const q of queries) {
    try {
      const url = `https://public.api.bsky.app/xrpc/app.bsky.feed.searchPosts?q=${encodeURIComponent(q)}&sort=latest&limit=50`;
      const res = await fetch(url, { headers: { Accept: 'application/json' } });
      if (!res.ok) continue;

      const json = await res.json();
      const posts = json?.posts || [];

      for (const post of posts) {
        const text = post?.record?.text || '';
        const handle = post?.author?.handle ? `@${post.author.handle}` : 'Bluesky User';
        const ts = post?.record?.createdAt ? Date.parse(post.record.createdAt) : Date.now();

        for (const code of extractCodes(text)) {
          results.push({
            code,
            platform: 'Community',
            author: handle,
            timestamp: Number.isNaN(ts) ? Date.now() : ts,
            upvotes: Number(post?.likeCount || 0),
          });
        }
      }
    } catch (err) {
      console.error('Bluesky fetch error:', err.message);
    }
  }
  return results;
}

/**
 * 3. Fetch from X (Twitter) API v2 Recent Search (Optional: X_BEARER_TOKEN)
 */
async function fetchFromX(bearerToken) {
  if (!bearerToken) return [];
  const results = [];

  try {
    const query = '"NG-" (nusuk OR umrah OR نسك OR عمرة) -is:retweet';
    const url =
      `https://api.x.com/2/tweets/search/recent` +
      `?query=${encodeURIComponent(query)}` +
      `&max_results=100` +
      `&tweet.fields=created_at,public_metrics,author_id` +
      `&expansions=author_id` +
      `&user.fields=username`;

    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${bearerToken}`,
        Accept: 'application/json',
      },
    });

    if (!res.ok) {
      console.error(`X API responded with HTTP ${res.status}`);
      return [];
    }

    const json = await res.json();
    const tweets = json?.data || [];
    const users = json?.includes?.users || [];

    const userMap = new Map();
    for (const u of users) {
      userMap.set(u.id, `@${u.username}`);
    }

    for (const tweet of tweets) {
      const author = userMap.get(tweet.author_id) || 'X User';
      const ts = tweet.created_at ? Date.parse(tweet.created_at) : Date.now();
      const likes = Number(tweet?.public_metrics?.like_count || 0);

      for (const code of extractCodes(tweet.text)) {
        results.push({
          code,
          platform: 'X',
          author,
          timestamp: Number.isNaN(ts) ? Date.now() : ts,
          upvotes: likes,
        });
      }
    }
  } catch (err) {
    console.error('X API fetch error:', err.message);
  }
  return results;
}

/**
 * 4. Fetch from Custom RSS / Atom Feeds (Optional: RSS_FEEDS)
 */
async function fetchFromRssFeeds(rssFeedsEnv) {
  if (!rssFeedsEnv) return [];
  const results = [];
  const urls = rssFeedsEnv
    .split(',')
    .map((u) => u.trim())
    .filter(Boolean);

  for (const feedUrl of urls) {
    try {
      const res = await fetch(feedUrl, {
        headers: { 'User-Agent': 'NusukKeyHubGitHubAction/1.0' },
      });
      if (!res.ok) continue;

      const xml = await res.text();
      let platform = 'Community';
      if (/threads/i.test(feedUrl)) platform = 'Threads';
      else if (/nitter|twitter|x\.com/i.test(feedUrl)) platform = 'X';
      else if (/t\.me|telegram/i.test(feedUrl)) platform = 'Telegram';

      for (const code of extractCodes(xml)) {
        results.push({
          code,
          platform,
          author: `${platform} RSS`,
          timestamp: Date.now(),
          upvotes: 0,
        });
      }
    } catch (err) {
      console.error(`RSS fetch error (${feedUrl}):`, err.message);
    }
  }
  return results;
}

/**
 * Deduplicates codes and keeps the newest MAX_STORED_CODES entries.
 */
function mergeAndSort(existingCodes, freshCodes) {
  const byCode = new Map();

  for (const item of [...existingCodes, ...freshCodes]) {
    if (!item?.code || !/^NG-[A-Za-z0-9]{6,12}$/.test(item.code)) continue;
    const key = item.code.toUpperCase();
    const prev = byCode.get(key);
    if (!prev || (item.timestamp || 0) >= (prev.timestamp || 0)) {
      byCode.set(key, item);
    }
  }

  return Array.from(byCode.values())
    .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
    .slice(0, MAX_STORED_CODES);
}

/**
 * Main execution entry point
 */
async function main() {
  const xToken = process.env.X_BEARER_TOKEN || '';
  const rssFeeds = process.env.RSS_FEEDS || '';

  const [existing, redditCodes, blueskyCodes, xCodes, rssCodes] = await Promise.all([
    loadExistingCodes(),
    fetchFromReddit(),
    fetchFromBluesky(),
    fetchFromX(xToken),
    fetchFromRssFeeds(rssFeeds),
  ]);

  const fresh = [...xCodes, ...rssCodes, ...redditCodes, ...blueskyCodes];
  const merged = mergeAndSort(existing, fresh);

  const payload = {
    updatedAt: Date.now(),
    count: merged.length,
    sources: {
      xEnabled: Boolean(xToken),
      rssEnabled: Boolean(rssFeeds),
      redditEnabled: true,
      blueskyEnabled: true,
    },
    codes: merged,
  };

  await writeFile(OUTPUT_FILE, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  console.log(`Updated codes.json: ${fresh.length} fetched, ${merged.length} total stored.`);
}

main().catch((err) => {
  console.error('Fatal error in fetch_codes.mjs:', err);
  process.exit(1);
});
