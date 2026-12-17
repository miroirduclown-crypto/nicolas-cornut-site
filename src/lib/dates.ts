// Détection des dates passées dans les listes de dates (texte libre en français).
// Principe : on lit la date de fin de l'événement au début de la ligne
// (« Samedi 9 et dimanche 10 janvier 2027 - … », « Jeudi 17 déc. à 19:30 », …).
// Une ligne dont on ne peut pas lire la date avec certitude n'est JAMAIS considérée comme passée.

const MONTHS: [string, number][] = [
  ['janv', 1], ['fevr', 2], ['fev', 2], ['mars', 3], ['avr', 4], ['mai', 5], ['juin', 6],
  ['juil', 7], ['aout', 8], ['sept', 9], ['oct', 10], ['nov', 11], ['dec', 12],
];
const WEEKDAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];

function normalize(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function monthOf(word: string): number | null {
  for (const [prefix, n] of MONTHS) if (word.startsWith(prefix)) return n;
  return null;
}

/** Date du jour à Paris, au format AAAA-MM-JJ. */
export function todayParis(now: Date = new Date()): string {
  return now.toLocaleDateString('en-CA', { timeZone: 'Europe/Paris' });
}

/** Date de fin de la ligne au format AAAA-MM-JJ, ou null si elle n'est pas lisible. */
export function endDateOf(text: string, today: string = todayParis()): string | null {
  const head = normalize(text).split(/\n| - | – |\(| a |inscription/)[0];
  const tokens = head.match(/\d{4}|\d{1,2}(?:er)?|[a-z]+/g) || [];

  let lastDayIdx = -1;
  tokens.forEach((t, i) => { if (/^\d{1,2}(er)?$/.test(t)) lastDayIdx = i; });
  if (lastDayIdx < 0) return null;
  const day = parseInt(tokens[lastDayIdx], 10);

  let month: number | null = null;
  let year: number | null = null;
  for (let i = lastDayIdx + 1; i < tokens.length; i++) {
    if (month === null && /^[a-z]+$/.test(tokens[i])) month = monthOf(tokens[i]);
    else if (month !== null && /^\d{4}$/.test(tokens[i])) { year = parseInt(tokens[i], 10); break; }
  }
  if (month === null || day < 1 || day > 31) return null;

  if (year === null) {
    // Pas d'année : on la déduit du jour de la semaine (ex. « Vendredi 29 janvier »)
    let weekday = -1;
    for (let i = lastDayIdx - 1; i >= 0 && weekday < 0; i--) weekday = WEEKDAYS.indexOf(tokens[i]);
    if (weekday < 0) return null;
    const ty = parseInt(today.slice(0, 4), 10);
    const matches = [ty - 1, ty, ty + 1].filter((y) => new Date(Date.UTC(y, month! - 1, day)).getUTCDay() === weekday);
    if (matches.length !== 1) return null;
    year = matches[0];
  }

  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCMonth() !== month - 1) return null; // date impossible (ex. 31 avril)
  return d.toISOString().slice(0, 10);
}

/** Vrai si l'événement est terminé (la date du jour elle-même n'est pas passée). */
export function isPast(text: string, today: string = todayParis()): boolean {
  const end = endDateOf(text, today);
  return end !== null && end < today;
}

/** Ne garde que les lignes à venir (ou illisibles : jamais retirées automatiquement). */
export function upcoming(dates: string[], today: string = todayParis()): string[] {
  return dates.filter((d) => !isPast(d, today));
}

export type DatesSection = { titre?: string; dates: string[]; archive?: string[] };

/** Déplace les dates passées vers `archive` pour chaque liste. Renvoie le nombre de lignes déplacées. */
export function archiveExpired(data: Record<string, DatesSection>, today: string = todayParis()): number {
  let moved = 0;
  for (const section of Object.values(data)) {
    if (!section || !Array.isArray(section.dates)) continue;
    const past = section.dates.filter((d) => isPast(d, today));
    if (!past.length) continue;
    section.dates = section.dates.filter((d) => !isPast(d, today));
    const archive = Array.isArray(section.archive) ? section.archive : [];
    section.archive = [...past.reverse(), ...archive].filter((d, i, a) => a.indexOf(d) === i);
    moved += past.length;
  }
  return moved;
}
