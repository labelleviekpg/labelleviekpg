/* La porte de la page evenements. Elle etait un decor : le bouton Google
   n'ecrivait qu'une ligne dans le navigateur, et personne ne laissait
   d'adresse. C'est maintenant une vraie inscription, gardee dans la base.

   Deux chemins. Google, qui nous donne une adresse deja verifiee et un nom
   sans que personne tape quoi que ce soit. Ou l'adresse a la main, que nous
   ne verifions pas : nous ne pouvons pas encore envoyer de code, et faire
   patienter un prospect devant une boite vide serait pire que de le laisser
   entrer. Les deux se distinguent dans la base, colonne `verifie`.

   La session est un jeton tire au sort, garde ici et pose en cookie. Rien
   de signe a la main : la base dit qui est derriere le jeton, et une
   deconnexion efface la ligne pour de bon. */

import { json, tirage, barre } from "./garde.js";

/* `json` de garde.js ne prend qu'un cache en troisieme argument. Ici il
   faut poser un cookie, donc une reponse avec ses propres en-tetes. */
function repond(corps, statut, entetes){
  return new Response(JSON.stringify(corps), {
    status: statut || 200,
    headers: Object.assign({
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store"
    }, entetes || {})
  });
}

const COOKIE = "lbv_ev";
const MOIS_SIX = 60 * 60 * 24 * 182;
const LIMITE = { nom: 120, mail: 160, societe: 160 };

function propre(v, max){
  return String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, max);
}

/* Assez pour arreter une faute de frappe. La vraie verification d'une
   adresse, c'est le jour ou quelqu'un repond. */
function mailValide(m){
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(m);
}

async function tables(db){
  await db.batch([
    db.prepare(
      `CREATE TABLE IF NOT EXISTS inscrits (
         mail TEXT PRIMARY KEY,
         inscrit TEXT NOT NULL,
         vu TEXT NOT NULL,
         nom TEXT,
         societe TEXT,
         source TEXT NOT NULL,
         verifie INTEGER NOT NULL DEFAULT 0,
         google TEXT,
         photo TEXT,
         pays TEXT,
         ip TEXT,
         visites INTEGER NOT NULL DEFAULT 1
       )`),
    db.prepare(
      `CREATE TABLE IF NOT EXISTS jetons (
         jeton TEXT PRIMARY KEY,
         mail TEXT NOT NULL,
         pose TEXT NOT NULL
       )`),
    db.prepare("CREATE INDEX IF NOT EXISTS jetons_mail ON jetons(mail)")
  ]);
}

/* ------------------------------------------------------------------ cookie */

function litCookie(requete){
  const t = requete.headers.get("cookie") || "";
  for (const bout of t.split(";")){
    const i = bout.indexOf("=");
    if (i < 0) continue;
    if (bout.slice(0, i).trim() === COOKIE)
      return decodeURIComponent(bout.slice(i + 1).trim());
  }
  return null;
}

/* Sans `Secure` en clair : un cookie Secure ne se pose pas sur http, et la
   porte ne s'ouvrirait jamais en developpement. En ligne tout est en https,
   donc l'attribut y est toujours la. */
function poseCookie(requete, jeton, duree){
  const https = new URL(requete.url).protocol === "https:";
  return COOKIE + "=" + encodeURIComponent(jeton) +
    "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" + duree +
    (https ? "; Secure" : "");
}

/* --------------------------------------------------------------- le jeton */

async function qui(db, requete){
  const j = litCookie(requete);
  if (!j) return null;
  const l = await db.prepare(
    `SELECT i.mail, i.nom, i.societe, i.verifie, i.photo, i.source
       FROM jetons t JOIN inscrits i ON i.mail = t.mail
      WHERE t.jeton = ?`).bind(j).first();
  return l || null;
}

/* Ce que la page a le droit de savoir de la personne assise devant elle.
   La base en garde plus : l'adresse IP et le pays ne lui reviennent pas. */
function vue(l){
  if (!l) return null;
  return { mail: l.mail, nom: l.nom || "", societe: l.societe || "",
           verifie: !!l.verifie, photo: l.photo || "", source: l.source };
}

async function inscris(db, requete, { mail, nom, societe, source, verifie,
                                      google, photo }){
  const h = new Date().toISOString();
  const pays = requete.headers.get("cf-ipcountry") || null;
  const ip = requete.headers.get("cf-connecting-ip") || null;

  /* Qui revient n'est pas un nouvel inscrit. On garde la premiere date, on
     compte la visite, et on ne remplace un nom par rien : quelqu'un qui
     entre par Google puis par son adresse seule garderait sinon une fiche
     vide la deuxieme fois. */
  await db.prepare(
    `INSERT INTO inscrits (mail, inscrit, vu, nom, societe, source, verifie,
                           google, photo, pays, ip, visites)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
     ON CONFLICT(mail) DO UPDATE SET
       vu = excluded.vu,
       nom = COALESCE(NULLIF(excluded.nom, ''), inscrits.nom),
       societe = COALESCE(NULLIF(excluded.societe, ''), inscrits.societe),
       source = excluded.source,
       verifie = MAX(inscrits.verifie, excluded.verifie),
       google = COALESCE(excluded.google, inscrits.google),
       photo = COALESCE(NULLIF(excluded.photo, ''), inscrits.photo),
       pays = COALESCE(excluded.pays, inscrits.pays),
       ip = excluded.ip,
       visites = inscrits.visites + 1`
  ).bind(mail, h, h, nom || "", societe || "", source, verifie ? 1 : 0,
         google || null, photo || "", pays, ip).run();

  const jeton = tirage(32);
  await db.prepare("INSERT INTO jetons (jeton, mail, pose) VALUES (?, ?, ?)")
    .bind(jeton, mail, h).run();
  return jeton;
}

/* ------------------------------------------------------- le jeton de Google

   Google renvoie un JWT signe. Le croire sur parole serait ouvrir la porte a
   qui sait fabriquer du JSON : n'importe qui peut poster trois bouts de
   base64 sur cette route. On verifie donc la signature contre les cles
   publiques de Google, et on verifie que le jeton a bien ete emis pour
   nous. */

const CERTS = "https://www.googleapis.com/oauth2/v3/certs";
const EMETTEURS = ["accounts.google.com", "https://accounts.google.com"];

function b64url(t){
  const s = t.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(s + "=".repeat((4 - s.length % 4) % 4));
  const o = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) o[i] = bin.charCodeAt(i);
  return o;
}
function b64urlTexte(t){ return new TextDecoder().decode(b64url(t)); }

async function clesGoogle(){
  /* Les cles de Google tournent, mais pas a chaque minute. Une heure de
     cache nous evite un aller-retour par connexion sans jamais nous laisser
     avec une cle retiree. */
  const r = await fetch(CERTS, { cf: { cacheTtl: 3600, cacheEverything: true } });
  if (!r.ok) return null;
  const v = await r.json();
  return v && Array.isArray(v.keys) ? v.keys : null;
}

async function litGoogle(jeton, client){
  const bouts = String(jeton || "").split(".");
  if (bouts.length !== 3) return null;

  let tete, corps;
  try {
    tete = JSON.parse(b64urlTexte(bouts[0]));
    corps = JSON.parse(b64urlTexte(bouts[1]));
  } catch { return null; }
  if (tete.alg !== "RS256") return null;

  const cles = await clesGoogle();
  if (!cles) return null;
  const jwk = cles.filter(k => k.kid === tete.kid)[0];
  if (!jwk || jwk.kty !== "RSA" || !jwk.n || !jwk.e) return null;
  if (jwk.use && jwk.use !== "sig") return null;

  const algo = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
  let cle;
  try {
    cle = await crypto.subtle.importKey("jwk",
      { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
      algo, false, ["verify"]);
  } catch { return null; }

  const bon = await crypto.subtle.verify(algo, cle, b64url(bouts[2]),
    new TextEncoder().encode(bouts[0] + "." + bouts[1]));
  if (!bon) return null;

  const maintenant = Math.floor(Date.now() / 1000);
  if (!corps.exp || corps.exp < maintenant - 60) return null;
  if (corps.iat && corps.iat > maintenant + 300) return null;
  if (EMETTEURS.indexOf(corps.iss) < 0) return null;
  if (!client || corps.aud !== client) return null;
  if (!corps.email || !corps.email_verified) return null;

  return { mail: String(corps.email).toLowerCase(),
           nom: propre(corps.name || "", LIMITE.nom),
           photo: String(corps.picture || "").slice(0, 400),
           sub: String(corps.sub || "") };
}

/* ------------------------------------------------------------- les chemins */

const CHEMINS = ["/api/events/porte", "/api/events/google",
                 "/api/events/inscrit", "/api/events/sortie",
                 "/api/inscrits"];

export function estPorte(chemin){ return CHEMINS.indexOf(chemin) >= 0; }

export async function porte(chemin, requete, env){
  const db = env.DB;
  if (!db) return json({ erreur: "pas_de_base" }, 500);

  /* Ce que la page demande en arrivant : y a-t-il un bouton Google a
     afficher, et qui est deja entre. Un seul aller-retour. */
  if (chemin === "/api/events/porte"){
    if (requete.method !== "GET") return json({ erreur: "methode" }, 405);
    await tables(db);
    return json({
      google: !!env.GOOGLE_CLIENT,
      client: env.GOOGLE_CLIENT || "",
      moi: vue(await qui(db, requete))
    });
  }

  /* Pour l'equipe. Une adresse laissee a la porte ne sert a rien si
     personne ne peut la lire : la console la montre, derriere le mot de
     passe. L'adresse IP ne sort pas, le pays suffit a savoir d'ou l'on
     vient. */
  if (chemin === "/api/inscrits"){
    if (requete.method !== "GET") return json({ erreur: "methode" }, 405);
    const refus = await barre(requete, env);
    if (refus) return refus;
    await tables(db);
    const r = await db.prepare(
      `SELECT mail, nom, societe, source, verifie, inscrit, vu, visites, pays
         FROM inscrits ORDER BY vu DESC LIMIT 500`).all();
    return json({ inscrits: (r && r.results) || [] });
  }

  if (chemin === "/api/events/sortie"){
    if (requete.method !== "POST") return json({ erreur: "methode" }, 405);
    await tables(db);
    const j = litCookie(requete);
    if (j) await db.prepare("DELETE FROM jetons WHERE jeton = ?").bind(j).run();
    return repond({ ok: true }, 200,
      { "set-cookie": poseCookie(requete, "", 0) });
  }

  if (requete.method !== "POST") return json({ erreur: "methode" }, 405);
  await tables(db);

  let v;
  try { v = await requete.json(); } catch { return json({ erreur: "corps" }, 400); }

  if (chemin === "/api/events/google"){
    if (!env.GOOGLE_CLIENT) return json({ erreur: "google_eteint" }, 503);
    const g = await litGoogle(v && v.credential, env.GOOGLE_CLIENT);
    if (!g) return json({ erreur: "jeton_refuse" }, 401);
    const jeton = await inscris(db, requete, {
      mail: g.mail, nom: g.nom, societe: propre(v && v.societe, LIMITE.societe),
      source: "google", verifie: true, google: g.sub, photo: g.photo });
    return repond({ ok: true, moi: { mail: g.mail, nom: g.nom,
        societe: propre(v && v.societe, LIMITE.societe), verifie: true,
        photo: g.photo, source: "google" } },
      200, { "set-cookie": poseCookie(requete, jeton, MOIS_SIX) });
  }

  /* L'adresse a la main. Elle n'est pas verifiee et la fiche le dit. */
  const mail = propre(v && v.mail, LIMITE.mail).toLowerCase();
  const nom = propre(v && v.nom, LIMITE.nom);
  if (!mailValide(mail)) return json({ erreur: "mail" }, 400);

  const jeton = await inscris(db, requete, {
    mail, nom, societe: propre(v && v.societe, LIMITE.societe),
    source: "mail", verifie: false });
  return repond({ ok: true,
      moi: { mail, nom, societe: propre(v && v.societe, LIMITE.societe),
             verifie: false, photo: "", source: "mail" } },
    200, { "set-cookie": poseCookie(requete, jeton, MOIS_SIX) });
}
