# Le site de La Belle Vie

Le site public : six chambres, la propriete, l'ile, le formulaire de contact.
Pages statiques servies par un Worker Cloudflare. **Pas d'etape de build.**

## Premiere installation

```
npx wrangler d1 create labelleviekpg
```

La base est deja creee et son identifiant est dans `wrangler.jsonc`.
Pour une nouvelle installation, reporte le `database_id` rendu, puis :

```
npx wrangler d1 execute labelleviekpg --remote --file schema.sql
npx wrangler deploy
```

Enfin, branche le domaine `labelleviekpg.com` sur le Worker, dans le tableau de
bord Cloudflare : Workers, labelleviekpg, Settings, Domains & Routes.

## Deployer

```
npx wrangler deploy
```

C'est tout. Cloudflare prend `public/` tel quel.

Si tu as touche a `data/`, regenere les pages avant :

```
node outils/pages.mjs
npx wrangler deploy
```

ou en une fois : `npm run deploie`

## Essayer sur ta machine

```
npx wrangler dev
```

Puis ouvre http://localhost:8787

## Changer un texte, un chiffre, une photo

Tout le contenu vit dans `data/`, jamais dans le HTML.

| Fichier | Ce qu'il tient |
|---|---|
| `data/site.json` | Adresse, telephone, mails, reseaux, lien de reservation, services |
| `data/chambres.json` | Les six chambres : nom, capacite, lits, surface, textes, photos |
| `data/faq.json` | Les quinze questions |
| `data/images.json` | Largeurs reelles des photos. **Genere, ne pas editer a la main.** |

Apres toute modification : `node outils/pages.mjs`

## Ajouter des photos

1. Pose les fichiers dans un dossier, un sous-dossier par chambre.
2. Ajoute une ligne `pose <dossier> <numero> <nom>` dans `outils/images.sh`.
3. Lance `./outils/images.sh <chemin-du-dossier>`
   Trois largeurs sont fabriquees (640, 1100, 1800) et les dimensions reelles
   sont relevees dans `data/images.json`, pour que les `srcset` ne mentent pas.
4. Reference le nom dans `data/chambres.json` avec son texte alternatif.
5. `node outils/pages.mjs`

## Le formulaire de contact

Il poste sur `/api/contact`. Le message est ecrit dans la base D1, toujours.

**Pour recevoir les messages par mail**, il faut une cle Resend (gratuit
jusqu'a 3000 mails par mois, resend.com) :

```
npx wrangler secret put RESEND_CLE
```

Et dans `wrangler.jsonc`, la variable `CONTACT_VERS` dit a qui ils partent.
Elle est reglee sur `events@labelleviekpg.com`.

Sans cle, rien n'est perdu : les messages restent en base.

Pour les relire :

```
npx wrangler d1 execute labelleviekpg --remote \
  --command "SELECT recu, nom, mail, tel, sujet, message FROM messages ORDER BY recu DESC LIMIT 20"
```

## Les cles de l'equipe

`src/garde.js` porte la meme liste que les deux autres depots : une empreinte
SHA-256 par personne, et le nom qui va avec. Alex, Fah et David partagent un
mot, Milky a le sien. Elle garde ici la liste des inscrits, qui vit dans cette
base et ne peut donc pas se faire verifier ailleurs.

Allonger la liste se fait dans les trois depots a la fois. Voir le `CLAUDE.md`
du depot `site`.

## La porte de /events

Le chemin complet d'une prestation, de la console jusqu'a cette page et
retour, est decrit pas a pas dans `CHEMINEMENT.md` du depot `site`.

La page evenements n'est pas la vitrine : elle porte les dates libres et les
prix a la baht. **On n'y entre qu'en laissant une adresse.** Tant que la
porte n'est pas franchie, les montants sortent masques et le plan de semaine
reste ferme.

Deux chemins :

- **Google.** Il nous donne une adresse deja verifiee et un nom, sans que
  personne tape quoi que ce soit. Le jeton qu'il renvoie est verifie cote
  serveur contre les cles publiques de Google : le croire sur parole
  ouvrirait la porte a qui sait poster trois bouts de base64.
- **L'adresse a la main.** Nous ne la verifions pas : nous ne savons pas
  encore envoyer un code, et faire patienter un prospect devant une boite
  vide serait pire que de le laisser entrer. La colonne `verifie` distingue
  les deux, et on ne relance pas une adresse non verifiee comme une autre.

La fiche part dans la table `inscrits`, un jeton tire au sort est pose en
cookie pour six mois, et le formulaire de demande se remplit tout seul : on
ne redemande pas ce qu'on a deja.

**Pour allumer le bouton Google**, il faut un identifiant client OAuth. Sur
[console.cloud.google.com](https://console.cloud.google.com/apis/credentials) :
*Create credentials* → *OAuth client ID* → *Web application*. Dans
*Authorized JavaScript origins*, mettre les adresses d'ou la page est servie,
une par ligne, par exemple `https://labelleviekpg.com` et
`https://labelleviekpg.labelleviekpg.workers.dev`. Aucune *redirect URI* n'est
necessaire, le jeton revient dans la page. Puis poser l'identifiant, qui
n'est pas un secret et vit donc dans `wrangler.jsonc` :

```
"vars": { "GOOGLE_CLIENT": "...-....apps.googleusercontent.com" }
```

Sans cet identifiant le script de Google n'est meme pas charge, le bouton ne
s'affiche pas, et seule l'adresse a la main reste. Rien ne casse.

Pour lire les inscrits : la console, onglet **Who signed in**, qui les
telecharge aussi en table. Ou directement :

```
npx wrangler d1 execute labelleviekpg --remote \
  --command "SELECT mail, nom, source, verifie, vu, visites FROM inscrits ORDER BY vu DESC LIMIT 30"
```

## Composer sa semaine

La page `/events` ne vend pas des forfaits. Une fois entré, le client coche ce
qu'il veut, puis **Mark the days** ouvre la semaine sous la prestation.

- un repas prend les jours qu'on lui donne, et une heure de service
- une séance prend en plus le nombre de personnes : douze ne passent pas sous
  douze paires de mains en même temps
- une sortie hors de la maison demande **comment on y va** : la camionnette à
  300 THB par personne aller-retour, le scooter, ou rien du tout. Le trajet se
  lit sous la sortie, avec son nombre de places.

Tout cela remonte dans le tableau de la semaine, puis dans le devis ligne à
ligne. Le navigateur n'envoie que des intentions : jours, heures, effectifs.
Le moteur refait tous les prix.

## Ce qui reste ouvert

Voir `A-TRANCHER.md`.
