import type { APIRoute } from 'astro';
import { getEnv } from '../lib/env';

export const prerender = false;

const ALLOWED_HOSTS = ['nicolas-cornut.com', 'www.nicolas-cornut.com'];

function originAllowed(request: Request): boolean {
  const origin = request.headers.get('origin');
  const referer = request.headers.get('referer');
  const src = origin || referer || '';
  if (!src) return false; // pas d'origine = requête non navigateur → refus
  try {
    const host = new URL(src).hostname;
    return ALLOWED_HOSTS.includes(host);
  } catch {
    return false;
  }
}

export const POST: APIRoute = async ({ request }) => {
  const headers = { 'Content-Type': 'application/json' };

  try {
    // Sécurité : seules les requêtes venant du site sont acceptées
    if (!originAllowed(request)) {
      return new Response(JSON.stringify({ success: false, error: 'Requête non autorisée.' }), { status: 403, headers });
    }

    const { email, prenom, website } = await request.json() as { email?: unknown; prenom?: unknown; website?: unknown };

    // Honeypot anti-bot : ce champ caché doit rester vide
    if (website) {
      return new Response(JSON.stringify({ success: true }), { status: 200, headers });
    }

    // Validation email plus stricte
    if (!email || typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
      return new Response(JSON.stringify({ success: false, error: 'Email invalide.' }), { status: 400, headers });
    }

    if (prenom !== undefined && (typeof prenom !== 'string' || prenom.length > 100)) {
      return new Response(JSON.stringify({ success: false, error: 'Prénom invalide.' }), { status: 400, headers });
    }

    const apiKey = getEnv('BREVO_API_KEY');
    if (!apiKey) {
      return new Response(JSON.stringify({ success: false, error: 'Erreur serveur.' }), { status: 500, headers });
    }
    const listId = Number(getEnv('BREVO_LIST_ID')) || 28;

    const res = await fetch('https://api.brevo.com/v3/contacts', {
      method: 'POST',
      headers: {
        'api-key': apiKey,
        'Content-Type': 'application/json',
        'accept': 'application/json',
      },
      body: JSON.stringify({
        email,
        // Le prénom est envoyé sous les deux noms d'attribut possibles d'un compte Brevo
        // (PRENOM pour un compte français, FIRSTNAME sinon) ; Brevo ignore celui qui n'existe pas.
        attributes: {
          PRENOM: (prenom as string | undefined)?.trim() || '',
          FIRSTNAME: (prenom as string | undefined)?.trim() || '',
        },
        listIds: [listId],
        updateEnabled: true,
      }),
    });

    // 201 = créé, 204 = déjà existant mis à jour
    if (res.status === 201 || res.status === 204) {
      return new Response(JSON.stringify({ success: true }), { status: 200, headers });
    }

    const data = await res.json();
    // Code 300 = contact déjà dans la liste = on considère ça un succès
    if (data.code === 'duplicate_parameter') {
      return new Response(JSON.stringify({ success: true }), { status: 200, headers });
    }

    console.error('subscribe', res.status, data.message);
    return new Response(JSON.stringify({ success: false, error: 'Inscription impossible pour le moment.' }), { status: 500, headers });

  } catch (e) {
    return new Response(JSON.stringify({ success: false, error: 'Erreur serveur.' }), { status: 500, headers });
  }
};
