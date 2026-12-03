'use strict';
/* Tracker palestra: il piano arriva da piano.json (lo aggiorniamo quando cambia),
   le serie registrate restano solo in questo browser (localStorage). */
(() => {
  const KEY = 'palestra.v1';
  const KEY_PIANO = 'palestra.piano';
  const $app = document.getElementById('app');
  const $top = document.getElementById('top');

  let piano = null;
  let stato = carica();
  const bozze = {};   // "slot|n" -> valori scritti ma non ancora confermati
  let promptInstalla = null; // evento di Chrome per installare l'app vera (WebAPK)
  const inApp = () => window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true || /[?&]app\b/.test(location.search);
  const extra = {};   // serie aggiunte a mano, per slot, solo per questa visita

  /* ---------- archiviazione ---------- */
  function nuovoStato() {
    return {
      versione: 1, scelte: {}, sedute: [], checkin: {}, corpo: [], importati: [],
      impostazioni: { massimale: null, settimanaManuale: null, schermoAcceso: true },
      pianoVisto: null
    };
  }
  function carica() {
    const base = nuovoStato();
    try {
      const s = JSON.parse(localStorage.getItem(KEY));
      if (s && s.versione === 1) {
        const out = Object.assign(base, s);
        out.impostazioni = Object.assign(nuovoStato().impostazioni, s.impostazioni || {});
        if (!Array.isArray(out.corpo)) out.corpo = [];
        if (!Array.isArray(out.importati)) out.importati = [];
        return out;
      }
    } catch (e) { /* stato illeggibile: si riparte */ }
    return base;
  }
  function salva() {
    try { localStorage.setItem(KEY, JSON.stringify(stato)); }
    catch (e) { toast('Non riesco a salvare: il browser blocca la memoria. Fai un backup da Altro.'); }
    programmaCloud();
  }

  /* ---------- cloud: un file JSON in un repo GitHub privato ----------
     Il token resta solo su questo telefono (chiave separata, mai nel backup). */
  const KEY_CLOUD = 'palestra.cloud';
  const FILE_CLOUD = 'dati/palestra.json';
  function cloud() {
    let c = {}; try { c = JSON.parse(localStorage.getItem(KEY_CLOUD)) || {}; } catch (e) { c = {}; }
    if (!c.repo) c.repo = 'evrec/palestra-dati';
    return c;
  }
  function setCloud(c) { try { localStorage.setItem(KEY_CLOUD, JSON.stringify(c)); } catch (e) { /* niente */ } }
  function cloudAttivo() { const c = cloud(); return !!(c.repo && c.token); }
  function b64(str) { return btoa(unescape(encodeURIComponent(str))); }
  function daB64(str) { return decodeURIComponent(escape(atob(str.replace(/\n/g, '')))); }
  async function gh(metodo, body, file) {
    const c = cloud();
    const r = await fetch(`https://api.github.com/repos/${c.repo}/contents/${file || FILE_CLOUD}`, {
      method: metodo, cache: 'no-store',
      headers: { Authorization: `Bearer ${c.token}`, Accept: 'application/vnd.github+json' },
      body: body ? JSON.stringify(body) : undefined
    });
    if (r.status === 404 && metodo === 'GET') return null;
    if (!r.ok) throw new Error(`GitHub ${r.status}`);
    return r.json();
  }
  let cloudT = null; let cloudInCorso = false;
  function programmaCloud() {
    if (!cloudAttivo()) return;
    clearTimeout(cloudT); cloudT = setTimeout(inviaCloud, 8000);
  }
  // Sedute aggiunte da fuori (es. una seduta segnata a mano in chat): stanno in un file a parte
  // che l'app non sovrascrive mai. Ognuna entra una volta sola, anche se poi la cancelli.
  const FILE_AGGIUNTE = 'dati/aggiunte.json';
  async function importaAggiunte() {
    if (!cloudAttivo()) return 0;
    let nuove = 0;
    try {
      const f = await gh('GET', null, FILE_AGGIUNTE);
      if (!f) return 0;
      const ag = JSON.parse(daB64(f.content));
      for (const r of (ag && ag.sedute) || []) {
        if (!r || !r.id || !Array.isArray(r.serie) || stato.importati.includes(r.id)) continue;
        stato.importati.push(r.id);
        if (stato.sedute.some(x => x.id === r.id)) continue;
        stato.sedute.push(r); nuove++;
      }
      for (const [id, v] of Object.entries((ag && ag.scelte) || {})) {
        const k = `scelta:${id}:${v && v.nome}`;
        if (!v || !v.nome || stato.importati.includes(k)) continue;
        stato.importati.push(k);
        if (!stato.scelte[id] || !stato.scelte[id].nome) { stato.scelte[id] = Object.assign({}, stato.scelte[id], { nome: v.nome }); nuove++; }
      }
      if (stato.importati.length) try { localStorage.setItem(KEY, JSON.stringify(stato)); } catch (e) { /* niente */ }
    } catch (e) { /* senza rete si riprova la prossima volta */ }
    return nuove;
  }
  async function inviaCloud(forza) {
    if (!cloudAttivo() || cloudInCorso) return false;
    cloudInCorso = true; clearTimeout(cloudT);
    const c = cloud();
    try {
      if (await importaAggiunte()) dopoImport();
      const attuale = await gh('GET');
      const testo = JSON.stringify(stato, null, 1);
      if (attuale && !forza && daB64(attuale.content) === testo) { c.ultimo = Date.now(); c.errore = null; setCloud(c); return true; }
      await gh('PUT', { message: `Palestra: dati del ${oggi()}`, content: b64(testo), sha: attuale ? attuale.sha : undefined });
      c.ultimo = Date.now(); c.errore = null; setCloud(c); return true;
    } catch (e) {
      c.errore = String(e.message || e); setCloud(c); return false;
    } finally { cloudInCorso = false; }
  }
  function dopoImport() {
    toast('Storia aggiornata dal cloud');
    const v = rotta().vista;
    if (v !== 'seduta' || !document.activeElement || document.activeElement.tagName !== 'INPUT') render();
  }
  async function scaricaCloud() {
    const attuale = await gh('GET');
    if (!attuale) return null;
    return JSON.parse(daB64(attuale.content));
  }

  /* ---------- utilità ---------- */
  const z = n => String(n).padStart(2, '0');
  function isoLocale(d) { return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`; }
  function oggi() { return isoLocale(new Date()); }
  function daISO(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
  function fmtData(s, opts) { return daISO(s).toLocaleDateString('it-IT', opts || { day: 'numeric', month: 'short' }); }
  function fmtNum(n) { return (Math.round(n * 100) / 100).toLocaleString('it-IT', { maximumFractionDigits: 2 }); }
  function fmtInput(n) { return n == null || n === '' ? '' : String(Math.round(n * 100) / 100).replace('.', ','); }
  function fmtSec(s) { return s >= 60 ? `${Math.floor(s / 60)}:${z(s % 60)} min` : `${s} s`; }
  function leggiNum(v) { const s = String(v == null ? '' : v).trim().replace(',', '.'); return s === '' ? NaN : Number(s); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function norm(s) { return String(s || '').trim().toLowerCase(); }
  function parseRange(r) { const m = String(r || '').match(/(\d+)\D+(\d+)/); return m ? { min: +m[1], max: +m[2] } : null; }
  function arrotonda(x, step) { return Math.round(x / step) * step; }
  // 1RM stimato da una serie (formula di Epley). Una serie al massimo vale per quello che è;
  // le altre si contano con il margine previsto quella settimana (o col RIR, nei dati vecchi).
  function stima(s, margine) {
    const m = s.max ? 0 : (s.rir != null && !isNaN(s.rir) ? s.rir : (margine || 0));
    return s.kg * (1 + (s.reps + m) / 30);
  }
  function migliore(serie, margine) { return serie.length ? Math.max(...serie.map(x => stima(x, margine))) : 0; }
  function margineDi(rec) { const w = settimanaById(rec.settimana); return w && w.margine != null ? w.margine : 2; }
  function passo(kg) { return kg < 10 ? 0.5 : kg < 30 ? 1 : 2.5; }
  function caricoPer(e1, reps, margine) { const x = e1 / (1 + (reps + margine) / 30); return arrotonda(x, passo(x)); }
  function rmEquivalente(e1, kg) { return Math.max(1, Math.round(30 * (e1 / kg - 1))); }

  let toastT;
  function toast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg; el.classList.add('on');
    clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('on'), 2800);
  }

  /* ---------- piano ---------- */
  function settimanaDaData(data) {
    const ss = piano.settimane;
    for (const w of ss) if (data >= w.dal && data <= w.al) return { w, fuori: null };
    if (data < ss[0].dal) return { w: ss[0], fuori: 'prima' };
    return { w: ss[ss.length - 1], fuori: 'dopo' };
  }
  function settimanaCorrente() {
    const man = stato.impostazioni.settimanaManuale;
    if (man) {
      const w = piano.settimane.find(x => x.id === man);
      if (w) return { w, manuale: true, fuori: null };
    }
    return Object.assign({ manuale: false }, settimanaDaData(oggi()));
  }
  function settimanaById(id) { return piano.settimane.find(w => w.id === id); }
  function sedutaById(id) { return piano.sedute.find(s => s.id === id); }
  function trovaSlot(id) {
    for (const sed of piano.sedute) for (const slot of sed.esercizi) if (slot.id === id) return { sed, slot };
    return {};
  }
  // Esercizio scelto: quello dello slot; se manca, quello già scelto in un altro slot con lo stesso
  // profilo di resistenza (es. la stessa macchina per i laterali in accorciamento).
  function nomeEsercizio(slot) {
    const proprio = stato.scelte[slot.id] && stato.scelte[slot.id].nome;
    if (proprio) return proprio;
    if (slot.profilo) {
      for (const sed of piano.sedute) for (const altro of sed.esercizi) {
        if (altro.id !== slot.id && altro.profilo === slot.profilo && stato.scelte[altro.id] && stato.scelte[altro.id].nome) return stato.scelte[altro.id].nome;
      }
    }
    return slot.esercizio || '';
  }
  function massimale() { return stato.impostazioni.massimale || piano.panca.massimale; }
  function blocchiPanca(sed, w) { return (piano.panca.schema[w.id] && piano.panca.schema[w.id][sed.id]) || []; }
  function righePanca(sed, w) {
    const out = []; const m = massimale(); const step = piano.panca.arrotondamento || 2.5;
    const blocchi = blocchiPanca(sed, w);
    for (const b of blocchi) {
      for (let i = 0; i < b.serie; i++) {
        out.push({ kg: arrotonda(m * b.pct, step), reps: b.reps, lbl: i === 0 && blocchi.length > 1 ? (b.nota || '') : '' });
      }
    }
    return out;
  }
  function numeroSerie(slot, sed, w) { return slot.top ? (slot.serie[w.colonna] || 2) : slot.panca ? righePanca(sed, w).length : (slot.serie[w.colonna] || 0); }
  function muscoli() {
    if (Array.isArray(piano.muscoli)) return piano.muscoli.map(m => m.nome);
    const out = [];
    for (const sed of piano.sedute) for (const slot of sed.esercizi) if (!out.includes(slot.muscolo)) out.push(slot.muscolo);
    return out;
  }

  /* ---------- registro ---------- */
  function recordDi(sedutaId, data, crea) {
    let r = stato.sedute.find(x => x.sedutaId === sedutaId && x.data === data);
    if (!r && crea) {
      r = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), sedutaId, data, settimana: settimanaCorrente().w.id, serie: [], nota: '' };
      stato.sedute.push(r);
    }
    return r;
  }
  function ordinaRec(a, b) {
    if (a.data !== b.data) return a.data < b.data ? -1 : 1;
    return ((a.serie[0] && a.serie[0].ts) || 0) - ((b.serie[0] && b.serie[0].ts) || 0);
  }
  // Sedute in cui compare questo esercizio: prima per slot e nome, poi per nome in altri slot
  // (es. la stessa macchina per i laterali usata lunedì e venerdì).
  function storico(slotId, nome, escludiId) {
    const n = norm(nome); const out = [];
    for (const r of stato.sedute) {
      if (r.id === escludiId) continue;
      let serie = r.serie.filter(s => s.slot === slotId && (!n || norm(s.esercizio) === n));
      if (!serie.length && n) serie = r.serie.filter(s => norm(s.esercizio) === n);
      if (serie.length) out.push({ rec: r, serie: serie.slice().sort((a, b) => a.n - b.n) });
    }
    return out.sort((a, b) => ordinaRec(a.rec, b.rec));
  }
  function andamento(slotId, nome) {
    const st = storico(slotId, nome, null).filter(h => {
      const w = settimanaById(h.rec.settimana); return !w || w.tipo !== 'Scarico';
    });
    const valori = st.map(h => ({ data: h.rec.data, v: migliore(h.serie, margineDi(h.rec)), serie: h.serie })).filter(p => p.v > 0);
    let calo = false;
    if (valori.length >= 3) {
      const n = valori.length;
      const prima = Math.max(...valori.slice(0, n - 2).map(p => p.v));
      calo = valori[n - 1].v < prima * 0.98 && valori[n - 2].v < prima * 0.98;
    }
    return { valori, calo };
  }
  // Tutte le sedute in cui compare un esercizio (per nome, in qualsiasi giorno), dalla più vecchia.
  function storiaNome(nome) {
    const n = norm(nome); if (!n) return [];
    return stato.sedute.map(r => ({ rec: r, serie: r.serie.filter(x => norm(x.esercizio) === n).sort((a, b) => a.n - b.n) }))
      .filter(h => h.serie.length).sort((a, b) => ordinaRec(a.rec, b.rec));
  }
  function topSet(serie) { return serie.find(x => x.max) || serie.reduce((m, x) => (!m || x.kg > m.kg || (x.kg === m.kg && x.reps > m.reps) ? x : m), null); }
  function migliorePrima(slotId, nome, escludiId) {
    let best = 0;
    for (const h of storico(slotId, nome, escludiId)) best = Math.max(best, migliore(h.serie, margineDi(h.rec)));
    return best;
  }
  function durata(rec) {
    if (!rec || !rec.inizio) return '';
    const sec = Math.max(0, Math.round(((rec.fine || Date.now()) - rec.inizio) / 1000));
    const h = Math.floor(sec / 3600); const m = Math.floor(sec % 3600 / 60);
    return h ? `${h} h ${z(m)} min` : `${m}:${z(sec % 60)}`;
  }

  function stimaMassimale() {
    const recs = stato.sedute.filter(r => {
      const w = settimanaById(r.settimana);
      return (!w || w.tipo !== 'Scarico') && r.serie.some(s => s.slot === 'g1-panca' || s.slot === 'g4-panca');
    }).sort(ordinaRec);
    const ultimo = recs[recs.length - 1];
    if (!ultimo) return null;
    const v = migliore(ultimo.serie.filter(s => s.slot === 'g1-panca' || s.slot === 'g4-panca'), margineDi(ultimo));
    return v ? arrotonda(v, 0.5) : null;
  }

  // RM di riferimento: l'ultima seduta; se è andata peggio della precedente, la media delle due
  // (una giornata storta non deve far crollare i carichi).
  function rmRiferimento(slotId, nome, escludiId) {
    const st = storico(slotId, nome, escludiId).filter(h => { const w = settimanaById(h.rec.settimana); return !w || w.tipo !== 'Scarico'; });
    const v = st.map(h => migliore(h.serie, margineDi(h.rec))).filter(x => x > 0);
    if (!v.length) return null;
    const ult = v[v.length - 1];
    return v.length > 1 && ult < v[v.length - 2] ? (ult + v[v.length - 2]) / 2 : ult;
  }

  /* ---------- sovraccarico progressivo ---------- */
  // Metodo JP: top set + back-off a cedimento. Il peso resta finché il top set non chiude il range,
  // poi sale del 5% circa; back-off −20% (deciso con Gabriele), corretta del 5% se esce dal range.
  function arrotondaGiu(x) { const st = passo(x); return Math.floor(x / st + 1e-6) * st; }
  // Panca senza storia su questa variante: si parte dall'RM stimato delle altre sedute di panca
  // (o dal massimale impostato), corretto per la variante (es. fermo lungo un po' più basso).
  function riferimentoPanca(escludiId) {
    const recs = stato.sedute.filter(r => r.id !== escludiId && r.serie.some(x => x.slot === 'g1-panca' || x.slot === 'g4-panca'))
      .filter(r => { const w = settimanaById(r.settimana); return !w || w.tipo !== 'Scarico'; }).sort(ordinaRec);
    const ult = recs[recs.length - 1];
    if (ult) {
      const serie = ult.serie.filter(x => x.slot === 'g1-panca' || x.slot === 'g4-panca');
      const v = migliore(serie, margineDi(ult));
      const t = serie.reduce((m, x) => (!m || stima(x, margineDi(ult)) > stima(m, margineDi(ult)) ? x : m), null);
      if (v) return { e1: v, fonte: `${fmtNum(t.kg)} × ${t.reps} del ${fmtData(ult.data)}` };
    }
    const m = massimale();
    return m ? { e1: m, fonte: 'il massimale impostato' } : null;
  }
  function aumenta(kg) { const x = kg * 1.05; let r = arrotonda(x, passo(x)); if (r <= kg) r = kg + passo(kg); return r; }
  function riduci(kg, f) { const x = kg * (1 - f); return arrotonda(x, passo(x)); }
  function prescrizioneJP(sed, slot, w, rec) {
    const nome = nomeEsercizio(slot);
    const st = storico(slot.id, nome, rec && rec.id);
    const ultima = st[st.length - 1];
    const n = slot.serie[w.colonna] || 2;
    const top = parseRange(slot.top); const back = parseRange(slot.back || slot.top);
    // back-off: 20% sotto il top set; se la volta scorsa è finita fuori dal suo range,
    // la percentuale si corregge del 5% solo per questo esercizio
    const base = slot.calo != null ? slot.calo : (piano.calo != null ? piano.calo : 0.2);
    const scarico = w.tipo === 'Scarico';
    const cedimento = slot.cedimento !== false && !scarico;
    // top set della volta scorsa: la prima serie a cedimento; nei dati vecchi, la serie più pesante
    const piuPesante = serie => serie.reduce((m, x) => (!m || x.kg > m.kg || (x.kg === m.kg && x.reps > m.reps) ? x : m), null);
    const tPrec = ultima ? (ultima.serie.find(x => x.n === 1 && x.max) || piuPesante(ultima.serie)) : null;
    const bPrec = tPrec ? ultima.serie.find(x => x.n === tPrec.n + 1 && x.kg < tPrec.kg) || null : null;
    const margine = r => (r.max >= 15 ? 4 : 2);
    let kg = null; let kgB = null; let rT = null; let rB = null; let motivo = ''; let primaVolta = false;
    let calo = base; let notaCalo = '';
    if (bPrec && !scarico) {
      const dPrec = 1 - bPrec.kg / tPrec.kg;
      if (bPrec.reps < back.min) calo = Math.max(base, dPrec + 0.05);
      else if (bPrec.reps > back.max) calo = Math.max(0.05, dPrec - 0.05);
      if (calo > base + 0.005) notaCalo = `la volta scorsa la back-off è finita sotto il range (${bPrec.reps}), quindi scende di più`;
      else if (calo < base - 0.005) notaCalo = `la volta scorsa la back-off è finita sopra il range (${bPrec.reps}), quindi scende di meno`;
    }
    const rif = !tPrec && slot.panca ? riferimentoPanca(rec && rec.id) : null;
    if (rif) {
      const f = slot.fattore || 1;
      rT = top.min + 1;
      kg = arrotondaGiu(rif.e1 * f / (1 + rT / 30));
      motivo = `Prima volta su questa variante: peso calcolato dal tuo RM stimato (<b>≈ ${fmtNum(Math.round(rif.e1))} kg</b>, da ${esc(rif.fonte)})${f < 1 ? `, ${Math.round((1 - f) * 100)}% in meno per il fermo lungo` : ''}.`;
    } else if (!tPrec) {
      primaVolta = true;
    } else {
      kg = tPrec.kg;
      if (scarico) { rT = Math.max(1, Math.min(tPrec.reps, top.max) - margine(top)); motivo = 'Scarico: stessi pesi, fermati prima del cedimento.'; }
      else if (tPrec.reps >= top.max) { kg = aumenta(kg); rT = top.min; motivo = `La volta scorsa hai chiuso il range (${tPrec.reps} ripetizioni): <b>peso su</b>. Se la macchina non ha quel peso, usa il più vicino sopra.`; }
      else if (tPrec.reps < top.min) { kg = Math.min(riduci(kg, 0.05), arrotondaGiu(stima(tPrec, 0) / (1 + (top.min + 1) / 30))); rT = top.min; motivo = `La volta scorsa eri sotto il range (${tPrec.reps}): scendi un po' per restarci.`; }
      else { rT = tPrec.reps + 1; motivo = `Stesso peso: <b>batti ${tPrec.reps} ripetizioni</b>.`; }
    }
    // se il top set di oggi è già segnato, la back-off parte dal peso che hai usato davvero
    const topOggi = rec ? rec.serie.find(x => x.slot === slot.id && x.n === 1) : null;
    const kgRif = topOggi ? topOggi.kg : kg;
    if (kgRif != null) {
      kgB = scarico && bPrec ? bPrec.kg : Math.max(riduci(kgRif, calo), slot.minimo || 0);
      if (scarico) rB = bPrec ? Math.max(1, Math.min(bPrec.reps, back.max) - margine(back)) : Math.max(1, back.min - margine(back));
      else rB = bPrec && Math.abs(bPrec.kg - kgB) < 0.01 ? Math.min(bPrec.reps + 1, back.max) : back.min;
    }
    let testo;
    if (primaVolta && !topOggi) {
      testo = `Prima volta: dopo il riscaldamento, top set ${cedimento ? 'a cedimento ' : ''}tra <b>${top.min} e ${top.max}</b> ripetizioni. Poi back-off con il ${Math.round(calo * 100)}% in meno, tra ${back.min} e ${back.max}.`;
    } else {
      const ced = cedimento ? 'a cedimento, ' : '';
      const righeTop = primaVolta ? `Top set: ${ced}range ${esc(slot.top)}.` : `Top set: <b>${fmtNum(kg)} kg</b>, ${ced}obiettivo <b>${rT}${cedimento ? '+' : ''}</b> (range ${esc(slot.top)}).`;
      const percento = scarico ? 'stesso peso della volta scorsa' : `${Math.round(calo * 100)}% in meno${topOggi ? ` dei ${fmtNum(topOggi.kg)} kg di oggi` : ''}${notaCalo ? `: ${notaCalo}` : ''}`;
      testo = `${motivo ? motivo + '<br>' : ''}${righeTop}<br>Back-off: <b>${n - 1} × ${fmtNum(kgB)} kg</b> (${percento}), ${ced}range ${esc(slot.back || slot.top)}.`;
    }
    if (n > 2 && !scarico) testo += `<br><span class="mute">Overreaching: ${n - 2 === 1 ? 'una back-off in più' : `${n - 2} back-off in più`} rispetto alla base.</span>`;
    if (!cedimento && !scarico) testo += '<br><span class="mute">Niente cedimento su questo esercizio.</span>';
    const righe = Array.from({ length: n }, (_, i) => i === 0
      ? { n: 1, kg, reps: rT, max: cedimento, lbl: 'Top set' }
      : { n: i + 1, kg: kgB, reps: rB, max: cedimento, lbl: i === 1 ? 'Back-off' : (i === 2 ? 'Back-off in più' : '') });
    return { righe, testo, ultima, rm: null, n };
  }

  // Cosa fare oggi per un esercizio: righe delle serie (kg, reps, serie al massimo) e testo.
  function prescrizione(sed, slot, w, rec) {
    if (slot.top) return prescrizioneJP(sed, slot, w, rec);
    const nome = nomeEsercizio(slot);
    const st = storico(slot.id, nome, rec && rec.id);
    const ultima = st[st.length - 1];
    const n = numeroSerie(slot, sed, w);
    const scarico = w.tipo === 'Scarico';
    const amrap = !scarico && slot.amrap !== false && (!slot.panca || slot.amrap === true);
    const step = piano.panca.arrotondamento || 2.5;
    let righe = []; let testo = ''; let rm = null;
    if (slot.panca) {
      const m = massimale();
      righe = righePanca(sed, w).map((r, i) => ({ n: i + 1, kg: r.kg, reps: r.reps, lbl: r.lbl }));
      testo = blocchiPanca(sed, w).map(b => {
        const kg = arrotonda(m * b.pct, step);
        return `${b.nota ? esc(b.nota) + ': ' : ''}<b>${b.serie} × ${b.reps}</b> con <b>${fmtNum(kg)} kg</b> <span class="mute">(≈ il tuo ${rmEquivalente(m, kg)}RM)</span>`;
      }).join('<br>');
      if (amrap) testo += '<br>Ultima serie: <b>più ripetizioni pulite possibili</b>, sempre col fermo.';
    } else {
      const range = parseRange(slot.reps) || { min: 8, max: 12 };
      const reps = Math.floor((range.min + range.max) / 2);
      rm = rmRiferimento(slot.id, nome, rec && rec.id);
      if (rm == null) {
        righe = Array.from({ length: n }, (_, i) => ({ n: i + 1, kg: ultima && ultima.serie[i] ? ultima.serie[i].kg : null, reps: null }));
        if (slot.topset && amrap) {
          righe[0].max = true; righe[0].lbl = 'Top set'; if (righe[1]) righe[1].lbl = 'Back-off';
          testo = `Prima volta: dopo il riscaldamento fai il top set al massimo delle ripetizioni pulite, restando intorno a ${range.min}–${range.max}. Poi le back-off con circa il 15% in meno. Dal top set calcolo il tuo RM.`;
        } else if (!amrap) {
          testo = `Prima volta: trova un peso con cui arrivi a ${range.min}–${range.max} ripetizioni, fermandoti quando la tecnica peggiora. Da lì calcolo i carichi.`;
        } else {
          testo = `Prima volta: usa le prime serie per trovare il carico, poi fai l'ultima al massimo delle ripetizioni pulite, restando intorno a ${range.min}–${range.max}. Da lì calcolo il tuo RM.`;
        }
      } else {
        const m = scarico ? Math.max(w.margine, 4) : w.margine;
        const kg = caricoPer(rm, reps, m);
        righe = Array.from({ length: n }, (_, i) => ({ n: i + 1, kg, reps }));
        if (slot.topset && !scarico) {
          // top set al massimo nella parte bassa del range, poi back-off al ~85%
          const topReps = range.min; const top = caricoPer(rm, topReps, 0);
          const back = arrotonda(top * 0.85, passo(top * 0.85));
          righe = Array.from({ length: n }, (_, i) => i === 0
            ? { n: 1, kg: top, reps: topReps, max: true, lbl: 'Top set' }
            : { n: i + 1, kg: back, reps, lbl: i === 1 ? 'Back-off' : '' });
          const record = Math.floor(30 * (rm / top - 1) + 1e-6) + 1;
          return { righe, ultima, rm, n, testo: `Top set: <b>${fmtNum(top)} kg</b> al massimo, record da battere <b>${record} ripetizioni</b>.<br>Back-off: <b>${n - 1} × ${reps}</b> con <b>${fmtNum(back)} kg</b>.` };
        }
        testo = `<b>${n} × ${reps}</b> con <b>${fmtNum(kg)} kg</b> <span class="mute">(≈ il tuo ${Math.round(reps + m)}RM)</span>`;
        if (amrap && kg > 0) {
          const record = Math.floor(30 * (rm / kg - 1) + 1e-6) + 1;
          testo += `<br>Ultima serie: <b>più ripetizioni pulite possibili</b>. Record da battere: <b>${record} ripetizioni</b>.`;
        }
        if (scarico) testo += '<br>Scarico: nessuna serie al massimo.';
        testo += '<br><span class="mute">Se quel peso non c\'è, usa il più vicino.</span>';
      }

    }
    if (amrap && righe.length && !righe.some(r => r.max)) righe[righe.length - 1].max = true;
    return { righe, testo, ultima, rm, n };
  }

  /* ---------- segnali di overreaching ---------- */
  function segnali(w) {
    const out = []; const cali = [];
    for (const sed of piano.sedute) for (const slot of sed.esercizi) {
      if (andamento(slot.id, nomeEsercizio(slot)).calo) cali.push(nomeEsercizio(slot) || slot.target);
    }
    const ci = stato.checkin[w.id] || {};
    const compilato = Object.keys(ci).some(k => k !== 'nota' && ci[k] != null);
    const fatica = ci.sonno != null && ci.energia != null && ci.sonno <= 2 && ci.energia <= 2;
    if (cali.length) out.push({ liv: cali.length >= 2 ? 'bad' : 'warn', testo: `Prestazione in calo da 2 sedute: ${cali.join(', ')}.` });
    if (fatica) out.push({ liv: 'warn', testo: 'Sonno ed energia bassi questa settimana.' });
    if (ci.dolori === 2) out.push({ liv: 'bad', testo: 'Dolori articolari evidenti.' });
    else if (ci.dolori === 1) out.push({ liv: 'warn', testo: 'Dolori articolari lievi: tienili d\'occhio.' });
    if (ci.schiena) out.push({ liv: 'bad', testo: 'Fastidio alla schiena: togli l\'esercizio che lo provoca e scrivimelo.' });
    const forte = cali.length >= 2 || (fatica && cali.length >= 1) || ci.dolori === 2;
    let verdetto;
    if (w.tipo === 'Scarico') verdetto = { liv: 'ok', testo: 'Settimana di scarico: recupera, l\'adattamento arriva adesso.' };
    else if (forte) verdetto = {
      liv: 'bad',
      testo: w.tipo === 'Overreaching'
        ? 'Overreaching raggiunto: dopo questa settimana scarico, come da piano.'
        : 'Overreaching raggiunto prima del previsto: valuta di anticipare lo scarico e mandami il resoconto.'
    };
    else if (w.tipo === 'Overreaching' && compilato && !out.length) verdetto = { liv: 'warn', testo: 'Nessun segno di overreaching in S4: possiamo valutare una seconda settimana di S4. Mandami il resoconto.' };
    else if (out.length) verdetto = { liv: 'warn', testo: 'Qualche segnale da tenere d\'occhio: per ora si va avanti col piano.' };
    else verdetto = { liv: 'ok', testo: 'In linea con il piano.' };
    return { segnali: out, verdetto, compilato };
  }

  /* ---------- resoconto da incollare in chat ---------- */
  function resoconto() {
    const { w, manuale } = settimanaCorrente();
    const r = [];
    r.push(`Resoconto palestra · ${fmtData(oggi(), { day: 'numeric', month: 'long', year: 'numeric' })}`);
    r.push(`${piano.titolo} (piano ${piano.versione}) · settimana ${w.nome}, ${w.tipo}${manuale ? ' · impostata a mano' : ''}`);
    const st = stimaMassimale();
    r.push(`Massimale panca usato: ${fmtNum(massimale())} kg${st ? ` · stima dalle ultime serie: ${fmtNum(st)} kg` : ''}`);
    r.push('', 'ESERCIZI SCELTI');
    for (const sed of piano.sedute) for (const slot of sed.esercizi) {
      const sc = stato.scelte[slot.id] || {};
      const rmS = slot.panca ? null : rmRiferimento(slot.id, nomeEsercizio(slot), null);
      r.push(`[${sed.id} ${sed.nome}] ${slot.target}: ${nomeEsercizio(slot) || '— non scelto'}${rmS ? ` · 1RM stimato ${fmtNum(arrotonda(rmS, 0.5))} kg` : ''}${sc.nota ? ` · note: ${sc.nota}` : ''}`);
    }
    r.push('', 'SEDUTE (ultimi 14 giorni)');
    const limite = isoLocale(new Date(Date.now() - 14 * 864e5));
    const recs = stato.sedute.filter(x => x.data >= limite && x.serie.length).sort(ordinaRec);
    if (!recs.length) r.push('Nessuna seduta registrata.');
    for (const rec of recs) {
      const sed = sedutaById(rec.sedutaId);
      r.push(`${fmtData(rec.data, { weekday: 'short', day: 'numeric', month: 'short' })} · ${sed ? sed.nome : rec.sedutaId} (${rec.settimana})`);
      const per = {};
      for (const s of rec.serie.slice().sort((a, b) => a.n - b.n)) (per[s.slot] = per[s.slot] || []).push(s);
      const ordine = sed ? sed.esercizi.map(e => e.id).concat(Object.keys(per).filter(k => !sed.esercizi.some(e => e.id === k))) : Object.keys(per);
      for (const id of ordine) {
        const ss = per[id]; if (!ss) continue;
        r.push(`  ${ss[0].esercizio || id}: ${ss.map(s => `${fmtNum(s.kg)}×${s.reps}${s.max ? ' (max)' : s.rir != null ? '@' + s.rir : ''}`).join(' · ')}`);
      }
      if (rec.nota) r.push(`  note: ${rec.nota}`);
    }
    r.push('');
    const ci = stato.checkin[w.id];
    if (ci) {
      const dol = ['nessuno', 'lievi', 'evidenti'][ci.dolori];
      r.push(`CHECK-IN ${w.nome}: sonno ${ci.sonno ?? '–'}/5, energia ${ci.energia ?? '–'}/5, sensazioni ${ci.sensazioni ?? '–'}/5, dolori articolari ${dol || '–'}, schiena ${ci.schiena ? 'fastidio' : 'ok'}${ci.nota ? ` · ${ci.nota}` : ''}`);
    }
    const m1 = mediaCorpo('peso', 7, 0); const vite = stato.corpo.filter(x => x.vita != null);
    if (m1 || vite.length) r.push(`CORPO: ${m1 ? `peso medio 7 giorni ${fmtNum(Math.round(m1 * 10) / 10)} kg` : ''}${vite.length ? `${m1 ? ', ' : ''}vita ${fmtNum(vite[vite.length - 1].vita)} cm` : ''}`);
    const sg = segnali(w);
    r.push(`SEGNALI: ${sg.verdetto.testo}${sg.segnali.length ? ' ' + sg.segnali.map(s => s.testo).join(' ') : ''}`);
    return r.join('\n');
  }

  /* ---------- timer di recupero ---------- */
  const timer = { fine: 0, id: null, etichetta: '', suonato: false };
  let actx = null;
  function audio() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      if (!actx) actx = new AC();
      if (actx.state === 'suspended') actx.resume();
      return actx;
    } catch (e) { return null; }
  }
  function suona() {
    try { if (navigator.vibrate) navigator.vibrate([250, 120, 250]); } catch (e) { /* niente vibrazione */ }
    const ctx = audio(); if (!ctx) return;
    [0, 0.28].forEach(t0 => {
      const o = ctx.createOscillator(); const g = ctx.createGain();
      o.frequency.value = 880; o.connect(g); g.connect(ctx.destination);
      const t = ctx.currentTime + t0;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
      o.start(t); o.stop(t + 0.2);
    });
  }
  function avviaTimer(sec, etichetta) {
    timer.fine = Date.now() + sec * 1000; timer.etichetta = etichetta; timer.suonato = false;
    const el = document.getElementById('timer');
    el.classList.add('on'); el.classList.remove('end');
    clearInterval(timer.id); timer.id = setInterval(tick, 250); tick();
  }
  function fermaTimer() {
    clearInterval(timer.id); timer.id = null; timer.fine = 0;
    document.getElementById('timer').classList.remove('on', 'end');
  }
  function tick() {
    if (!timer.fine) return;
    const resto = Math.ceil((timer.fine - Date.now()) / 1000);
    const el = document.getElementById('timer');
    const t = document.getElementById('timer-t'); const lab = document.getElementById('timer-lab');
    if (resto <= 0) {
      t.textContent = '0:00'; lab.textContent = 'Recupero finito: vai con la prossima serie';
      el.classList.add('end');
      if (!timer.suonato) { timer.suonato = true; suona(); }
      if (resto < -45) fermaTimer();
    } else {
      t.textContent = `${Math.floor(resto / 60)}:${z(resto % 60)}`;
      lab.textContent = `Recupero · ${timer.etichetta}`;
    }
  }

  /* ---------- schermo acceso durante la seduta ---------- */
  let lock = null;
  async function schermo(on) {
    try {
      if (on && 'wakeLock' in navigator && !lock) {
        lock = await navigator.wakeLock.request('screen');
        lock.addEventListener('release', () => { lock = null; });
      } else if (!on && lock) { await lock.release(); lock = null; }
    } catch (e) { lock = null; }
  }

  /* ---------- interfaccia ---------- */
  function rotta() {
    const p = location.hash.replace(/^#\/?/, '').split('/');
    return { vista: p[0] || 'oggi', arg: p[1] ? decodeURIComponent(p[1]) : null };
  }
  function setTop(titolo, opz) {
    opz = opz || {};
    $top.innerHTML = `${opz.back ? '<button class="back" type="button" data-action="indietro" aria-label="Indietro">‹</button>' : ''}<h1>${esc(titolo)}</h1>${opz.chip || ''}`;
  }
  function chipSettimana(info) {
    const { w, manuale } = info;
    const cls = w.tipo === 'Scarico' ? 'ok' : w.tipo === 'Overreaching' ? 'warn' : 'gold';
    const corto = w.id === 'SC' ? 'Scarico' : w.id;
    return `<span class="chip ${cls}">${esc(corto)}${manuale ? ' ✎' : ''}</span>`;
  }
  function serieFatte(sedId, wid) {
    return stato.sedute.filter(r => r.sedutaId === sedId && r.settimana === wid).reduce((a, r) => a + r.serie.length, 0);
  }
  function seriePreviste(sed, w) { return sed.esercizi.reduce((a, s) => a + numeroSerie(s, sed, w), 0); }

  function render() {
    if (!piano) return;
    const r = rotta();
    document.querySelectorAll('nav.tabs a').forEach(a => a.classList.toggle('on', a.dataset.tab === (r.vista === 'seduta' || r.vista === 'anteprima' ? 'oggi' : (r.vista === 'storico' || r.vista === 'esercizio') ? 'progressi' : r.vista === 'riepilogo' ? 'oggi' : r.vista)));
    if (r.vista !== 'seduta') schermo(false);
    if (r.vista === 'seduta') vistaSeduta(r.arg);
    else if (r.vista === 'anteprima') vistaAnteprima(r.arg);
    else if (r.vista === 'progressi') vistaProgressi();
    else if (r.vista === 'storico') vistaStorico();
    else if (r.vista === 'esercizio') vistaEsercizio(r.arg);
    else if (r.vista === 'riepilogo') vistaRiepilogo(r.arg);
    else if (r.vista === 'settimana') vistaSettimana(r.arg);
    else if (r.vista === 'altro') vistaAltro();
    else vistaOggi();
  }

  function vistaOggi() {
    const info = settimanaCorrente(); const { w, manuale, fuori } = info;
    setTop('Palestra', { chip: chipSettimana(info) });
    const g = new Date().getDay();
    const giorni = s => [].concat(s.giorno);
    const sedOggi = piano.sedute.find(s => giorni(s).includes(g) && !(giorni(s).length > 1 && g === 0 && serieFatte(s.id, settimanaCorrente().w.id)));
    let h = `<div class="card hero">
      <h3>${esc(w.nome)} · ${esc(w.tipo)}</h3>
      <p class="mute small">${fmtData(w.dal)} – ${fmtData(w.al)}${manuale ? ' · impostata a mano' : ''}</p>
      <p>${esc(w.nota || '')}</p>
      ${fuori === 'dopo' ? '<p class="small">Mesociclo finito: test di 3 ripetizioni massimali con fermo alla panca, poi mandami il resoconto da Altro.</p>' : ''}
    </div>`;
    if (promptInstalla && !inApp()) {
      h += `<div class="card"><div class="spread"><b>Installala come app</b></div>
        <p class="small mute">Si apre a tutto schermo, ha la sua icona tra le app e funziona senza rete.</p>
        <button class="btn primary block" type="button" data-action="installa" style="margin-top:10px">Installa l'app</button></div>`;
    }
    if (!stato.corpo.some(x => x.data === oggi() && x.peso != null)) h += cardCorpo();
    if (w.id === 'S0') {
      let tot = 0, scelti = 0;
      for (const sed of piano.sedute) for (const slot of sed.esercizi) { tot++; if (nomeEsercizio(slot)) scelti++; }
      h += `<div class="card"><div class="spread"><b>Esercizi scelti</b><span class="num">${scelti} / ${tot}</span></div>
        <div class="bar"><i style="width:${Math.round(scelti / tot * 100)}%"></i></div>
        <p class="small mute">In ogni seduta scrivi l'esercizio sopra al target. Quando hai finito: Altro → Copia resoconto.</p></div>`;
    }
    if (sedOggi) {
      const rec = recordDi(sedOggi.id, oggi(), false);
      const iniziata = rec && rec.serie.length;
      h += `<h2>Oggi</h2><div class="card">
        <p class="mute small" style="margin:0 0 4px">${esc(sedOggi.nome)} · ${esc(sedOggi.id)}</p>
        <h3>${esc(sedOggi.titolo)}</h3>
        <p class="mute small">${seriePreviste(sedOggi, w)} serie previste${iniziata ? ` · ${rec.serie.length} già registrate` : ''}${rec && rec.fine ? ' · completata' : ''}</p>
        <table class="mini"><tbody>${sedOggi.esercizi.map(slot => {
          const nome = nomeEsercizio(slot);
          const st = storico(slot.id, nome, rec && rec.id); const u = st[st.length - 1]; const t = u ? topSet(u.serie) : null;
          return `<tr><td>${nome ? esc(nome) : `<span class="mute">${esc(slot.target.split('·')[0].trim())}: da scegliere</span>`}</td><td class="r num mute">${t ? `${fmtNum(t.kg)}×${t.reps}` : ''}</td></tr>`;
        }).join('')}</tbody></table>
        ${rec && rec.fine ? `<a class="btn block" style="margin-top:10px" href="#/riepilogo/${rec.id}">Riepilogo della seduta</a>` : ''}
        <div class="duo"><a class="btn" href="#/anteprima/${sedOggi.id}">Anteprima</a>
        <a class="btn primary" href="#/seduta/${sedOggi.id}">${iniziata ? 'Continua la seduta' : 'Inizia la seduta'}</a></div>
      </div>`;
    } else {
      const prossima = piano.sedute.find(s => Math.max(...giorni(s).map(x => x || 7)) > (g || 7) && !serieFatte(s.id, w.id)) || piano.sedute.find(s => !serieFatte(s.id, w.id));
      h += `<h2>Oggi</h2><div class="card"><h3>Riposo</h3>
        ${prossima ? `<p class="mute small">Prossima: ${esc(prossima.nome)} · ${esc(prossima.titolo)}</p>
        <a class="btn block" style="margin-top:12px" href="#/anteprima/${prossima.id}">Anteprima di ${esc(prossima.nome)}</a>` : '<p class="mute small">Settimana completata.</p>'}
      </div>`;
    }
    h += '<h2>Questa settimana</h2>';
    for (const sed of piano.sedute) {
      const fatte = serieFatte(sed.id, w.id); const prev = seriePreviste(sed, w);
      h += `<div class="card"><a class="session-link ${fatte ? 'done' : ''}" href="#/anteprima/${sed.id}">
        <span class="day">${fatte ? '✓' : esc(sed.nome.slice(0, 3))}</span>
        <span class="txt"><b>${esc(sed.nome)}</b><span>${esc(sed.titolo)}</span></span>
        <span class="num mute small">${fatte}/${prev}</span></a></div>`;
    }
    const sg = segnali(w);
    if (sg.segnali.length || sg.verdetto.liv !== 'ok') {
      h += `<a class="card" style="display:block;text-decoration:none;color:inherit" href="#/settimana">
        <div class="signal"><span class="dot ${sg.verdetto.liv}"></span><span>${esc(sg.verdetto.testo)}</span></div></a>`;
    }
    $app.innerHTML = h;
  }

  function vistaSeduta(id) {
    const sed = sedutaById(id);
    if (!sed) { location.hash = '#/'; return; }
    const info = settimanaCorrente(); const { w } = info;
    const rec = recordDi(sed.id, oggi(), false);
    setTop(`${sed.nome} · ${sed.id}`, { back: true, chip: chipSettimana(info) });
    const fatte = rec ? rec.serie.length : 0; const previste = seriePreviste(sed, w);
    let h = `<div class="sessbar"><span class="mute small">${esc(sed.titolo)} · ${esc(w.nome)}</span>
      <span class="num small"><span id="durata">${rec && rec.inizio ? durata(rec) : 'non iniziata'}</span> · <span id="conteggio">${fatte}</span>/${previste} serie</span></div>`;
    sed.esercizi.forEach(slot => { h += cardEsercizio(sed, slot, w, rec); });
    h += `<div class="card"><label class="q" for="nota-seduta">Note della seduta</label>
      <textarea id="nota-seduta" data-change="nota-seduta" data-sed="${sed.id}" placeholder="Com'è andata, cosa cambiare…">${esc(rec ? rec.nota : '')}</textarea>
      <p class="small mute">Ogni serie confermata è già salvata.</p></div>
      <button class="btn primary block" type="button" data-action="termina" data-sed="${sed.id}">Termina la seduta</button>`;
    $app.innerHTML = h;
    if (stato.impostazioni.schermoAcceso) schermo(true);
  }

  function chipsEsercizio(slot, n, w) {
    return [
      `<span class="chip">${n} serie</span>`,
      slot.top ? `<span class="chip">${esc(slot.top)} · ${esc(slot.back || slot.top)}</span>` : slot.panca ? '' : `<span class="chip">${esc(slot.reps)} reps</span>`,
      `<span class="chip">recupero ${fmtSec(slot.recupero || 90)}</span>`,
      slot.superserie ? `<span class="chip gold">superserie ${esc(slot.superserie)}</span>` : ''
    ].join('');
  }
  function linkEsercizio(nome) { return nome ? `#/esercizio/${encodeURIComponent(nome)}` : ''; }
  function bloccoUltima(ultima, nome) {
    if (!nome && !ultima) return '';
    if (!ultima) return `<div class="last"><span class="lab">Prima volta con questo esercizio</span></div>`;
    const top = topSet(ultima.serie);
    const e1 = migliore(ultima.serie, margineDi(ultima.rec));
    return `<div class="last">
      <div class="spread"><span class="lab">Ultima volta · ${esc(fmtData(ultima.rec.data, { weekday: 'short', day: 'numeric', month: 'short' }))}</span>
      ${nome ? `<a class="small" href="${linkEsercizio(nome)}">storico ›</a>` : ''}</div>
      <div class="last-sets num">${ultima.serie.map(x => `<span class="${x === top ? 'top' : ''}">${fmtNum(x.kg)}×${x.reps}${x.max ? '↑' : ''}</span>`).join('')}</div>
      <div class="small mute num">Top set ${fmtNum(top.kg)} kg × ${top.reps} · 1RM stimato ${fmtNum(arrotonda(e1, 0.5))} kg</div>
    </div>`;
  }

  function cardEsercizio(sed, slot, w, rec) {
    const nome = nomeEsercizio(slot);
    const sc = stato.scelte[slot.id] || {};
    const pr = prescrizione(sed, slot, w, rec);
    const loggate = rec ? rec.serie.filter(s => s.slot === slot.id) : [];
    let goal = pr.testo;
    if (slot.panca && loggate.length) goal += `<br><span class="mute">Massimale stimato dalle serie di oggi: ${fmtNum(arrotonda(migliore(loggate, w.margine), 0.5))} kg (usato: ${fmtNum(massimale())} kg)</span>`;
    const righe = pr.righe.slice();
    const maxN = Math.max(pr.n + (extra[slot.id] || 0), ...loggate.map(s => s.n), 0);
    for (let i = righe.length; i < maxN; i++) {
      const prima = righe[righe.length - 1];
      righe.push({ n: i + 1, kg: prima ? prima.kg : null, reps: null, lbl: i === pr.n ? 'Serie in più' : '' });
    }
    return `<div class="card ex" id="ex-${slot.id}">
      <div class="target">${slot.superserie ? `<span class="ss">${esc(slot.superserie)} · </span>` : ''}${esc(slot.target)}</div>
      <input class="name" type="text" data-change="nome" data-slot="${slot.id}" value="${esc(nome)}" placeholder="Scrivi l'esercizio scelto" autocomplete="off" aria-label="Esercizio scelto per ${esc(slot.target)}">
      <div class="meta">${chipsEsercizio(slot, pr.n, w)}</div>
      ${bloccoUltima(pr.ultima, nome)}
      <div class="goal">${goal}</div>
      <div class="sets-head"><span>#</span><span>prima</span><span>kg</span><span>reps</span><span></span></div>
      <div class="sets">${righe.map((r, i) => rigaSerie(slot, r, loggate.find(s => s.n === r.n), pr.ultima ? pr.ultima.serie[i] : null)).join('')}</div>
      <div class="ex-foot">
        <button class="btn ghost" type="button" data-action="serie-extra" data-slot="${slot.id}">+ serie</button>
        ${loggate.length ? `<button class="btn ghost" type="button" data-action="elimina-serie" data-slot="${slot.id}">Elimina l'ultima</button>` : ''}
      </div>
      <details class="more"${sc.nota ? ' open' : ''}><summary>Note su questo esercizio</summary>
        <textarea data-change="nota-slot" data-slot="${slot.id}" placeholder="Dove lo senti, fastidi, regolazioni della macchina">${esc(sc.nota || '')}</textarea>
      </details>
      ${slot.nota ? `<p class="note">${esc(slot.nota)}</p>` : ''}
    </div>`;
  }

  // Tabella delle serie in sola lettura, come quella della seduta ma senza campi da compilare.
  function tabellaSerie(righe, ultima) {
    return `<div class="sets-head ro"><span>#</span><span>prima</span><span>kg</span><span>reps</span></div>
      <div class="sets">${righe.map((r, i) => {
        const p = ultima ? ultima.serie[i] : null;
        return `${r.lbl ? `<div class="lbl">${esc(r.lbl)}</div>` : ''}
        <div class="set ro${r.max ? ' max' : ''}">
          <div class="n num">${r.max ? `${r.n}<small>CED</small>` : r.n}</div>
          <div class="prev num">${p ? `${fmtNum(p.kg)}×${p.reps}` : '–'}</div>
          <div class="cell num">${r.kg != null ? fmtNum(r.kg) : '–'}<span class="u">kg</span></div>
          <div class="cell num">${r.reps != null ? r.reps + (r.max ? '+' : '') : (r.max ? 'max' : '–')}<span class="u">reps</span></div>
        </div>`;
      }).join('')}</div>`;
  }

  function vistaAnteprima(id) {
    const sed = sedutaById(id);
    if (!sed) { location.hash = '#/'; return; }
    const info = settimanaCorrente(); const { w } = info;
    const rec = recordDi(sed.id, oggi(), false);
    setTop(`${sed.nome} · anteprima`, { back: true, chip: chipSettimana(info) });
    let h = `<p class="mute small" style="margin:0 4px 12px">${esc(sed.titolo)} · ${esc(w.nome)} ${esc(w.tipo)}</p>`;
    sed.esercizi.forEach((slot, i) => {
      const pr = prescrizione(sed, slot, w, rec);
      const nome = nomeEsercizio(slot);
      h += `<div class="card ex">
        <div class="target">${i + 1} · ${slot.superserie ? `<span class="ss">superserie ${esc(slot.superserie)} · </span>` : ''}${esc(slot.target)}</div>
        <input class="name" type="text" data-change="nome" data-slot="${slot.id}" value="${esc(nome)}" placeholder="Esercizio da scegliere" autocomplete="off" aria-label="Esercizio scelto per ${esc(slot.target)}">
        <div class="meta">${chipsEsercizio(slot, pr.n, w)}</div>
        ${bloccoUltima(pr.ultima, nome)}
        <div class="goal">${pr.testo}</div>
        ${tabellaSerie(pr.righe, pr.ultima)}
      </div>`;
    });
    h += `<a class="btn primary block" href="#/seduta/${sed.id}">${rec && rec.serie.length ? 'Continua la seduta' : 'Inizia la seduta'}</a>`;
    $app.innerHTML = h;
  }

  function rigaSerie(slot, r, fatta, prec) {
    const key = `${slot.id}|${r.n}`; const b = bozze[key] || {};
    const kg = fatta ? fatta.kg : (b.kg != null ? b.kg : r.kg);
    const reps = fatta ? fatta.reps : (b.reps != null ? b.reps : (slot.panca && !slot.top && r.reps != null && !r.max ? r.reps : ''));
    const max = fatta ? !!fatta.max : !!r.max;
    return `${r.lbl ? `<div class="lbl">${esc(r.lbl)}</div>` : ''}
      <div class="set${fatta ? ' done' : ''}${max ? ' max' : ''}" data-slot="${slot.id}" data-n="${r.n}" data-max="${max ? 1 : 0}">
        <div class="n num">${max ? `${r.n}<small>CED</small>` : r.n}${fatta && fatta.pr ? '<small class="pr">PR</small>' : ''}</div>
        ${prec ? `<button type="button" class="prev num" data-action="copia-prec" data-kg="${prec.kg}" data-reps="${prec.reps}" aria-label="Usa i valori della volta scorsa">${fmtNum(prec.kg)}×${prec.reps}</button>` : '<div class="prev num">–</div>'}
        <div class="field"><input inputmode="decimal" data-f="kg" value="${typeof kg === 'string' ? esc(kg) : fmtInput(kg)}" placeholder="–" aria-label="Chili, serie ${r.n}"><span class="u">kg</span></div>
        <div class="field"><input inputmode="numeric" enterkeyhint="done" data-f="reps" value="${esc(reps)}" placeholder="${r.reps != null ? r.reps + (max ? '+' : '') : (max ? 'max' : '–')}" aria-label="Ripetizioni, serie ${r.n}${max ? ', al massimo' : ''}"><span class="u">reps</span></div>
        <button type="button" class="check" data-action="serie" aria-label="${fatta ? 'Aggiorna' : 'Conferma'} serie ${r.n}">${fatta ? '✓' : '○'}</button>
      </div>`;
  }

  function ridisegnaCard(slotId) {
    const { sed, slot } = trovaSlot(slotId);
    const el = document.getElementById(`ex-${slotId}`);
    if (!sed || !el) return;
    const { w } = settimanaCorrente();
    el.outerHTML = cardEsercizio(sed, slot, w, recordDi(sed.id, oggi(), false));
  }

  function confermaSerie(row) {
    const slotId = row.dataset.slot; const n = Number(row.dataset.n);
    const kg = leggiNum(row.querySelector('[data-f=kg]').value);
    const reps = leggiNum(row.querySelector('[data-f=reps]').value);
    const max = row.dataset.max === '1';
    if (!(kg >= 0) || !(reps > 0) || !Number.isInteger(reps)) { toast('Scrivi chili e ripetizioni'); return; }
    audio();
    const { sed, slot } = trovaSlot(slotId);
    if (!slot) return;
    const rec = recordDi(sed.id, oggi(), true);
    const nome = nomeEsercizio(slot);
    const i = rec.serie.findIndex(s => s.slot === slotId && s.n === n);
    const voce = { slot: slotId, esercizio: nome, n, kg, reps, max, ts: Date.now() };
    const aggiornata = i >= 0;
    if (!rec.inizio) rec.inizio = Date.now();
    if (rec.fine) delete rec.fine;
    // record personale: 1RM stimato più alto di tutte le volte precedenti e delle serie di oggi
    const marg = margineDi(rec);
    const prima = migliorePrima(slotId, nome, rec.id);
    const oggiBest = migliore(rec.serie.filter(x => x.slot === slotId && x.n !== n), marg);
    const val = stima(voce, marg);
    if (prima > 0 && val > Math.max(prima, oggiBest) * 1.005) voce.pr = true;
    if (aggiornata) { voce.ts = rec.serie[i].ts; rec.serie[i] = voce; } else rec.serie.push(voce);
    delete bozze[`${slotId}|${n}`];
    salva();
    ridisegnaCard(slotId);
    const cnt = document.getElementById('conteggio'); if (cnt) cnt.textContent = rec.serie.length;
    if (voce.pr) toast(`Nuovo record su ${nome || 'questo esercizio'}: 1RM stimato ${fmtNum(arrotonda(val, 0.5))} kg`);
    else if (aggiornata) toast('Serie aggiornata');
    if (aggiornata) return;
    const idx = sed.esercizi.indexOf(slot); const dopo = sed.esercizi[idx + 1];
    if (slot.superserie && dopo && dopo.superserie === slot.superserie) {
      toast(`Superserie: passa subito a ${nomeEsercizio(dopo) || dopo.target.split('·')[0].trim()}`);
    } else {
      avviaTimer(slot.recupero || 90, nome || slot.target.split('·')[0].trim());
    }
  }

  function sparkline(valori) {
    if (!valori.length) return '';
    const vs = valori.map(p => p.v); const min = Math.min(...vs); const max = Math.max(...vs);
    const span = max - min || 1;
    const pts = vs.map((v, i) => [vs.length === 1 ? 50 : 4 + i * (92 / (vs.length - 1)), 36 - ((v - min) / span) * 30]);
    const last = pts[pts.length - 1];
    return `<svg class="spark" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true">
      ${pts.length > 1 ? `<polyline points="${pts.map(p => p.map(x => x.toFixed(1)).join(',')).join(' ')}" vector-effect="non-scaling-stroke"/>` : ''}
      <line x1="${last[0].toFixed(1)}" y1="${last[1].toFixed(1)}" x2="${last[0].toFixed(1)}" y2="${last[1].toFixed(1)}" stroke="var(--gold)" stroke-width="7" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>`;
  }

  function vistaRiepilogo(id) {
    const rec = stato.sedute.find(r => r.id === id);
    if (!rec) { location.hash = '#/'; return; }
    const sed = sedutaById(rec.sedutaId);
    setTop('Seduta completata', { back: true });
    const volume = rec.serie.reduce((a, x) => a + x.kg * x.reps, 0);
    const pr = rec.serie.filter(x => x.pr);
    const per = {};
    for (const x of rec.serie.slice().sort((a, b) => a.n - b.n)) (per[x.slot] = per[x.slot] || []).push(x);
    const ordine = sed ? sed.esercizi.map(e => e.id).filter(k => per[k]) : Object.keys(per);
    const righe = ordine.map(k => {
      const serie = per[k]; const nome = serie[0].esercizio || ((trovaSlot(k).slot || {}).target || k);
      const prima = storico(k, serie[0].esercizio, rec.id).filter(h => ordinaRec(h.rec, rec) < 0).pop();
      const t = topSet(serie); const tp = prima ? topSet(prima.serie) : null;
      let delta = '';
      if (tp) {
        const d = migliore(serie, margineDi(rec)) - migliore(prima.serie, margineDi(prima.rec));
        delta = d > 0.25 ? `<span class="up">↑ ${fmtNum(arrotonda(d, 0.5))} kg</span>` : d < -0.25 ? `<span class="down">↓ ${fmtNum(arrotonda(-d, 0.5))} kg</span>` : '<span class="mute">=</span>';
      }
      return `<tr><td><a href="${linkEsercizio(serie[0].esercizio)}">${esc(nome)}</a><div class="small mute num">${tp ? `prima ${fmtNum(tp.kg)}×${tp.reps} → ` : ''}oggi ${fmtNum(t.kg)}×${t.reps}</div></td><td class="r num">${delta}</td></tr>`;
    }).join('');
    $app.innerHTML = `<div class="card hero"><h3>${sed ? esc(sed.nome + ' · ' + sed.titolo) : ''}</h3>
      <p class="mute small">${esc(fmtData(rec.data, { weekday: 'long', day: 'numeric', month: 'long' }))}</p>
      <div class="stats"><div><b class="num">${durata(rec) || '–'}</b><span>durata</span></div><div><b class="num">${rec.serie.length}</b><span>serie</span></div>
      <div><b class="num">${fmtNum(Math.round(volume))}</b><span>kg sollevati</span></div><div><b class="num">${pr.length}</b><span>record</span></div></div></div>
      <div class="card"><h3>Top set rispetto alla volta prima</h3><table><tbody>${righe}</tbody></table>
      <p class="small mute">La freccia confronta l'1RM stimato: sale se hai battuto la volta prima, con più peso o più ripetizioni.</p></div>
      ${pr.length ? `<div class="card"><h3>Record di oggi</h3>${pr.map(x => `<p class="num">${esc(x.esercizio)}: ${fmtNum(x.kg)} kg × ${x.reps}</p>`).join('')}</div>` : ''}
      <a class="btn primary block" href="#/">Torna a Oggi</a>`;
  }

  function vistaEsercizio(nome) {
    setTop(nome || 'Esercizio', { back: true });
    const st = storiaNome(nome);
    if (!st.length) { $app.innerHTML = '<p class="empty">Ancora nessuna serie con questo esercizio.</p>'; return; }
    const valori = st.map(h => ({ data: h.rec.data, v: migliore(h.serie, margineDi(h.rec)) }));
    const primo = st[0]; const ult = st[st.length - 1];
    const tp0 = topSet(primo.serie); const tp1 = topSet(ult.serie);
    const best = Math.max(...valori.map(x => x.v));
    $app.innerHTML = `<div class="card"><div class="stats">
        <div><b class="num">${fmtNum(tp1.kg)}×${tp1.reps}</b><span>ultimo top set</span></div>
        <div><b class="num">${fmtNum(arrotonda(valori[valori.length - 1].v, 0.5))}</b><span>1RM stimato</span></div>
        <div><b class="num">${fmtNum(arrotonda(best, 0.5))}</b><span>migliore</span></div>
        <div><b class="num">${st.length}</b><span>${st.length === 1 ? 'seduta' : 'sedute'}</span></div></div>
        ${sparkline(valori)}
        <p class="small mute num">Dalla prima volta (${esc(fmtData(primo.rec.data))}): top set ${fmtNum(tp0.kg)}×${tp0.reps} → ${fmtNum(tp1.kg)}×${tp1.reps}</p></div>
      ${st.slice().reverse().map(h => `<div class="card"><div class="spread"><b>${esc(fmtData(h.rec.data, { weekday: 'short', day: 'numeric', month: 'short' }))}</b><span class="chip">${esc(h.rec.settimana)}</span></div>
        <div class="last-sets num" style="margin-top:8px">${h.serie.map(x => `<span class="${x === topSet(h.serie) ? 'top' : ''}">${fmtNum(x.kg)}×${x.reps}${x.max ? '↑' : ''}${x.pr ? ' PR' : ''}</span>`).join('')}</div></div>`).join('')}`;
  }

  // Peso e giro vita: medie su 7 giorni, come nel playbook alimentazione.
  function mediaCorpo(campo, daGiorni, aGiorni) {
    const da = isoLocale(new Date(Date.now() - daGiorni * 864e5)); const a = isoLocale(new Date(Date.now() - aGiorni * 864e5));
    const v = stato.corpo.filter(x => x[campo] != null && x.data > da && x.data <= a).map(x => x[campo]);
    return v.length ? v.reduce((p, c) => p + c, 0) / v.length : null;
  }
  function cardCorpo() {
    const oggiV = stato.corpo.find(x => x.data === oggi()) || {};
    const m1 = mediaCorpo('peso', 7, 0); const m0 = mediaCorpo('peso', 14, 7);
    const vite = stato.corpo.filter(x => x.vita != null);
    const ultV = vite[vite.length - 1]; const precV = vite[vite.length - 2];
    return `<div class="card"><h3>Peso e vita</h3>
      <div class="duo" style="grid-template-columns:1fr 1fr 64px;margin-top:6px">
        <div class="field"><input id="corpo-peso" inputmode="decimal" value="${fmtInput(oggiV.peso)}" placeholder="peso"><span class="u">kg</span></div>
        <div class="field"><input id="corpo-vita" inputmode="decimal" value="${fmtInput(oggiV.vita)}" placeholder="vita"><span class="u">cm</span></div>
        <button class="check" type="button" data-action="corpo">✓</button></div>
      <p class="small mute num" style="margin-top:8px">${m1 ? `Media 7 giorni: <b style="color:var(--ink)">${fmtNum(Math.round(m1 * 10) / 10)} kg</b>${m0 ? ` (settimana prima ${fmtNum(Math.round(m0 * 10) / 10)} kg)` : ''}` : 'Pesati a digiuno 3 volte a settimana: qui vedi la media.'}
      ${ultV ? `<br>Vita: ${fmtNum(ultV.vita)} cm${precV ? ` (prima ${fmtNum(precV.vita)} cm)` : ''}` : ''}</p></div>`;
  }

  function vistaStorico() {
    setTop('Storico', { back: true });
    const recs = stato.sedute.filter(r => r.serie.length).sort(ordinaRec).reverse();
    if (!recs.length) { $app.innerHTML = '<p class="empty">Ancora nessuna seduta registrata.</p>'; return; }
    $app.innerHTML = recs.map(rec => {
      const sed = sedutaById(rec.sedutaId);
      const per = {};
      for (const s of rec.serie.slice().sort((a, b) => a.n - b.n)) (per[s.slot] = per[s.slot] || []).push(s);
      const ordine = sed ? sed.esercizi.map(e => e.id).filter(id => per[id]).concat(Object.keys(per).filter(k => !sed.esercizi.some(e => e.id === k))) : Object.keys(per);
      return `<div class="card"><div class="spread"><h3>${esc(fmtData(rec.data, { weekday: 'long', day: 'numeric', month: 'long' }))}</h3><span class="chip">${esc(rec.settimana)}</span></div>
        <p class="mute small">${sed ? esc(sed.nome + ' · ' + sed.titolo) : esc(rec.sedutaId)}</p>
        <table><tbody>${ordine.map(id => `<tr><td>${esc(per[id][0].esercizio || (trovaSlot(id).slot || {}).target || id)}</td><td class="r num">${per[id].map(s => `${fmtNum(s.kg)}×${s.reps}${s.max ? '↑' : ''}`).join(' · ')}</td></tr>`).join('')}</tbody></table>
        ${rec.nota ? `<p class="small mute">${esc(rec.nota)}</p>` : ''}</div>`;
    }).join('');
  }

  function vistaProgressi() {
    const info = settimanaCorrente();
    setTop('Progressi', { chip: chipSettimana(info) });
    let h = '<a class="btn block" href="#/storico" style="margin-bottom:12px">Storico di tutte le sedute</a>'; let qualcosa = false;
    const stima = stimaMassimale();
    h += `<div class="card"><div class="spread"><h3>Panca con fermo</h3><span class="chip gold">${fmtNum(massimale())} kg</span></div>
      <p class="mute small">Massimale usato per i carichi${stima ? ` · stima dall'ultima seduta: <b class="num" style="color:var(--ink)">${fmtNum(stima)} kg</b>` : ''}</p></div>`;
    const visti = new Set();
    for (const sed of piano.sedute) {
      let blocco = '';
      for (const slot of sed.esercizi) {
        const nome = nomeEsercizio(slot);
        const chiave = norm(nome) || slot.id;
        if (visti.has(chiave)) continue;
        const a = andamento(slot.id, nome);
        if (!a.valori.length) continue;
        visti.add(chiave); qualcosa = true;
        const ult = a.valori[a.valori.length - 1];
        const best = Math.max(...a.valori.map(p => p.v));
        blocco += `<div class="card">
          <div class="spread"><b>${nome ? `<a href="${linkEsercizio(nome)}" style="color:inherit">${esc(nome)} ›</a>` : esc(slot.target)}</b>${a.calo ? '<span class="chip bad">in calo</span>' : ''}</div>
          <p class="mute small" style="margin:2px 0 0">${esc(slot.target)}</p>
          ${sparkline(a.valori)}
          <p class="small" style="margin-top:6px">Ultima (${fmtData(ult.data)}): <b class="num">${ult.serie.map(s => `${fmtNum(s.kg)}×${s.reps}`).join(' · ')}</b></p>
          <p class="small mute num">1RM stimato: ${fmtNum(arrotonda(ult.v, 0.5))} kg · migliore ${fmtNum(arrotonda(best, 0.5))} kg · ${a.valori.length} ${a.valori.length === 1 ? 'seduta' : 'sedute'}</p>
        </div>`;
      }
      if (blocco) h += `<h2>${esc(sed.nome)}</h2>${blocco}`;
    }
    if (!qualcosa) h += '<p class="empty">Ancora nessuna serie registrata. I grafici compaiono dalla prima seduta.</p>';
    else h += '<p class="small mute" style="margin:4px">L\'1RM stimato si calcola da carico e ripetizioni della serie migliore: serve a vedere la tendenza e a calcolare i carichi, non è un massimale da provare.</p>';
    $app.innerHTML = h;
  }

  function vistaSettimana(arg) {
    const corr = settimanaCorrente();
    const w = (arg && settimanaById(arg)) || corr.w;
    setTop('Settimana', { chip: chipSettimana(corr) });
    const sg = segnali(w);
    const ci = stato.checkin[w.id] || {};
    let h = `<div class="field" style="margin-bottom:12px"><select data-change="vai-settimana" aria-label="Settimana">
      ${piano.settimane.map(x => `<option value="${x.id}"${x.id === w.id ? ' selected' : ''}>${esc(x.nome)} · ${esc(x.tipo)} (${fmtData(x.dal)} – ${fmtData(x.al)})</option>`).join('')}
    </select></div>`;
    h += `<div class="card"><h3>Come sta andando</h3>
      <div class="signal"><span class="dot ${sg.verdetto.liv}"></span><span><b>${esc(sg.verdetto.testo)}</b></span></div>
      ${sg.segnali.map(s => `<div class="signal"><span class="dot ${s.liv}"></span><span>${esc(s.testo)}</span></div>`).join('')}
      ${!sg.compilato && w.tipo !== 'Scarico' ? '<p class="small mute">Compila il check-in qui sotto verso fine settimana: serve per capire se l\'overreaching arriva prima o dopo.</p>' : ''}
      ${w.id === corr.w.id && w.tipo !== 'Scarico' ? '<button class="btn block" type="button" data-action="scarico-ora" style="margin-top:10px">Anticipa lo scarico</button>' : ''}
    </div>`;
    h += cardCorpo();
    // volume previsto e fatto per muscolo
    const prev = {}; const fatto = {};
    for (const sed of piano.sedute) for (const slot of sed.esercizi) prev[slot.muscolo] = (prev[slot.muscolo] || 0) + numeroSerie(slot, sed, w);
    for (const r of stato.sedute) if (r.settimana === w.id) for (const s of r.serie) {
      const m = trovaSlot(s.slot).slot; if (m) fatto[m.muscolo] = (fatto[m.muscolo] || 0) + 1;
    }
    h += `<div class="card"><h3>Serie della settimana</h3><table><thead><tr><th>Muscolo</th><th class="r">Fatte / previste</th></tr></thead><tbody>
      ${muscoli().map(m => {
        const p = prev[m] || 0; const f = fatto[m] || 0;
        return `<tr><td>${esc(m)}<div class="bar"><i style="width:${p ? Math.min(100, Math.round(f / p * 100)) : 0}%"></i></div></td><td class="r num">${f} / ${p}</td></tr>`;
      }).join('')}
    </tbody></table></div>`;
    const scala = (k, max, etichette) => {
      const vals = etichette ? etichette.map((_, i) => i) : Array.from({ length: max }, (_, i) => i + 1);
      return `<div class="scale${etichette ? ' three' : ''}">${vals.map(v => `<button type="button" data-action="ci" data-w="${w.id}" data-k="${k}" data-v="${v}" class="${ci[k] === v ? 'on' : ''}">${etichette ? etichette[v] : v}</button>`).join('')}</div>`;
    };
    h += `<div class="card"><h3>Check-in di ${esc(w.nome)}</h3>
      <label class="q">Sonno (1 pessimo · 5 ottimo)</label>${scala('sonno', 5)}
      <label class="q">Energia in palestra</label>${scala('energia', 5)}
      <label class="q">Sensazioni muscolari, pump</label>${scala('sensazioni', 5)}
      <label class="q">Dolori articolari</label>${scala('dolori', 0, ['Nessuno', 'Lievi', 'Evidenti'])}
      <label class="q">Fastidio alla schiena</label>
      <div class="scale three"><button type="button" data-action="ci" data-w="${w.id}" data-k="schiena" data-v="0" class="${ci.schiena === false ? 'on' : ''}">No</button><button type="button" data-action="ci" data-w="${w.id}" data-k="schiena" data-v="1" class="${ci.schiena === true ? 'on' : ''}">Sì</button></div>
      <label class="q" for="ci-nota">Note</label>
      <textarea id="ci-nota" data-change="ci-nota" data-w="${w.id}" placeholder="Stress, studio, alimentazione, qualsiasi cosa conti">${esc(ci.nota || '')}</textarea>
    </div>`;
    $app.innerHTML = h;
  }

  function vistaAltro() {
    const info = settimanaCorrente();
    setTop('Altro', { chip: chipSettimana(info) });
    const stima = stimaMassimale();
    const man = stato.impostazioni.settimanaManuale;
    const testo = resoconto();
    $app.innerHTML = `
      <div class="card"><h3>Resoconto per Claude</h3>
        <p class="small mute">Esercizi scelti, serie degli ultimi 14 giorni, check-in e segnali. Copialo e incollalo in chat: da lì adattiamo il piano.</p>
        <div class="row" style="margin-top:10px"><button class="btn primary" type="button" data-action="copia">Copia resoconto</button>
        ${navigator.share ? '<button class="btn" type="button" data-action="condividi">Condividi</button>' : ''}</div>
        <details class="more"><summary>Anteprima</summary><textarea readonly id="anteprima" style="min-height:220px;font-size:13px">${esc(testo)}</textarea></details>
      </div>
      <div class="card"><h3>Panca</h3>
        <label class="q" for="massimale">Massimale stimato con fermo (kg)</label>
        <div class="field" style="margin:6px 0"><input id="massimale" inputmode="decimal" data-change="massimale" value="${fmtInput(stato.impostazioni.massimale)}" placeholder="${fmtInput(piano.panca.massimale)} (dal piano)"></div>
        <p class="small mute">Il venerdì l'ultima serie al massimo aggiorna la stima: quando è diversa dal valore usato, tocca «Usa la stima». Vuoto = valore del piano.</p>
        ${stima ? `<button class="btn" type="button" data-action="usa-stima" data-v="${stima}">Usa la stima: ${fmtNum(stima)} kg</button>` : ''}
      </div>
      <div class="card"><h3>Settimana del piano</h3>
        <div class="field" style="margin:6px 0"><select data-change="settimana-manuale" aria-label="Settimana del piano">
          <option value=""${!man ? ' selected' : ''}>Automatica, in base alla data</option>
          ${piano.settimane.map(x => `<option value="${x.id}"${man === x.id ? ' selected' : ''}>${esc(x.nome)} · ${esc(x.tipo)}</option>`).join('')}
        </select></div>
        <p class="small mute">Per anticipare lo scarico o ripetere una settimana. Quando cambiamo il piano aggiorno io le date.</p>
      </div>
      <div class="card"><h3>Salvataggio nel cloud</h3>
        ${(() => { const c = cloud(); return `
        <p class="small mute">Copia i dati in un tuo repository GitHub privato: restano al sicuro anche se cambi telefono, e Claude li può leggere per adattare il piano. Il token resta solo su questo telefono.</p>
        <label class="q" for="cloud-repo">Repository (utente/nome)</label>
        <div class="field" style="margin:6px 0"><input id="cloud-repo" data-change="cloud-repo" value="${esc(c.repo || 'evrec/palestra-dati')}" autocomplete="off" style="text-align:left"></div>
        <label class="q" for="cloud-token">Token GitHub (fine-grained, solo quel repo, Contents: read and write)</label>
        <div class="field" style="margin:6px 0"><input id="cloud-token" data-change="cloud-token" type="password" value="${c.token ? '••••••••' : ''}" placeholder="github_pat_…" autocomplete="off" style="text-align:left"></div>
        <p class="small ${c.errore ? '' : 'mute'}" style="${c.errore ? 'color:var(--bad)' : ''}">${c.errore ? `Errore: ${esc(c.errore)}. Controlla repository e token.` : c.ultimo ? `Ultimo salvataggio: ${new Date(c.ultimo).toLocaleString('it-IT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : (c.token ? 'Collegato, nessun salvataggio ancora.' : 'Non collegato.')}</p>
        <div class="row" style="margin-top:8px"><button class="btn" type="button" data-action="cloud-invia"${c.token ? '' : ' disabled'}>Salva ora</button>
        <button class="btn" type="button" data-action="cloud-scarica"${c.token ? '' : ' disabled'}>Ripristina dal cloud</button></div>`; })()}
      </div>
      <div class="card"><h3>Backup</h3>
        <p class="small mute">Le serie restano solo in questo browser del telefono: se cancelli i dati del sito o cambi telefono si perdono. Scarica un backup ogni tanto.</p>
        <div class="row" style="margin-top:10px"><button class="btn" type="button" data-action="backup">Scarica backup</button>
        <button class="btn" type="button" data-action="importa">Importa backup</button></div>
        <input type="file" id="file-import" accept="application/json,.json" hidden>
      </div>
      <div class="card"><h3>Durante la seduta</h3>
        <label class="row" style="min-height:44px"><input type="checkbox" data-change="schermo" ${stato.impostazioni.schermoAcceso ? 'checked' : ''} style="width:22px;height:22px">
        <span>Tieni lo schermo acceso</span></label>
      </div>
      <div class="card"><h3>Usala come app</h3>
        ${inApp() ? '<p class="small">Stai già usando l\'app installata.</p>' : promptInstalla
          ? '<button class="btn primary block" type="button" data-action="installa" style="margin:8px 0">Installa l\'app</button>'
          : `<p class="small mute"><b>Samsung Internet:</b> tocca l'icona di installazione nella barra dell'indirizzo, a destra. La voce «Aggiungi a schermata Home» del menu crea solo un collegamento. Se l'icona non c'è, ricarica la pagina una volta.</p>
             <p class="small mute"><b>Chrome:</b> menu ⋮ → Installa app.</p>
             <p class="small mute"><b>iPhone:</b> con Safari, Condividi → Aggiungi alla schermata Home.</p>`}
        <p class="small mute">Anche dal collegamento funziona senza rete.</p>
        <p class="small mute">Piano: ${esc(piano.titolo)} · versione ${esc(piano.versione)}</p>
      </div>
      <button class="btn danger block" type="button" data-action="reset">Cancella tutti i dati</button>`;
  }

  async function copia(testo) {
    try { await navigator.clipboard.writeText(testo); toast('Resoconto copiato: incollalo in chat'); return; } catch (e) { /* uso il metodo vecchio */ }
    const ta = document.getElementById('anteprima');
    if (ta) {
      ta.closest('details').open = true; ta.focus(); ta.select();
      try { document.execCommand('copy'); toast('Resoconto copiato'); } catch (e) { toast('Seleziona il testo e copialo a mano'); }
    }
  }

  function scaricaBackup() {
    const blob = new Blob([JSON.stringify(stato, null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = `palestra-backup-${oggi()}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  /* ---------- eventi ---------- */
  document.addEventListener('click', ev => {
    const el = ev.target.closest('[data-action]');
    if (!el) return;
    const a = el.dataset.action;
    if (a === 'serie') confermaSerie(el.closest('.set'));
    else if (a === 'serie-extra') { extra[el.dataset.slot] = (extra[el.dataset.slot] || 0) + 1; ridisegnaCard(el.dataset.slot); }
    else if (a === 'elimina-serie') {
      const { sed } = trovaSlot(el.dataset.slot); const rec = recordDi(sed.id, oggi(), false);
      if (!rec) return;
      const mie = rec.serie.filter(s => s.slot === el.dataset.slot);
      const ultima = mie.reduce((m, s) => (!m || s.n > m.n ? s : m), null);
      if (ultima && confirm(`Eliminare la serie ${ultima.n} (${fmtNum(ultima.kg)} kg × ${ultima.reps})?`)) {
        rec.serie.splice(rec.serie.indexOf(ultima), 1); salva(); ridisegnaCard(el.dataset.slot);
      }
    }
    else if (a === 'timer-add') { if (timer.fine) { timer.fine = Math.max(timer.fine, Date.now()) + 15000; timer.suonato = false; document.getElementById('timer').classList.remove('end'); tick(); } }
    else if (a === 'timer-stop') fermaTimer();
    else if (a === 'indietro') { if (history.length > 1) history.back(); else location.hash = '#/'; }
    else if (a === 'ci') {
      const wid = el.dataset.w; const k = el.dataset.k; const v = Number(el.dataset.v);
      const ci = stato.checkin[wid] = stato.checkin[wid] || {};
      if (k === 'schiena') ci.schiena = v === 1; else ci[k] = ci[k] === v ? undefined : v;
      salva(); const y = window.scrollY; vistaSettimana(wid); window.scrollTo(0, y);
    }
    else if (a === 'scarico-ora') {
      if (confirm('Passare subito alla settimana di scarico? Puoi tornare alla modalità automatica da Altro.')) {
        stato.impostazioni.settimanaManuale = 'SC'; salva(); toast('Scarico attivato'); render();
      }
    }
    else if (a === 'installa') {
      if (!promptInstalla) { toast('Apri il menu ⋮ di Chrome e scegli Installa app'); return; }
      const ev2 = promptInstalla; promptInstalla = null;
      ev2.prompt();
      ev2.userChoice.then(r => { if (r.outcome !== 'accepted') toast('Installazione annullata'); render(); }).catch(() => render());
    }
    else if (a === 'cloud-invia') { inviaCloud(true).then(ok => { toast(ok ? 'Dati salvati nel cloud' : 'Salvataggio non riuscito'); if (rotta().vista === 'altro') vistaAltro(); }); }
    else if (a === 'cloud-scarica') {
      scaricaCloud().then(s2 => {
        if (!s2 || s2.versione !== 1) { toast('Nel cloud non ci sono ancora dati'); return; }
        if (confirm(`Sostituire i dati di questo telefono (${stato.sedute.length} sedute) con quelli del cloud (${s2.sedute.length} sedute)?`)) {
          localStorage.setItem(KEY, JSON.stringify(s2)); stato = carica(); toast('Dati ripristinati dal cloud'); render();
        }
      }).catch(e => toast(`Errore: ${e.message || e}`));
    }
    else if (a === 'copia-prec') {
      const row = el.closest('.set');
      row.querySelector('[data-f=kg]').value = fmtInput(Number(el.dataset.kg));
      row.querySelector('[data-f=reps]').value = el.dataset.reps;
      const key = `${row.dataset.slot}|${row.dataset.n}`;
      bozze[key] = { kg: fmtInput(Number(el.dataset.kg)), reps: el.dataset.reps };
    }
    else if (a === 'termina') {
      const rec = recordDi(el.dataset.sed, oggi(), false);
      if (!rec || !rec.serie.length) { toast('Nessuna serie registrata in questa seduta'); return; }
      if (rec) { rec.fine = Date.now(); salva(); if (cloudAttivo()) inviaCloud(); fermaTimer(); location.hash = `#/riepilogo/${rec.id}`; }
    }
    else if (a === 'corpo') {
      const peso = leggiNum(document.getElementById('corpo-peso').value);
      const vita = leggiNum(document.getElementById('corpo-vita').value);
      if (!(peso > 0) && !(vita > 0)) { toast('Scrivi peso o vita'); return; }
      let v = stato.corpo.find(x => x.data === oggi());
      if (!v) { v = { data: oggi() }; stato.corpo.push(v); stato.corpo.sort((p, q) => p.data < q.data ? -1 : 1); }
      if (peso > 0) v.peso = peso; if (vita > 0) v.vita = vita;
      salva(); toast('Misure salvate'); render();
    }
    else if (a === 'copia') copia(resoconto());
    else if (a === 'condividi') navigator.share({ title: 'Resoconto palestra', text: resoconto() }).catch(() => {});
    else if (a === 'backup') scaricaBackup();
    else if (a === 'importa') document.getElementById('file-import').click();
    else if (a === 'usa-stima') { stato.impostazioni.massimale = Number(el.dataset.v); salva(); toast('Massimale aggiornato'); render(); }
    else if (a === 'reset') {
      if (confirm('Cancellare tutte le serie, le scelte e i check-in da questo telefono?') && confirm('Sicuro? Senza backup non si recuperano.')) {
        stato = nuovoStato(); stato.pianoVisto = piano.versione; salva(); toast('Dati cancellati'); render();
      }
    }
  });

  // Nomi e note si salvano mentre scrivi (non solo quando esci dal campo),
  // così non si perdono se chiudi l'app di colpo.
  let salvaT = null;
  function salvaTesto(t) {
    const c = t.dataset.change; const v = t.value.trim();
    if (c === 'nome' || c === 'nota-slot') {
      const sc = stato.scelte[t.dataset.slot] = stato.scelte[t.dataset.slot] || {};
      if (c === 'nome') {
        sc.nome = v;
        const { sed } = trovaSlot(t.dataset.slot); const rec = sed && recordDi(sed.id, oggi(), false);
        if (rec) rec.serie.forEach(x => { if (x.slot === t.dataset.slot) x.esercizio = v; });
      } else sc.nota = v;
    } else if (c === 'nota-seduta') {
      const rec = recordDi(t.dataset.sed, oggi(), !!v); if (rec) rec.nota = v;
    } else if (c === 'ci-nota') {
      const ci = stato.checkin[t.dataset.w] = stato.checkin[t.dataset.w] || {}; ci.nota = v;
    } else return false;
    salva(); return true;
  }
  document.addEventListener('input', ev => {
    const c = ev.target.dataset && ev.target.dataset.change;
    if (c === 'nome' || c === 'nota-slot' || c === 'nota-seduta' || c === 'ci-nota') {
      const t = ev.target; clearTimeout(salvaT); salvaT = setTimeout(() => salvaTesto(t), 300);
      return;
    }
    const f = ev.target.dataset && ev.target.dataset.f;
    if (!f) return;
    const row = ev.target.closest('.set'); if (!row) return;
    const key = `${row.dataset.slot}|${row.dataset.n}`;
    const b = bozze[key] = bozze[key] || {};
    b[f] = f === 'rir' ? (ev.target.value === '' ? null : Number(ev.target.value)) : ev.target.value;
  });

  document.addEventListener('change', ev => {
    const t = ev.target; const c = t.dataset && t.dataset.change;
    if (c === 'nome') {
      const slotId = t.dataset.slot; const nome = t.value.trim();
      const sc = stato.scelte[slotId] = stato.scelte[slotId] || {};
      sc.nome = nome;
      const { sed } = trovaSlot(slotId); const rec = sed && recordDi(sed.id, oggi(), false);
      if (rec) rec.serie.forEach(s => { if (s.slot === slotId) s.esercizio = nome; });
      salva();
      // nell'anteprima non ridisegno: chi passa al campo successivo non perde il cursore
      if (rotta().vista === 'seduta') ridisegnaCard(slotId); else toast('Esercizio salvato');
    } else if (c === 'nota-slot') {
      const sc = stato.scelte[t.dataset.slot] = stato.scelte[t.dataset.slot] || {};
      sc.nota = t.value.trim(); salva();
    } else if (c === 'nota-seduta') {
      const rec = recordDi(t.dataset.sed, oggi(), true); rec.nota = t.value.trim(); salva();
    } else if (c === 'massimale') {
      const v = leggiNum(t.value);
      stato.impostazioni.massimale = v > 0 ? v : null; salva(); toast('Massimale salvato');
    } else if (c === 'settimana-manuale') {
      stato.impostazioni.settimanaManuale = t.value || null; salva(); toast(t.value ? 'Settimana impostata a mano' : 'Settimana automatica'); render();
    } else if (c === 'vai-settimana') {
      location.hash = `#/settimana/${t.value}`;
    } else if (c === 'ci-nota') {
      const ci = stato.checkin[t.dataset.w] = stato.checkin[t.dataset.w] || {};
      ci.nota = t.value.trim(); salva();
    } else if (c === 'cloud-repo') {
      const cc = cloud(); cc.repo = t.value.trim(); setCloud(cc); toast('Repository salvato');
    } else if (c === 'cloud-token') {
      const v = t.value.trim();
      if (v && !v.startsWith('••')) {
        const cc = cloud(); cc.token = v; cc.errore = null; setCloud(cc);
        inviaCloud(true).then(ok => { toast(ok ? 'Collegato: dati salvati nel cloud' : 'Collegamento non riuscito'); vistaAltro(); });
      }
    } else if (c === 'schermo') {
      stato.impostazioni.schermoAcceso = t.checked; salva();
    } else if (t.id === 'file-import' && t.files && t.files[0]) {
      const fr = new FileReader();
      fr.onload = () => {
        try {
          const s = JSON.parse(fr.result);
          if (!s || s.versione !== 1 || !Array.isArray(s.sedute)) throw new Error('formato');
          if (confirm(`Importare il backup? Sostituisce i dati attuali (${stato.sedute.length} sedute) con quelli del file (${s.sedute.length} sedute).`)) {
            localStorage.setItem(KEY, JSON.stringify(s)); stato = carica(); toast('Backup importato'); render();
          }
        } catch (e) { toast('Il file non è un backup valido'); }
        t.value = '';
      };
      fr.readAsText(t.files[0]);
    }
  });

  function salvaCampoAttivo() {
    const t = document.activeElement;
    if (t && t.dataset && t.dataset.change) { clearTimeout(salvaT); salvaTesto(t); }
  }
  window.addEventListener('pagehide', () => { salvaCampoAttivo(); if (cloudAttivo()) inviaCloud(); });
  window.addEventListener('hashchange', () => { salvaCampoAttivo(); render(); window.scrollTo(0, 0); });
  document.addEventListener('keydown', ev => {
    if (ev.key !== 'Enter' || !ev.target.dataset || ev.target.dataset.f !== 'reps') return;
    ev.preventDefault(); const row = ev.target.closest('.set'); if (row) { ev.target.blur(); confermaSerie(row); }
  });
  // cronometro della seduta
  setInterval(() => {
    const el = document.getElementById('durata'); if (!el) return;
    const r = rotta(); const rec = r.vista === 'seduta' ? recordDi(r.arg, oggi(), false) : null;
    if (rec && rec.inizio && !rec.fine) el.textContent = durata(rec);
  }, 1000);
  window.addEventListener('beforeinstallprompt', ev => {
    ev.preventDefault(); promptInstalla = ev;
    const v = rotta().vista; if (v === 'oggi' || v === 'altro') render();
  });
  window.addEventListener('appinstalled', () => { promptInstalla = null; toast('App installata: la trovi tra le app'); render(); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') { salvaCampoAttivo(); return; }
    if (timer.fine) tick();
    if (rotta().vista === 'seduta' && stato.impostazioni.schermoAcceso) schermo(true);
  });

  /* ---------- avvio ---------- */
  async function caricaPiano() {
    try {
      const r = await fetch('piano.json', { cache: 'no-cache' });
      if (!r.ok) throw new Error(String(r.status));
      piano = await r.json();
      try { localStorage.setItem(KEY_PIANO, JSON.stringify(piano)); } catch (e) { /* solo cache */ }
    } catch (e) {
      try { piano = JSON.parse(localStorage.getItem(KEY_PIANO)); } catch (_) { piano = null; }
    }
    if (!piano) {
      $app.innerHTML = '<p class="empty">Non riesco a caricare il piano. Controlla la connessione e riapri la pagina.</p>';
      return;
    }
    if (stato.pianoVisto && stato.pianoVisto !== piano.versione) toast(`Piano aggiornato: versione ${piano.versione}`);
    stato.pianoVisto = piano.versione; salva();
    render();
    if (cloudAttivo()) importaAggiunte().then(nuove => { if (nuove) { salva(); dopoImport(); } });
  }
  caricaPiano();
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
