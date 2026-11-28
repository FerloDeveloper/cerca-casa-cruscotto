/* Cerca Casa: cruscotto (JavaScript vanilla, nessun framework). */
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

// ───────────── Stato ─────────────
const S = {
  annunci: [],
  config: null,
  aggiornato: null,
  daCache: false,
  caricamento: false,
  filtri: Pref.leggi('filtri', { contratto: '', zona: '', stato: '', soloVerifica: false, tutti: false }),
};

const NOMI_STATI = {
  nuovo: 'Nuovo', interessante: 'Interessante', contattato: 'Contattato', visitaFissata: 'Visita fissata',
  visitato: 'Visitato', scartato: 'Scartato', offerta: 'Offerta',
};
const COLONNE_PIPELINE = ['interessante', 'contattato', 'visitaFissata', 'visitato', 'offerta'];
const NOMI_COMPROMESSI = { mansardato: 'mansardato (soffitti inclinati)' };
const NOMI_CAMPI = {
  zona: 'Zona', contratto: 'Contratto', prezzo: 'Prezzo', mq: 'm²', locali: 'Locali', bagni: 'Bagni',
  bagnoFinestrato: 'Bagno finestrato', piano: 'Piano', ascensore: 'Ascensore', esterno: 'Spazio esterno',
  parcheggio: 'Parcheggio', condizioni: 'Stato dell\'immobile',
};
const NOMI_CRITERI = {
  prezzoMq: 'Prezzo al m² sulla zona', budget: 'Margine sul budget', bagni: 'Bagni', parcheggio: 'Parcheggio',
  esterno: 'Spazio esterno', verde: 'Verde e tranquillità', eur: 'Collegamento con l\'EUR', condizioni: 'Stato dell\'immobile',
};
const NOMI_PARCHEGGIO = { box: 'Box', postoAuto: 'Posto auto', condominiale: 'Condominiale' };
const NOMI_CONDIZIONI = { ristrutturato: 'Ristrutturato', nuovo: 'Nuovo', daRistrutturare: 'Da ristrutturare' };
const ESTERNI = ['balcone', 'terrazzo', 'giardino', 'cortile'];

// ───────────── Utilità ─────────────
const $ = (sel, el = document) => el.querySelector(sel);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const euro = (n) => (n == null ? '—' : Math.round(n).toLocaleString('it-IT') + ' €');
const perc = (x) => { const p = Math.round(x * 100); return (p > 0 ? '+' : p < 0 ? '−' : '±') + Math.abs(p) + '%'; };
const data = (iso) => { try { return new Date(iso).toLocaleDateString('it-IT', { day: 'numeric', month: 'short', year: 'numeric' }); } catch (e) { return iso; } };
const ora = (iso) => { try { return new Date(iso).toLocaleString('it-IT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); } catch (e) { return iso; } };
const classePunti = (p) => (p >= (S.config?.sogliaNotifica ?? 70) ? 'alto' : p >= (S.config?.sogliaCruscotto ?? 50) ? 'medio' : '');
const siNo = (v) => (v === true ? 'Sì' : v === false ? 'No' : '—');

let timerAvviso;
function avviso(testo, errore) {
  const el = $('#avviso');
  el.textContent = testo;
  el.className = 'avviso' + (errore ? ' errore' : '');
  el.hidden = false;
  clearTimeout(timerAvviso);
  timerAvviso = setTimeout(() => { el.hidden = true; }, errore ? 6000 : 3000);
}

// ───────────── API ─────────────
const Api = {
  get url() { return Pref.leggi('endpoint', ''); },
  get token() { return Pref.leggi('token', ''); },
  configurata() { return !!(this.url && this.token); },

  async lista() {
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
  try {
    const d = await Api.lista();
    S.annunci = d.annunci || [];
    S.config = d.config || null;
    S.aggiornato = d.aggiornato;
    S.daCache = d.daCache;
    $('#stato-rete').hidden = !d.daCache;
    if (d.daCache) avviso('Sei offline: dati dell\'ultimo aggiornamento (' + ora(d.aggiornato) + ').');
  } catch (e) {
    avviso('Impossibile caricare gli annunci. ' + e.message, true);
  } finally {
    S.caricamento = false;
    $('#aggiorna').disabled = false;
    render();
  }
}

function sostituisci(annuncio) {
  const i = S.annunci.findIndex((a) => a.id === annuncio.id);
  if (i >= 0) S.annunci[i] = annuncio; else S.annunci.push(annuncio);
}

async function salva(id, campi, messaggio) {
  try {
    const a = await Api.aggiorna(id, campi);
    sostituisci(a);
    avviso(messaggio || 'Salvato.');
    render();
  } catch (e) {
    avviso('Non salvato: ' + e.message, true);
  }
}

// ───────────── Navigazione ─────────────
function rotta() {
  const h = location.hash.replace(/^#\/?/, '');
  const [vista, ...resto] = h.split('/');
  return { vista: vista || 'lista', id: resto.length ? decodeURIComponent(resto.join('/')) : null };
}

function render() {
  const r = rotta();
  document.querySelectorAll('.schede a').forEach((a) => a.classList.toggle('attiva', a.dataset.vista === (r.vista === 'annuncio' ? 'lista' : r.vista)));
  $('#indietro').hidden = r.vista !== 'annuncio';
  const v = $('#vista');
  if (r.vista === 'impostazioni') { $('#titolo').textContent = 'Impostazioni'; v.innerHTML = vistaImpostazioni(); return legaImpostazioni(); }
  if (!Api.configurata()) { $('#titolo').textContent = 'Cerca Casa'; v.innerHTML = vistaBenvenuto(); return; }
  if (r.vista === 'annuncio') return renderDettaglio(r.id);
  if (r.vista === 'pipeline') { $('#titolo').textContent = 'Pipeline'; v.innerHTML = vistaPipeline(); return legaPipeline(); }
  $('#titolo').textContent = 'Cerca Casa';
  v.innerHTML = vistaLista();
  legaLista();
}

// ───────────── Lista ─────────────
function filtrati() {
  const f = S.filtri;
  return S.annunci
    .filter((a) => !f.contratto || a.contratto === f.contratto)
    .filter((a) => !f.zona || a.zona === f.zona)
    .filter((a) => !f.stato || a.stato === f.stato)
    .filter((a) => !f.soloVerifica || (a.daVerificare && a.daVerificare.length))
    .sort((a, b) => (b.punteggio - a.punteggio) || String(b.primaVista).localeCompare(String(a.primaVista)));
}

function opzioni(valori, scelto, vuota) {
  return `<option value="">${esc(vuota)}</option>` + valori.map((v) => {
    const [val, nome] = Array.isArray(v) ? v : [v, v];
    return `<option value="${esc(val)}"${val === scelto ? ' selected' : ''}>${esc(nome)}</option>`;
  }).join('');
}

function vistaLista() {
  const f = S.filtri;
  const zone = [...new Set(S.annunci.map((a) => a.zona).filter(Boolean))].sort();
  const lista = filtrati();
  const corpo = lista.length ? lista.map(schedaAnnuncio).join('')
    : `<div class="vuoto"><p>${S.caricamento ? 'Caricamento…' : 'Nessun annuncio con questi filtri.'}</p></div>`;
  return `
    <div class="filtri">
      <select id="f-contratto" aria-label="Contratto">${opzioni([['vendita', 'Vendita'], ['affitto', 'Affitto']], f.contratto, 'Vendita e affitto')}</select>
      <select id="f-zona" aria-label="Zona">${opzioni(zone, f.zona, 'Tutte le zone')}</select>
      <select id="f-stato" aria-label="Stato">${opzioni(Object.entries(NOMI_STATI), f.stato, 'Tutti gli stati')}</select>
      <div class="spunte">
        <label><input type="checkbox" id="f-verifica"${f.soloVerifica ? ' checked' : ''}> Solo da verificare</label>
        <label><input type="checkbox" id="f-tutti"${f.tutti ? ' checked' : ''}> Anche scartati e archiviati</label>
      </div>
    </div>
    <p class="conteggio">${lista.length} annunci${S.aggiornato ? ' · aggiornato ' + esc(ora(S.aggiornato)) : ''}</p>
    ${corpo}`;
}

function scostamento(a) {
  if (a.scostamentoZona == null) return '';
  return ` <span class="${a.scostamentoZona < 0 ? 'giu' : 'su'}">${perc(a.scostamentoZona)}</span>`;
}

function classeRata(s) { return s && s.allerta ? 'rata-' + s.allerta : ''; }

function iconeCriteri(a) {
  const c = [];
  if (a.esterno?.length) c.push(`<span class="chip">🌿 ${esc(a.esterno.join(', '))}</span>`);
  if (a.parcheggio) c.push(`<span class="chip">🚗 ${esc(NOMI_PARCHEGGIO[a.parcheggio] || a.parcheggio)}</span>`);
  if (a.bagni != null) c.push(`<span class="chip">🛁 ${a.bagni}</span>`);
  if (a.piano != null) c.push(`<span class="chip">🏢 ${a.piano === 0 ? 'terra' : a.piano + '°'}</span>`);
  if (a.ascensore != null) c.push(`<span class="chip${a.ascensore ? '' : ' no'}">🛗 ascensore</span>`);
  if (a.compromessi?.length) c.push(`<span class="chip compromesso">🔻 ${esc(a.compromessi.map((k) => NOMI_COMPROMESSI[k] || k).join(', '))}</span>`);
  if (a.daVerificare?.length) c.push(`<span class="chip verifica">⚠️ ${esc(a.daVerificare.map((k) => (NOMI_CAMPI[k] || k).toLowerCase()).join(', '))}</span>`);
  if (a.esito === 'scartato') c.push(`<span class="chip no">scartato: ${esc((a.motiviScarto || []).join(', '))}</span>`);
  c.push(`<span class="chip stato">${esc(NOMI_STATI[a.stato] || a.stato)}</span>`);
  return c.join('');
}

function schedaAnnuncio(a) {
  const rata = (a.rate || [])[0];
  return `
    <article class="scheda" data-id="${esc(a.id)}" tabindex="0">
      <div class="punti ${classePunti(a.punteggio)}">${a.punteggio}</div>
      <div>
        <h2>${esc(a.zona || a.zonaTesto || 'Zona da verificare')} · ${a.locali ? a.locali + ' locali' : 'locali ?'}${a.mq ? ' · ' + a.mq + ' m²' : ''}</h2>
        <div class="riga">
          <span class="prezzo">${euro(a.prezzo)}${a.contratto === 'affitto' ? '/mese' : ''}</span>
          ${a.prezzoPrecedente ? `<span class="tenue"><s>${euro(a.prezzoPrecedente)}</s></span>` : ''}
          ${a.euroMq ? `<span class="tenue">${euro(a.euroMq)}/m²${scostamento(a)}</span>` : ''}
        </div>
        ${rata ? `<div class="tenue">Rata ${Math.round(rata.percentuale * 100)}%: <span class="${classeRata(rata)}">${euro(rata.rata)}</span>${a.rate[1] ? ` · ${Math.round(a.rate[1].percentuale * 100)}%: <span class="${classeRata(a.rate[1])}">${euro(a.rate[1].rata)}</span>` : ''}</div>` : ''}
        <div class="icone">${iconeCriteri(a)}</div>
      </div>
    </article>`;
}

function legaLista() {
  const salvaFiltri = () => { Pref.scrivi('filtri', S.filtri); render(); };
  $('#f-contratto').onchange = (e) => { S.filtri.contratto = e.target.value; salvaFiltri(); };
  $('#f-zona').onchange = (e) => { S.filtri.zona = e.target.value; salvaFiltri(); };
  $('#f-stato').onchange = (e) => { S.filtri.stato = e.target.value; salvaFiltri(); };
  $('#f-verifica').onchange = (e) => { S.filtri.soloVerifica = e.target.checked; salvaFiltri(); };
  $('#f-tutti').onchange = (e) => { S.filtri.tutti = e.target.checked; Pref.scrivi('filtri', S.filtri); carica(); };
  document.querySelectorAll('.scheda').forEach((el) => {
    const apri = () => { location.hash = '#/annuncio/' + encodeURIComponent(el.dataset.id); };
    el.onclick = apri;
    el.onkeydown = (e) => { if (e.key === 'Enter') apri(); };
  });
}

// ───────────── Dettaglio ─────────────
function renderDettaglio(id) {
  const a = S.annunci.find((x) => x.id === id);
  const v = $('#vista');
  if (!a) {
    $('#titolo').textContent = 'Annuncio';
    v.innerHTML = `<div class="vuoto"><p>${S.caricamento ? 'Caricamento…' : 'Annuncio non trovato.'}</p><a class="bottone" href="#/lista">Torna alla lista</a></div>`;
    return;
  }
  $('#titolo').textContent = a.zona || 'Annuncio';
  v.innerHTML = vistaDettaglio(a);
  legaDettaglio(a);
}

function voce(nome, valore) { return `<div><dt>${esc(nome)}</dt><dd>${valore}</dd></div>`; }

function vistaDettaglio(a) {
  const d = a.dettaglioPunteggio || {};
  const media = a.zona && S.config?.zone?.[a.zona]?.mediaMq;
  return `
    <section class="blocco">
      <div class="intestazione">
        <div class="punti ${classePunti(a.punteggio)}">${a.punteggio}</div>
        <div>
          <h2>${esc(a.titolo || 'Annuncio')}</h2>
          <div class="tenue">${esc((a.contratto || '').toUpperCase())} · ${esc(a.zona || 'zona da verificare')}${a.zonaTesto && a.zonaTesto !== a.zona ? ' · ' + esc(a.zonaTesto) : ''}</div>
        </div>
      </div>
      <div class="link">
        ${(a.portali || []).filter((p) => p.url).map((p) => `<a class="bottone" href="${esc(p.url)}" target="_blank" rel="noopener">Apri su ${esc(p.portale)}</a>`).join('')}
      </div>
    </section>

    <section class="blocco">
      <h3>Dati</h3>
      <dl class="griglia">
        ${voce('Prezzo', euro(a.prezzo) + (a.contratto === 'affitto' ? '/mese' : ''))}
        ${voce('€/m²', a.euroMq ? euro(a.euroMq) + scostamento(a) : '—')}
        ${voce('Media di zona', media ? euro(media) + '/m²' : 'non disponibile')}
        ${voce('Superficie', a.mq ? a.mq + ' m²' : '—')}
        ${voce('Locali', a.locali ?? '—')}
        ${voce('Bagni', a.bagni ?? '—')}
        ${voce('Bagno finestrato', siNo(a.bagnoFinestrato))}
        ${voce('Piano', a.piano == null ? (a.ultimoPiano ? 'ultimo' : '—') : a.piano === 0 ? 'terra' : a.piano + '°')}
        ${voce('Ascensore', siNo(a.ascensore))}
        ${voce('Esterno', a.esterno?.length ? esc(a.esterno.join(', ')) : '—')}
        ${voce('Parcheggio', esc(NOMI_PARCHEGGIO[a.parcheggio] || '—'))}
        ${voce('Stato immobile', esc(NOMI_CONDIZIONI[a.condizioni] || '—'))}
        ${voce('Indirizzo', esc(a.indirizzo || '—'))}
        ${voce('Visto il', esc(data(a.primaVista)))}
      </dl>
      ${a.esito === 'scartato' ? `<p class="su">Scartato dai filtri: ${esc((a.motiviScarto || []).join(', '))}</p>` : ''}
      ${a.compromessi?.length ? `<p><span class="chip compromesso">🔻 Compromesso: ${esc(a.compromessi.map((k) => NOMI_COMPROMESSI[k] || k).join(', '))}</span></p>` : ''}
      ${a.daVerificare?.length ? `<p><span class="chip verifica">⚠️ Da verificare: ${esc(a.daVerificare.map((k) => NOMI_CAMPI[k] || k).join(', '))}</span></p>` : ''}
    </section>

    ${a.rate?.length ? `
    <section class="blocco">
      <h3>Rata stimata</h3>
      <div class="rate">
        ${a.rate.map((s) => `<div class="rata"><span class="tenue">Mutuo ${Math.round(s.percentuale * 100)}%</span><strong class="${classeRata(s)}">${euro(s.rata)}</strong><span class="tenue">al mese</span></div>`).join('')}
      </div>
      <p class="tenue">${S.config ? `Tasso ${(S.config.mutuo.tasso * 100).toFixed(2).replace('.', ',')}%, ${S.config.mutuo.anni} anni.` : ''}</p>
    </section>` : ''}

    <section class="blocco">
      <h3>Perché ${a.punteggio} punti</h3>
      ${Object.keys(NOMI_CRITERI).filter((k) => d[k]).map((k) => `
        <div class="voce-punti">
          <span>${esc(NOMI_CRITERI[k])}</span><strong>${d[k].punti}/${d[k].max}</strong>
          <span class="barretta"><i style="width:${Math.round(100 * d[k].punti / d[k].max)}%"></i></span>
          ${d[k].nota ? `<span class="nota">${esc(d[k].nota)}</span>` : ''}
        </div>`).join('')}
    </section>

    ${a.storicoPrezzi?.length ? `
    <section class="blocco">
      <h3>Storico del prezzo</h3>
      <ul class="storico">${a.storicoPrezzi.map((s) => `<li><span>${esc(data(s.data))}${s.manuale ? ' (a mano)' : ''}</span><strong>${euro(s.prezzo)}</strong></li>`).join('')}</ul>
    </section>` : ''}

    <section class="blocco">
      <h3>Stato e note</h3>
      <div class="campo"><label for="d-stato">Stato</label>
        <select id="d-stato">${Object.entries(NOMI_STATI).map(([k, n]) => `<option value="${k}"${k === a.stato ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select>
      </div>
      <div class="campo"><label for="d-note">Note</label><textarea id="d-note" placeholder="Telefonate, impressioni, domande per la visita…">${esc(a.note || '')}</textarea></div>
      <button class="bottone" id="d-salva-note">Salva stato e note</button>
    </section>

    <section class="blocco">
      <h3>Incolla descrizione</h3>
      <p class="tenue">Copia il testo completo dall'annuncio sul portale: il sistema rilegge le parole chiave e ricalcola il punteggio.</p>
      <div class="campo"><textarea id="d-descrizione" placeholder="Incolla qui la descrizione…">${esc(a.descrizione || '')}</textarea></div>
      <button class="bottone" id="d-rianalizza">Rianalizza</button>
    </section>

    <section class="blocco">
      <h3>Correzioni manuali</h3>
      <p class="tenue">Valgono più dei dati dell'email. «Automatico» toglie la correzione.</p>
      ${formManuali(a)}
      <button class="bottone" id="d-salva-manuali">Salva correzioni</button>
    </section>`;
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

function legaDettaglio(a) {
  $('#d-salva-note').onclick = () => salva(a.id, { stato: $('#d-stato').value, note: $('#d-note').value }, 'Stato e note salvati.');
  $('#d-rianalizza').onclick = () => salva(a.id, { descrizione: $('#d-descrizione').value }, 'Descrizione analizzata, punteggio ricalcolato.');
  $('#d-salva-manuali').onclick = () => salva(a.id, { manuali: leggiManuali() }, 'Correzioni salvate, punteggio ricalcolato.');
  const auto = $('#m-esterno-auto');
  document.querySelectorAll('input[name="m-esterno"]').forEach((c) => { c.onchange = () => { if (c.checked) auto.checked = false; }; });
}

// ───────────── Pipeline ─────────────
function vistaPipeline() {
  return `<div class="pipeline">${COLONNE_PIPELINE.map((st, i) => {
    const lista = S.annunci.filter((a) => a.stato === st).sort((x, y) => y.punteggio - x.punteggio);
    return `<section class="colonna"><h3><span>${esc(NOMI_STATI[st])}</span><span class="tenue">${lista.length}</span></h3>
      ${lista.map((a) => `
        <div class="mini" data-id="${esc(a.id)}">
          <div class="punti piccolo ${classePunti(a.punteggio)}">${a.punteggio}</div>
          <div><strong>${esc(a.zona || 'Zona ?')}</strong><div class="tenue">${euro(a.prezzo)}${a.mq ? ' · ' + a.mq + ' m²' : ''}</div></div>
          <div class="sposta">
            <button data-sposta="${i - 1}" ${i === 0 ? 'disabled' : ''} aria-label="Stato precedente">←</button>
            <button data-sposta="${i + 1}" ${i === COLONNE_PIPELINE.length - 1 ? 'disabled' : ''} aria-label="Stato successivo">→</button>
          </div>
        </div>`).join('') || '<p class="tenue" style="margin:4px">Vuota</p>'}
    </section>`;
  }).join('')}</div>
  <p class="tenue">Segna un annuncio come «Interessante» dal dettaglio per vederlo qui.</p>`;
}

function legaPipeline() {
  document.querySelectorAll('.mini').forEach((el) => {
    el.onclick = (e) => {
      const b = e.target.closest('button[data-sposta]');
      if (b) {
        e.stopPropagation();
        const st = COLONNE_PIPELINE[Number(b.dataset.sposta)];
        if (st) salva(el.dataset.id, { stato: st }, 'Spostato in «' + NOMI_STATI[st] + '».');
        return;
      }
      location.hash = '#/annuncio/' + encodeURIComponent(el.dataset.id);
    };
  });
}

// ───────────── Impostazioni ─────────────
function vistaBenvenuto() {
  return `<div class="vuoto"><p><strong>Benvenuto.</strong></p><p>Per vedere gli annunci inserisci l'indirizzo della Web App di Apps Script e il token.</p><a class="bottone" href="#/impostazioni">Vai alle impostazioni</a></div>`;
}

function vistaImpostazioni() {
  return `
    <section class="blocco">
      <h3>Collegamento</h3>
      <div class="campo"><label for="i-url">URL della Web App</label><input id="i-url" type="url" inputmode="url" placeholder="https://script.google.com/macros/s/…/exec" value="${esc(Api.url)}"></div>
      <div class="campo"><label for="i-token">Token</label><input id="i-token" type="password" autocomplete="off" placeholder="API_TOKEN dalle Script Properties" value="${esc(Api.token)}"></div>
      <div class="azioni">
        <button class="bottone" id="i-salva">Salva e prova</button>
        <button class="bottone secondario" id="i-mostra">Mostra token</button>
      </div>
    </section>
    <section class="blocco">
      <h3>Informazioni</h3>
      <p class="tenue">I dati restano sul tuo Google Sheet. Qui sono salvati solo indirizzo e token, nel browser di questo telefono.</p>
      ${S.config ? `<p class="tenue">Soglie: notifica da ${S.config.sogliaNotifica}, cruscotto da ${S.config.sogliaCruscotto}. Budget vendita ${euro(S.config.maxVendita)}, affitto ${euro(S.config.maxAffitto)}.</p>` : ''}
    </section>`;
}

function legaImpostazioni() {
  $('#i-mostra').onclick = () => { const t = $('#i-token'); t.type = t.type === 'password' ? 'text' : 'password'; };
  $('#i-salva').onclick = async () => {
    const url = $('#i-url').value.trim();
    const token = $('#i-token').value.trim();
    try { new URL(url); } catch (e) { avviso('URL non valido.', true); return; }
    Pref.scrivi('endpoint', url);
    Pref.scrivi('token', token);
    await carica();
    if (S.annunci.length || S.config) { avviso('Collegato: ' + S.annunci.length + ' annunci.'); location.hash = '#/lista'; }
  };
}

// ───────────── Avvio ─────────────
window.addEventListener('hashchange', render);
$('#aggiorna').onclick = carica;
$('#indietro').onclick = () => { if (history.length > 1) history.back(); else location.hash = '#/lista'; };
window.addEventListener('online', () => { $('#stato-rete').hidden = true; carica(); });
window.addEventListener('offline', () => { $('#stato-rete').hidden = false; });

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => { /* senza service worker funziona lo stesso, solo non offline */ });
}

render();
carica();
