/* L'equipe. Une empreinte par personne, et le nom qui va avec : la cle dit
   maintenant qui entre, et plus seulement qu'on a le droit d'entrer. C'est
   ce nom qui signe les prix et les courriers, sans que personne le retape.

   Alex, Fah et David gardent le mot qu'ils partagent : trois personnes, une
   seule chose a retenir. Milky a le sien.

   Les mots eux-memes ne sont nulle part ici, et ces fonctions ne sont jamais
   servies au navigateur. Pour tout remplacer sans rien redeployer, poser
   LBV_CLE sur le projet Cloudflare : elle prend alors le pas sur la liste,
   et il faut la poser sur les trois Workers pour qu'ils restent d'accord. */
const EQUIPE = [
  { nom: "Alex, Fah ou David", empreinte: "cc14a3088040600e708a83690b8503f80b0a08ae183e26989171af7ab5074f25" },
  { nom: "Milky",              empreinte: "957e639d52e2c5ea0bbfa8ba209c401d8a03d00db31742dfc98d302f3ffca17a" }
];

export async function empreinte(texte){
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(texte));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
}

/* Comparaison a temps constant : la duree ne doit pas trahir le nombre de
   caracteres justes. */
export function memeTexte(a, b){
  a = String(a); b = String(b);
  let d = a.length ^ b.length;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/* Un clavier de telephone met une majuscule au premier caractere et un
   copier-coller traine une espace. Le mot ne se joue pas a ca : on enleve
   les espaces et on compare sans tenir compte de la casse, comme les deux
   autres outils. Ici on comparait la casse telle quelle, et la meme cle
   ouvrait deux outils sur trois. */
function range(x){ return String(x || "").trim(); }

export async function barre(requete, env){
  const donnee = range(requete.headers.get("x-lbv-cle"));
  if (!donnee) return json({ erreur: "mauvaise_cle" }, 401);
  return (await membre(donnee, env)) ? null : json({ erreur: "mauvaise_cle" }, 401);
}

/* Qui est derriere la cle, ou null. On parcourt toute la liste meme apres
   avoir trouve : s'arreter au premier nom donnerait a chaque membre une
   duree de reponse differente. */
export async function membre(cle, env){
  const donnee = range(cle);
  if (!donnee) return null;
  const posee = env && env.LBV_CLE;
  if (posee)
    return memeTexte(donnee, range(posee)) ? { nom: "L'equipe" } : null;
  const e = await empreinte(donnee.toUpperCase());
  let trouve = null;
  for (const m of EQUIPE) if (memeTexte(e, m.empreinte)) trouve = m;
  return trouve;
}

export function json(corps, statut, cache){
  return new Response(JSON.stringify(corps), {
    status: statut || 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": cache || "no-store"
    }
  });
}

/* Une chaine imprevisible, pour un jeton ou une cle de seance. */
export function tirage(octets = 24){
  const b = new Uint8Array(octets);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
