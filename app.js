/* Cerca Casa: cruscotto (JavaScript vanilla, nessun framework).
 * Collegamento all'App web di Apps Script invariato (Api.lista, Api.aggiorna).
 * ?demo nell'indirizzo: dati finti, nessuna chiamata, nulla viene salvato. */
'use strict';

// ───────────── Preferenze (localStorage sempre dentro try/catch) ─────────────
const Pref = {
  leggi(chiave, ripiego) {
    try {
      const v = localStorage.getItem('cercaCasa.' + chiave);
      return v == null ? ripiego : JSON.parse(v);
    } catch (e) { return ripiego; }
  },
  scrivi(chiave, valore) {
    try { localStorage.setItem('cercaCasa.' + chiave, JSON.stringify(valore)); } catch (e) { /* storage non disponibile */ }
  },
};

const DEMO = new URLSearchParams(location.search).has('demo');
const FILTRI_BASE = { contratto: '', zona: '', soloVerifica: false, preferite: false, entrambi: false, tutti: false, ordine: 'punteggio' };

// ───────────── Stato ─────────────
const S = {
  annunci: [],
  config: null,
  aggiornato: null,
  daCache: false,
  caricamento: false,
  filtri: Object.assign({}, FILTRI_BASE, Pref.leggi('filtri', {})),
  visti: new Set(Pref.leggi('visti', [])),
};

const SCADENZA = new Date('2027-09-01T00:00:00');   // scade il contratto d'affitto (SPEC §1)
const INIZIO = new Date('2026-11-28T00:00:00');     // primo giorno del sistema
const NOMI_STATI = {
  nuovo: 'Nuovo', interessante: 'Interessante', contattato: 'Contattato', visitaFissata: 'Visita fissata',
  visitato: 'Visitato', offerta: 'Offerta', scartato: 'Scartato',
};
const COLONNE_PIPELINE = ['interessante', 'contattato', 'visitaFissata', 'visitato', 'offerta'];
const NOMI_COMPROMESSI = {
  mansardato: 'mansardato (soffitti inclinati)', pianoTerra: 'piano terra o seminterrato',
  daRistrutturare: 'da ristrutturare', riscaldamentoCentralizzato: 'riscaldamento centralizzato',
  senzaAscensore: 'senza ascensore', ultimoSenzaAscensore: 'ultimo piano senza ascensore',
  cucinaAssente: 'senza cucina (da comprare)', bagnoIncompleto: 'bagno da completare (sanitari)',
  nonArredato: 'non arredato: chiedere se c\'è la cucina', occupato: 'occupato da inquilini',
};
const NOMI_ARREDO = { si: 'Arredato', parziale: 'Parzialmente arredato', soloCucina: 'Solo cucina arredata', no: 'Non arredato', aScelta: 'Arredato o vuoto, a scelta' };
const NOMI_CUCINA = { arredata: 'Arredata (mobili ed elettrodomestici)', assente: 'Da comprare' };

/** Spese di condominio leggibili: «90 €/mese», «incluse», «nessuna». null se l'annuncio non le dice. */
function testoSpese(d, a) {
  const sp = d?.speseCondominio;
  if (!sp) return null;
  if (sp.incluse) return 'Incluse nel prezzo';
  if (sp.euro === 0) return 'Nessuna';
  return euro(sp.euro) + '/mese' + (a.contratto === 'affitto' && a.prezzo ? ` · in tutto ${euro(a.prezzo + sp.euro)}/mese` : '');
}
const NOMI_CAMPI = {
  zona: 'Zona', contratto: 'Contratto', prezzo: 'Prezzo', mq: 'm²', locali: 'Locali', bagni: 'Bagni',
  bagnoFinestrato: 'Bagno finestrato', piano: 'Piano', ascensore: 'Ascensore', esterno: 'Spazio esterno',
  parcheggio: 'Parcheggio', condizioni: 'Stato dell\'immobile',
};
const NOMI_CRITERI = {
  prezzoMq: ['💶', 'Prezzo al m² sulla zona'], budget: ['🎯', 'Margine sul budget'], bagni: ['🛁', 'Bagni'],
  parcheggio: ['🚗', 'Parcheggio'], esterno: ['🌿', 'Spazio esterno'], verde: ['🌳', 'Verde e tranquillità'],
  eur: ['🧭', 'Collegamento con l\'EUR'], condizioni: ['🛠️', 'Stato dell\'immobile'], energetica: ['⚡', 'Classe energetica'],
  zona: ['📍', 'Zona preferita'],
};
const NOMI_PARCHEGGIO = { box: 'Box', postoAuto: 'Posto auto', condominiale: 'Condominiale' };
const NOMI_CONDIZIONI = { ristrutturato: 'Ristrutturato', nuovo: 'Nuovo', daRistrutturare: 'Da ristrutturare' };
const NOMI_PORTALI = { immobiliare: 'Immobiliare', idealista: 'Idealista', casa: 'Casa.it', subito: 'Subito' };
const ESTERNI = ['balcone', 'terrazzo', 'giardino', 'loggia', 'veranda', 'patio', 'lastrico solare', 'cortile'];

// ───────────── Utilità ─────────────
const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const euro = (n) => (n == null ? '—' : Math.round(n).toLocaleString('it-IT') + ' €');
const perc = (x) => { const p = Math.round(x * 100); return (p > 0 ? '+' : p < 0 ? '−' : '±') + Math.abs(p) + '%'; };
const data = (iso) => { try { return new Date(iso).toLocaleDateString('it-IT', { day: 'numeric', month: 'short', year: 'numeric' }); } catch (e) { return iso; } };
const ora = (iso) => { try { return new Date(iso).toLocaleString('it-IT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); } catch (e) { return iso; } };
/** Da ISO a «aaaa-mm-ggThh:mm» nell'ora locale, per <input type="datetime-local">. */
const perInput = (iso) => { const d = new Date(iso); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
const quandoVisita = (iso) => new Date(iso).toLocaleString('it-IT', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const siNo = (v) => (v === true ? 'Sì' : v === false ? 'No' : '—');
const calmo = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
const vibra = (ms = 12) => { try { if (!calmo()) navigator.vibrate?.(ms); } catch (e) { /* niente vibrazione */ } };

function fa(iso) {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (!isFinite(m)) return '';
  if (m < 60) return m <= 1 ? 'adesso' : m + ' min fa';
  const h = Math.round(m / 60);
  if (h < 24) return h + ' h fa';
  const g = Math.round(h / 24);
  return g === 1 ? 'ieri' : g + ' giorni fa';
}

const sogliaTop = () => S.config?.sogliaNotifica ?? 55;
function fascia(p) {
  if (p >= sogliaTop()) return 'top';
  if (p >= 45) return 'buono';
  if (p >= 30) return 'medio';
  return '';
}
const nuova = (a) => !S.visti.has(a.id) && a.stato === 'nuovo' && (Date.now() - new Date(a.primaVista).getTime()) < 72 * 3600e3;
const viva = (a) => a.esito !== 'scartato' && a.stato !== 'scartato';
const nelPercorso = (a) => COLONNE_PIPELINE.includes(a.stato);
/**
 * «Da vedere»: case buone su cui non avete ancora deciso. Non contano quelle già votate da te,
 * già nel percorso o scartate (30-11-2026: prima contava anche le case già gestite).
 */
const daVedere = (a) => viva(a) && fascia(a.punteggio) === 'top' && a.stato === 'nuovo' && mioVoto(a) == null;

function segnaVisto(id) {
  if (S.visti.has(id)) return;
  S.visti.add(id);
  Pref.scrivi('visti', [...S.visti].slice(-800));
}

// ───────────── Anello del punteggio ─────────────
const CIRC = 2 * Math.PI * 26;
function anello(p, grande) {
  const off = (CIRC * (1 - Math.max(0, Math.min(100, p || 0)) / 100)).toFixed(1);
  return `<div class="anello ${fascia(p)}${grande ? ' grande' : ''}" style="--offset:${off}" aria-label="${p} punti su 100">
    <svg viewBox="0 0 64 64" aria-hidden="true"><circle class="fondo" cx="32" cy="32" r="26"/><circle class="arco" cx="32" cy="32" r="26"/></svg>
    <b${grande ? ' data-conta="' + (p || 0) + '"' : ''}>${grande ? 0 : (p ?? '–')}</b>
  </div>`;
}

function accendi() {
  requestAnimationFrame(() => requestAnimationFrame(() => {
    $$('.anello').forEach((el) => el.classList.add('pieno'));
    $$('.barretta i[data-w]').forEach((el) => { el.style.width = el.dataset.w + '%'; el.style.setProperty('--w', el.dataset.w + '%'); });
    $$('[data-conta]').forEach((el) => conta(el, Number(el.dataset.conta)));
  }));
}

function conta(el, fino) {
  if (calmo()) { el.textContent = fino; return; }
  const t0 = performance.now();
  const passo = (t) => {
    const k = Math.min(1, (t - t0) / 900);
    el.textContent = Math.round(fino * (1 - Math.pow(1 - k, 3)));
    if (k < 1) requestAnimationFrame(passo);
  };
  requestAnimationFrame(passo);
}

// ───────────── Festa: coriandoli e cuoricini ─────────────
function festa(x, y, tipo) {
  if (calmo()) return;
  const box = $('#festa');
  const colori = ['#e7a614', '#d4623a', '#1d6a5f', '#58b8a4', '#f6cf5a', '#e3264a'];
  const n = tipo === 'cuori' ? 9 : 46;
  for (let i = 0; i < n; i++) {
    const el = document.createElement('i');
    if (tipo === 'cuori') { el.className = 'cuoricino'; el.textContent = '❤'; el.style.color = '#e3264a'; }
    el.style.setProperty('--x', x + 'px');
    el.style.setProperty('--y', y + 'px');
    el.style.setProperty('--c', colori[i % colori.length]);
    const ang = Math.random() * Math.PI * 2;
    const dist = tipo === 'cuori' ? 30 + Math.random() * 40 : 90 + Math.random() * 180;
    el.style.setProperty('--dx', Math.cos(ang) * dist + 'px');
    el.style.setProperty('--dy', (Math.sin(ang) * dist + 160) + 'px');
    el.style.setProperty('--r', (Math.random() * 720 - 360) + 'deg');
    box.appendChild(el);
    setTimeout(() => el.remove(), 1300);
  }
}
const centro = (el) => { const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };

// ───────────── Avvisi ─────────────
let timerAvviso;
function avviso(testo, tipo, azione) {
  const el = $('#avviso');
  el.className = 'avviso' + (tipo ? ' ' + tipo : '');
  el.innerHTML = `<span class="testo">${esc(testo)}</span>${azione ? `<button type="button">${esc(azione.etichetta)}</button>` : ''}`;
  if (azione) el.querySelector('button').onclick = () => { el.hidden = true; azione.fai(); };
  el.hidden = false;
  clearTimeout(timerAvviso);
  timerAvviso = setTimeout(() => { el.hidden = true; }, tipo === 'errore' ? 6000 : azione ? 5000 : 2800);
}

// ───────────── API ─────────────
const Api = {
  get url() { return Pref.leggi('endpoint', ''); },
  get token() { return Pref.leggi('token', ''); },
  configurata() { return DEMO || !!(this.url && this.token); },

  async lista() {
    if (DEMO) return datiDemo();
    const u = new URL(this.url);
    u.searchParams.set('token', this.token);
    u.searchParams.set('action', 'list');
    if (S.filtri.tutti) u.searchParams.set('tutti', '1');
    const r = await fetch(u.toString(), { redirect: 'follow' });
    const testo = await r.text();
    if (!testo) throw new Error('Risposta vuota: controlla il token nelle impostazioni.');
    const dati = JSON.parse(testo);
    if (dati.errore) throw new Error(dati.errore);
    dati.daCache = r.headers.get('X-Cerca-Casa-Cache') === '1';
    return dati;
  },

  async aggiorna(id, campi) {
    if (DEMO) {
      const a = JSON.parse(JSON.stringify(S.annunci.find((x) => x.id === id)));
      if (campi.stato) a.stato = campi.stato;
      if (campi.note != null) a.note = campi.note;
      if (campi.voto) votoLocale(a, campi.voto.nome, campi.voto.valore);
      if (campi.motivo) motivoLocale(a, campi.motivo.nome, campi.motivo.motivo);
      if (campi.visita !== undefined) { a.visita = campi.visita ? { data: new Date(campi.visita.data).toISOString(), avvisata: false } : null; if (a.visita && ['nuovo', 'interessante', 'contattato'].includes(a.stato)) a.stato = 'visitaFissata'; }
      if (campi.incaricato !== undefined) a.incaricato = campi.incaricato || null;
      return a;
    }
    // text/plain: niente richiesta preliminare CORS (Apps Script non la gestisce).
    const r = await fetch(this.url, {
      method: 'POST', redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ token: this.token, action: 'update', id, campi }),
    });
    const testo = await r.text();
    if (!testo) throw new Error('Risposta vuota: controlla il token nelle impostazioni.');
    const dati = JSON.parse(testo);
    if (dati.errore) throw new Error(dati.errore);
    return dati.annuncio;
  },
};

async function carica() {
  if (!Api.configurata()) { render(); return; }
  S.caricamento = true;
  $('#aggiorna').disabled = true;
  if (!S.annunci.length) render();
  try {
    const d = await Api.lista();
    S.annunci = d.annunci || [];
    S.config = d.config || null;
    S.aggiornato = d.aggiornato;
    S.daCache = d.daCache;
    $('#stato-rete').hidden = !d.daCache;
    if (d.daCache) avviso('Sei offline: dati dell\'ultimo aggiornamento (' + ora(d.aggiornato) + ').');
  } catch (e) {
    avviso('Impossibile caricare gli annunci. ' + e.message, 'errore');
  } finally {
    S.caricamento = false;
    $('#aggiorna').disabled = false;
    render();
  }
}

/** Mette la versione salvata al posto della vecchia. Se la casa era una copia unita a un'altra, la copia sparisce. */
function sostituisci(annuncio, idChiesto) {
  if (idChiesto && idChiesto !== annuncio.id) S.annunci = S.annunci.filter((a) => a.id !== idChiesto);
  const i = S.annunci.findIndex((a) => a.id === annuncio.id);
  if (i >= 0) S.annunci[i] = annuncio; else S.annunci.push(annuncio);
}

async function salva(id, campi, messaggio, opz = {}) {
  try {
    const a = await Api.aggiorna(id, campi);
    sostituisci(a, id);
    if (messaggio) avviso(messaggio, 'ok', opz.azione);
    if (!opz.silenzioso) render();
    return a;
  } catch (e) {
    avviso('Non salvato: ' + e.message, 'errore');
    return null;
  }
}

/** Cambio di stato con aggiornamento immediato sullo schermo e ritorno indietro se il salvataggio fallisce. */
async function cambiaStato(id, stato, messaggio, opz = {}) {
  const a = S.annunci.find((x) => x.id === id);
  if (!a) return;
  const prima = a.stato;
  a.stato = stato;
  if (!opz.nonRidisegnare) render();
  const ok = await salva(id, { stato }, messaggio, {
    silenzioso: true,
    azione: opz.annullabile ? { etichetta: 'Annulla', fai: () => cambiaStato(id, prima, 'Ripristinato.') } : null,
  });
  if (!ok) { a.stato = prima; render(); }
  aggiornaBadge();
}

// ───────────── Voti (due persone) ─────────────
const mioNome = () => String(Pref.leggi('nome', '') || '').trim();
const mioVoto = (a) => (mioNome() ? (a.voti || {})[mioNome()] : undefined);
const siDi = (a) => Object.keys(a.voti || {}).filter((k) => a.voti[k] === 'si');
const noDi = (a) => Object.keys(a.voti || {}).filter((k) => a.voti[k] === 'no');
const piaceAMe = (a) => (mioNome() ? mioVoto(a) === 'si' : a.stato !== 'nuovo' && a.stato !== 'scartato');

/** Stessa regola di applicaVoto (annuncio.gs), per aggiornare subito lo schermo. */
function votoLocale(a, nome, valore) {
  a.voti = Object.assign({}, a.voti || {});
  if (valore == null) delete a.voti[nome]; else a.voti[nome] = valore;
  const si = siDi(a).length;
  if (valore === 'si' && (a.stato === 'nuovo' || a.stato === 'scartato')) a.stato = 'interessante';
  if (valore === 'no' && si === 0 && (a.stato === 'nuovo' || a.stato === 'interessante')) a.stato = 'scartato';
}

/** Vota col proprio nome; senza nome impostato si comporta come prima (solo stato). */
async function vota(id, valore, messaggio, opz = {}) {
  const a = S.annunci.find((x) => x.id === id);
  if (!a) return;
  const nome = mioNome();
  if (!nome) {
    if (valore === 'si') return cambiaStato(id, 'interessante', messaggio);
    if (valore === 'no') return cambiaStato(id, 'scartato', messaggio, { annullabile: true });
    return cambiaStato(id, 'nuovo', messaggio);
  }
  const prima = { stato: a.stato, voto: (a.voti || {})[nome] ?? null, voti: Object.assign({}, a.voti) };
  votoLocale(a, nome, valore);
  render();
  const ok = await salva(id, { voto: { nome, valore } }, messaggio, {
    silenzioso: true,
    azione: opz.annullabile ? { etichetta: 'Annulla', fai: () => salva(id, { stato: prima.stato, voto: { nome, valore: prima.voto } }, 'Ripristinato.') } : null,
  });
  if (!ok) { a.stato = prima.stato; a.voti = prima.voti; render(); }
  aggiornaBadge();
}

// ───────────── Motivi dello scarto ─────────────
const MOTIVI_NO = [['prezzo', '💶 Prezzo'], ['zona', '📍 Zona'], ['piccola', '📐 Piccola'], ['luce', '🌑 Poca luce'], ['rumore', '🔊 Rumore'], ['lavori', '🛠️ Lavori']];
const NOMI_MOTIVI = Object.fromEntries(MOTIVI_NO);

function motivoLocale(a, nome, motivo) {
  a.motiviNo = JSON.parse(JSON.stringify(a.motiviNo || {}));
  const l = a.motiviNo[nome] || [];
  const i = l.indexOf(motivo);
  if (i >= 0) l.splice(i, 1); else l.push(motivo);
  if (l.length) a.motiviNo[nome] = l; else delete a.motiviNo[nome];
}

/** Foglio dal basso, facoltativo: perché non ti piace? Un tocco per motivo, si chiude da solo. */
function chiediMotivi(id) {
  const nome = mioNome();
  const a = S.annunci.find((x) => x.id === id);
  if (!nome || !a) return;
  $('#foglio-motivi')?.remove();
  const el = document.createElement('div');
  el.id = 'foglio-motivi';
  el.className = 'foglio-basso';
  const disegna = () => {
    const scelti = (a.motiviNo || {})[nome] || [];
    el.innerHTML = `<div class="foglio-dentro" role="dialog" aria-label="Perché no?">
      <strong>Perché no? <span class="tenue">(facoltativo)</span></strong>
      <div class="opzioni motivi">${MOTIVI_NO.map(([k, n]) => `<button type="button" class="pillola${scelti.includes(k) ? ' attiva' : ''}" data-motivo="${k}">${n}</button>`).join('')}</div>
      <button type="button" class="bottone secondario" data-chiudi>Fatto</button>
    </div>`;
  };
  disegna();
  document.body.appendChild(el);
  let timer = setTimeout(() => el.remove(), 9000);
  el.onclick = (e) => {
    const m = e.target.closest('[data-motivo]');
    if (m) {
      vibra(8);
      motivoLocale(a, nome, m.dataset.motivo);
      disegna();
      clearTimeout(timer); timer = setTimeout(() => el.remove(), 6000);
      salva(id, { motivo: { nome, motivo: m.dataset.motivo } }, null, { silenzioso: true });
      return;
    }
    if (e.target.closest('[data-chiudi]') || e.target === el) { el.remove(); render(); }
  };
}

function chipMotivi(a) {
  return Object.keys(a.motiviNo || {}).map((p) => `<span class="chip voto-no">✕ ${esc(p)}: ${esc(a.motiviNo[p].map((m) => NOMI_MOTIVI[m] || m).join(', '))}</span>`).join('');
}

function chipVoti(a) {
  const si = siDi(a), no = noDi(a);
  return (si.length ? `<span class="chip voto-si">❤️ ${esc(si.join(' + '))}</span>` : '')
    + (no.length ? `<span class="chip voto-no">✕ ${esc(no.join(' + '))}</span>` : '');
}

// ───────────── Navigazione ─────────────
function rotta() {
  const h = location.hash.replace(/^#\/?/, '');
  const [vista, ...resto] = h.split('/');
  return { vista: vista || 'lista', id: resto.length ? decodeURIComponent(resto.join('/')) : null };
}

function aggiornaBadge() {
  const n = S.annunci.filter((a) => viva(a) && nuova(a)).length;
  const p = S.annunci.filter(nelPercorso).length;
  const bn = $('#badge-nuove'); bn.hidden = !n; bn.textContent = n > 99 ? '99+' : n;
  const bp = $('#badge-pipeline'); bp.hidden = !p; bp.textContent = p;
}

function render() {
  const r = rotta();
  $$('.schede a').forEach((a) => a.classList.toggle('attiva', a.dataset.vista === (r.vista === 'annuncio' ? 'lista' : r.vista)));
  $('#indietro').hidden = r.vista !== 'annuncio';
  $('#demo').hidden = !DEMO;
  aggiornaBadge();
  const v = $('#vista');
  if (r.vista === 'impostazioni') { $('#titolo').textContent = 'Impostazioni'; v.innerHTML = vistaImpostazioni(); return legaImpostazioni(); }
  if (!Api.configurata()) { $('#titolo').textContent = 'Cerca Casa'; v.innerHTML = vistaBannerInstalla() + vistaBenvenuto(); return legaInstalla(); }
  if (r.vista === 'annuncio') return renderDettaglio(r.id);
  if (r.vista === 'pipeline') { $('#titolo').textContent = 'Percorso'; v.innerHTML = vistaPipeline(); legaPipeline(); return accendi(); }
  $('#titolo').textContent = 'Cerca Casa';
  v.innerHTML = vistaLista();
  legaLista();
  accendi();
}

// ───────────── Lista ─────────────
function filtrati() {
  const f = S.filtri;
  const ordini = {
    punteggio: (a, b) => (b.punteggio - a.punteggio) || String(b.primaVista).localeCompare(String(a.primaVista)),
    recenti: (a, b) => String(b.primaVista).localeCompare(String(a.primaVista)),
    prezzo: (a, b) => (a.prezzo ?? 1e12) - (b.prezzo ?? 1e12),
  };
  return S.annunci
    .filter((a) => f.tutti || viva(a))
    .filter((a) => !f.contratto || a.contratto === f.contratto)
    .filter((a) => !f.zona || a.zona === f.zona)
    .filter((a) => !f.soloVerifica || (a.daVerificare && a.daVerificare.length))
    .filter((a) => !f.preferite || (a.stato !== 'nuovo' && a.stato !== 'scartato'))
    .filter((a) => !f.entrambi || siDi(a).length >= 2)
    .filter((a) => S.rapido !== 'top' || daVedere(a))
    .filter((a) => S.rapido !== 'nuove' || (S.nuoveFisse ? S.nuoveFisse.has(a.id) : viva(a) && nuova(a)))
    .sort(ordini[f.ordine] || ordini.punteggio);
}

/**
 * Filtro rapido dai contatori del riepilogo («da vedere», «nuove»): mostra solo quelle case.
 * Non si salva: è una scorciatoia del momento. Le case nuove restano nell'elenco finché è
 * attivo anche se le apri (si tiene da parte quali erano al momento del tocco).
 */
const NOMI_RAPIDO = { top: 'da vedere', nuove: 'nuove' };
function usaRapido(tipo) {
  if (tipo === 'percorso') { location.hash = '#/pipeline'; return; }
  if (tipo === 'tutte') {
    S.rapido = null;
    S.filtri = Object.assign({}, FILTRI_BASE, { ordine: S.filtri.ordine });
    Pref.scrivi('filtri', S.filtri);
  } else {
    S.rapido = S.rapido === tipo ? null : tipo;
    if (S.rapido === 'nuove') S.nuoveFisse = new Set(S.annunci.filter((a) => viva(a) && nuova(a)).map((a) => a.id));
    // I contatori contano tutte le case: toccandone uno si tolgono i filtri della lista (contratto,
    // zona…), altrimenti «2 da vedere» poteva aprire «0 da vedere» con «Affitto» attivo (30-11-2026).
    if (S.rapido) {
      S.filtri = Object.assign({}, FILTRI_BASE, { ordine: S.filtri.ordine });
      Pref.scrivi('filtri', S.filtri);
    }
  }
  vibra(10);
  render();
  const dove = $('#lista-case');
  if (dove && S.rapido) dove.scrollIntoView({ behavior: calmo() ? 'auto' : 'smooth', block: 'start' });
}

function vistaEroe() {
  const vive = S.annunci.filter(viva);
  const top = S.annunci.filter(daVedere).length;
  const novita = vive.filter(nuova).length;
  const percorso = S.annunci.filter(nelPercorso).length;
  const giorni = Math.max(0, Math.ceil((SCADENZA - Date.now()) / 864e5));
  const fatto = Math.min(100, Math.max(2, 100 * (Date.now() - INIZIO) / (SCADENZA - INIZIO)));
  const h = new Date().getHours();
  const saluto = h < 13 ? 'Buongiorno' : h < 18 ? 'Buon pomeriggio' : 'Buonasera';
  const frase = top ? `Hai <em>${top} ${top === 1 ? 'casa' : 'case'}</em> da guardare subito`
    : novita ? `<em>${novita} ${novita === 1 ? 'novità' : 'novità'}</em> dall'ultima visita`
      : 'Tutto tranquillo: i portali cercano per te';
  return `
    <section class="eroe">
      <p class="saluto">${saluto} 👋 ${S.aggiornato ? '· aggiornato ' + esc(fa(S.aggiornato)) : ''}</p>
      <h2>${frase}</h2>
      <div class="contatori">
        <button type="button" class="contatore oro${S.rapido === 'top' ? ' attivo' : ''}" data-rapido="top" aria-label="Mostra le ${top} case da vedere"><b data-conta="${top}">0</b><span>da vedere</span></button>
        <button type="button" class="contatore${S.rapido === 'nuove' ? ' attivo' : ''}" data-rapido="nuove" aria-label="Mostra le ${novita} case nuove"><b data-conta="${novita}">0</b><span>nuove</span></button>
        <button type="button" class="contatore" data-rapido="tutte" aria-label="Mostra tutte le case in gara"><b data-conta="${vive.length}">0</b><span>in gara</span></button>
        <button type="button" class="contatore" data-rapido="percorso" aria-label="Apri il percorso"><b data-conta="${percorso}">0</b><span>nel percorso</span></button>
      </div>
      <div class="scadenza"><span>⏳ ${giorni} giorni a settembre 2027</span><span class="barra-tempo"><i style="width:${fatto.toFixed(1)}%"></i></span></div>
    </section>`;
}

function vistaVetrina() {
  const migliore = S.annunci.filter((a) => viva(a) && (a.stato === 'nuovo' || a.stato === 'interessante'))
    .sort((a, b) => b.punteggio - a.punteggio)[0];
  if (!migliore || migliore.punteggio < 45) return '';
  return `
    <div class="vetrina" data-id="${esc(migliore.id)}" role="button" tabindex="0">
      ${migliore.foto ? `<img class="mini-foto" src="${esc(migliore.foto)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}
      ${anello(migliore.punteggio)}
      <div style="min-width:0;position:relative">
        <span class="etichetta-v">🏆 Miglior occasione</span>
        <strong>${esc(migliore.zona || migliore.zonaTesto || 'Zona da verificare')} · ${euro(migliore.prezzo)}${migliore.contratto === 'affitto' ? '/mese' : ''}</strong>
        <span class="tenue">${migliore.locali ? migliore.locali + ' locali' : ''}${migliore.mq ? ' · ' + migliore.mq + ' m²' : ''} · ${esc(NOMI_PORTALI[migliore.portali?.[0]?.portale] || '')}</span>
      </div>
    </div>`;
}

function vistaLista() {
  if (S.caricamento && !S.annunci.length) {
    return vistaEroeVuoto() + '<div class="scheletro"></div><div class="scheletro"></div><div class="scheletro"></div>';
  }
  const f = S.filtri;
  const base = S.annunci.filter((a) => f.tutti || viva(a)).filter((a) => !f.contratto || a.contratto === f.contratto);
  const conteZone = {};
  base.forEach((a) => { if (a.zona) conteZone[a.zona] = (conteZone[a.zona] || 0) + 1; });
  const zone = Object.keys(conteZone).sort((a, b) => conteZone[b] - conteZone[a]);
  const lista = filtrati();
  const corpo = lista.length ? lista.map((a, i) => schedaAnnuncio(a, i)).join('')
    : `<div class="vuoto"><span class="grande">🔍</span><p>Nessuna casa con questi filtri.</p><button class="bottone secondario" id="azzera">Togli i filtri</button></div>`;
  const seg = (v, n) => `<button type="button" data-contratto="${v}" class="${f.contratto === v ? 'attivo' : ''}">${n}</button>`;
  const pil = (attr, val, testo, on, n) => `<button type="button" class="pillola${on ? ' attiva' : ''}" ${attr}="${esc(val)}">${testo}${n != null ? `<span class="n">${n}</span>` : ''}</button>`;
  return `
    ${vistaEroe()}
    ${vistaBannerInstalla()}
    ${vistaVetrina()}
    <div class="barra-filtri">
      <div class="segmenti" role="tablist">${seg('', 'Tutte')}${seg('vendita', 'Vendita')}${seg('affitto', 'Affitto')}</div>
      <div class="pillole">
        ${pil('data-zona', '', 'Tutte le zone', !f.zona)}
        ${zone.map((z) => pil('data-zona', z, esc(z), f.zona === z, conteZone[z])).join('')}
      </div>
      <div class="pillole">
        ${pil('data-interruttore', 'preferite', '❤️ Preferite', f.preferite)}
        ${pil('data-interruttore', 'entrambi', '💞 Piace a entrambi', f.entrambi)}
        ${pil('data-interruttore', 'soloVerifica', '⚠️ Da verificare', f.soloVerifica)}
        ${pil('data-interruttore', 'tutti', '🗂️ Anche scartate', f.tutti)}
      </div>
    </div>
    <div class="riga-conteggio" id="lista-case">
      <span>${S.rapido ? `<button type="button" class="pillola attiva" data-rapido="${S.rapido}">Mostro: ${lista.length} ${esc(NOMI_RAPIDO[S.rapido])} ✕</button>` : `<strong>${lista.length}</strong> ${lista.length === 1 ? 'casa' : 'case'}`}</span>
      <label>Ordina: <select id="f-ordine" aria-label="Ordina per">
        <option value="punteggio"${f.ordine === 'punteggio' ? ' selected' : ''}>migliori</option>
        <option value="recenti"${f.ordine === 'recenti' ? ' selected' : ''}>più recenti</option>
        <option value="prezzo"${f.ordine === 'prezzo' ? ' selected' : ''}>prezzo più basso</option>
      </select></label>
    </div>
    ${corpo}`;
}

function vistaEroeVuoto() {
  return `<section class="eroe"><p class="saluto">Un attimo…</p><h2>Sto chiedendo le novità ai portali</h2></section>`;
}

function badgePortali(a) {
  return [...new Set((a.portali || []).map((p) => p.portale))]
    .map((p) => `<span class="portale p-${esc(p)}">${esc(NOMI_PORTALI[p] || p)}</span>`).join(' ');
}

function chipClasse(ce) {
  if (!ce) return '';
  const c = /^A/.test(ce) || ce === 'B' ? '' : /^[CD]$/.test(ce) ? ' media' : ' bassa';
  return `<span class="chip ce${c}">⚡ ${esc(ce)}</span>`;
}

function iconeCriteri(a) {
  const c = [chipVoti(a)];
  c.push(chipClasse(a.classeEnergetica));
  if (a.esterno?.length) c.push(`<span class="chip">🌿 ${esc(a.esterno.join(', '))}</span>`);
  if (a.parcheggio) c.push(`<span class="chip">🚗 ${esc(NOMI_PARCHEGGIO[a.parcheggio] || a.parcheggio)}</span>`);
  if (a.bagni != null) c.push(`<span class="chip">🛁 ${a.bagni}</span>`);
  if (a.piano != null) c.push(`<span class="chip">🏢 ${a.piano === 0 ? 'terra' : a.piano + '°'}</span>`);
  if (a.ascensore != null) c.push(`<span class="chip${a.ascensore ? '' : ' no'}">🛗 ascensore</span>`);
  const dot = a.dotazioni || {};
  if (dot.arredo) c.push(`<span class="chip${dot.arredo === 'no' ? ' no' : ''}">🛋️ ${esc(NOMI_ARREDO[dot.arredo].toLowerCase())}</span>`);
  if (dot.speseCondominio?.euro > 0) c.push(`<span class="chip">💶 +${euro(dot.speseCondominio.euro)} cond.</span>`);
  if (a.compromessi?.length) c.push(`<span class="chip compromesso">🔻 ${esc(a.compromessi.map((k) => NOMI_COMPROMESSI[k] || k).join(', '))}</span>`);
  if (a.daVerificare?.length) c.push(`<span class="chip verifica">⚠️ ${esc(a.daVerificare.map((k) => (NOMI_CAMPI[k] || k).toLowerCase()).join(', '))}</span>`);
  if (a.esito === 'scartato') c.push(`<span class="chip no">filtri: ${esc((a.motiviScarto || []).join(', '))}</span>`);
  if (a.stato !== 'nuovo') c.push(`<span class="chip stato">${esc(NOMI_STATI[a.stato] || a.stato)}</span>`);
  return c.join('');
}

function scostamento(a) {
  if (a.scostamentoZona == null) return '';
  return ` <span class="${a.scostamentoZona < 0 ? 'giu' : 'su'}">${perc(a.scostamentoZona)} zona</span>`;
}
function classeRata(s) { return s && s.allerta ? 'rata-' + s.allerta : ''; }
const svgCuore = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg>';
const svgVia = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';

function schedaAnnuncio(a, i) {
  const rata = (a.rate || []).find((s) => s.percentuale === S.config?.mutuo?.predefinita) || (a.rate || [])[0];
  const preferita = piaceAMe(a);
  return `
    <article class="scheda ${fascia(a.punteggio) === 'top' ? 'top' : ''}${viva(a) ? '' : ' scartata'}${a.foto ? ' con-foto' : ''}" data-id="${esc(a.id)}" tabindex="0" style="--i:${Math.min(i, 12)}">
      ${nuova(a) && viva(a) ? '<span class="nuova">NUOVA</span>' : ''}
      ${a.foto ? `<div class="copertina"><img src="${esc(a.foto)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.parentNode.remove()">${siDi(a).length >= 2 ? '<span class="entrambi">💞 Piace a entrambi</span>' : ''}</div>` : ''}
      ${anello(a.punteggio)}
      <div class="corpo">
        <h2>${esc(a.zona || a.zonaTesto || 'Zona da verificare')}</h2>
        <div class="sotto">${badgePortali(a)} ${a.locali ? a.locali + ' locali' : ''}${a.mq ? ' · ' + a.mq + ' m²' : ''} · ${esc(fa(a.primaVista))}</div>
        <div class="riga">
          <span class="prezzo">${euro(a.prezzo)}${a.contratto === 'affitto' ? '<small>/mese</small>' : ''}</span>
          ${a.prezzoPrecedente ? `<span class="tenue"><s>${euro(a.prezzoPrecedente)}</s></span>` : ''}
          ${scostamento(a)}
        </div>
        ${rata ? `<div class="tenue">Rata ${Math.round(rata.percentuale * 100)}%: <span class="${classeRata(rata)}">${euro(rata.rata)}</span>/mese</div>` : ''}
        <div class="icone">${iconeCriteri(a)}</div>
      </div>
      <div class="azioni-scheda">
        ${viva(a) ? `<button type="button" class="tondo via" data-azione="scarta" aria-label="Scarta">${svgVia}</button>` : ''}
        <button type="button" class="tondo cuore${preferita ? ' on' : ''}" data-azione="cuore" aria-label="${preferita ? 'Togli dalle preferite' : 'Aggiungi alle preferite'}" aria-pressed="${preferita}">${svgCuore}</button>
      </div>
    </article>`;
}

function legaLista() {
  legaInstalla();
  $$('[data-rapido]').forEach((b) => { b.onclick = () => usaRapido(b.dataset.rapido); });
  const salvaFiltri = () => { Pref.scrivi('filtri', S.filtri); render(); };
  $$('[data-contratto]').forEach((b) => { b.onclick = () => { S.filtri.contratto = b.dataset.contratto; S.filtri.zona = ''; vibra(8); salvaFiltri(); }; });
  $$('[data-zona]').forEach((b) => { b.onclick = () => { S.filtri.zona = b.dataset.zona; vibra(8); salvaFiltri(); }; });
  $$('[data-interruttore]').forEach((b) => {
    b.onclick = () => {
      const k = b.dataset.interruttore;
      S.filtri[k] = !S.filtri[k];
      vibra(8);
      if (k === 'tutti') { Pref.scrivi('filtri', S.filtri); carica(); } else salvaFiltri();
    };
  });
  const ordine = $('#f-ordine');
  if (ordine) ordine.onchange = (e) => { S.filtri.ordine = e.target.value; salvaFiltri(); };
  const azzera = $('#azzera');
  if (azzera) azzera.onclick = () => { S.filtri = Object.assign({}, FILTRI_BASE, { ordine: S.filtri.ordine }); salvaFiltri(); };

  const apri = (id) => { location.hash = '#/annuncio/' + encodeURIComponent(id); };
  const vetrina = $('.vetrina');
  if (vetrina) { vetrina.onclick = () => apri(vetrina.dataset.id); vetrina.onkeydown = (e) => { if (e.key === 'Enter') apri(vetrina.dataset.id); }; }

  $$('.scheda').forEach((el) => {
    const id = el.dataset.id;
    el.onclick = (e) => {
      const b = e.target.closest('[data-azione]');
      if (!b) return apri(id);
      e.stopPropagation();
      const a = S.annunci.find((x) => x.id === id);
      if (b.dataset.azione === 'cuore') {
        segnaVisto(id);
        if (mioNome()) {
          if (mioVoto(a) === 'si') { vibra(8); vota(id, null, 'Voto tolto.'); return; }
          const [x, y] = centro(b);
          festa(x, y, 'cuori');
          vibra(18);
          const altri = siDi(a).filter((k) => k !== mioNome());
          vota(id, 'si', altri.length ? '💞 Piace a entrambi! Mettetela in cima.' : '❤️ Ti piace: la trovi nel Percorso.');
        } else if (a.stato === 'nuovo') {
          const [x, y] = centro(b);
          festa(x, y, 'cuori');
          vibra(18);
          cambiaStato(id, 'interessante', '❤️ Aggiunta alle preferite. Scrivi il tuo nome nelle Impostazioni per votare in due.');
        } else if (a.stato === 'interessante') {
          vibra(8);
          cambiaStato(id, 'nuovo', 'Tolta dalle preferite.');
        } else {
          avviso('È già nel tuo percorso: ' + (NOMI_STATI[a.stato] || a.stato) + '.');
        }
      } else if (b.dataset.azione === 'scarta') {
        vibra(10);
        segnaVisto(id);
        const restaViva = mioNome() && siDi(a).some((k) => k !== mioNome());
        if (!restaViva) el.classList.add('via');
        setTimeout(() => {
          vota(id, 'no', restaViva ? '✕ Il tuo voto è «no», ma all\'altra persona piace: resta in lista.' : 'Scartata.', { annullabile: true });
          chiediMotivi(id);
        }, restaViva ? 0 : 300);
      }
    };
    el.onkeydown = (e) => { if (e.key === 'Enter' && e.target === el) apri(id); };
  });
}

// ───────────── Dettaglio ─────────────
function renderDettaglio(id) {
  const a = S.annunci.find((x) => x.id === id);
  const v = $('#vista');
  if (!a) {
    $('#titolo').textContent = 'Annuncio';
    v.innerHTML = S.caricamento ? '<div class="scheletro" style="height:220px"></div><div class="scheletro"></div>'
      : `<div class="vuoto"><span class="grande">🏚️</span><p>Annuncio non trovato.</p><a class="bottone" href="#/lista">Torna alla lista</a></div>`;
    return;
  }
  segnaVisto(id);
  aggiornaBadge();
  $('#titolo').textContent = a.zona || 'Annuncio';
  v.innerHTML = vistaDettaglio(a);
  legaDettaglio(a);
  accendi();
}

function voce(nome, valore) { return `<div><dt>${esc(nome)}</dt><dd>${valore}</dd></div>`; }

function verdetto(a) {
  if (!viva(a)) return ['', '🗂️ Fuori dai criteri' + (a.motiviScarto?.length ? ': ' + a.motiviScarto.join(', ') : '')];
  const f = fascia(a.punteggio);
  if (f === 'top') return ['top', '🔥 Da vedere subito: è sopra la soglia di notifica.'];
  if (f === 'buono') return ['', '👍 Interessante: rispetta i criteri e ha buoni punti.'];
  if (f === 'medio') return ['', '🤔 Nella media: controlla cosa manca qui sotto.'];
  return ['', '🧐 Rispetta i criteri, ma l\'email dice poco: apri l\'annuncio o incolla la descrizione.'];
}

function vistaDettaglio(a) {
  const d = a.dettaglioPunteggio || {};
  const media = a.zona && S.config?.zone?.[a.zona]?.mediaMq;
  const [clsV, testoV] = verdetto(a);
  const link = (a.portali || []).filter((p) => p.url);
  const preferita = piaceAMe(a);
  const pred = S.config?.mutuo?.predefinita;
  const ordineStati = ['nuovo', ...COLONNE_PIPELINE];
  const iStato = ordineStati.indexOf(a.stato);
  return `
    ${a.foto ? `<div class="foto-eroe"><img src="${esc(a.foto)}" alt="Foto dell'annuncio" referrerpolicy="no-referrer" onerror="this.parentNode.remove()"></div>` : ''}
    <section class="blocco">
      <div class="intestazione">
        ${anello(a.punteggio, true)}
        <div style="min-width:0">
          <h2>${esc(a.zona || a.zonaTesto || 'Zona da verificare')}</h2>
          <div class="tenue">${badgePortali(a)} ${esc((a.contratto || '').toUpperCase())}${a.zonaTesto && a.zonaTesto !== a.zona ? ' · ' + esc(a.zonaTesto) : ''}</div>
          <div class="tenue" style="margin-top:4px">${esc(a.titolo || '')}</div>
        </div>
      </div>
      <div class="verdetto ${clsV}">${esc(testoV)}</div>
      ${chipVoti(a) ? `<div class="icone">${chipVoti(a)}</div>` : ''}
    </section>

    <div class="azione-fissa">
      ${link[0] ? `<a class="bottone" href="${esc(link[0].url)}" target="_blank" rel="noopener">Apri su ${esc(NOMI_PORTALI[link[0].portale] || link[0].portale)} ↗</a>` : ''}
      <button type="button" class="bottone caldo${preferita ? ' on' : ''}" id="d-cuore">${svgCuore} ${preferita ? 'Preferita' : 'Mi piace'}</button>
    </div>

    <section class="blocco">
      <div class="dati">
        <div class="dato"><b>${euro(a.prezzo)}</b><span>${a.contratto === 'affitto' ? 'al mese' : 'prezzo'}</span></div>
        <div class="dato"><b>${a.mq ? a.mq + ' m²' : '—'}</b><span>superficie</span></div>
        <div class="dato"><b>${a.locali ?? '—'}</b><span>locali</span></div>
      </div>
      <dl class="griglia">
        ${voce('€/m²', a.euroMq ? euro(a.euroMq) + scostamento(a) : '—')}
        ${voce('Media di zona', media ? euro(media) + '/m²' : 'non disponibile')}
        ${voce('Bagni', a.bagni ?? '—')}
        ${voce('Bagno finestrato', siNo(a.bagnoFinestrato))}
        ${voce('Piano', a.piano == null ? (a.ultimoPiano ? 'ultimo' : '—') : a.piano === 0 ? 'terra' : a.piano + '°')}
        ${voce('Ascensore', siNo(a.ascensore))}
        ${voce('Esterno', a.esterno?.length ? esc(a.esterno.join(', ')) : '—')}
        ${voce('Parcheggio', esc(NOMI_PARCHEGGIO[a.parcheggio] || '—'))}
        ${voce('Stato immobile', esc(NOMI_CONDIZIONI[a.condizioni] || '—'))}
        ${voce('Classe energetica', a.classeEnergetica ? chipClasse(a.classeEnergetica) : 'non indicata')}
        ${voce('Indirizzo', esc(a.indirizzo || '—'))}
        ${voce('Trovata', esc(data(a.primaVista)) + ' · ' + esc(fa(a.primaVista)))}
      </dl>
      ${a.compromessi?.length ? `<p><span class="chip compromesso">🔻 Compromesso: ${esc(a.compromessi.map((k) => NOMI_COMPROMESSI[k] || k).join(', '))}</span></p>` : ''}
      ${a.conflitti?.length ? `<p><span class="chip verifica">⚖️ Da chiarire: ${esc(a.conflitti.map((c) => c.nota).join('; '))}</span></p>` : ''}
      ${a.daVerificare?.length ? `<p><span class="chip verifica">⚠️ Da verificare: ${esc(a.daVerificare.map((k) => NOMI_CAMPI[k] || k).join(', '))}</span></p>` : ''}
    </section>

    ${bloccoDotazioni(a)}

    ${a.rate?.length ? `
    <section class="blocco">
      <h3>💳 Rata stimata</h3>
      <div class="rate">
        ${a.rate.map((s) => `<div class="rata${s.percentuale === pred ? ' principale' : ''}"><span class="tenue">Mutuo ${Math.round(s.percentuale * 100)}%</span><strong class="${classeRata(s)}">${euro(s.rata)}</strong><span class="tenue">al mese</span></div>`).join('')}
      </div>
      <p class="tenue">${S.config ? `Tasso ${(S.config.mutuo.tasso * 100).toFixed(2).replace('.', ',')}%, ${S.config.mutuo.anni} anni. Oggi pagate 760 € d'affitto.` : ''}</p>
    </section>` : ''}

    <section class="blocco">
      <h3>📊 Perché ${a.punteggio} punti</h3>
      ${Object.keys(NOMI_CRITERI).filter((k) => d[k]).map((k) => {
    const w = Math.round(100 * d[k].punti / d[k].max);
    return `
        <div class="voce-punti">
          <span class="em">${NOMI_CRITERI[k][0]}</span><span>${esc(NOMI_CRITERI[k][1])}</span><strong>${d[k].punti}/${d[k].max}</strong>
          <span class="barretta"><i data-w="${w}" class="${w >= 100 ? 'pieno' : ''}"></i></span>
          ${d[k].nota ? `<span class="nota">${esc(d[k].nota)}</span>` : ''}
        </div>`;
  }).join('')}
      <div class="controlli">
        <span class="tenue">Controlli che non danno punti (se non passano, la casa è scartata):</span>
        ${rigaControlloPiano(a)}
      </div>
    </section>

    <section class="blocco">
      <h3>🧭 A che punto sei</h3>
      <div class="tappe">
        ${ordineStati.map((st, i) => `<button type="button" class="tappa${st === a.stato ? ' attuale' : i < iStato ? ' fatta' : ''}" data-stato="${st}">${i < iStato ? '✓ ' : ''}${esc(NOMI_STATI[st])}</button>`).join('')}
        <button type="button" class="tappa${a.stato === 'scartato' ? ' attuale' : ''}" data-stato="scartato">✕ Scartata</button>
      </div>
      ${a.incaricato || chipMotivi(a) ? `<div class="icone">${a.incaricato ? `<span class="chip">📞 Chiama ${esc(a.incaricato)}</span>` : ''}${chipMotivi(a)}</div>` : ''}
      <div class="visita">
        <label for="d-visita">📅 Visita</label>
        <div class="riga-campo">
          <input id="d-visita" type="datetime-local" value="${a.visita?.data ? esc(perInput(a.visita.data)) : ''}">
          <button type="button" class="bottone" id="d-salva-visita">${a.visita?.data ? 'Sposta' : 'Fissa'}</button>
          ${a.visita?.data ? '<button type="button" class="bottone secondario" id="d-togli-visita" aria-label="Togli la visita">✕</button>' : ''}
        </div>
        <p class="tenue">${a.visita?.data ? '🔔 Il giorno prima arriva il promemoria su Telegram con Maps e le domande da fare.' : 'Scegli giorno e ora: il giorno prima vi arriva un promemoria su Telegram.'}</p>
      </div>
      <div class="campo" style="margin-top:12px"><label for="d-note">Note</label><textarea id="d-note" placeholder="Telefonate, impressioni, domande per la visita…">${esc(a.note || '')}</textarea></div>
      <button class="bottone secondario" id="d-salva-note">Salva le note</button>
    </section>

    ${a.storicoPrezzi?.length > 1 ? `
    <section class="blocco">
      <h3>📉 Storico del prezzo</h3>
      <ul class="storico">${a.storicoPrezzi.map((s) => `<li><span>${esc(data(s.data))}${s.manuale ? ' (a mano)' : ''}</span><strong>${euro(s.prezzo)}</strong></li>`).join('')}</ul>
    </section>` : ''}

    <details class="blocco ripiega" id="d-blocco-descrizione">
      <summary><h3>📝 Descrizione completa (facoltativo)${a.descrizione ? ' ✓' : ''}</h3></summary>
      <p class="tenue">Copia il testo dall'annuncio sul portale: il sistema rilegge piano, ascensore, balcone, stato, classe energetica… e ricalcola filtri e punteggio.</p>
      <button type="button" class="bottone" data-incolla style="margin-bottom:10px">📋 Incolla e analizza</button>
      <div class="campo"><textarea id="d-descrizione" placeholder="…oppure incolla qui a mano e premi Rianalizza">${esc(a.descrizione || '')}</textarea></div>
      <button class="bottone secondario" id="d-rianalizza">Rianalizza</button>
    </details>

    <details class="blocco ripiega">
      <summary><h3>✏️ Correzioni manuali</h3></summary>
      <p class="tenue">Valgono più dei dati dell'email. «Automatico» toglie la correzione.</p>
      ${formManuali(a)}
      <button class="bottone" id="d-salva-manuali">Salva correzioni</button>
    </details>`;
}

function opzioni(valori, scelto, vuota) {
  return `<option value="">${esc(vuota)}</option>` + valori.map((v) => {
    const [val, nome] = Array.isArray(v) ? v : [v, v];
    return `<option value="${esc(val)}"${val === scelto ? ' selected' : ''}>${esc(nome)}</option>`;
  }).join('');
}

function triStato(nome, valore) {
  const v = valore === true ? 'si' : valore === false ? 'no' : '';
  return `<div class="opzioni">
    ${[['', 'Automatico'], ['si', 'Sì'], ['no', 'No']].map(([k, n]) => `<label><input type="radio" name="m-${nome}" value="${k}"${k === v ? ' checked' : ''}> ${n}</label>`).join('')}
  </div>`;
}

function formManuali(a) {
  const m = a.manuali || {};
  const dv = (k) => (a.daVerificare || []).includes(k) ? ' da-verificare' : '';
  const zone = Object.keys(S.config?.zone || {});
  const num = (k, min) => `<div class="campo${dv(k)}"><label for="m-${k}">${NOMI_CAMPI[k]} <span class="tenue">(email: ${esc(a[k] ?? '—')})</span></label><input id="m-${k}" type="number" inputmode="numeric" min="${min}" value="${m[k] ?? ''}" placeholder="Automatico"></div>`;
  return `
    <div class="campo${dv('zona')}"><label for="m-zona">Zona</label><select id="m-zona">${opzioni(zone, m.zona || '', 'Automatico' + (a.zona ? ' (' + a.zona + ')' : ''))}</select></div>
    ${num('piano', 0)}
    <div class="campo${dv('ascensore')}"><span class="etichetta">Ascensore</span>${triStato('ascensore', m.ascensore)}</div>
    <div class="campo${dv('esterno')}"><span class="etichetta">Spazio esterno</span>
      <div class="opzioni">
        <label><input type="checkbox" id="m-esterno-auto"${m.esterno === undefined ? ' checked' : ''}> Automatico</label>
        ${ESTERNI.map((e) => `<label><input type="checkbox" name="m-esterno" value="${e}"${(m.esterno || []).includes(e) ? ' checked' : ''}> ${e}</label>`).join('')}
      </div>
    </div>
    ${num('locali', 1)}
    ${num('mq', 10)}
    ${num('bagni', 1)}
    <div class="campo${dv('bagnoFinestrato')}"><span class="etichetta">Bagno finestrato</span>${triStato('bagnoFinestrato', m.bagnoFinestrato)}</div>
    <div class="campo"><label for="m-parcheggio">Parcheggio</label><select id="m-parcheggio">${opzioni(Object.entries(NOMI_PARCHEGGIO).concat([['nessuno', 'Nessuno']]), m.parcheggio === null ? '' : (m.parcheggio === '' ? 'nessuno' : m.parcheggio || ''), 'Automatico')}</select></div>
    <div class="campo"><label for="m-condizioni">Stato dell'immobile</label><select id="m-condizioni">${opzioni(Object.entries(NOMI_CONDIZIONI), m.condizioni || '', 'Automatico')}</select></div>
    ${num('prezzo', 0)}`;
}

function leggiManuali() {
  const out = {};
  const sel = (id) => $('#' + id).value;
  out.zona = sel('m-zona') || null;
  for (const k of ['piano', 'locali', 'mq', 'bagni', 'prezzo']) {
    const v = $('#m-' + k).value;
    out[k] = v === '' ? null : Number(v);
  }
  for (const k of ['ascensore', 'bagnoFinestrato']) {
    const v = document.querySelector(`input[name="m-${k}"]:checked`)?.value || '';
    out[k] = v === 'si' ? true : v === 'no' ? false : null;
  }
  out.esterno = $('#m-esterno-auto').checked ? null
    : [...document.querySelectorAll('input[name="m-esterno"]:checked')].map((i) => i.value);
  const p = sel('m-parcheggio');
  out.parcheggio = p === '' ? null : p === 'nessuno' ? '' : p;
  out.condizioni = sel('m-condizioni') || null;
  return out;
}

/**
 * «Dentro casa»: arredo, cucina, bagno, clima, condominio, disponibilità, condizioni.
 * Solo ciò che l'annuncio dice; se non dice niente, una riga che lo ammette (30-11-2026).
 */
function bloccoDotazioni(a) {
  const d = a.dotazioni || {};
  const righe = [];
  if (d.arredo) righe.push(voce('Arredo', esc(NOMI_ARREDO[d.arredo])));
  if (d.cucina) righe.push(voce('Cucina', esc(NOMI_CUCINA[d.cucina])));
  else if (d.arredo === 'no' || d.arredo === 'parziale') righe.push(voce('Cucina', 'non detto: chiedere'));
  if (d.bagnoIncompleto) righe.push(voce('Bagno', 'Da completare (sanitari)'));
  if (d.climatizzato) righe.push(voce('Climatizzazione', 'Sì'));
  const sp = testoSpese(d, a);
  if (sp) righe.push(voce('Condominio', esc(sp)));
  if (d.disponibilita) {
    righe.push(voce('Disponibilità', d.disponibilita === 'libero' ? 'Libero subito'
      : d.disponibilita === 'occupato' ? 'Occupato da inquilini' : esc('Disponibile ' + d.disponibilita)));
  }
  const cond = d.condizioni || [];
  return `
    <section class="blocco">
      <h3>🛋️ Dentro casa</h3>
      ${righe.length ? `<dl class="griglia">${righe.join('')}</dl>` : '<p class="tenue">L\'annuncio non dice niente su arredo, cucina e spese.</p>'}
      ${cond.length ? `<p><span class="chip">📋 ${esc(cond.join(' · '))}</span></p>` : ''}
    </section>`;
}

/**
 * Piano e ascensore: un filtro, non un criterio di punteggio (decisione dell'utente 30-11-2026).
 * ✓ va bene · ⚠️ da verificare · ✗ escluso. Usa solo i dati già calcolati dallo script.
 */
function rigaControlloPiano(a) {
  const piano = a.piano == null ? null : a.piano === 0 ? 'piano terra' : a.piano + '° piano';
  const ultimo = a.ultimoPiano ? (piano ? ' (ultimo)' : 'ultimo piano') : '';
  const asc = a.ascensore === true ? 'con ascensore' : a.ascensore === false ? 'senza ascensore' : 'ascensore non indicato';
  const dove = [piano, ultimo].filter(Boolean).join('') || 'piano non indicato';
  let stato, nota;
  if ((a.motiviScarto || []).includes('ascensore')) {
    stato = 'no'; nota = `${dove}, ${asc}: oltre il 1° piano serve l'ascensore.`;
  } else if ((a.daVerificare || []).some((k) => k === 'piano' || k === 'ascensore')) {
    stato = 'forse'; nota = `${dove}, ${asc}. Da controllare nell'annuncio.`;
  } else {
    stato = 'si'; nota = `${dove}${a.ascensore != null ? ', ' + asc : ''}.`;
  }
  const icona = { si: '✓', forse: '⚠️', no: '✗' }[stato];
  const esito = { si: 'ok', forse: 'da verificare', no: 'escluso' }[stato];
  return `<div class="controllo ${stato}"><span class="em">🛗</span><span>Piano e ascensore</span><strong>${icona} ${esito}</strong><span class="nota">${esc(nota)}</span></div>`;
}

/** Manda la descrizione allo script e riassume cosa è cambiato (punteggio, filtri, avvisi). */
async function analizzaDescrizione(a, testo) {
  const prima = { punteggio: a.punteggio, esito: a.esito, dv: (a.daVerificare || []).slice(), comp: (a.compromessi || []).slice() };
  const nuovo = await salva(a.id, { descrizione: testo }, null, { silenzioso: true });
  if (!nuovo) return;
  const parti = [];
  const dp = nuovo.punteggio - prima.punteggio;
  parti.push(`${nuovo.punteggio} punti${dp ? ` (${dp > 0 ? '+' : ''}${dp})` : ''}`);
  if (nuovo.esito === 'scartato' && prima.esito !== 'scartato') parti.push('❌ scartata: ' + (nuovo.motiviScarto || []).join(', '));
  const risolti = prima.dv.filter((k) => !(nuovo.daVerificare || []).includes(k));
  if (risolti.length) parti.push('✓ ' + risolti.map((k) => (NOMI_CAMPI[k] || k).toLowerCase()).join(', '));
  const nuoviComp = (nuovo.compromessi || []).filter((k) => !prima.comp.includes(k));
  if (nuoviComp.length) parti.push('🔻 ' + nuoviComp.map((k) => NOMI_COMPROMESSI[k] || k).join(', '));
  avviso('✨ ' + parti.join(' · '), nuovo.esito === 'scartato' ? 'errore' : 'ok');
  render();
}

const MESSAGGI_TAPPA = {
  interessante: '❤️ Nelle preferite.', contattato: '📞 Contattata: ottimo, avanti così.',
  visitaFissata: '📅 Visita fissata! Preparate le domande nelle note.', visitato: '🏠 Visitata: com\'era? Scrivilo nelle note.',
  offerta: '🎉 Offerta fatta! In bocca al lupo.', scartato: 'Scartata.', nuovo: 'Riportata tra le nuove.',
};

function legaDettaglio(a) {
  $('#d-salva-note').onclick = () => salva(a.id, { note: $('#d-note').value }, '📝 Note salvate.');
  $('#d-salva-visita').onclick = (e) => {
    const v = $('#d-visita').value;
    if (!v) { avviso('Scegli giorno e ora della visita.', 'errore'); return; }
    const d = new Date(v);
    if (d < new Date()) { avviso('Questa data è già passata.', 'errore'); return; }
    const [x, y] = centro(e.currentTarget);
    festa(x, y);
    vibra(14);
    salva(a.id, { visita: { data: d.toISOString() } }, '📅 Visita fissata per ' + d.toLocaleString('it-IT', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) + '.');
  };
  const togli = $('#d-togli-visita');
  if (togli) togli.onclick = () => salva(a.id, { visita: null }, 'Visita tolta.');
  $('#d-rianalizza').onclick = () => analizzaDescrizione(a, $('#d-descrizione').value);
  $$('[data-incolla]').forEach((b) => {
    b.onclick = async () => {
      let testo = '';
      try { testo = await navigator.clipboard.readText(); } catch (e) { /* permesso negato o non supportato */ }
      if (!testo || testo.trim().length < 40) {
        const blocco = $('#d-blocco-descrizione');
        blocco.open = true;
        $('#d-descrizione').focus();
        avviso(testo ? 'Negli appunti c\'è troppo poco testo: copia tutta la descrizione.' : 'Non riesco a leggere gli appunti: incolla qui a mano (tieni premuto → Incolla).', 'errore');
        return;
      }
      $('#d-descrizione').value = testo;
      analizzaDescrizione(a, testo);
    };
  });
  $('#d-salva-manuali').onclick = () => salva(a.id, { manuali: leggiManuali() }, '✏️ Correzioni salvate, punteggio ricalcolato.');
  const auto = $('#m-esterno-auto');
  $$('input[name="m-esterno"]').forEach((c) => { c.onchange = () => { if (c.checked) auto.checked = false; }; });
  $$('.tappa').forEach((b) => {
    b.onclick = () => {
      const st = b.dataset.stato;
      if (st === a.stato) return;
      vibra(14);
      if (st === 'visitaFissata' || st === 'offerta') { const [x, y] = centro(b); festa(x, y); }
      cambiaStato(a.id, st, MESSAGGI_TAPPA[st] || 'Aggiornato.', { annullabile: st === 'scartato' });
    };
  });
  $('#d-cuore').onclick = (e) => {
    if (mioNome()) {
      if (mioVoto(a) === 'si') return vota(a.id, null, 'Voto tolto.');
      const [x, y] = centro(e.currentTarget);
      festa(x, y, 'cuori');
      vibra(18);
      const altri = siDi(a).filter((k) => k !== mioNome());
      return vota(a.id, 'si', altri.length ? '💞 Piace a entrambi!' : MESSAGGI_TAPPA.interessante);
    }
    if (a.stato === 'nuovo' || a.stato === 'scartato') {
      const [x, y] = centro(e.currentTarget);
      festa(x, y, 'cuori');
      vibra(18);
      cambiaStato(a.id, 'interessante', MESSAGGI_TAPPA.interessante);
    } else if (a.stato === 'interessante') {
      cambiaStato(a.id, 'nuovo', 'Tolta dalle preferite.');
    } else {
      avviso('È già nel tuo percorso: ' + (NOMI_STATI[a.stato] || a.stato) + '.');
    }
  };
}

// ───────────── Percorso (pipeline) ─────────────
/** Le visite in arrivo, dalla più vicina. */
function vistaProssimeVisite() {
  const l = S.annunci.filter((a) => a.visita?.data && new Date(a.visita.data) > Date.now() - 3 * 3600e3)
    .sort((a, b) => new Date(a.visita.data) - new Date(b.visita.data));
  if (!l.length) return '';
  return `<section class="blocco"><h3>📅 Prossime visite</h3>
    ${l.map((a) => `<div class="riga-visita" data-id="${esc(a.id)}" role="button" tabindex="0"><strong>${esc(quandoVisita(a.visita.data))}</strong><span>${esc(a.zona || '?')} · ${euro(a.prezzo)}${a.contratto === 'affitto' ? '/mese' : ''}</span></div>`).join('')}
  </section>`;
}

/** Cosa conta per ciascuno: i motivi dei «no» sommati su tutte le case. */
function vistaCosaConta() {
  const per = {};
  S.annunci.forEach((a) => Object.keys(a.motiviNo || {}).forEach((p) => {
    per[p] = per[p] || {};
    a.motiviNo[p].forEach((m) => { per[p][m] = (per[p][m] || 0) + 1; });
  }));
  const persone = Object.keys(per);
  if (!persone.length) return '';
  return `<section class="blocco"><h3>🧠 Cosa conta per voi</h3>
    <p class="tenue" style="margin-top:0">Dai motivi dei vostri ✕: utile per capirvi e per regolare i filtri.</p>
    ${persone.map((p) => {
    const tot = Object.values(per[p]).reduce((s, n) => s + n, 0);
    return `<div class="conta-persona"><strong>${esc(p)}</strong>
      ${Object.entries(per[p]).sort((x, y) => y[1] - x[1]).map(([m, n]) => `
        <div class="voce-punti"><span class="em">${esc((NOMI_MOTIVI[m] || m).split(' ')[0])}</span><span>${esc((NOMI_MOTIVI[m] || m).split(' ').slice(1).join(' '))}</span><strong>${n}</strong>
        <span class="barretta"><i data-w="${Math.round(100 * n / tot)}"></i></span></div>`).join('')}
    </div>`;
  }).join('')}
  </section>`;
}

function vistaPipeline() {
  const conte = COLONNE_PIPELINE.map((st) => S.annunci.filter((a) => a.stato === st).length);
  const piuAvanti = conte.reduce((m, n, i) => (n ? i : m), -1);
  const tot = conte.reduce((s, n) => s + n, 0);
  const frase = tot === 0 ? 'Metti un ❤️ alle case che ti piacciono: compariranno qui.'
    : piuAvanti >= 4 ? 'C\'è un\'offerta in corso. Ci siete quasi! 🎉'
      : piuAvanti >= 2 ? 'Hai visite in programma: tieni le note a portata di mano.'
        : `${tot} ${tot === 1 ? 'casa' : 'case'} nel percorso. Prossimo passo: contattare.`;
  return `
    <section class="percorso-testa">
      <h2>Il vostro percorso</h2>
      <p class="tenue" style="margin:0">${esc(frase)}</p>
      <div class="binario">
        ${COLONNE_PIPELINE.map((st, i) => `${i ? `<span class="tratto${i <= piuAvanti ? ' on' : ''}"></span>` : ''}<span class="nodo${i <= piuAvanti ? ' on' : ''}">${conte[i] || '·'}</span>`).join('')}
      </div>
      <div class="binario-nomi">${COLONNE_PIPELINE.map((st) => `<span>${esc(NOMI_STATI[st])}</span>`).join('')}</div>
    </section>
    ${vistaProssimeVisite()}
    ${vistaCosaConta()}
    <div class="pipeline">${COLONNE_PIPELINE.map((st, i) => {
    const lista = S.annunci.filter((a) => a.stato === st).sort((x, y) => y.punteggio - x.punteggio);
    return `<section class="colonna"><h3><span>${esc(NOMI_STATI[st])}</span><span class="n">${lista.length}</span></h3>
      ${lista.map((a, j) => `
        <div class="mini" data-id="${esc(a.id)}" style="--i:${j}">
          ${anello(a.punteggio)}
          <div style="min-width:0"><strong>${esc(a.zona || 'Zona ?')}</strong><div class="tenue">${euro(a.prezzo)}${a.contratto === 'affitto' ? '/mese' : ''}${a.mq ? ' · ' + a.mq + ' m²' : ''}</div>${a.visita?.data ? `<div class="chip" style="margin-top:4px">📅 ${esc(quandoVisita(a.visita.data))}</div>` : ''}${a.incaricato ? `<div class="tenue">📞 ${esc(a.incaricato)}</div>` : ''}</div>
          <div class="sposta">
            <button data-sposta="${i - 1}" ${i === 0 ? 'disabled' : ''} aria-label="Tappa precedente">← indietro</button>
            <button data-sposta="${i + 1}" ${i === COLONNE_PIPELINE.length - 1 ? 'disabled' : ''} aria-label="Tappa successiva">avanti →</button>
          </div>
        </div>`).join('') || '<div class="vuota">Niente qui, per ora</div>'}
    </section>`;
  }).join('')}</div>`;
}

function legaPipeline() {
  $$('.riga-visita').forEach((el) => {
    const apri = () => { location.hash = '#/annuncio/' + encodeURIComponent(el.dataset.id); };
    el.onclick = apri;
    el.onkeydown = (e) => { if (e.key === 'Enter') apri(); };
  });
  $$('.mini').forEach((el) => {
    el.onclick = (e) => {
      const b = e.target.closest('button[data-sposta]');
      if (b) {
        e.stopPropagation();
        const st = COLONNE_PIPELINE[Number(b.dataset.sposta)];
        if (!st) return;
        vibra(14);
        if (st === 'visitaFissata' || st === 'offerta') { const [x, y] = centro(b); festa(x, y); }
        cambiaStato(el.dataset.id, st, MESSAGGI_TAPPA[st]);
        return;
      }
      location.hash = '#/annuncio/' + encodeURIComponent(el.dataset.id);
    };
  });
}

// ───────────── Impostazioni ─────────────
function vistaBenvenuto() {
  return `<div class="vuoto"><span class="grande">🏡</span><p><strong>Benvenuto in Cerca Casa.</strong></p><p>Collega il cruscotto al tuo foglio: inserisci l'indirizzo della Web App e il token.</p><a class="bottone" href="#/impostazioni">Collega ora</a></div>`;
}

function vistaImpostazioni() {
  return `
    <section class="blocco">
      <h3>🔌 Collegamento</h3>
      ${DEMO ? '<p class="chip verifica">Modalità dimostrazione: dati finti, nulla viene salvato.</p>' : ''}
      <div class="campo"><label for="i-url">URL della Web App</label><input id="i-url" type="url" inputmode="url" placeholder="https://script.google.com/macros/s/…/exec" value="${esc(Pref.leggi('endpoint', ''))}"></div>
      <div class="campo"><label for="i-token">Token</label><input id="i-token" type="password" autocomplete="off" placeholder="API_TOKEN dalle Script Properties" value="${esc(Pref.leggi('token', ''))}"></div>
      <div class="azioni">
        <button class="bottone" id="i-salva">Salva e prova</button>
        <button class="bottone secondario" id="i-mostra">Mostra token</button>
      </div>
    </section>
    <section class="blocco">
      <h3>🗳️ Chi sei</h3>
      <p class="tenue">Ognuno scrive il suo nome sul proprio telefono: così ❤️ e ✕ diventano voti personali e vedete a chi piace cosa. Su Telegram il nome lo prende dal profilo: usate lo stesso.</p>
      <div class="campo"><label for="i-nome">Il tuo nome</label><input id="i-nome" type="text" maxlength="40" autocomplete="given-name" placeholder="Es. Gianluca" value="${esc(mioNome())}"></div>
      <button class="bottone secondario" id="i-salva-nome">Salva il nome</button>
    </section>
    ${vistaAspetto()}
    <section class="blocco">
      <h3>📲 App</h3>
      ${Installa.installata
    ? '<p class="tenue" style="margin:0">✅ È già installata su questo telefono: la trovi tra le app, con la sua icona.</p>'
    : `<p class="tenue" style="margin-top:0">Mettila sulla schermata Home: si apre come un'app, a tutto schermo, anche senza rete.</p>
      <button class="bottone" data-installa>${IOS ? 'Come installarla su iPhone' : 'Installa l\'app'}</button>`}
    </section>
    <section class="blocco">
      <h3>ℹ️ Informazioni</h3>
      <p class="tenue">I dati restano sul vostro Google Sheet. Qui sono salvati solo indirizzo, token e quali annunci avete già aperto, nel browser di questo telefono.</p>
      ${S.config ? `<p class="tenue">Notifica su Telegram da ${S.config.sogliaNotifica} punti. Budget vendita ${euro(S.config.maxVendita)}, affitto ${euro(S.config.maxAffitto)}.</p>` : ''}
      <button class="bottone secondario" id="i-visti">Segna tutto come già visto</button>
    </section>`;
}

function legaImpostazioni() {
  legaInstalla();
  legaAspetto();
  $('#i-mostra').onclick = () => { const t = $('#i-token'); t.type = t.type === 'password' ? 'text' : 'password'; };
  $('#i-salva-nome').onclick = () => {
    const n = $('#i-nome').value.trim().slice(0, 40);
    Pref.scrivi('nome', n);
    avviso(n ? '👋 Ciao ' + n + ': i tuoi ❤️ ora sono voti personali.' : 'Nome tolto: ❤️ torna a valere per tutti.', 'ok');
  };
  $('#i-visti').onclick = () => { S.annunci.forEach((a) => S.visti.add(a.id)); Pref.scrivi('visti', [...S.visti].slice(-800)); aggiornaBadge(); avviso('Fatto: nessuna casa segnata come nuova.', 'ok'); };
  $('#i-salva').onclick = async () => {
    const url = $('#i-url').value.trim();
    const token = $('#i-token').value.trim();
    try { new URL(url); } catch (e) { avviso('URL non valido.', 'errore'); return; }
    Pref.scrivi('endpoint', url);
    Pref.scrivi('token', token);
    await carica();
    if (S.annunci.length || S.config) {
      avviso('🎉 Collegato: ' + S.annunci.length + ' annunci.', 'ok');
      festa(innerWidth / 2, innerHeight / 3);
      location.hash = '#/lista';
    }
  };
}

// ───────────── Dati dimostrativi (solo con ?demo) ─────────────
function datiDemo() {
  const ora0 = Date.now();
  const iso = (h) => new Date(ora0 - h * 3600e3).toISOString();
  const z = { Romanina: 2777, 'Tor Vergata': 2777, Borghesiana: 2118, 'Torre Angela': 2257 };
  const det = (o) => ({
    prezzoMq: { punti: o[0], max: 20, nota: o[0] > 10 ? '−9% sulla zona' : 'media non disponibile (neutro)' },
    budget: { punti: o[1], max: 10, nota: '' }, bagni: { punti: o[2], max: 10, nota: o[2] === 10 ? '2 bagni' : '1 bagno' },
    parcheggio: { punti: o[3], max: 15, nota: o[3] ? 'box' : 'non citato' }, esterno: { punti: o[4], max: 10, nota: o[4] ? 'terrazzo' : 'non citato' },
    verde: { punti: o[5], max: 5, nota: o[5] ? 'verde, tranquillo' : 'nessuna parola chiave' }, eur: { punti: o[6], max: 15, nota: '' },
    condizioni: { punti: o[7], max: 5, nota: o[7] ? 'ristrutturato' : 'non citato' }, energetica: { punti: o[8], max: 10, nota: o[8] === 5 ? 'non indicata (neutro)' : 'classe B' },
  });
  const somma = (o) => o.reduce((s, n) => s + n, 0);
  const crea = (id, portale, zona, contratto, prezzo, mq, locali, h, stato, p, extra = {}) => Object.assign({
    id: portale + ':' + id, portali: [{ portale, id, url: 'https://example.com/' }], zona, contratto, prezzo, mq, locali,
    titolo: 'ANNUNCIO DI PROVA · ' + (locali === 3 ? 'Trilocale' : 'Quadrilocale') + ' a ' + zona, esito: 'accettato', stato,
    punteggio: Math.round(somma(p)), dettaglioPunteggio: det(p), primaVista: iso(h), euroMq: contratto === 'vendita' ? Math.round(prezzo / mq) : null,
    scostamentoZona: contratto === 'vendita' && z[zona] ? prezzo / mq / z[zona] - 1 : null, bagni: p[2] === 10 ? 2 : 1,
    rate: contratto === 'vendita' ? [{ percentuale: 0.8, rata: Math.round(prezzo * 0.8 * 0.00455) }, { percentuale: 1, rata: Math.round(prezzo * 0.00455) }] : [],
    storicoPrezzi: [{ data: iso(h), prezzo }], daVerificare: ['piano'], compromessi: [], esterno: p[4] ? ['terrazzo'] : [],
    parcheggio: p[3] ? 'box' : null, classeEnergetica: p[8] === 8 ? 'B' : null, note: '',
  }, extra);
  return {
    aggiornato: new Date().toISOString(),
    config: { sogliaNotifica: 55, sogliaCruscotto: 0, maxVendita: 230000, maxAffitto: 1000, mutuo: { tasso: 0.0362, anni: 30, predefinita: 0.8 }, zone: { Romanina: { mediaMq: 2777 } } },
    annunci: [
      crea('d1', 'idealista', 'Romanina', 'vendita', 198000, 85, 3, 3, 'nuovo', [18, 7.5, 10, 15, 10, 4, 15, 5, 8]),
      crea('d2', 'immobiliare', 'Tor Vergata', 'vendita', 169000, 78, 3, 20, 'nuovo', [14, 10, 2, 0, 6, 0, 12, 0, 5]),
      crea('d3', 'casa', 'Marino', 'affitto', 700, 98, 3, 30, 'interessante', [10, 10, 10, 15, 0, 0, 12, 0, 5], { voti: { Tu: 'si', Partner: 'si' }, compromessi: ['nonArredato'], dotazioni: { arredo: 'no', cucina: null, climatizzato: true, speseCondominio: { euro: 90, incluse: false }, condizioni: ['due redditi', 'referenze'] } }),
      crea('d4', 'subito', 'Borghesiana', 'vendita', 152000, 90, 4, 50, 'visitaFissata', [16, 10, 10, 0, 6, 4, 6, 5, 5], { compromessi: ['pianoTerra'], visita: { data: new Date(ora0 + 30 * 3600e3).toISOString() }, incaricato: 'Tu' }),
      crea('d7', 'casa', 'Giardinetti', 'affitto', 950, 70, 3, 40, 'scartato', [10, 3, 2, 0, 0, 0, 0, 0, 5], { voti: { Tu: 'no', Partner: 'no' }, motiviNo: { Tu: ['prezzo', 'zona'], Partner: ['luce'] } }),
      crea('d5', 'idealista', 'Ciampino', 'affitto', 900, 80, 3, 70, 'nuovo', [10, 2.5, 2, 0, 0, 0, 15, 0, 5]),
      crea('d6', 'immobiliare', 'Torre Angela', 'vendita', 210000, 95, 4, 100, 'contattato', [8, 5, 10, 0, 0, 0, 6, 0, 5], { compromessi: ['mansardato'] }),
    ],
  };
}

// ───────────── Aspetto: tema e palette ─────────────
const PALETTE = [
  ['castelli', 'Castelli', '#1d6a5f', '#d4623a'], ['terracotta', 'Terracotta', '#b4532f', '#2f7f9e'],
  ['mare', 'Mare', '#1f6fa8', '#f08a24'], ['lavanda', 'Lavanda', '#6a55a8', '#e05c8a'],
  ['tramonto', 'Tramonto', '#c2473b', '#e7a614'], ['grafite', 'Grafite', '#3d4652', '#e7a614'],
];
const TEMI = [['auto', '🌗 Auto'], ['chiaro', '☀️ Chiaro'], ['scuro', '🌙 Scuro']];
const mediaScuro = window.matchMedia ? matchMedia('(prefers-color-scheme: dark)') : null;

function applicaAspetto() {
  const tema = Pref.leggi('tema', 'auto');
  const palette = Pref.leggi('palette', 'castelli');
  const h = document.documentElement;
  h.classList.toggle('scuro', tema === 'scuro' || (tema === 'auto' && !!mediaScuro?.matches));
  if (palette && palette !== 'castelli') h.setAttribute('data-palette', palette); else h.removeAttribute('data-palette');
  // Colore della barra del telefono = inizio della sfumatura della testata.
  const g1 = getComputedStyle(h).getPropertyValue('--g1').trim();
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta && g1) meta.setAttribute('content', g1);
}
mediaScuro?.addEventListener?.('change', () => { if (Pref.leggi('tema', 'auto') === 'auto') applicaAspetto(); });

function vistaAspetto() {
  const tema = Pref.leggi('tema', 'auto');
  const palette = Pref.leggi('palette', 'castelli');
  return `
    <section class="blocco">
      <h3>🎨 Aspetto</h3>
      <div class="segmenti" role="radiogroup" aria-label="Tema">
        ${TEMI.map(([k, n]) => `<button type="button" role="radio" aria-checked="${tema === k}" class="${tema === k ? 'attivo' : ''}" data-tema="${k}">${n}</button>`).join('')}
      </div>
      <div class="tavolozza" role="radiogroup" aria-label="Colori">
        ${PALETTE.map(([k, n, c1, c2]) => `<button type="button" role="radio" aria-checked="${palette === k}" class="campione${palette === k ? ' scelto' : ''}" data-palette="${k}" style="--c1:${c1};--c2:${c2}"><i></i><span>${n}</span></button>`).join('')}
      </div>
      <p class="tenue" style="margin-bottom:0">«Auto» segue il tema del telefono. La scelta vale solo su questo dispositivo.</p>
    </section>`;
}

function legaAspetto() {
  $$('[data-tema]').forEach((b) => { b.onclick = () => { Pref.scrivi('tema', b.dataset.tema); vibra(8); applicaAspetto(); render(); }; });
  $$('button[data-palette]').forEach((b) => {
    b.onclick = () => {
      Pref.scrivi('palette', b.dataset.palette);
      vibra(12);
      applicaAspetto();
      render();
      const nuovo = $('button[data-palette="' + b.dataset.palette + '"]');
      if (nuovo) { const [x, y] = centro(nuovo); festa(x, y, 'cuori'); }
    };
  });
}

// ───────────── Installazione sulla schermata Home ─────────────
// Android e PC (Chrome, Edge): l'evento beforeinstallprompt si tiene da parte e si usa al tocco
// su «Installa». iPhone (Safari) non lo offre: lì si mostrano le istruzioni passo passo.
const IOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const Installa = {
  evento: null,
  installata: (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true,
};
const GIORNI_PAUSA_BANNER = 14;

function puoInstallare() { return !DEMO && !Installa.installata && (!!Installa.evento || IOS); }
function bannerInPausa() { return Date.now() - Pref.leggi('installaPiuTardi', 0) < GIORNI_PAUSA_BANNER * 864e5; }

function vistaBannerInstalla() {
  if (!puoInstallare() || bannerInPausa()) return '';
  return `
    <section class="banner-installa" role="region" aria-label="Installa l'app">
      <span class="logo grande" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M3 11.5 12 4l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" /></svg></span>
      <div class="testo-banner">
        <strong>📲 Mettila sulla schermata Home</strong>
        <span>Si apre come un'app, a tutto schermo, e la ritrovi con un tocco.</span>
        <div class="azioni">
          <button type="button" class="bottone" data-installa>${IOS ? 'Come si fa' : 'Installa'}</button>
          <button type="button" class="bottone secondario" data-piu-tardi>Più tardi</button>
        </div>
      </div>
    </section>`;
}

async function installa() {
  vibra(10);
  if (Installa.evento) {
    const ev = Installa.evento;
    Installa.evento = null;
    ev.prompt();
    try {
      const scelta = await ev.userChoice;
      if (scelta.outcome !== 'accepted') { Installa.evento = ev; avviso('Va bene: la trovi sempre in Impostazioni → App.'); }
    } catch (e) { /* il browser ha chiuso la richiesta */ }
    render();
  } else if (IOS) {
    istruzioniIOS();
  } else {
    avviso('Apri il menu ⋮ del browser e scegli «Installa app» o «Aggiungi a schermata Home».');
  }
}

function istruzioniIOS() {
  $('#foglio-installa')?.remove();
  const el = document.createElement('div');
  el.id = 'foglio-installa';
  el.className = 'foglio-basso';
  el.innerHTML = `<div class="foglio-dentro" role="dialog" aria-label="Installare su iPhone">
    <strong>📲 Installare su iPhone</strong>
    <ol class="passi">
      <li>Apri questa pagina con <b>Safari</b> (non funziona dalle altre app).</li>
      <li>Tocca il pulsante <b>Condividi</b> <span class="ico-ios" aria-hidden="true">⬆︎</span> in basso.</li>
      <li>Scorri e scegli <b>«Aggiungi alla schermata Home»</b>.</li>
      <li>Tocca <b>Aggiungi</b> in alto a destra.</li>
    </ol>
    <button type="button" class="bottone" data-chiudi>Ho capito</button>
  </div>`;
  document.body.appendChild(el);
  el.onclick = (e) => { if (e.target === el || e.target.closest('[data-chiudi]')) el.remove(); };
}

function legaInstalla() {
  $$('[data-installa]').forEach((b) => { b.onclick = installa; });
  $$('[data-piu-tardi]').forEach((b) => {
    b.onclick = () => {
      Pref.scrivi('installaPiuTardi', Date.now());
      avviso('Ok, te lo ricordo tra ' + GIORNI_PAUSA_BANNER + ' giorni. Intanto è in Impostazioni → App.');
      render();
    };
  });
}

window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); Installa.evento = e; render(); });
window.addEventListener('appinstalled', () => {
  Installa.installata = true;
  Installa.evento = null;
  avviso('🎉 Installata! La trovi tra le app del telefono.', 'ok');
  festa(innerWidth / 2, innerHeight / 3);
  render();
});

// ───────────── Avvio ─────────────
window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); });
$('#aggiorna').onclick = () => { vibra(8); carica(); };
$('#indietro').onclick = () => { if (history.length > 1) history.back(); else location.hash = '#/lista'; };
window.addEventListener('online', () => { $('#stato-rete').hidden = true; carica(); });
window.addEventListener('offline', () => { $('#stato-rete').hidden = false; });
document.addEventListener('visibilitychange', () => { if (!document.hidden && Api.configurata() && !S.caricamento) carica(); });

if ('serviceWorker' in navigator && !DEMO) {
  navigator.serviceWorker.register('sw.js').catch(() => { /* senza service worker funziona lo stesso, solo non offline */ });
}

applicaAspetto();
render();
carica();
