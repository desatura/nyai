const KEY = (process.env.OANDA_API_KEY || '').trim();
const ACC = (process.env.OANDA_ACCOUNT_ID || '').trim();
const ENV = (process.env.OANDA_ENV || 'practice').toLowerCase() === 'trade' ? 'trade' : 'practice';
const ROOT = `https://api-fx${ENV}.oanda.com`;

// ---- Harga live (Binance.us + Yahoo), dipakai tool get_live_price di ai.html ----
// api.binance.com di-block 451 (geo) dari server, .us jalan. Yahoo tidak punya
// simbol XAUUSD=X, emas = GC=F (futures COMEX); fallback PAXGUSDT (token emas 1:1).
const BINANCE = 'https://api.binance.us/api/v3/ticker/24hr';
async function fromBinance(sym) {
  const r = await fetch(`${BINANCE}?symbol=${sym}USDT`);
  if (!r.ok) throw new Error('binance ' + r.status);
  const d = await r.json();
  return { price: parseFloat(d.lastPrice), change24h: parseFloat(d.priceChangePercent) };
}
async function xauFromYahoo() {
  const r = await fetch('https://query1.finance.yahoo.com/v8/finance/chart/GC=F', { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!r.ok) throw new Error('yahoo ' + r.status);
  const d = await r.json();
  const m = d.chart.result[0].meta;
  return { price: m.regularMarketPrice, change24h: +(((m.regularMarketPrice / m.previousClose) - 1) * 100).toFixed(2) };
}
async function xauFromPaxg() { return fromBinance('PAXG'); }

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Content-Type', 'application/json');
  
  if (req.method === 'OPTIONS') return res.status(204).end();

  const urlPath = new URL(req.url, 'http://x').pathname;
  let path = urlPath.replace(/^\/api/, '');
  if (path === '') path = '/';

  try {
    if (path === '/oanda/v3/health') {
      return res.status(200).json({ proxy: 1, backend: 'vercel', version: 3, hasKey: !!KEY, hasAccount: !!ACC, oandaEnv: ENV });
    }

    if (path === '/price') {
      const symbol = String(req.query.symbol || 'BTC').toUpperCase();
      try {
        let out;
        if (symbol === 'XAU') {
          try { out = await xauFromYahoo(); out.source = 'yahoo GC=F'; }
          catch { out = await xauFromPaxg(); out.source = 'binance PAXGUSDT'; }
        } else {
          out = await fromBinance(symbol);
          out.source = 'binance.us';
        }
        return res.status(200).json({ symbol, price: out.price, change24h: out.change24h, source: out.source, updatedAt: new Date().toISOString() });
      } catch (e) {
        return res.status(502).json({ error: 'gagal tarik harga: ' + e.message });
      }
    }

    if (!KEY || !ACC) return res.status(500).json({ error: 'OANDA credentials missing' });

    let forwardPath = path.replace('/oanda', '');
    forwardPath = forwardPath.replace(/\/accounts\/(_)(\/|$)/g, '/accounts/' + ACC + '$2');
    forwardPath = forwardPath.replace(/\/accounts\/(\/|$)/g, '/accounts/' + ACC + '$1');

    const qs = new URLSearchParams();
    for (const k of Object.keys(req.query)) {
      if (k === 'path' || k === 't' || k === 'cache' || k === '_') continue;
      qs.set(k, String(req.query[k]));
    }
    const target = ROOT + forwardPath + (qs.toString() ? '?' + qs.toString() : '');
    
    const r = await fetch(target, { headers: { Authorization: 'Bearer ' + KEY, 'Accept-Datetime-Format': 'RFC3339' } });
    const body = await r.text();
    return res.status(r.status).send(body);
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
};
