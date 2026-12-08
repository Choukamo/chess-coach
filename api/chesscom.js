export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Allow', 'GET');
    res.end(JSON.stringify({ error: 'Method Not Allowed' }));
    return;
  }

  let rawPath = '';
  try {
    const reqUrl = new URL(req.url || '/', 'http://localhost');
    rawPath = reqUrl.searchParams.get('path') || '';
  } catch {
    rawPath = '';
  }

  if (!rawPath && req.query && typeof req.query.path === 'string') {
    rawPath = req.query.path;
  }

  // Strict SSRF allowlist: only public Chess.com API /pub/ paths
  if (
    !rawPath ||
    rawPath.length > 300 ||
    rawPath.includes('..') ||
    rawPath.includes('//') ||
    rawPath.includes('@') ||
    !/^\/pub\/[a-zA-Z0-9._\-/%]+$/.test(rawPath)
  ) {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'Chemin Chess.com invalide' }));
    return;
  }

  let target;
  try {
    target = new URL(rawPath, 'https://api.chess.com');
  } catch {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'URL Chess.com invalide' }));
    return;
  }

  if (
    target.origin !== 'https://api.chess.com' ||
    !target.pathname.startsWith('/pub/') ||
    target.pathname.includes('..') ||
    target.search !== ''
  ) {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ error: 'Chemin Chess.com non autorisé' }));
    return;
  }

  try {
    const upstream = await fetch(target.toString(), {
      method: 'GET',
      headers: {
        'User-Agent': 'ChessCoachWeb/1.0 (https://chess-coach-two-flax.vercel.app)',
        Accept: 'application/json',
      },
    });

    const body = await upstream.text();
    res.statusCode = upstream.status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    if (upstream.ok) {
      res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=300');
    } else {
      res.setHeader('Cache-Control', 'no-store');
    }
    res.end(body);
  } catch {
    res.statusCode = 502;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify({ error: 'Impossible de contacter api.chess.com' }));
  }
}
