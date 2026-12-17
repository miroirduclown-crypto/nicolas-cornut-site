import type { APIRoute } from 'astro';
import { getEnv } from '../../lib/env';
import { archiveExpired } from '../../lib/dates';

export const prerender = false;

const FILE_PATH = 'src/data/dates.json';
const ALLOWED_HOSTS = ['nicolas-cornut.com', 'www.nicolas-cornut.com', 'localhost'];
const MAX_DATES = 60;
const MAX_DATE_LENGTH = 300;

// Anti-CSRF : l'enregistrement doit venir de la page /admin du site
function sameOrigin(request: Request): boolean {
  const src = request.headers.get('origin') || request.headers.get('referer') || '';
  try {
    return ALLOWED_HOSTS.includes(new URL(src).hostname);
  } catch {
    return false;
  }
}

function isValidDates(value: unknown): value is string[] {
  return Array.isArray(value)
    && value.length <= MAX_DATES
    && value.every((d) => typeof d === 'string' && d.length <= MAX_DATE_LENGTH);
}

// Décodage / encodage base64 compatibles UTF-8 (atob/btoa seuls corrompent les accents)
function b64ToUtf8(b64: string): string {
  const binary = atob(b64.replace(/\n/g, ''));
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}
function utf8ToB64(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

export const POST: APIRoute = async ({ request }) => {
  const headers = { 'Content-Type': 'application/json' };

  try {
    const GITHUB_TOKEN  = getEnv('GITHUB_TOKEN');
    const GITHUB_REPO   = getEnv('GITHUB_REPO')  || 'miroirduclown-crypto/nicolas-cornut-site';
    const GITHUB_BRANCH = getEnv('GITHUB_BRANCH') || 'main';

    const ghHeaders = {
      Authorization: `token ${GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'nicolas-cornut-site',
    };

    if (!GITHUB_TOKEN) {
      return new Response(JSON.stringify({ ok: false, error: 'GITHUB_TOKEN manquant côté serveur.' }), { status: 500, headers });
    }

    if (!sameOrigin(request) || !(request.headers.get('content-type') || '').includes('application/json')) {
      return new Response(JSON.stringify({ ok: false, error: 'Requête non autorisée.' }), { status: 403, headers });
    }

    // Corps : { dates?: { clé: string[] }, archive?: { clé: string[] } } — vide = simple archivage des dates passées
    const body = await request.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return new Response(JSON.stringify({ ok: false, error: 'Données invalides.' }), { status: 400, headers });
    }
    const wantedDates = (body.dates ?? {}) as Record<string, unknown>;
    const wantedArchive = (body.archive ?? {}) as Record<string, unknown>;
    for (const group of [wantedDates, wantedArchive]) {
      if (!group || typeof group !== 'object' || Array.isArray(group)) {
        return new Response(JSON.stringify({ ok: false, error: 'Données invalides.' }), { status: 400, headers });
      }
      for (const value of Object.values(group)) {
        if (!isValidDates(value)) {
          return new Response(JSON.stringify({ ok: false, error: `Données invalides (${MAX_DATES} dates maximum, ${MAX_DATE_LENGTH} caractères par date).` }), { status: 400, headers });
        }
      }
    }

    // Lit le fichier, applique les dates et commite. En cas de conflit (sha périmé,
    // lecture en cache juste après un enregistrement), on relit et on réessaie.
    let lastError = 'Erreur inconnue.';
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) await new Promise((r) => setTimeout(r, 800 * attempt));

      const getRes = await fetch(
        `https://api.github.com/repos/${GITHUB_REPO}/contents/${FILE_PATH}?ref=${GITHUB_BRANCH}&_=${Date.now()}`,
        { headers: { ...ghHeaders, 'Cache-Control': 'no-cache' }, cache: 'no-store' }
      );
      const fileData = await getRes.json() as { sha?: string; content?: string; message?: string };

      if (!fileData.content || !fileData.sha) {
        return new Response(JSON.stringify({ ok: false, error: `Lecture GitHub échouée : ${fileData.message || 'réponse invalide'}` }), { status: 500, headers });
      }

      const currentJson = b64ToUtf8(fileData.content);
      const current = JSON.parse(currentJson);

      const clean = (v: unknown) => (v as string[]).map((d) => d.trim()).filter(Boolean);
      for (const [key, value] of Object.entries(wantedDates)) {
        if (Object.hasOwn(current, key) && current[key] && typeof current[key] === 'object') {
          current[key].dates = clean(value);
        }
      }
      for (const [key, value] of Object.entries(wantedArchive)) {
        if (Object.hasOwn(current, key) && current[key] && typeof current[key] === 'object') {
          current[key].archive = clean(value);
        }
      }
      // Les dates passées (toutes listes confondues) partent automatiquement dans l'archive
      const archived = archiveExpired(current);
      const sections: Record<string, { dates: string[]; archive: string[] }> = {};
      for (const [key, v] of Object.entries<any>(current)) {
        if (v && Array.isArray(v.dates)) sections[key] = { dates: v.dates, archive: Array.isArray(v.archive) ? v.archive : [] };
      }

      const newJson = JSON.stringify(current, null, 2);

      // Rien n'a changé → pas de commit inutile
      if (newJson === currentJson) {
        return new Response(JSON.stringify({ ok: true, unchanged: true, archived, sections }), { status: 200, headers });
      }

      const putRes = await fetch(
        `https://api.github.com/repos/${GITHUB_REPO}/contents/${FILE_PATH}`,
        {
          method: 'PUT',
          headers: { ...ghHeaders, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: archived > 0 && !Object.keys(wantedDates).length ? 'Back office — archivage des dates passées' : 'Back office — mise à jour des dates',
            content: utf8ToB64(newJson),
            sha: fileData.sha,
            branch: GITHUB_BRANCH,
          }),
        }
      );

      if (putRes.ok) {
        return new Response(JSON.stringify({ ok: true, archived, sections }), { status: 200, headers });
      }
      const err = await putRes.json() as { message?: string };
      lastError = `GitHub ${putRes.status} : ${err.message || 'échec'}`;
      if (putRes.status !== 409 && putRes.status !== 422) break;
    }
    return new Response(JSON.stringify({ ok: false, error: lastError }), { status: 500, headers });

  } catch (e) {
    console.error('update-dates', e);
    return new Response(JSON.stringify({ ok: false, error: 'Erreur serveur.' }), { status: 500, headers });
  }
};
